const User = require("../../models/User");
const AppError = require("../../utils/AppError");
const { maskMobile } = require("../../utils/phone");
const { encrypt } = require("../../utils/crypto");
const { verifyPassword } = require("../../services/passwordService");
const { issueOtp, verifyOtp } = require("../../services/otpService");
const { canDeliverOtp } = require("../../services/notifyService");
const totp = require("../../services/totpService");
const tokens = require("../../services/tokenService");
const { audit } = require("../../services/auditService");

const GENERIC_ERROR = "Invalid credentials.";

function availableMethods(user) {
  const methods = [];

  if (canDeliverOtp()) methods.push("otp");
  if (user.totpEnabled) methods.push("totp");

  return methods;
}

async function loadChallengeUser(challengeToken) {
  const payload = tokens.verifyChallengeToken(challengeToken);
  const user = await User.findById(payload.sub).select("+totpSecretEnc");

  if (!user || user.role !== "admin" || user.status !== "active" || user.tokenVersion !== payload.tv) {
    throw AppError.unauthorized("Login step expired. Please start again.", "CHALLENGE_INVALID");
  }

  if (user.isLocked()) {
    throw AppError.tooMany("Account temporarily locked. Try again later.", "ACCOUNT_LOCKED");
  }

  return user;
}

/*
 Step 1 — POST /api/admin/auth/login {mobile, password}
 Correct password returns a 5-minute challenge token, never a session.
*/
async function login(req, res) {
  const { mobile, password } = req.body;
  const user = await User.findOne({ mobile, role: "admin" }).select("+passwordHash");

  if (user?.isLocked()) {
    throw AppError.tooMany("Account temporarily locked. Try again later.", "ACCOUNT_LOCKED");
  }

  const ok = await verifyPassword(password, user?.passwordHash);

  if (!user || !ok || user.status !== "active") {
    if (user) await user.registerFailedLogin();

    await audit(req, { action: "admin.login_failed", actorId: user?._id, actorRole: "anonymous", meta: { mobile: maskMobile(mobile), step: "password" } });
    throw AppError.unauthorized(GENERIC_ERROR, "INVALID_CREDENTIALS");
  }

  const methods = availableMethods(user);

  if (!methods.length) {
    throw AppError.unavailable("No second-factor method is available. Set up Google Authenticator with the seed script.", "NO_MFA_METHOD");
  }

  res.json({
    success: true,
    message: "Password accepted. Complete the second step.",
    data: { challengeToken: tokens.signChallengeToken(user), methods },
  });
}

// Step 2a — POST /api/admin/auth/otp/send {challengeToken}
async function sendOtp(req, res) {
  const user = await loadChallengeUser(req.body.challengeToken);
  const otp = await issueOtp({ purpose: "admin_login", mobile: user.mobile, email: user.email });

  res.json({ success: true, message: "Code sent.", data: { channel: otp.channel, expiresInSeconds: otp.expiresInSeconds } });
}

/*
 Step 2b — POST /api/admin/auth/verify {challengeToken, method, code}
 Wrong codes count as failed logins (5 -> 15-minute lock).
*/
async function verify(req, res) {
  const { challengeToken, method, code } = req.body;
  const user = await loadChallengeUser(challengeToken);

  try {
    if (method === "totp") {
      if (!user.totpEnabled || !user.totpSecretEnc) {
        throw AppError.badRequest("Google Authenticator is not set up for this account.", "TOTP_NOT_ENABLED");
      }

      const step = totp.verifyCode(user.totpSecretEnc, code, user.totpLastStep);

      if (!step) {
        throw AppError.badRequest("Incorrect or already used code.", "TOTP_INVALID");
      }

      user.totpLastStep = step;
    } else {
      await verifyOtp({ purpose: "admin_login", mobile: user.mobile, code });
    }
  } catch (err) {
    if (err instanceof AppError && err.statusCode < 500) {
      await user.registerFailedLogin();
      await audit(req, { action: "admin.login_failed", actorId: user._id, actorRole: "anonymous", meta: { step: method } });
    }
    throw err;
  }

  await user.registerSuccessfulLogin(req.ip);
  await audit(req, { action: "admin.login", actorId: user._id, actorRole: "admin", meta: { method } });

  const session = await tokens.startSession(res, req, user);

  res.json({ success: true, data: { user: user.toPublic(), ...session } });
}

// POST /api/admin/auth/refresh (cookie)
async function refresh(req, res) {
  const raw = tokens.readRefreshCookie(req, "admin");

  try {
    const record = await tokens.rotateRefreshToken(raw, "admin", req);
    const user = await User.findById(record.userId);

    if (!user || user.role !== "admin" || user.status !== "active") {
      throw AppError.unauthorized("Session expired. Please log in again.", "REFRESH_INVALID");
    }

    const session = await tokens.startSession(res, req, user, record.family);

    res.json({ success: true, data: { user: user.toPublic(), ...session } });
  } catch (err) {
    tokens.clearRefreshCookie(res, "admin");
    throw err;
  }
}

// POST /api/admin/auth/logout (cookie)
async function logout(req, res) {
  await tokens.revokeRefreshToken(tokens.readRefreshCookie(req, "admin"));
  tokens.clearRefreshCookie(res, "admin");

  res.json({ success: true, message: "Logged out." });
}

// GET /api/admin/auth/me
function me(req, res) {
  res.json({ success: true, data: { user: req.user.toPublic() } });
}

/*
 POST /api/admin/auth/totp/setup -> new secret + QR (pending).
 POST /api/admin/auth/totp/enable {code} -> confirms it with a code.
 The old secret keeps working until the new one is confirmed.
*/
async function totpSetup(req, res) {
  const secret = totp.generateSecret();

  req.user.totpPendingEnc = encrypt(secret);
  await req.user.save();

  const enrollment = await totp.buildEnrollment(req.user.mobile, secret);

  res.json({ success: true, data: enrollment });
}

async function totpEnable(req, res) {
  const user = await User.findById(req.user._id).select("+totpPendingEnc");

  if (!user.totpPendingEnc) {
    throw AppError.badRequest("Start the setup first.", "TOTP_NO_PENDING");
  }

  const step = totp.verifyCode(user.totpPendingEnc, req.body.code, 0);

  if (!step) {
    throw AppError.badRequest("Incorrect code. Check the time on your phone and try again.", "TOTP_INVALID");
  }

  user.totpSecretEnc = user.totpPendingEnc;
  user.totpPendingEnc = undefined;
  user.totpEnabled = true;
  user.totpLastStep = step;
  await user.save();

  await audit(req, { action: "admin.totp_enabled" });

  res.json({ success: true, message: "Google Authenticator enabled." });
}

module.exports = { login, sendOtp, verify, refresh, logout, me, totpSetup, totpEnable };
