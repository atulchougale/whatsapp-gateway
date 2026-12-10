const mongoose = require("mongoose");

// Distinct recipients a user messaged on a day (counts "new recipients").
const recipientDaySchema = new mongoose.Schema({
  userId: { type: mongoose.Schema.Types.ObjectId, required: true },
  day: { type: String, required: true },
  to: { type: String, required: true },
  createdAt: { type: Date, default: Date.now, expires: 3 * 24 * 3600 },
});

recipientDaySchema.index({ userId: 1, day: 1, to: 1 }, { unique: true });

module.exports = mongoose.model("RecipientDay", recipientDaySchema);
