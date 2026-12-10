const express = require("express");
const { z } = require("zod");
const Plan = require("../../models/Plan");
const Payment = require("../../models/Payment");
const Subscription = require("../../models/Subscription");
const Setting = require("../../models/Setting");
const AppError = require("../../utils/AppError");
const validate = require("../../middlewares/validate");
const { requireUser } = require("../../middlewares/auth");
const { checkoutLimiter } = require("../../middlewares/rateLimit");
const v = require("../../validators/common");
const pricing = require("../../services/pricingService");
const razorpay = require("../../services/razorpayService");
const subs = require("../../services/subscriptionService");
const { streamReceipt } = require("../../services/receiptService");
const { audit } = require("../../services/auditService");

const router = express.Router();

// Only these prefixes: the router is mounted at /api and must not turn
// unknown /api paths into 401s.
router.use(["/subscription", "/checkout", "/payments"], requireUser);

const couponCode = z.string().trim().max(30).optional();

async function loadActivePlan(planId, settings) {
  const plan = await Plan.findOne({ _id: planId, isActive: true });
  if (!plan) throw AppError.notFound("This plan is not available.", "PLAN_NOT_FOUND");
  if (settings.demoMode && !plan.isTrial) {
    throw AppError.forbidden("Paid plans are not available in the demo. Use the free plan.", "DEMO_MODE");
  }
  return plan;
}

/*
 GET /api/subscription — current plan, upcoming (renewals) and history.
*/
router.get("/subscription", async (req, res) => {
  const now = new Date();
  const [all, settings] = await Promise.all([
    Subscription.find({ userId: req.user._id }).sort({ startAt: -1 }).limit(50),
    Setting.get(),
  ]);
  const current = all.find((s) => s.status === "active" && s.startAt <= now && s.endAt > now) || null;
  const open = all.some((s) => s.status === "active" && s.endAt > now);

  res.json({
    success: true,
    data: {
      current: current ? current.toPublic(now) : null,
      upcoming: all.filter((s) => s.status === "active" && s.startAt > now).map((s) => s.toPublic(now)),
      history: all.map((s) => s.toPublic(now)),
      demoMode: settings.demoMode,
      // Demo: free plan can be (re)started whenever no plan is active or scheduled.
      trialAvailable: settings.demoMode ? !open : !req.user.trialUsed && all.length === 0,
      trialRenewal: settings.demoMode && all.some((s) => s.source === "trial"),
    },
  });
});

/*
 POST /api/checkout/quote {planId, couponCode?} — price breakdown only.
*/
router.post(
  "/checkout/quote",
  checkoutLimiter,
  validate({ body: z.object({ planId: v.objectId, couponCode }).strict() }),
  async (req, res) => {
    const plan = await loadActivePlan(req.body.planId, await Setting.get());
    const q = await pricing.quote({ plan, couponCode: req.body.couponCode, userId: req.user._id });

    res.json({
      success: true,
      data: {
        plan: plan.toPublic(),
        couponApplied: q.coupon?.code || null,
        amounts: pricing.toRupees(q.amounts),
        amountsPaise: q.amounts,
        gstEnabled: q.gstEnabled,
      },
    });
  },
);

