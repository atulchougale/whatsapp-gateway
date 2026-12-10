const express = require("express");
const { z } = require("zod");
const env = require("../../config/env");
const WaSession = require("../../models/WaSession");
const User = require("../../models/User");
const AppError = require("../../utils/AppError");
const validate = require("../../middlewares/validate");
const { requireAdmin } = require("../../middlewares/auth");
const v = require("../../validators/common");
const wa = require("../../whatsapp/sessionManager");
const { audit } = require("../../services/auditService");

/*
 Admin: users' WhatsApp connections and the system number (used to send
 OTPs and reminders).
*/
const router = express.Router();
router.use(["/whatsapp", "/system-whatsapp", "/users/:id/whatsapp"], requireAdmin);

const listQuery = z
  .object({
    status: z.enum(WaSession.STATUSES).optional(),
    page: z.coerce.number().int().min(1).default(1),
    limit: z.coerce.number().int().min(1).max(100).default(20),
  })
  .strict();

router.get("/whatsapp/sessions", validate({ query: listQuery }), async (req, res) => {
  const { status, page, limit } = req.validQuery;
  const filter = { owner: "user", ...(status ? { status } : {}) };

  const [total, docs] = await Promise.all([
    WaSession.countDocuments(filter),
    WaSession.find(filter).sort({ updatedAt: -1 }).skip((page - 1) * limit).limit(limit).populate("userId", "name mobile status"),
  ]);

  res.json({
    success: true,
    data: {
      items: docs.map((d) => ({
        id: d._id.toString(),
        user: d.userId ? { id: d.userId._id.toString(), name: d.userId.name, mobile: d.userId.mobile, status: d.userId.status } : null,
        status: d.status,
        live: wa.isConnected(d),
        phone: d.phone,
        pairedAt: d.pairedAt || null,
        connectedAt: d.connectedAt || null,
        lastError: d.lastError,
        mismatchCount: d.mismatchCount,
        pairingLockedUntil: d.pairingLockedUntil || null,
      })),
      page,
      limit,
      total,
    },
  });
});

const idParam = validate({ params: z.object({ id: v.objectId }).strict() });

router.post("/users/:id/whatsapp/disconnect", idParam, async (req, res) => {
  const user = await User.findOne({ _id: req.params.id, role: "user" });
  if (!user) throw AppError.notFound("User not found.");

  const doc = await wa.getDoc("user", user._id);
  if (!doc) throw AppError.notFound("This user has no WhatsApp connection.");

  await wa.disconnect(doc, { logout: true, reason: "Disconnected by the administrator." });
  await audit(req, { action: "admin.whatsapp_disconnect", targetType: "user", targetId: user._id });

  res.json({ success: true, message: "WhatsApp disconnected." });
});

router.post("/users/:id/whatsapp/unlock", idParam, async (req, res) => {
  const r = await WaSession.updateOne(
    { owner: "user", userId: req.params.id },
    { $set: { pairingLockedUntil: null, mismatchCount: 0, mismatchWindowStart: null } },
  );
  if (!r.matchedCount) throw AppError.notFound("This user has no WhatsApp connection.");

  await audit(req, { action: "admin.whatsapp_unlock", targetType: "user", targetId: req.params.id });
  res.json({ success: true, message: "QR login unlocked." });
});

router.get("/system-whatsapp", async (req, res) => {
  res.set("Cache-Control", "no-store");
  res.json({ success: true, data: { session: await wa.view(await wa.getDoc("system")) } });
});

router.post("/system-whatsapp/pair", async (req, res) => {
  const doc = await wa.startPairing("system");
  await audit(req, { action: "admin.system_whatsapp_pair", targetType: "wa_session", targetId: doc._id });

  res.set("Cache-Control", "no-store");
  res.status(201).json({ success: true, data: { session: await wa.view(doc) } });
});

// Sends a short test message to the admin's own mobile.
router.post("/system-whatsapp/test", async (req, res) => {
  try {
    await wa.sendSystemText(req.user.mobile, `Test message from ${env.APP_NAME}: the system WhatsApp number is working.`);
  } catch (err) {
    throw AppError.conflict(err.message, "SYSTEM_WHATSAPP_FAILED");
  }

  await audit(req, { action: "admin.system_whatsapp_test", targetType: "user", targetId: req.user._id });
  res.json({ success: true, message: "Test message sent to your mobile." });
});

router.post("/system-whatsapp/reconnect", async (req, res) => {
  const doc = await wa.getDoc("system");
  if (!doc) throw AppError.notFound("The system number is not set up.");

  await wa.reconnect(doc);
  res.json({ success: true, data: { session: await wa.view(await wa.getDoc("system")) } });
});

router.delete("/system-whatsapp", async (req, res) => {
  const doc = await wa.getDoc("system");
  if (!doc) throw AppError.notFound("The system number is not set up.");

  await wa.disconnect(doc, { logout: true });
  await audit(req, { action: "admin.system_whatsapp_disconnect", targetType: "wa_session", targetId: doc._id });

  res.json({ success: true, message: "System number disconnected." });
});

module.exports = router;
