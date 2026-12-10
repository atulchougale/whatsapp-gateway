const Subscription = require("../models/Subscription");
const Payment = require("../models/Payment");
const Coupon = require("../models/Coupon");
const Setting = require("../models/Setting");
const User = require("../models/User");
const AppError = require("../utils/AppError");
const logger = require("../config/logger");

const DAY_MS = 24 * 60 * 60 * 1000;

function planSnapshot(plan) {
  return {
    code: plan.code,
    name: plan.name,
    durationType: plan.durationType,
    durationDays: plan.durationDays,
    basePrice: plan.basePrice,
    discountPercent: plan.discountPercent,
    finalPrice: plan.finalPrice,
    limits: plan.limits?.toObject ? plan.limits.toObject() : plan.limits,
  };
}

// The subscription giving access right now, or null.
async function getCurrent(userId, now = new Date()) {
  return Subscription.findOne({
    userId,
    status: "active",
    startAt: { $lte: now },
    endAt: { $gt: now },
  }).sort({ endAt: -1 });
}

// When a new period should start: now, or when the last active/scheduled one ends.
async function nextStartFor(userId, now = new Date()) {
  const last = await Subscription.findOne({ userId, status: "active", endAt: { $gt: now } }).sort({ endAt: -1 });
  return last ? last.endAt : now;
}

async function createPeriod({ userId, plan, snapshot, source, paymentId = null, grantedBy = null, note, days }) {
  const startAt = await nextStartFor(userId);
  const durationDays = days || snapshot?.durationDays || plan.durationDays;

  return Subscription.create({
    userId,
    planId: plan._id,
    planSnapshot: snapshot || planSnapshot(plan),
    startAt,
    endAt: new Date(startAt.getTime() + durationDays * DAY_MS),
    status: "active",
    source,
    paymentId,
    grantedBy,
    note,
  });
}

/*
 Marks a payment as paid and creates its subscription — exactly once, even
 if the checkout callback and the webhook arrive at the same time.
*/
async function activatePayment(paymentQuery, { razorpayPaymentId, eventId } = {}) {
  const claimed = await Payment.findOneAndUpdate(
    { ...paymentQuery, status: { $ne: "paid" } },
    {
      status: "paid",
      paidAt: new Date(),
      ...(razorpayPaymentId ? { razorpayPaymentId } : {}),
      ...(eventId ? { $addToSet: { processedEventIds: eventId } } : {}),
    },
    { returnDocument: "after" },
  );

  if (!claimed) {
    // Already paid (by the other path) — return the existing record.
    return Payment.findOne(paymentQuery);
  }

  const plan = { _id: claimed.planId, durationDays: claimed.planSnapshot.durationDays };
  const sub = await createPeriod({
    userId: claimed.userId,
    plan,
    snapshot: claimed.planSnapshot,
    source: claimed.amounts.total === 0 ? "coupon" : "payment",
    paymentId: claimed._id,
  });

  claimed.subscriptionId = sub._id;
  claimed.receiptNumber = await Setting.nextReceiptNumber();
  await claimed.save();

  if (claimed.couponId) {
    const inc = await Coupon.updateOne(
      { _id: claimed.couponId, $or: [{ maxUses: 0 }, { $expr: { $lt: ["$usedCount", "$maxUses"] } }] },
      { $inc: { usedCount: 1 } },
    );
    if (!inc.modifiedCount) {
      // Paid already, so honour it; just record that the cap was passed.
      logger.warn({ paymentId: claimed._id.toString() }, "Coupon usage limit exceeded by a concurrent payment");
      await Coupon.updateOne({ _id: claimed.couponId }, { $inc: { usedCount: 1 } });
    }
  }

  return claimed;
}

/*
 Demo free plan as offered: demoTrialDays long, with the limits and features
 of settings.demoBenefitsPlan (falls back to the trial's own if not found).
*/
async function demoFreePlan(trialPlan, settings) {
  const Plan = require("../models/Plan");
  const days = settings.demoTrialDays || 7;
  const source = settings.demoBenefitsPlan ? await Plan.findOne({ code: settings.demoBenefitsPlan }) : null;
  const limits = (source || trialPlan).limits;
  return {
    days,
    limits: limits?.toObject ? limits.toObject() : limits,
    features: source ? source.features : trialPlan.features,
    benefitsOf: source ? source.name : null,
  };
}

