const mongoose = require("mongoose");

/*
 Refresh tokens are random strings; only their SHA-256 is stored.
 Every refresh rotates the token. All tokens descending from one login
 share a "family": if an already-used token is presented again (stolen
 and replayed), the whole family is revoked.
*/
const refreshTokenSchema = new mongoose.Schema(
  {
    userId: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true, index: true },
    role: { type: String, enum: ["user", "admin"], required: true },
    tokenHash: { type: String, required: true, unique: true },
    family: { type: String, required: true, index: true },
    expiresAt: { type: Date, required: true },
    usedAt: { type: Date, default: null },
    revokedAt: { type: Date, default: null },
    ip: { type: String },
    userAgent: { type: String, maxlength: 300 },
  },
  { timestamps: true },
);

refreshTokenSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

module.exports = mongoose.model("RefreshToken", refreshTokenSchema);
