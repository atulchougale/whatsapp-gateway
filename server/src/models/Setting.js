const mongoose = require("mongoose");

/*
 Single settings document (key "global"), managed by the admin.
*/
const settingSchema = new mongoose.Schema(
  {
    key: { type: String, default: "global", unique: true },

    // GST is OFF until the business has a GSTIN.
    gstEnabled: { type: Boolean, default: false },
    gstRate: { type: Number, min: 0, max: 28, default: 18 },
    gstin: { type: String, trim: true, uppercase: true, default: "" },

    businessName: { type: String, trim: true, maxlength: 120, default: "" },
    businessAddress: { type: String, trim: true, maxlength: 400, default: "" },
    supportEmail: { type: String, trim: true, lowercase: true, maxlength: 254, default: "" },
    supportPhone: { type: String, trim: true, maxlength: 20, default: "" },

    receiptPrefix: { type: String, trim: true, uppercase: true, maxlength: 10, default: "WG" },
    receiptCounter: { type: Number, default: 0 },
  },
  { timestamps: true },
);

settingSchema.statics.get = async function get() {
  return this.findOneAndUpdate({ key: "global" }, {}, { upsert: true, new: true, setDefaultsOnInsert: true });
};

// Atomically reserves the next receipt number, e.g. "WG-2026-000042".
settingSchema.statics.nextReceiptNumber = async function nextReceiptNumber() {
  const s = await this.findOneAndUpdate(
    { key: "global" },
    { $inc: { receiptCounter: 1 } },
    { upsert: true, new: true, setDefaultsOnInsert: true },
  );

  return `${s.receiptPrefix || "WG"}-${new Date().getFullYear()}-${String(s.receiptCounter).padStart(6, "0")}`;
};

settingSchema.methods.toPublic = function toPublic() {
  return {
    gstEnabled: this.gstEnabled,
    gstRate: this.gstRate,
    businessName: this.businessName,
    supportEmail: this.supportEmail,
    supportPhone: this.supportPhone,
  };
};

module.exports = mongoose.model("Setting", settingSchema);
