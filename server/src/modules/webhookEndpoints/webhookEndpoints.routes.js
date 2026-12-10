const express = require("express");
const { z } = require("zod");
const env = require("../../config/env");
const WebhookEndpoint = require("../../models/WebhookEndpoint");
const WebhookDelivery = require("../../models/WebhookDelivery");
const AppError = require("../../utils/AppError");
const validate = require("../../middlewares/validate");
const { requireUser } = require("../../middlewares/auth");
const { tokenLimiter } = require("../../middlewares/rateLimit");
const v = require("../../validators/common");
const { encrypt, randomToken } = require("../../utils/crypto");
const subs = require("../../services/subscriptionService");
const webhooks = require("../../webhooks/webhookService");
const { validateUrl, UnsafeUrlError } = require("../../webhooks/safeRequest");
const { audit } = require("../../services/auditService");

/*
 /api/webhook-endpoints: the user's webhook URLs. Needs a plan that
 includes webhooks. The signing secret is shown only on create / rotate.
*/
const router = express.Router();
router.use(requireUser);

const SIGNATURE_HELP =
  'Verify each call: compute HMAC-SHA256 of "<X-Webhook-Timestamp>.<raw body>" with your secret and compare it with X-Webhook-Signature (after "sha256="). Reject timestamps older than 5 minutes, and ignore repeated X-Webhook-Id values.';

const events = z.array(z.enum(WebhookEndpoint.EVENTS)).min(1).max(WebhookEndpoint.EVENTS.length).transform((a) => [...new Set(a)]);
const url = z.string().trim().min(10).max(500);
const createBody = z.object({ url, events }).strict();
const updateBody = z.object({ url: url.optional(), events: events.optional(), isActive: z.boolean().optional() }).strict();
const idParam = z.object({ id: v.objectId }).strict();

async function assertWebhookPlan(userId) {
  const sub = await subs.getCurrent(userId);
  if (!sub) throw AppError.paymentRequired("Your plan is not active.", "PLAN_REQUIRED");
  if (!sub.planSnapshot?.limits?.webhooksAllowed) {
    throw AppError.forbidden("Your plan does not include webhooks. Upgrade to use them.", "WEBHOOKS_NOT_ALLOWED");
  }
}

async function requireWebhookPlan(req, res, next) {
  await assertWebhookPlan(req.user._id);
  next();
}

async function checkedUrl(raw) {
  try {
    return await validateUrl(raw);
  } catch (err) {
    if (err instanceof UnsafeUrlError) throw AppError.badRequest(err.message, "WEBHOOK_URL_REJECTED");
    throw err;
  }
}

function newSecret() {
  const secret = `whsec_${randomToken(32)}`;
  return { secret, secretEnc: encrypt(secret), secretPrefix: secret.slice(0, 10) };
}

async function ownEndpoint(req) {
  const ep = await WebhookEndpoint.findOne({ _id: req.params.id, userId: req.user._id });
  if (!ep) throw AppError.notFound("Webhook not found.");
  return ep;
}

router.get("/", async (req, res) => {
  const list = await WebhookEndpoint.find({ userId: req.user._id }).sort({ createdAt: -1 });
  res.json({
    success: true,
    data: { endpoints: list.map((e) => e.toPublic()), availableEvents: WebhookEndpoint.EVENTS, signature: SIGNATURE_HELP },
  });
});

router.post("/", requireWebhookPlan, tokenLimiter, validate({ body: createBody }), async (req, res) => {
  const count = await WebhookEndpoint.countDocuments({ userId: req.user._id });
  if (count >= env.WEBHOOK_MAX_ENDPOINTS) {
    throw AppError.conflict(`You can have at most ${env.WEBHOOK_MAX_ENDPOINTS} webhooks.`, "WEBHOOK_LIMIT");
  }

  const cleanUrl = await checkedUrl(req.body.url);
  const { secret, secretEnc, secretPrefix } = newSecret();
  const ep = await WebhookEndpoint.create({ userId: req.user._id, url: cleanUrl, events: req.body.events, secretEnc, secretPrefix });
  await audit(req, { action: "webhook.create", targetType: "webhook", targetId: ep._id, meta: { events: ep.events } });

  res.set("Cache-Control", "no-store");
  res.status(201).json({
    success: true,
    data: { endpoint: ep.toPublic(), secret, note: "Copy this signing secret now. It will not be shown again." },
  });
});

router.patch("/:id", validate({ params: idParam, body: updateBody }), async (req, res) => {
  const ep = await ownEndpoint(req);

  if (req.body.url !== undefined) ep.url = await checkedUrl(req.body.url);
  if (req.body.events !== undefined) ep.events = req.body.events;
  if (req.body.isActive !== undefined) {
    if (req.body.isActive) {
      await assertWebhookPlan(req.user._id);
      ep.consecutiveFailures = 0;
      ep.disabledReason = null;
    }
    ep.isActive = req.body.isActive;
  }

  await ep.save();
  await audit(req, { action: "webhook.update", targetType: "webhook", targetId: ep._id });
  res.json({ success: true, data: { endpoint: ep.toPublic() } });
});

router.delete("/:id", validate({ params: idParam }), async (req, res) => {
  const ep = await ownEndpoint(req);
  await WebhookDelivery.deleteMany({ endpointId: ep._id, status: { $in: ["pending", "sending"] } });
  await ep.deleteOne();
  await audit(req, { action: "webhook.delete", targetType: "webhook", targetId: ep._id });
  res.json({ success: true, message: "Webhook deleted." });
});

router.post("/:id/rotate-secret", tokenLimiter, validate({ params: idParam }), async (req, res) => {
  const ep = await ownEndpoint(req);
  const { secret, secretEnc, secretPrefix } = newSecret();
  ep.secretEnc = secretEnc;
  ep.secretPrefix = secretPrefix;
  await ep.save();
  await audit(req, { action: "webhook.rotate_secret", targetType: "webhook", targetId: ep._id });

  res.set("Cache-Control", "no-store");
  res.json({ success: true, data: { endpoint: ep.toPublic(), secret, note: "Copy this signing secret now. It will not be shown again." } });
});

router.post("/:id/test", requireWebhookPlan, tokenLimiter, validate({ params: idParam }), async (req, res) => {
  const ep = await ownEndpoint(req);
  if (!ep.isActive) throw AppError.conflict("Turn the webhook on first.", "WEBHOOK_DISABLED");

  const result = await webhooks.sendTest(ep);
  res.json({ success: true, data: { delivered: result.delivered, responseStatus: result.responseStatus || null, error: result.error || null } });
});

router.get("/:id/deliveries", validate({ params: idParam }), async (req, res) => {
  const ep = await ownEndpoint(req);
  const list = await WebhookDelivery.find({ endpointId: ep._id }).sort({ createdAt: -1 }).limit(50);
  res.json({ success: true, data: { deliveries: list.map((d) => d.toPublic()) } });
});

module.exports = router;
