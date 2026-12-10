const crypto = require("crypto");
const jwt = require("jsonwebtoken");
const env = require("../config/env");
const RefreshToken = require("../models/RefreshToken");
const AppError = require("../utils/AppError");
const { sha256, randomToken } = require("../utils/crypto");

/*
 Access tokens: short-lived JWTs sent as "Authorization: Bearer".
 User and admin tokens are signed with DIFFERENT secrets and audiences, so
 a user token can never pass admin checks even if roles were tampered with.

 Refresh tokens: random strings in an httpOnly, SameSite=Strict cookie,
 scoped to the auth path that uses them. Stored hashed, rotated on use.
*/

const ROLE_CONFIG = {
  user: {
    secret: () => env.JWT_USER_ACCESS_SECRET,
    audience: "user",
    cookie: "wg_rt",
    cookiePath: "/api/auth",
    refreshDays: () => env.USER_REFRESH_TTL_DAYS,
  },
  admin: {
    secret: () => env.JWT_ADMIN_ACCESS_SECRET,
    audience: "admin",
    cookie: "wg_art",
    cookiePath: "/api/admin/auth",
    refreshDays: () => env.ADMIN_REFRESH_TTL_DAYS,
  },
};

const ISSUER = "whatsapp-gateway";

function signAccessToken(user) {
  const cfg = ROLE_CONFIG[user.role];

  return jwt.sign({ tv: user.tokenVersion }, cfg.secret(), {
    algorithm: "HS256",
    subject: user._id.toString(),
    audience: cfg.audience,
    issuer: ISSUER,
    expiresIn: env.ACCESS_TOKEN_TTL,
  });
}

function verifyAccessToken(token, role) {
  const cfg = ROLE_CONFIG[role];

  try {
    return jwt.verify(token, cfg.secret(), {
      algorithms: ["HS256"],
      audience: cfg.audience,
      issuer: ISSUER,
    });
  } catch {
    throw AppError.unauthorized("Session expired. Please log in again.", "TOKEN_INVALID");
  }
}

/*
 Admin login step 1 -> step 2 hand-off. Proves the password was correct;
 valid for 5 minutes and only for the MFA endpoint.
*/
function signChallengeToken(user) {
  return jwt.sign({ purpose: "admin_mfa", tv: user.tokenVersion }, env.JWT_CHALLENGE_SECRET, {
    algorithm: "HS256",
    subject: user._id.toString(),
    audience: "admin_mfa",
    issuer: ISSUER,
    expiresIn: "5m",
    jwtid: crypto.randomUUID(),
  });
}

function verifyChallengeToken(token) {
  try {
    const payload = jwt.verify(token, env.JWT_CHALLENGE_SECRET, {
      algorithms: ["HS256"],
      audience: "admin_mfa",
      issuer: ISSUER,
    });

    if (payload.purpose !== "admin_mfa") {
      throw new Error("wrong purpose");
    }

    return payload;
  } catch {
    throw AppError.unauthorized("Login step expired. Please start again.", "CHALLENGE_INVALID");
  }
}

// A rotated refresh token may be presented again for this long (parallel tabs).
const REUSE_GRACE_MS = 15 * 1000;

async function issueRefreshToken(user, req, family = crypto.randomUUID()) {
  const cfg = ROLE_CONFIG[user.role];
  const raw = randomToken(48);

  await RefreshToken.create({
    userId: user._id,
    role: user.role,
    tokenHash: sha256(raw),
    family,
    expiresAt: new Date(Date.now() + cfg.refreshDays() * 24 * 60 * 60 * 1000),
    ip: req.ip,
    userAgent: req.get("user-agent")?.slice(0, 300),
  });

  return raw;
}

/*
 Exchanges a refresh token for a new one (rotation). Returns the stored
 record of the OLD token so the caller can load the user.
 Reuse of an already-rotated token revokes the whole family.
*/
async function rotateRefreshToken(raw, role, req) {
  if (!raw) {
    throw AppError.unauthorized("Session expired. Please log in again.", "REFRESH_MISSING");
  }

  const record = await RefreshToken.findOne({ tokenHash: sha256(raw), role });

  if (!record || record.revokedAt || record.expiresAt < new Date()) {
    throw AppError.unauthorized("Session expired. Please log in again.", "REFRESH_INVALID");
  }

  if (record.usedAt) {
    // Two tabs (or a quick reload) can send the same cookie at once. A
    // repeat within a few seconds is that race, not theft: allow it.
    if (Date.now() - record.usedAt.getTime() <= REUSE_GRACE_MS) {
      return record;
    }
    // Later replay of a rotated token: assume theft, kill every session of this login.
    await RefreshToken.updateMany({ family: record.family }, { revokedAt: new Date() });
    throw AppError.unauthorized("Session expired. Please log in again.", "REFRESH_REUSED");
  }

  // Atomic: of two simultaneous first uses, exactly one sets usedAt here;
  // the other sees it set and takes the grace path above on retry.
  const claimed = await RefreshToken.findOneAndUpdate(
    { _id: record._id, usedAt: null },
    { $set: { usedAt: new Date() } },
    { returnDocument: "after" },
  );
  if (!claimed) return rotateRefreshToken(raw, role, req);

  return claimed;
}

async function revokeRefreshToken(raw) {
  if (!raw) {
    return;
  }

  await RefreshToken.updateOne({ tokenHash: sha256(raw) }, { revokedAt: new Date() });
}

async function revokeAllForUser(userId) {
  await RefreshToken.updateMany({ userId, revokedAt: null }, { revokedAt: new Date() });
}

function setRefreshCookie(res, role, raw) {
  const cfg = ROLE_CONFIG[role];

  res.cookie(cfg.cookie, raw, {
    httpOnly: true,
    secure: env.isProd,
    sameSite: "strict",
    path: cfg.cookiePath,
    maxAge: cfg.refreshDays() * 24 * 60 * 60 * 1000,
  });
}

function clearRefreshCookie(res, role) {
  const cfg = ROLE_CONFIG[role];

  res.clearCookie(cfg.cookie, {
    httpOnly: true,
    secure: env.isProd,
    sameSite: "strict",
    path: cfg.cookiePath,
  });
}

function readRefreshCookie(req, role) {
  return req.cookies?.[ROLE_CONFIG[role].cookie] || null;
}

/*
 Completes a login: new refresh token (cookie) + access token (body).
*/
async function startSession(res, req, user, family) {
  const refresh = await issueRefreshToken(user, req, family);
  setRefreshCookie(res, user.role, refresh);

  return { accessToken: signAccessToken(user), tokenType: "Bearer", expiresIn: env.ACCESS_TOKEN_TTL };
}

module.exports = {
  signAccessToken,
  verifyAccessToken,
  signChallengeToken,
  verifyChallengeToken,
  rotateRefreshToken,
  revokeRefreshToken,
  revokeAllForUser,
  readRefreshCookie,
  clearRefreshCookie,
  startSession,
};
