const mongoose = require("mongoose");

/*
 One webhook call (queued, retried with backoff). The payload is stored
 encrypted and deleted once the delivery is finished; the record keeps
 only metadata and expires after 30 days.
*/
const webhookDeliverySchema = new mongoose.Schema(
  {
    userId: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
    endpointId: { type: mongoose.Schema.Types.ObjectId, ref: "WebhookEndpoint", required: true },
    event: { type: String, required: true },
    payloadEnc: { type: String, default: null },
    status: { type: String, enum: ["pending", "sending", "delivered", "failed"], default: "pending" },
    attempts: { type: Number, default: 0 },
    nextAttemptAt: { type: Date, default: Date.now },
    lockedAt: Date,
    responseStatus: Number,
    lastError: String,
    deliveredAt: Date,
    finishedAt: Date,
    createdAt: { type: Date, default: Date.now, expires: 30 * 24 * 3600 },
  },
  { timestamps: { createdAt: false, updatedAt: true } },
);

webhookDeliverySchema.index({ status: 1, nextAttemptAt: 1 });
webhookDeliverySchema.index({ endpointId: 1, createdAt: -1 });

webhookDeliverySchema.methods.toPublic = function toPublic() {
  return {
    id: this._id.toString(),
    event: this.event,
    status: this.status,
    attempts: this.attempts,
    responseStatus: this.responseStatus || null,
    lastError: this.lastError || null,
    nextAttemptAt: this.status === "pending" ? this.nextAttemptAt : null,
    deliveredAt: this.deliveredAt || null,
    createdAt: this.createdAt,
  };
};

module.exports = mongoose.model("WebhookDelivery", webhookDeliverySchema);
