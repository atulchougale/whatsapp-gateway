const express = require("express");
const { z } = require("zod");
const env = require("../../config/env");
const WaSession = require("../../models/WaSession");
const Message = require("../../models/Message");
const WebhookEndpoint = require("../../models/WebhookEndpoint");
const Payment = require("../../models/Payment");
const Subscription = require("../../models/Subscription");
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
router.use(["/whatsapp", "/system-whatsapp", "/users/:id/whatsapp", "/messages", "/stats", "/webhook-endpoints"], requireAdmin);

const listQuery = z
  .object({
    status: z.enum(WaSession.STATUSES).optional(),
    userId: v.objectId.optional(),
    page: z.coerce.number().int().min(1).default(1),
    limit: z.coerce.number().int().min(1).max(100).default(20),
  })
  .strict();

router.get("/whatsapp/sessions", validate({ query: listQuery }), async (req, res) => {
  const { status, userId, page, limit } = req.validQuery;
  const filter = { owner: "user", ...(status ? { status } : {}), ...(userId ? { userId } : {}) };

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

// Message log for all users: metadata only (content is never stored after sending).
const messagesQuery = z
  .object({
    status: z.enum(Message.STATUSES).optional(),
    userId: v.objectId.optional(),
    page: z.coerce.number().int().min(1).default(1),
    limit: z.coerce.number().int().min(1).max(100).default(20),
  })
  .strict();

router.get("/messages", validate({ query: messagesQuery }), async (req, res) => {
  const { status, userId, page, limit } = req.validQuery;
  const filter = { ...(status ? { status } : {}), ...(userId ? { userId } : {}) };

  const [total, items] = await Promise.all([
    Message.countDocuments(filter),
    Message.find(filter).sort({ createdAt: -1 }).skip((page - 1) * limit).limit(limit).populate("userId", "name mobile"),
  ]);

  res.json({
    success: true,
    data: {
      items: items.map((m) => ({
        ...m.toPublic(),
        user: m.userId ? { id: m.userId._id.toString(), name: m.userId.name, mobile: m.userId.mobile } : null,
      })),
      page,
      limit,
      total,
    },
  });
});

// All users' webhooks (no secrets).
router.get("/webhook-endpoints", async (req, res) => {
  const list = await WebhookEndpoint.find({}).sort({ updatedAt: -1 }).limit(200).populate("userId", "name mobile");
  res.json({
    success: true,
    data: {
      items: list.map((e) => ({
        ...e.toPublic(),
        user: e.userId ? { id: e.userId._id.toString(), name: e.userId.name, mobile: e.userId.mobile } : null,
      })),
    },
  });
});

// Dashboard numbers.
router.get("/stats", async (req, res) => {
  const now = new Date();
  const dayStart = new Date(now.getTime() - 24 * 60 * 60 * 1000);
  const monthStart = new Date(now.getFullYear(), now.getMonth(), 1);

  const [users, activeSubs, sessions, last24h, queued, revenue] = await Promise.all([
    User.aggregate([{ $match: { role: "user" } }, { $group: { _id: "$status", n: { $sum: 1 } } }]),
    Subscription.countDocuments({ status: "active", startAt: { $lte: now }, endAt: { $gt: now } }),
    WaSession.aggregate([{ $match: { owner: "user" } }, { $group: { _id: "$status", n: { $sum: 1 } } }]),
    Message.aggregate([{ $match: { createdAt: { $gte: dayStart } } }, { $group: { _id: "$status", n: { $sum: 1 } } }]),
    Message.countDocuments({ status: "queued" }),
    Payment.aggregate([
      { $match: { status: "paid", paidAt: { $gte: monthStart } } },
      { $group: { _id: null, total: { $sum: "$amounts.total" }, count: { $sum: 1 } } },
    ]),
  ]);

  const toMap = (rows) => Object.fromEntries(rows.map((r) => [r._id, r.n]));

  res.json({
    success: true,
    data: {
      users: toMap(users),
      activeSubscriptions: activeSubs,
      whatsappSessions: toMap(sessions),
      messagesLast24h: toMap(last24h),
      queued,
      revenueThisMonth: { amount: (revenue[0]?.total || 0) / 100, payments: revenue[0]?.count || 0 },
    },
  });
});

module.exports = router;
