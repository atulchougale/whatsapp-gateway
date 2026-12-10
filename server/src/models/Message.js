const mongoose = require("mongoose");
const env = require("../config/env");

/*
 One outgoing WhatsApp message. Content (text encrypted, media in GridFS
 encrypted) exists only while queued and is deleted once the message is
 sent, failed or cancelled; afterwards only metadata remains, and the
 record itself expires after MESSAGE_LOG_DAYS.
*/
const STATUSES = ["queued", "sending", "sent", "failed", "cancelled"];
const TYPES = ["text", "image", "video", "audio", "document"];

const messageSchema = new mongoose.Schema(
  {
    userId: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
    subscriptionId: { type: mongoose.Schema.Types.ObjectId, ref: "Subscription" },
    tokenId: { type: mongoose.Schema.Types.ObjectId, ref: "ApiToken", default: null },
    source: { type: String, enum: ["api", "panel"], default: "api" },

    to: { type: String, required: true },
    type: { type: String, enum: TYPES, required: true },
    textEnc: { type: String, default: null }, // text or caption, encrypted
    media: {
      fileId: { type: mongoose.Schema.Types.ObjectId, default: null },
      mime: String,
      fileName: String,
      size: Number,
    },

    status: { type: String, enum: STATUSES, default: "queued" },
    attempts: { type: Number, default: 0 },
    notBefore: { type: Date, default: Date.now },
    lockedAt: Date,
    sendStartedAt: Date, // set right before the socket call (crash safety)
    error: { code: String, message: String },
    waMessageId: String,
    sentAt: Date,
    deliveredAt: { type: Date, default: null },
    readAt: { type: Date, default: null },
    finishedAt: Date,
    contentDeletedAt: Date,
    idempotencyKey: { type: String, default: undefined },
    usageDay: String, // day the quota was taken from (for refunds on cancel)
    newRecipient: { type: Boolean, default: false },
  },
  { timestamps: true },
);

messageSchema.index({ status: 1, notBefore: 1 });
messageSchema.index({ userId: 1, createdAt: -1 });
messageSchema.index({ userId: 1, status: 1, sentAt: -1 });
messageSchema.index({ userId: 1, waMessageId: 1 });
messageSchema.index(
  { userId: 1, idempotencyKey: 1 },
  { unique: true, partialFilterExpression: { idempotencyKey: { $type: "string" } } },
);
messageSchema.index({ createdAt: 1 }, { expireAfterSeconds: env.MESSAGE_LOG_DAYS * 24 * 3600 });

messageSchema.methods.toPublic = function toPublic() {
  return {
    id: this._id.toString(),
    to: this.to,
    type: this.type,
    status: this.status,
    source: this.source,
    attempts: this.attempts,
    error: this.error?.code ? { code: this.error.code, message: this.error.message } : null,
    fileName: this.media?.fileName || null,
    size: this.media?.size || null,
    createdAt: this.createdAt,
    sentAt: this.sentAt || null,
    deliveredAt: this.deliveredAt || null,
    readAt: this.readAt || null,
    finishedAt: this.finishedAt || null,
  };
};

module.exports = mongoose.model("Message", messageSchema);
module.exports.STATUSES = STATUSES;
module.exports.TYPES = TYPES;
