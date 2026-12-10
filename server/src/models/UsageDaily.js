const mongoose = require("mongoose");

/*
 Per-user counters for one day (Asia/Kolkata calendar day, "YYYY-MM-DD"):
 messages accepted, split by kind, and distinct new recipients.
*/
const usageDailySchema = new mongoose.Schema({
  userId: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
  day: { type: String, required: true },
  text: { type: Number, default: 0 },
  media: { type: Number, default: 0 },
  recipients: { type: Number, default: 0 },
  createdAt: { type: Date, default: Date.now, expires: 60 * 24 * 3600 },
});

usageDailySchema.index({ userId: 1, day: 1 }, { unique: true });

module.exports = mongoose.model("UsageDaily", usageDailySchema);
