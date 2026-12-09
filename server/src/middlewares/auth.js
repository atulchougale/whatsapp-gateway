const User = require("../models/User");
const AppError = require("../utils/AppError");
const { verifyAccessToken } = require("../services/tokenService");

function readBearer(req) {
  const header = req.get("authorization") || "";

  return header.startsWith("Bearer ") ? header.slice(7).trim() : null;
}

/*
 requireAuth("user") / requireAuth("admin")
 Verifies the access token with the role's own secret, then re-checks the
 user in the database on every request: blocked users, demoted admins and
 tokens issued before a password change are rejected immediately.
*/
function requireAuth(role) {
  return async (req, res, next) => {
    const token = readBearer(req);

    if (!token) {
      return next(AppError.unauthorized());
    }

    const payload = verifyAccessToken(token, role);
    const user = await User.findById(payload.sub);

    if (!user || user.role !== role || user.tokenVersion !== payload.tv) {
      return next(AppError.unauthorized("Session expired. Please log in again.", "TOKEN_INVALID"));
    }

    if (user.status !== "active") {
      return next(AppError.forbidden("Your account is not active. Please contact support.", "ACCOUNT_INACTIVE"));
    }

    req.user = user;
    req.auth = { userId: user._id, role };

    return next();
  };
}

module.exports = {
  requireUser: requireAuth("user"),
  requireAdmin: requireAuth("admin"),
};
