const mongoose = require("mongoose");

/*
 One active OTP per (purpose, target). The code itself is never stored,
 only an HMAC of it. MongoDB deletes the document after expiresAt (TTL).
*/
const otpSchema = new mongoose.Schema(
  {
    purpose: {
      type: String,
      enum: ["register", "admin_login", "forgot_password"],
      required: true,
    },
    target: { type: String, required: true }, // normalized mobile
    codeHash: { type: String, required: true },
    attempts: { type: Number, default: 0 },
    channel: { type: String, enum: ["whatsapp", "email", "console"], required: true },
    lastSentAt: { type: Date, required: true },
    // Sends within the current hour, for the per-target hourly cap.
    sendCount: { type: Number, default: 1 },
    windowStartedAt: { type: Date, required: true },
    expiresAt: { type: Date, required: true },
  },
  { timestamps: true },
);

otpSchema.index({ purpose: 1, target: 1 }, { unique: true });
// Keep the document an hour past expiry so the hourly send cap still holds.
otpSchema.index({ windowStartedAt: 1 }, { expireAfterSeconds: 60 * 60 });

module.exports = mongoose.model("Otp", otpSchema);