// Any active or scheduled period (paid, trial, granted) still to come.
async function hasOpenPeriod(userId, now = new Date()) {
  return !!(await Subscription.exists({ userId, status: "active", endAt: { $gt: now } }));
}

/*
 Free trial.
 Normal: once per account, and only if the user never had a plan.
 Demo mode: settings.demoTrialDays long, and can be started again once the
 user has no active or scheduled plan left.
*/
async function startTrial(user, plan, settings) {
  if (!plan.isTrial) throw AppError.badRequest("This is not a trial plan.");

  if (settings?.demoMode) {
    const now = new Date();
    // Lock first (atomic), then check: parallel clicks get one free plan.
    const locked = await User.findOneAndUpdate(
      { _id: user._id, $or: [{ demoTrialClaimAt: null }, { demoTrialClaimAt: { $lte: new Date(now.getTime() - 10000) } }] },
      { demoTrialClaimAt: now, trialUsed: true },
      { returnDocument: "after" },
    );
    if (!locked) throw AppError.conflict("Your free plan is being started. Please wait a moment.", "PLAN_STILL_ACTIVE");

    const last = await Subscription.findOne({ userId: user._id, status: "active", endAt: { $gt: now } }).sort({ endAt: -1 });
    if (last) {
      throw AppError.conflict(
        `Your plan is still active. You can renew the free plan after it ends on ${last.endAt.toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric", timeZone: "Asia/Kolkata" })}.`,
        "PLAN_STILL_ACTIVE",
      );
    }

    const demo = await demoFreePlan(plan, settings);
    return createPeriod({
      userId: user._id,
      plan,
      snapshot: { ...planSnapshot(plan), durationDays: demo.days, limits: demo.limits },
      source: "trial",
      days: demo.days,
    });
  }

  const claimed = await User.findOneAndUpdate(
    { _id: user._id, trialUsed: false },
    { trialUsed: true },
    { returnDocument: "after" },
  );

  if (!claimed || (await Subscription.exists({ userId: user._id }))) {
    throw AppError.conflict("The free trial is available only once, before your first plan.", "TRIAL_USED");
  }

  return createPeriod({ userId: user._id, plan, source: "trial" });
}

async function grant({ userId, plan, days, adminId, note }) {
  return createPeriod({ userId, plan, source: "admin_grant", grantedBy: adminId, note, days });
}

// Extends the latest active/scheduled period by N days (or a new one from now).
async function extend({ userId, days, adminId, note }) {
  const last = await Subscription.findOne({ userId, status: "active" }).sort({ endAt: -1 });

  if (!last) throw AppError.badRequest("The user has no subscription to extend. Grant a plan instead.", "NO_SUBSCRIPTION");

  const base = last.endAt > new Date() ? last.endAt : new Date();
  last.endAt = new Date(base.getTime() + days * DAY_MS);
  last.note = [last.note, `Extended ${days}d by admin${note ? `: ${note}` : ""}`].filter(Boolean).join(" | ").slice(0, 300);
  last.grantedBy = adminId;
  await last.save();

  return last;
}

async function cancel(subscriptionId) {
  const sub = await Subscription.findOneAndUpdate(
    { _id: subscriptionId, status: "active" },
    { status: "cancelled", cancelledAt: new Date() },
    { returnDocument: "after" },
  );

  if (!sub) throw AppError.notFound("Active subscription not found.");
  return sub;
}

// Hourly job: mark ended periods as expired.
async function expireDue(now = new Date()) {
  const r = await Subscription.updateMany({ status: "active", endAt: { $lte: now } }, { status: "expired" });
  return r.modifiedCount;
}

module.exports = {
  planSnapshot,
  getCurrent,
  activatePayment,
  startTrial,
  hasOpenPeriod,
  demoFreePlan,
  grant,
  extend,
  cancel,
  expireDue,
  DAY_MS,
};
