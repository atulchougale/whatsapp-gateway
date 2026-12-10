const express = require("express");
const { z } = require("zod");
const AppError = require("../../utils/AppError");
const validate = require("../../middlewares/validate");
const { requireUser } = require("../../middlewares/auth");
const { pairingLimiter, tokenLimiter } = require("../../middlewares/rateLimit");
const v = require("../../validators/common");
const subs = require("../../services/subscriptionService");
const tokens = require("../../services/apiTokenService");
const wa = require("../../whatsapp/sessionManager");
const { audit } = require("../../services/auditService");

/*
 /api/whatsapp: the logged-in user's WhatsApp connection and API tokens.
 QR login and new tokens need a current plan; only the registered mobile
 can be linked, and a token can be created only while it is connected.
*/
const router = express.Router();
router.use(requireUser);

const TOKEN_NOTE = "A token is shown only once, when it is created. If you lose it, delete it and create a new one.";

async function requirePlan(req, res, next) {
  const sub = await subs.getCurrent(req.user._id);
  if (!sub) {
    return next(AppError.paymentRequired("Your plan is not active. Buy or renew a plan to use WhatsApp.", "PLAN_REQUIRED"));
  }
  req.subscription = sub;
  return next();
}

router.get("/session", async (req, res) => {
  let doc = await wa.getDoc("user", req.user._id);
  const sub = await subs.getCurrent(req.user._id);

  // Plan renewed while paused: reconnect now instead of waiting for the hourly job.
  if (doc?.status === "paused" && sub) {
    await wa.reconnect(doc).catch(() => {});
    doc = await wa.getDoc("user", req.user._id);
  }

  res.set("Cache-Control", "no-store");
  res.json({
    success: true,
    data: { session: await wa.view(doc), registeredMobile: req.user.mobile, planActive: !!sub },
  });
});

router.post("/session/pair", requirePlan, pairingLimiter, async (req, res) => {
  if (!req.user.mobileVerified) {
    throw AppError.forbidden("Verify your mobile number first.", "MOBILE_NOT_VERIFIED");
  }

  const doc = await wa.startPairing("user", req.user);
  await audit(req, { action: "whatsapp.pair_start", targetType: "wa_session", targetId: doc._id });

  res.set("Cache-Control", "no-store");
  res.status(201).json({ success: true, data: { session: await wa.view(doc) } });
});

router.post("/session/reconnect", requirePlan, async (req, res) => {
  const doc = await wa.getDoc("user", req.user._id);
  if (!doc) throw AppError.notFound("No WhatsApp connection yet.");

  await wa.reconnect(doc);
  res.json({ success: true, data: { session: await wa.view(await wa.getDoc("user", req.user._id)) } });
});

router.delete("/session", async (req, res) => {
  const doc = await wa.getDoc("user", req.user._id);
  if (!doc) throw AppError.notFound("No WhatsApp connection yet.");

  await wa.disconnect(doc, { logout: true });
  await audit(req, { action: "whatsapp.disconnect", targetType: "wa_session", targetId: doc._id });

  res.json({ success: true, message: "WhatsApp disconnected." });
});

router.get("/tokens", async (req, res) => {
  const list = await tokens.listActive(req.user._id);
  res.json({ success: true, data: { tokens: list.map((t) => t.toPublic()), note: TOKEN_NOTE } });
});

const createTokenBody = z.object({ name: z.string().trim().min(1).max(60) }).strict();

router.post("/tokens", requirePlan, tokenLimiter, validate({ body: createTokenBody }), async (req, res) => {
  const doc = await wa.getDoc("user", req.user._id);

  if (!doc || doc.status !== "connected" || !wa.isConnected(doc)) {
    throw AppError.conflict("Connect your registered WhatsApp number first, then create a token.", "WHATSAPP_NOT_CONNECTED");
  }

  const { token, doc: record } = await tokens.create(req.user._id, req.body.name);
  await audit(req, { action: "api_token.create", targetType: "api_token", targetId: record._id, meta: { prefix: record.prefix } });

  res.set("Cache-Control", "no-store");
  res.status(201).json({
    success: true,
    data: {
      token,
      apiToken: record.toPublic(),
      note: "Copy this token now. For your security it will not be shown again.",
    },
  });
});

router.delete("/tokens/:id", tokenLimiter, validate({ params: z.object({ id: v.objectId }).strict() }), async (req, res) => {
  const revoked = await tokens.revoke(req.user._id, req.params.id);
  if (!revoked) throw AppError.notFound("Token not found.");

  await audit(req, { action: "api_token.delete", targetType: "api_token", targetId: revoked._id, meta: { prefix: revoked.prefix } });
  res.json({ success: true, message: "Token deleted. Requests using it are rejected from now on." });
});

module.exports = router;
