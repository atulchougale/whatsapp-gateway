const User = require("../models/User");
const ApiToken = require("../models/ApiToken");
const AppError = require("../utils/AppError");
const tokens = require("../services/apiTokenService");
const subs = require("../services/subscriptionService");

/*
 Public API authentication: "Authorization: Bearer wgk_..." or
 "X-API-Key: wgk_...". Never read from the query string (URLs end up in
 logs and browser history). The owner must be active and have a current
 plan on every request.
*/
function readToken(req) {
  const header = req.get("authorization") || "";
  if (header.startsWith("Bearer ")) return header.slice(7).trim();
  return (req.get("x-api-key") || "").trim() || null;
}

async function requireApiToken(req, res, next) {
  const raw = readToken(req);
  if (!raw) return next(AppError.unauthorized("API token required.", "API_TOKEN_REQUIRED"));

  const token = await tokens.findActive(raw);
  if (!token) return next(AppError.unauthorized("Invalid or deleted API token.", "API_TOKEN_INVALID"));

  const user = await User.findById(token.userId);
  if (!user || user.role !== "user" || user.status !== "active") {
    return next(AppError.forbidden("This account is not active.", "ACCOUNT_INACTIVE"));
  }

  const subscription = await subs.getCurrent(user._id);
  if (!subscription) {
    return next(AppError.paymentRequired("Your plan has expired. Renew it to use the API.", "PLAN_EXPIRED"));
  }

  req.apiUser = user;
  req.apiToken = token;
  req.subscription = subscription;

  // Record usage at most once a minute.
  if (!token.lastUsedAt || Date.now() - token.lastUsedAt.getTime() > 60 * 1000) {
    ApiToken.updateOne({ _id: token._id }, { lastUsedAt: new Date() }).catch(() => {});
  }

  return next();
}

module.exports = { requireApiToken };
