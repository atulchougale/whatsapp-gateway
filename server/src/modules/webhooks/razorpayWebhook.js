const express = require("express");
const Payment = require("../../models/Payment");
const logger = require("../../config/logger");
const razorpay = require("../../services/razorpayService");
const subs = require("../../services/subscriptionService");
const { audit } = require("../../services/auditService");

/*
 POST /api/webhooks/razorpay
 Mounted BEFORE express.json(): the signature is computed over the exact
 raw bytes. Activates the plan even if the user closed the browser before
 the checkout callback. Idempotent via the event id and the payment status.
*/
const router = express.Router();

router.post("/razorpay", express.raw({ type: "application/json", limit: "200kb" }), async (req, res) => {
  const raw = Buffer.isBuffer(req.body) ? req.body.toString("utf8") : "";
  const signature = req.get("x-razorpay-signature");

  if (!razorpay.verifyWebhookSignature(raw, signature)) {
    await audit(req, { action: "webhook.razorpay_bad_signature", actorRole: "anonymous" });
    return res.status(400).json({ success: false, message: "Invalid signature." });
  }

  let event;
  try {
    event = JSON.parse(raw);
  } catch {
    return res.status(400).json({ success: false, message: "Invalid body." });
  }

  const eventId = req.get("x-razorpay-event-id") || null;
  const entity = event?.payload?.payment?.entity;
  const orderId = entity?.order_id || event?.payload?.order?.entity?.id;

  if (!orderId) {
    return res.json({ success: true, ignored: true });
  }

  const payment = await Payment.findOne({ razorpayOrderId: orderId });

  if (!payment) {
    logger.warn({ orderId, event: event.event }, "Razorpay webhook for unknown order");
    return res.json({ success: true, ignored: true });
  }

  if (eventId && payment.processedEventIds.includes(eventId)) {
    return res.json({ success: true, duplicate: true });
  }

  if (event.event === "payment.captured" || event.event === "order.paid") {
    // Never trust a different amount than the one we created the order for.
    if (entity && Number(entity.amount) !== payment.amounts.total) {
      logger.error({ orderId, got: entity.amount, expected: payment.amounts.total }, "Webhook amount mismatch");
      await audit(req, { action: "webhook.razorpay_amount_mismatch", actorRole: "system", targetType: "payment", targetId: payment._id });
      return res.json({ success: true, ignored: true });
    }

    await subs.activatePayment({ _id: payment._id }, { razorpayPaymentId: entity?.id, eventId });
    await audit(req, { action: "payment.webhook_paid", actorRole: "system", targetType: "payment", targetId: payment._id });
  } else if (event.event === "payment.failed" && payment.status === "created") {
    payment.status = "failed";
    payment.failureReason = String(entity?.error_description || "Payment failed").slice(0, 200);
    if (eventId) payment.processedEventIds.push(eventId);
    await payment.save();
  }

  return res.json({ success: true });
});

module.exports = router;
