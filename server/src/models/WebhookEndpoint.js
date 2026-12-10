const mongoose = require("mongoose");

/*
 A user's webhook URL. The signing secret is stored encrypted and shown to
 the user only when created or rotated. After 20 failed deliveries in a
 row the endpoint is switched off.
*/
const EVENTS = [
  "message.sent",
  "message.failed",
  "message.delivered",
  "message.read",
  "message.received",
  "session.connected",
  "session.disconnected",
];

const webhookEndpointSchema = new mongoose.Schema(
  {
    userId: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true, index: true },
    url: { type: String, required: true },
    events: { type: [{ type: String, enum: EVENTS }], default: [] },
    secretEnc: { type: String, required: true },
    secretPrefix: { type: String, required: true },
    isActive: { type: Boolean, default: true },
    consecutiveFailures: { type: Number, default: 0 },
    disabledReason: { type: String, default: null },
    lastSuccessAt: Date,
    lastFailureAt: Date,
    lastError: String,
  },
  { timestamps: true },
);

webhookEndpointSchema.methods.toPublic = function toPublic() {
  return {
    id: this._id.toString(),
    url: this.url,
    events: this.events,
    isActive: this.isActive,
    secretPrefix: this.secretPrefix,
    consecutiveFailures: this.consecutiveFailures,
    disabledReason: this.disabledReason,
    lastSuccessAt: this.lastSuccessAt || null,
    lastFailureAt: this.lastFailureAt || null,
    lastError: this.lastError || null,
    createdAt: this.createdAt,
  };
};

module.exports = mongoose.model("WebhookEndpoint", webhookEndpointSchema);
module.exports.EVENTS = EVENTS;
