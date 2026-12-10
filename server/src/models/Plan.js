const mongoose = require("mongoose");

const DURATION_TYPES = ["trial", "monthly", "quarterly", "half_yearly", "yearly", "two_years"];

const DEFAULT_DAYS = {
  trial: 3,
  monthly: 30,
  quarterly: 90,
  half_yearly: 180,
  yearly: 365,
  two_years: 730,
};

/*
 All money is stored in paise (integer) to avoid floating point errors.
 basePrice is GST-excluded. finalPrice is derived, never sent by a client.
*/
const limitsSchema = new mongoose.Schema(
  {
    // Text messages per day (0 = no daily cap besides anti-ban cap).
    textPerDay: { type: Number, min: 0, default: 0 },
    // Total messages for the whole plan (0 = unlimited) — used by trial.
    messagesTotal: { type: Number, min: 0, default: 0 },
    mediaAllowed: { type: Boolean, default: false },
    mediaPerDay: { type: Number, min: 0, default: 0 },
    maxMediaMB: { type: Number, min: 0, max: 100, default: 0 },
    webhooksAllowed: { type: Boolean, default: false },
  },
  { _id: false },
);

const planSchema = new mongoose.Schema(
  {
    code: { type: String, required: true, unique: true, lowercase: true, trim: true, match: /^[a-z0-9_-]{2,40}$/ },
    name: { type: String, required: true, trim: true, maxlength: 60 },
    description: { type: String, trim: true, maxlength: 300, default: "" },
    durationType: { type: String, enum: DURATION_TYPES, required: true },
    durationDays: { type: Number, required: true, min: 1, max: 3650 },
    basePrice: { type: Number, required: true, min: 0 }, // paise, GST excluded
    discountPercent: { type: Number, min: 0, max: 100, default: 0 },
    limits: { type: limitsSchema, default: () => ({}) },
    features: { type: [String], default: [] },
    isActive: { type: Boolean, default: true, index: true },
    sortOrder: { type: Number, default: 0 },
  },
  { timestamps: true },
);

planSchema.virtual("isTrial").get(function isTrial() {
  return this.durationType === "trial";
});

planSchema.virtual("finalPrice").get(function finalPrice() {
  return Math.round((this.basePrice * (100 - this.discountPercent)) / 100);
});

planSchema.methods.toPublic = function toPublic() {
  return {
    id: this._id.toString(),
    code: this.code,
    name: this.name,
    description: this.description,
    durationType: this.durationType,
    durationDays: this.durationDays,
    isTrial: this.isTrial,
    currency: "INR",
    // Rupees for display; paise kept for exact maths.
    originalPrice: this.basePrice / 100,
    discountPercent: this.discountPercent,
    price: this.finalPrice / 100,
    originalPricePaise: this.basePrice,
    pricePaise: this.finalPrice,
    gstExcluded: true,
    limits: this.limits,
    features: this.features,
    isActive: this.isActive,
    sortOrder: this.sortOrder,
  };
};

module.exports = mongoose.model("Plan", planSchema);
module.exports.DURATION_TYPES = DURATION_TYPES;
module.exports.DEFAULT_DAYS = DEFAULT_DAYS;
