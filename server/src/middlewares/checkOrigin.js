const env = require("../config/env");
const AppError = require("../utils/AppError");

/*
 Extra CSRF guard for endpoints authenticated by cookie (refresh, logout).
 The cookie is already SameSite=Strict; this also rejects requests whose
 Origin header names a site that is not ours. Requests without Origin
 (same-origin GETs, server-to-server, tests) are allowed.
*/
function checkOrigin(req, res, next) {
  const origin = req.get("origin");

  if (!origin) {
    return next();
  }

  const self = `${req.protocol}://${req.get("host")}`;

  if (origin === self || env.clientOrigins.includes(origin)) {
    return next();
  }

  return next(AppError.forbidden("Request origin not allowed.", "BAD_ORIGIN"));
}

module.exports = checkOrigin;
