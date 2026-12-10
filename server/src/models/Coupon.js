const mongoose = require("mongoose");

const couponSchema = new mongoose.Schema(
  {
    code: { type: String, required: true, unique: true, uppercase: true, trim: true, match: /^[A-Z0-9_-]{3,30}$/ },
    description: { type: String, trim: true, maxlength: 200, default: "" },
    type: { type: String, enum: ["percent", "flat"], required: true },
    // percent: 1–100; flat: paise.
    value: { type: Number, required: true, min: 1 },
    maxUses: { type: Number, min: 0, default: 0 }, // 0 = unlimited
    usedCount: { type: Number, min: 0, default: 0 },
    perUserLimit: { type: Number, min: 0, default: 1 }, // 0 = unlimited
    validFrom: { type: Date, default: null },
    validTo: { type: Date, default: null },
    // Empty = all paid plans.
    applicablePlans: [{ type: mongoose.Schema.Types.ObjectId, ref: "Plan" }],
    isActive: { type: Boolean, default: true },
  },
  { timestamps: true },
);

module.exports = mongoose.model("Coupon", couponSchema);
