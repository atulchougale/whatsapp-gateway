const mongoose = require("mongoose");

/*
 API tokens for the public send API. Only a SHA-256 hash is stored: the
 token itself is shown to the user once, when it is created.
*/
const apiTokenSchema = new mongoose.Schema(
  {
    userId: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true, index: true },
    name: { type: String, required: true, trim: true, maxlength: 60 },
    prefix: { type: String, required: true },
    tokenHash: { type: String, required: true, unique: true },
    lastUsedAt: Date,
    revokedAt: { type: Date, default: null },
  },
  { timestamps: true },
);

apiTokenSchema.methods.toPublic = function toPublic() {
  return {
    id: this._id.toString(),
    name: this.name,
    prefix: this.prefix,
    createdAt: this.createdAt,
    lastUsedAt: this.lastUsedAt || null,
  };
};

module.exports = mongoose.model("ApiToken", apiTokenSchema);
