const Coupon = require("../models/Coupon");
const Payment = require("../models/Payment");
const Setting = require("../models/Setting");
const AppError = require("../utils/AppError");

// Razorpay's minimum charge is ₹1.
const MIN_CHARGE_PAISE = 100;

/*
 Validates a coupon for (user, plan). Returns the coupon or throws 400.
*/
async function validateCoupon(code, plan, userId) {
  const coupon = await Coupon.findOne({ code: String(code).toUpperCase().trim() });
  const now = new Date();

  const invalid = (msg) => AppError.badRequest(msg, "COUPON_INVALID");

  if (!coupon || !coupon.isActive) throw invalid("This coupon code is not valid.");
  if (coupon.validFrom && coupon.validFrom > now) throw invalid("This coupon is not active yet.");
  if (coupon.validTo && coupon.validTo < now) throw invalid("This coupon has expired.");
  if (coupon.maxUses && coupon.usedCount >= coupon.maxUses) throw invalid("This coupon has reached its usage limit.");
  if (plan.isTrial) throw invalid("Coupons cannot be used on the free trial.");

  if (coupon.applicablePlans.length && !coupon.applicablePlans.some((id) => id.equals(plan._id))) {
    throw invalid("This coupon is not valid for the selected plan.");
  }

  if (coupon.perUserLimit) {
    const used = await Payment.countDocuments({ userId, couponId: coupon._id, status: "paid" });
    if (used >= coupon.perUserLimit) throw invalid("You have already used this coupon.");
  }

  return coupon;
}

/*
 The single source of truth for what a user pays. All values in paise.
   base -> plan discount -> coupon -> (+ GST if enabled) -> total
*/
async function quote({ plan, couponCode, userId }) {
  const settings = await Setting.get();

  const base = plan.basePrice;
  const afterPlanDiscount = plan.finalPrice;
  const planDiscount = base - afterPlanDiscount;

  let coupon = null;
  let couponDiscount = 0;

  if (couponCode) {
    coupon = await validateCoupon(couponCode, plan, userId);
    couponDiscount =
      coupon.type === "percent"
        ? Math.round((afterPlanDiscount * Math.min(coupon.value, 100)) / 100)
        : Math.min(coupon.value, afterPlanDiscount);
  }

  const taxable = afterPlanDiscount - couponDiscount;
  const gstRate = settings.gstEnabled ? settings.gstRate : 0;
  const gst = Math.round((taxable * gstRate) / 100);
  const total = taxable + gst;

  if (total > 0 && total < MIN_CHARGE_PAISE) {
    throw AppError.badRequest("The payable amount must be at least ₹1.", "AMOUNT_TOO_LOW");
  }

  return {
    coupon,
    amounts: { base, planDiscount, afterPlanDiscount, coupon: couponDiscount, taxable, gstRate, gst, total },
    gstEnabled: settings.gstEnabled,
  };
}

// Paise -> display rupees.
function toRupees(amounts) {
  return Object.fromEntries(
    Object.entries(amounts).map(([k, v]) => [k, k === "gstRate" ? v : v / 100]),
  );
}

module.exports = { quote, validateCoupon, toRupees, MIN_CHARGE_PAISE };
