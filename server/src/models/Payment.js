const mongoose = require("mongoose");

/*
 One document per checkout attempt. The amount is computed on the server
 when the order is created and is the only amount ever trusted.
*/
const amountsSchema = new mongoose.Schema(
  {
    base: Number, // plan price before plan discount (paise)
    planDiscount: Number,
    afterPlanDiscount: Number,
    coupon: Number,
    taxable: Number,
    gstRate: Number,
    gst: Number,
    total: Number,
  },
  { _id: false },
);

const paymentSchema = new mongoose.Schema(
  {
    userId: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true, index: true },
    planId: { type: mongoose.Schema.Types.ObjectId, ref: "Plan", required: true },
    planSnapshot: { type: mongoose.Schema.Types.Mixed, required: true },
    couponId: { type: mongoose.Schema.Types.ObjectId, ref: "Coupon", default: null },
    couponCode: { type: String, default: null },

    provider: { type: String, enum: ["razorpay", "free"], required: true },
    razorpayOrderId: { type: String, index: { unique: true, sparse: true } },
    razorpayPaymentId: { type: String, index: { unique: true, sparse: true } },

    amounts: { type: amountsSchema, required: true },
    currency: { type: String, default: "INR" },

    status: { type: String, enum: ["created", "paid", "failed"], default: "created", index: true },
    failureReason: { type: String },
    paidAt: { type: Date },

    receiptNumber: { type: String, index: { unique: true, sparse: true } },
    subscriptionId: { type: mongoose.Schema.Types.ObjectId, ref: "Subscription", default: null },

    // Razorpay webhook event ids already handled (idempotency).
    processedEventIds: { type: [String], default: [] },
  },
  { timestamps: true },
);

paymentSchema.methods.toPublic = function toPublic() {
  return {
    id: this._id.toString(),
    plan: { id: this.planId?.toString(), name: this.planSnapshot?.name, durationDays: this.planSnapshot?.durationDays },
    couponCode: this.couponCode,
    amounts: this.amounts,
    currency: this.currency,
    status: this.status,
    provider: this.provider,
    razorpayPaymentId: this.razorpayPaymentId,
    receiptNumber: this.receiptNumber,
    paidAt: this.paidAt,
    createdAt: this.createdAt,
  };
};

module.exports = mongoose.model("Payment", paymentSchema);
