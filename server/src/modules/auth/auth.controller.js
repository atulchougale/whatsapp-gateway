const User = require("../../models/User");
const AppError = require("../../utils/AppError");
const logger = require("../../config/logger");
const { maskMobile } = require("../../utils/phone");
const { hashPassword, verifyPassword } = require("../../services/passwordService");
const { issueOtp, verifyOtp } = require("../../services/otpService");
const tokens = require("../../services/tokenService");
const { audit } = require("../../services/auditService");

const GENERIC_LOGIN_ERROR = "Invalid mobile number or password.";

/*
 POST /api/auth/register
 Creates a pending account and sends a mobile OTP. Re-registering a number
 that was never verified updates it and sends a new code.
*/
async function register(req, res) {
  const { name, mobile, email, password } = req.body;

  let user = await User.findOne({ mobile });

  if (user && (user.mobileVerified || user.role !== "user")) {
    throw AppError.conflict("This mobile number is already registered. Please log in.", "MOBILE_TAKEN");
  }

  const passwordHash = await hashPassword(password);

  if (user) {
    user.name = name;
    user.email = email;
    user.passwordHash = passwordHash;
    await user.save();
  } else {
    user = await User.create({ name, mobile, email, passwordHash, role: "user", status: "pending" });
  }

  const otp = await issueOtp({ purpose: "register", mobile, email });

  await audit(req, { action: "user.register", actorId: user._id, actorRole: "user", targetType: "user", targetId: user._id });

  res.status(201).json({
    success: true,
    message: "Verification code sent.",
    data: { mobile, channel: otp.channel, expiresInSeconds: otp.expiresInSeconds },
  });
}

// POST /api/auth/register/resend
async function resendRegisterOtp(req, res) {
  const { mobile } = req.body;
  const user = await User.findOne({ mobile, role: "user", mobileVerified: false });

  if (!user) {
    throw AppError.badRequest("No pending registration for this number.", "NO_PENDING_REGISTRATION");
  }

  const otp = await issueOtp({ purpose: "register", mobile, email: user.email });

  res.json({ success: true, message: "Verification code sent.", data: { channel: otp.channel, expiresInSeconds: otp.expiresInSeconds } });
}

// POST /api/auth/register/verify -> activates the account and logs in.
async function verifyRegistration(req, res) {
  const { mobile, code } = req.body;
  const user = await User.findOne({ mobile, role: "user", mobileVerified: false });

  if (!user) {
    throw AppError.badRequest("No pending registration for this number.", "NO_PENDING_REGISTRATION");
  }

  await verifyOtp({ purpose: "register", mobile, code });

  user.mobileVerified = true;
  user.status = "active";
  await user.registerSuccessfulLogin(req.ip);

  await audit(req, { action: "user.verify_mobile", actorId: user._id, actorRole: "user", targetType: "user", targetId: user._id });

  const session = await tokens.startSession(res, req, user);

  res.json({ success: true, message: "Mobile verified.", data: { user: user.toPublic(), ...session } });
}

/*
 POST /api/auth/login
 Same error for "no such user", "wrong password" and "this is an admin
 account": admins log in only through the admin endpoint.
*/
async function login(req, res) {
  const { mobile, password } = req.body;
  const user = await User.findOne({ mobile, role: "user" }).select("+passwordHash");

  if (user?.isLocked()) {
    const minutes = Math.ceil((user.lockUntil - Date.now()) / 60000);
    throw AppError.tooMany(`Account temporarily locked. Try again in ${minutes} minute(s).`, "ACCOUNT_LOCKED");
  }

  const ok = await verifyPassword(password, user?.passwordHash);

  if (!user || !ok) {
    if (user) {
      await user.registerFailedLogin();
    }

    await audit(req, { action: "user.login_failed", actorId: user?._id, actorRole: "anonymous", meta: { mobile: maskMobile(mobile) } });
    throw AppError.unauthorized(GENERIC_LOGIN_ERROR, "INVALID_CREDENTIALS");
  }

  if (!user.mobileVerified) {
    throw AppError.forbidden("Please verify your mobile number to continue.", "MOBILE_NOT_VERIFIED");
  }

  if (user.status === "blocked") {
    throw AppError.forbidden("Your account has been blocked. Please contact support.", "ACCOUNT_BLOCKED");
  }

  await user.registerSuccessfulLogin(req.ip);
  await audit(req, { action: "user.login", actorId: user._id, actorRole: "user" });

  const session = await tokens.startSession(res, req, user);

  res.json({ success: true, data: { user: user.toPublic(), ...session } });
}

// POST /api/auth/refresh (cookie)
async function refresh(req, res) {
  const raw = tokens.readRefreshCookie(req, "user");

  try {
    const record = await tokens.rotateRefreshToken(raw, "user", req);
    const user = await User.findById(record.userId);

    if (!user || user.role !== "user" || user.status !== "active") {
      throw AppError.unauthorized("Session expired. Please log in again.", "REFRESH_INVALID");
    }

    const session = await tokens.startSession(res, req, user, record.family);

    res.json({ success: true, data: { user: user.toPublic(), ...session } });
  } catch (err) {
    tokens.clearRefreshCookie(res, "user");
    throw err;
  }
}

// POST /api/auth/logout (cookie)
async function logout(req, res) {
  await tokens.revokeRefreshToken(tokens.readRefreshCookie(req, "user"));
  tokens.clearRefreshCookie(res, "user");

  res.json({ success: true, message: "Logged out." });
}

// POST /api/auth/logout-all (access token) -> ends every session on every device.
async function logoutAll(req, res) {
  req.user.tokenVersion += 1;
  await req.user.save();
  await tokens.revokeAllForUser(req.user._id);
  tokens.clearRefreshCookie(res, "user");

  await audit(req, { action: "user.logout_all" });

  res.json({ success: true, message: "Logged out from all devices." });
}

/*
 POST /api/auth/password/forgot
 Always answers the same way, whether or not the number is registered.
*/
async function forgotPassword(req, res) {
  const { mobile } = req.body;
  const user = await User.findOne({ mobile, role: "user", status: "active" });

  if (user) {
    try {
      await issueOtp({ purpose: "forgot_password", mobile, email: user.email });
    } catch (err) {
      // Cooldown / hourly-limit errors would reveal that the number exists.
      if (!(err instanceof AppError) || err.statusCode >= 500) {
        throw err;
      }
      logger.info({ to: maskMobile(mobile), code: err.code }, "Forgot-password OTP not sent");
    }
  }

  res.json({ success: true, message: "If this number is registered, a reset code has been sent." });
}

// POST /api/auth/password/reset
async function resetPassword(req, res) {
  const { mobile, code, newPassword } = req.body;
  const user = await User.findOne({ mobile, role: "user", status: "active" });

  if (!user) {
    throw AppError.badRequest("The code has expired. Please request a new one.", "OTP_EXPIRED");
  }

  await verifyOtp({ purpose: "forgot_password", mobile, code });

  user.passwordHash = await hashPassword(newPassword);
  user.tokenVersion += 1;
  user.failedLogins = 0;
  user.lockUntil = null;
  await user.save();
  await tokens.revokeAllForUser(user._id);

  await audit(req, { action: "user.password_reset", actorId: user._id, actorRole: "user" });

  res.json({ success: true, message: "Password updated. Please log in." });
}

module.exports = {
  register,
  resendRegisterOtp,
  verifyRegistration,
  login,
  refresh,
  logout,
  logoutAll,
  forgotPassword,
  resetPassword,
};
