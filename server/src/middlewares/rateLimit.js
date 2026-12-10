const { rateLimit } = require("express-rate-limit");
const env = require("../config/env");
const AppError = require("../utils/AppError");

/*
 Per-IP limits. In-memory store for now (single instance); move to a
 shared store when running more than one instance.
*/
function limiter(windowMs, limit, message) {
  return rateLimit({
    windowMs,
    limit: env.isTest ? 1000 : limit,
    standardHeaders: "draft-7",
    legacyHeaders: false,
    handler: (req, res, next) => next(AppError.tooMany(message)),
  });
}

module.exports = {
  // Whole API: generous ceiling against floods.
  apiLimiter: limiter(60 * 1000, 300),
  // Login / admin login / refresh.
  authLimiter: limiter(15 * 60 * 1000, 20, "Too many login attempts. Please try again in 15 minutes."),
  // Anything that sends an OTP (register, resend, forgot password).
  otpLimiter: limiter(60 * 60 * 1000, 10, "Too many OTP requests. Please try again later."),
  // Creating payment orders / applying coupons.
  checkoutLimiter: limiter(60 * 60 * 1000, 30, "Too many checkout attempts. Please try again later."),
};
