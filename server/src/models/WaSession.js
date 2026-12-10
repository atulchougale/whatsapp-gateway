const mongoose = require("mongoose");

/*
 One WhatsApp connection: a user's registered number (owner "user", one per
 user) or the admin's system number used for OTPs (owner "system", one).
 Credentials live encrypted in WaAuthKey; the QR code only in memory.
*/
const STATUSES = ["idle", "pairing", "connected", "reconnecting", "disconnected", "logged_out", "paused", "mismatch"];

const waSessionSchema = new mongoose.Schema(
  {
    owner: { type: String, enum: ["user", "system"], required: true },
    userId: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
    // Number the scanned account must match (users only, e.g. 9198xxxxxxxx).
    expectedMobile: { type: String, default: null },

    status: { type: String, enum: STATUSES, default: "idle", index: true },
    phone: { type: String, default: null },
    jid: { type: String, default: null },
    displayName: { type: String, default: null },
    lastError: { type: String, default: null },

    pairingStartedAt: Date,
    pairedAt: Date,
    connectedAt: Date,
    disconnectedAt: Date,
    pausedAt: Date,

    // Wrong-number scans: 3 within 24 h lock pairing for 24 h.
    mismatchCount: { type: Number, default: 0 },
    mismatchWindowStart: Date,
    pairingLockedUntil: Date,
  },
  { timestamps: true },
);

waSessionSchema.index({ owner: 1, userId: 1 }, { unique: true });

module.exports = mongoose.model("WaSession", waSessionSchema);
module.exports.STATUSES = STATUSES;
