const mongoose = require("mongoose");

/*
 Baileys credentials and signal keys, one document per key, AES-256-GCM
 encrypted. Deleted as a whole when a session logs out.
*/
const waAuthKeySchema = new mongoose.Schema(
  {
    sessionId: { type: mongoose.Schema.Types.ObjectId, ref: "WaSession", required: true },
    type: { type: String, required: true },
    keyId: { type: String, required: true },
    valueEnc: { type: String, required: true },
  },
  { timestamps: { createdAt: false, updatedAt: true } },
);

waAuthKeySchema.index({ sessionId: 1, type: 1, keyId: 1 }, { unique: true });

module.exports = mongoose.model("WaAuthKey", waAuthKeySchema);