/*
 POST /api/checkout/order {planId, couponCode?}
   trial plan        -> starts the trial now
   total = 0 (coupon) -> activates without Razorpay
   otherwise         -> creates a Razorpay order for Checkout
*/
router.post(
  "/checkout/order",
  checkoutLimiter,
  validate({ body: z.object({ planId: v.objectId, couponCode }).strict() }),
  async (req, res) => {
    const settings = await Setting.get();
    const plan = await loadActivePlan(req.body.planId, settings);

    if (plan.isTrial) {
      const sub = await subs.startTrial(req.user, plan, settings);
      await audit(req, { action: "subscription.trial_started", targetType: "subscription", targetId: sub._id });
      return res.status(201).json({ success: true, data: { type: "trial", subscription: sub.toPublic() } });
    }

    const q = await pricing.quote({ plan, couponCode: req.body.couponCode, userId: req.user._id });

    const base = {
      userId: req.user._id,
      planId: plan._id,
      planSnapshot: subs.planSnapshot(plan),
      couponId: q.coupon?._id || null,
      couponCode: q.coupon?.code || null,
      amounts: q.amounts,
    };

    if (q.amounts.total === 0) {
      const payment = await Payment.create({ ...base, provider: "free" });
      const paid = await subs.activatePayment({ _id: payment._id });
      await audit(req, { action: "payment.free_activation", targetType: "payment", targetId: paid._id });
      return res.status(201).json({ success: true, data: { type: "free", payment: paid.toPublic() } });
    }

    const payment = await Payment.create({ ...base, provider: "razorpay" });

    let order;
    try {
      order = await razorpay.createOrder({
        amount: q.amounts.total,
        receipt: payment._id.toString(),
        notes: { paymentId: payment._id.toString(), userId: req.user._id.toString(), plan: plan.code },
      });
    } catch (err) {
      // No order was created: do not leave an orphan payment record.
      await Payment.deleteOne({ _id: payment._id });
      throw err;
    }

    payment.razorpayOrderId = order.id;
    await payment.save();

    res.status(201).json({
      success: true,
      data: {
        type: "razorpay",
        paymentId: payment._id.toString(),
        razorpay: {
          keyId: razorpay.keyId(),
          orderId: order.id,
          amount: q.amounts.total,
          currency: "INR",
          name: (await Setting.get()).businessName || undefined,
          description: plan.name,
          prefill: { name: req.user.name, email: req.user.email, contact: `+${req.user.mobile}` },
        },
        amounts: pricing.toRupees(q.amounts),
      },
    });
  },
);

/*
 POST /api/checkout/verify — called by the client after Razorpay Checkout
 succeeds. The signature proves Razorpay issued this payment for OUR order;
 the amount is the one stored when the order was created.
*/
router.post(
  "/checkout/verify",
  checkoutLimiter,
  validate({
    body: z
      .object({
        razorpayOrderId: z.string().regex(/^order_[A-Za-z0-9]{6,40}$/),
        razorpayPaymentId: z.string().regex(/^pay_[A-Za-z0-9]{6,40}$/),
        razorpaySignature: z.string().regex(/^[0-9a-f]{64}$/),
      })
      .strict(),
  }),
  async (req, res) => {
    const { razorpayOrderId, razorpayPaymentId, razorpaySignature } = req.body;

    const payment = await Payment.findOne({ razorpayOrderId, userId: req.user._id });
    if (!payment) throw AppError.notFound("Payment not found.");

    const valid = razorpay.verifyPaymentSignature({ orderId: razorpayOrderId, paymentId: razorpayPaymentId, signature: razorpaySignature });

    if (!valid) {
      await audit(req, { action: "payment.signature_invalid", targetType: "payment", targetId: payment._id });
      throw AppError.badRequest("Payment verification failed.", "PAYMENT_SIGNATURE_INVALID");
    }

    const paid = await subs.activatePayment({ _id: payment._id }, { razorpayPaymentId });
    await audit(req, { action: "payment.verified", targetType: "payment", targetId: paid._id });

    const sub = paid.subscriptionId ? await Subscription.findById(paid.subscriptionId) : null;

    res.json({ success: true, message: "Payment successful. Your plan is active.", data: { payment: paid.toPublic(), subscription: sub?.toPublic() || null } });
  },
);

// GET /api/payments — the user's own payments.
router.get("/payments", async (req, res) => {
  const list = await Payment.find({ userId: req.user._id, status: { $ne: "created" } }).sort({ createdAt: -1 }).limit(100);
  res.json({ success: true, data: { payments: list.map((p) => p.toPublic()) } });
});

// GET /api/payments/:id/receipt — PDF, own paid payments only.
router.get(
  "/payments/:id/receipt",
  validate({ params: z.object({ id: v.objectId }).strict() }),
  async (req, res) => {
    const payment = await Payment.findOne({ _id: req.params.id, userId: req.user._id, status: "paid" });
    if (!payment) throw AppError.notFound("Receipt not found.");

    const [subscription, settings] = await Promise.all([
      payment.subscriptionId ? Subscription.findById(payment.subscriptionId) : null,
      Setting.get(),
    ]);

    streamReceipt(res, { payment, user: req.user, subscription, settings });
  },
);

module.exports = router;
