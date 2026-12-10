const express = require("express");
const { z } = require("zod");
const validate = require("../../middlewares/validate");
const checkOrigin = require("../../middlewares/checkOrigin");
const { requireAdmin } = require("../../middlewares/auth");
const { authLimiter, otpLimiter, refreshLimiter } = require("../../middlewares/rateLimit");
const v = require("../../validators/common");
const c = require("./adminAuth.controller");

const router = express.Router();

const challengeToken = z.string().min(20).max(2000);

router.post("/login", authLimiter, validate({ body: z.object({ mobile: v.mobile, password: v.loginPassword }).strict() }), c.login);

router.post("/otp/send", otpLimiter, validate({ body: z.object({ challengeToken }).strict() }), c.sendOtp);

router.post(
  "/verify",
  authLimiter,
  validate({ body: z.object({ challengeToken, method: z.enum(["otp", "totp"]), code: v.otpCode }).strict() }),
  c.verify,
);

router.post("/refresh", refreshLimiter, checkOrigin, c.refresh);
router.post("/logout", checkOrigin, c.logout);

router.get("/me", requireAdmin, c.me);
router.post("/totp/setup", requireAdmin, c.totpSetup);
router.post("/totp/enable", requireAdmin, authLimiter, validate({ body: z.object({ code: v.otpCode }).strict() }), c.totpEnable);

module.exports = router;
