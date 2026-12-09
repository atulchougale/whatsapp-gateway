const express = require("express");
const { z } = require("zod");
const User = require("../../models/User");
const AppError = require("../../utils/AppError");
const validate = require("../../middlewares/validate");
const { requireUser } = require("../../middlewares/auth");
const { authLimiter } = require("../../middlewares/rateLimit");
const v = require("../../validators/common");
const { hashPassword, verifyPassword } = require("../../services/passwordService");
const tokens = require("../../services/tokenService");
const { audit } = require("../../services/auditService");

const router = express.Router();

router.use(requireUser);

// GET /api/me
router.get("/", (req, res) => {
  res.json({ success: true, data: { user: req.user.toPublic() } });
});

// PATCH /api/me — name and email only; mobile changes go through support.
router.patch(
  "/",
  validate({
    body: z
      .object({ name: v.name.optional(), email: v.email.optional() })
      .strict()
      .refine((b) => b.name || b.email, "Nothing to update."),
  }),
  async (req, res) => {
    Object.assign(req.user, req.body);
    await req.user.save();
    await audit(req, { action: "user.profile_update", meta: { fields: Object.keys(req.body) } });

    res.json({ success: true, data: { user: req.user.toPublic() } });
  },
);

// POST /api/me/password — needs the current password; logs out other devices.
router.post(
  "/password",
  authLimiter,
  validate({ body: z.object({ currentPassword: v.loginPassword, newPassword: v.password }).strict() }),
  async (req, res) => {
    const user = await User.findById(req.user._id).select("+passwordHash");

    if (!(await verifyPassword(req.body.currentPassword, user.passwordHash))) {
      throw AppError.badRequest("Current password is incorrect.", "WRONG_PASSWORD");
    }

    user.passwordHash = await hashPassword(req.body.newPassword);
    user.tokenVersion += 1;
    await user.save();
    await tokens.revokeAllForUser(user._id);
    await audit(req, { action: "user.password_change" });

    // Keep this device signed in with a fresh session.
    const session = await tokens.startSession(res, req, user);

    res.json({ success: true, message: "Password changed. Other devices were logged out.", data: session });
  },
);

module.exports = router;
