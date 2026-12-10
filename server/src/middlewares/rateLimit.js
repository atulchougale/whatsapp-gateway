const { rateLimit } = require("express-rate-limit");
const env = require("../config/env");
const AppError = require("../utils/AppError");

/*
 Per-IP limits. In-memory store for now (single instance); move to a
 shared store when running more than one instance.
*/
function limiter(windowMs, limit, message, keyGenerator) {
  return rateLimit({
    windowMs,
    ...(keyGenerator ? { keyGenerator } : {}),
    limit: env.isTest ? 1000 : limit,
    standardHeaders: "draft-7",
    legacyHeaders: false,
    handler: (req, res, next) => next(AppError.tooMany(message)),
  });
}

module.exports = {
  // Whole API: generous ceiling against floods.
  apiLimiter: limiter(60 * 1000, 300),
  // Login / admin login / password and OTP checks.
  authLimiter: limiter(15 * 60 * 1000, 20, "Too many login attempts. Please try again in 15 minutes."),
  // Session refresh runs on every page load (user and admin), so it gets
  // its own, higher limit; the refresh token itself is 384 random bits.
  refreshLimiter: limiter(15 * 60 * 1000, 300, "Too many requests. Please try again shortly."),
  // Anything that sends an OTP (register, resend, forgot password).
  otpLimiter: limiter(60 * 60 * 1000, 10, "Too many OTP requests. Please try again later."),
  // Creating payment orders / applying coupons.
  checkoutLimiter: limiter(60 * 60 * 1000, 30, "Too many checkout attempts. Please try again later."),
  // Starting a WhatsApp QR pairing, per logged-in user: repeated QR
  // logins are a ban signal, so keep them rare.
  pairingLimiter: limiter(60 * 60 * 1000, 6, "Too many QR attempts. Please try again in an hour.", (req) => `u:${req.user._id}`),
  // Creating API tokens, per logged-in user.
  tokenLimiter: limiter(60 * 60 * 1000, 20, "Too many token changes. Please try again later.", (req) => `u:${req.user._id}`),
};
