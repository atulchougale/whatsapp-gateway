const express = require("express");
const { z } = require("zod");
const validate = require("../../middlewares/validate");
const checkOrigin = require("../../middlewares/checkOrigin");
const { requireUser } = require("../../middlewares/auth");
const { authLimiter, otpLimiter, refreshLimiter } = require("../../middlewares/rateLimit");
const v = require("../../validators/common");
const c = require("./auth.controller");

const router = express.Router();

router.post(
  "/register",
  otpLimiter,
  validate({ body: z.object({ name: v.name, mobile: v.mobile, email: v.email, password: v.password }).strict() }),
  c.register,
);

router.post("/register/resend", otpLimiter, validate({ body: z.object({ mobile: v.mobile }).strict() }), c.resendRegisterOtp);

router.post(
  "/register/verify",
  authLimiter,
  validate({ body: z.object({ mobile: v.mobile, code: v.otpCode }).strict() }),
  c.verifyRegistration,
);

router.post("/login", authLimiter, validate({ body: z.object({ mobile: v.mobile, password: v.loginPassword }).strict() }), c.login);

router.post("/refresh", refreshLimiter, checkOrigin, c.refresh);
router.post("/logout", checkOrigin, c.logout);
router.post("/logout-all", requireUser, c.logoutAll);

router.post("/password/forgot", otpLimiter, validate({ body: z.object({ mobile: v.mobile }).strict() }), c.forgotPassword);

router.post(
  "/password/reset",
  authLimiter,
  validate({ body: z.object({ mobile: v.mobile, code: v.otpCode, newPassword: v.password }).strict() }),
  c.resetPassword,
);

module.exports = router;
