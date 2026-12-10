const mongoose = require("mongoose");

/*
 A paid (or trial / admin-granted) period of access.
 A renewal bought while a plan is running starts when the current one ends
 (startAt in the future) — the user never loses remaining days.
 planSnapshot freezes the plan's price and limits at purchase time, so
 later admin changes to the plan never affect it.
*/
const subscriptionSchema = new mongoose.Schema(
  {
    userId: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true, index: true },
    planId: { type: mongoose.Schema.Types.ObjectId, ref: "Plan", required: true },
    planSnapshot: { type: mongoose.Schema.Types.Mixed, required: true },
    // Messages accepted during this period (enforces limits.messagesTotal).
    messagesUsed: { type: Number, default: 0 },
    startAt: { type: Date, required: true },
    endAt: { type: Date, required: true, index: true },
    status: { type: String, enum: ["active", "expired", "cancelled"], default: "active", index: true },
    source: { type: String, enum: ["payment", "trial", "admin_grant", "coupon"], required: true },
    paymentId: { type: mongoose.Schema.Types.ObjectId, ref: "Payment", default: null },
    grantedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
    note: { type: String, maxlength: 300 },
    cancelledAt: { type: Date },
    // Expiry reminder days already sent (7, 3, 1).
    remindersSent: { type: [Number], default: [] },
  },
  { timestamps: true },
);

subscriptionSchema.index({ userId: 1, status: 1, endAt: -1 });

subscriptionSchema.methods.toPublic = function toPublic(now = new Date()) {
  const running = this.status === "active" && this.startAt <= now && this.endAt > now;

  return {
    id: this._id.toString(),
    plan: {
      id: this.planId?.toString(),
      name: this.planSnapshot?.name,
      code: this.planSnapshot?.code,
      durationType: this.planSnapshot?.durationType,
      limits: this.planSnapshot?.limits,
    },
    startAt: this.startAt,
    endAt: this.endAt,
    status: this.status === "active" && this.startAt > now ? "scheduled" : this.status,
    isCurrent: running,
    daysLeft: running ? Math.ceil((this.endAt - now) / 86400000) : 0,
    source: this.source,
  };
};

module.exports = mongoose.model("Subscription", subscriptionSchema);
