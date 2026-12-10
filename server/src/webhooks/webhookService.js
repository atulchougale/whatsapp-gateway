const mongoose = require("mongoose");
const logger = require("../config/logger");
const WebhookEndpoint = require("../models/WebhookEndpoint");
const WebhookDelivery = require("../models/WebhookDelivery");
const subs = require("../services/subscriptionService");
const { encrypt, decrypt, hmac } = require("../utils/crypto");
const { postJson, UnsafeUrlError } = require("./safeRequest");

/*
 Outgoing webhooks.

 Every call is a JSON POST:
   { "id": "<delivery id>", "event": "message.sent", "createdAt": "...", "data": {...} }
 with headers
   X-Webhook-Id         unique per delivery (use it to ignore repeats)
   X-Webhook-Event      event name
   X-Webhook-Timestamp  unix seconds
   X-Webhook-Signature  sha256=HMAC_SHA256(secret, "<timestamp>.<raw body>")

 Any 2xx counts as delivered. Otherwise it is retried after 1 min, 5 min,
 30 min, 2 h and 6 h, then marked failed. 20 failures in a row switch the
 endpoint off. Payloads carry metadata only (no sent message content);
 incoming message text is passed through and deleted after delivery.
*/
const BACKOFF_MS = [60e3, 5 * 60e3, 30 * 60e3, 2 * 3600e3, 6 * 3600e3];
const MAX_ATTEMPTS = BACKOFF_MS.length + 1;
const DISABLE_AFTER = 20;
const WORKER_TICK_MS = 2000;
const BATCH = 20;

function signature(secret, timestamp, body) {
  return `sha256=${hmac(secret, `${timestamp}.${body}`)}`;
}

async function webhooksAllowed(userId) {
  const sub = await subs.getCurrent(userId);
  return !!sub?.planSnapshot?.limits?.webhooksAllowed;
}

async function hasSubscribers(userId, event) {
  return !!(await WebhookEndpoint.exists({ userId, isActive: true, events: event }));
}

/*
 Queues an event for every active endpoint of the user that subscribed to
 it. Never throws: webhooks must not break sending or sessions.
*/
async function emit(userId, event, data) {
  try {
    const endpoints = await WebhookEndpoint.find({ userId, isActive: true, events: event }).select("_id");
    if (!endpoints.length || !(await webhooksAllowed(userId))) return 0;

    const createdAt = new Date();
    const docs = endpoints.map((ep) => {
      const _id = new mongoose.Types.ObjectId();
      const payload = JSON.stringify({ id: _id.toString(), event, createdAt, data });
      return { _id, userId, endpointId: ep._id, event, payloadEnc: encrypt(payload) };
    });

    await WebhookDelivery.insertMany(docs);
    return docs.length;
  } catch (err) {
    logger.error({ err: err.message, event }, "Could not queue webhook");
    return 0;
  }
}

async function endpointFailed(endpoint, error) {
  const updated = await WebhookEndpoint.findOneAndUpdate(
    { _id: endpoint._id },
    { $inc: { consecutiveFailures: 1 }, $set: { lastFailureAt: new Date(), lastError: String(error).slice(0, 200) } },
    { returnDocument: "after" },
  );

  if (updated && updated.isActive && updated.consecutiveFailures >= DISABLE_AFTER) {
    await WebhookEndpoint.updateOne(
      { _id: endpoint._id },
      { $set: { isActive: false, disabledReason: `Switched off after ${DISABLE_AFTER} failed deliveries in a row.` } },
    );
    logger.warn({ endpoint: String(endpoint._id) }, "Webhook endpoint disabled after repeated failures");
  }
}

async function finish(delivery, status, fields = {}) {
  await WebhookDelivery.updateOne(
    { _id: delivery._id },
    { $set: { status, payloadEnc: null, lockedAt: null, finishedAt: new Date(), ...fields } },
  );
}

// Sends one delivery; returns { delivered, responseStatus, error }.
async function deliver(delivery) {
  const endpoint = await WebhookEndpoint.findById(delivery.endpointId);

  if (!endpoint || !endpoint.isActive) {
    await finish(delivery, "failed", { lastError: "Endpoint deleted or switched off." });
    return { delivered: false, error: "Endpoint deleted or switched off." };
  }

  if (delivery.event !== "webhook.test" && !(await webhooksAllowed(delivery.userId))) {
    await finish(delivery, "failed", { lastError: "Plan does not include webhooks or has expired." });
    return { delivered: false, error: "Plan does not include webhooks or has expired." };
  }

  const body = decrypt(delivery.payloadEnc);
  const timestamp = Math.floor(Date.now() / 1000);
  const attempts = delivery.attempts + 1;
  let responseStatus = null;
  let error = null;
  let permanent = false;

  try {
    const res = await postJson(endpoint.url, body, {
      "X-Webhook-Id": delivery._id.toString(),
      "X-Webhook-Event": delivery.event,
      "X-Webhook-Timestamp": String(timestamp),
      "X-Webhook-Signature": signature(decrypt(endpoint.secretEnc), timestamp, body),
    });
    responseStatus = res.status;
    if (res.status < 200 || res.status >= 300) error = `HTTP ${res.status}`;
  } catch (err) {
    error = err.message;
    permanent = err instanceof UnsafeUrlError;
  }

  if (!error) {
    await finish(delivery, "delivered", { attempts, responseStatus, deliveredAt: new Date(), lastError: null });
    await WebhookEndpoint.updateOne(
      { _id: endpoint._id },
      { $set: { consecutiveFailures: 0, lastSuccessAt: new Date(), lastError: null } },
    );
    return { delivered: true, responseStatus };
  }

  await endpointFailed(endpoint, error);

  if (permanent || attempts >= MAX_ATTEMPTS || delivery.event === "webhook.test") {
    await finish(delivery, "failed", { attempts, responseStatus, lastError: String(error).slice(0, 200) });
  } else {
    await WebhookDelivery.updateOne(
      { _id: delivery._id },
      {
        $set: {
          status: "pending",
          attempts,
          responseStatus,
          lastError: String(error).slice(0, 200),
          lockedAt: null,
          nextAttemptAt: new Date(Date.now() + BACKOFF_MS[attempts - 1]),
        },
      },
    );
  }

  return { delivered: false, responseStatus, error };
}

// Sends a "webhook.test" event right away (for the dashboard's Test button).
async function sendTest(endpoint) {
  const _id = new mongoose.Types.ObjectId();
  const payload = JSON.stringify({
    id: _id.toString(),
    event: "webhook.test",
    createdAt: new Date(),
    data: { message: "This is a test event. Verify the X-Webhook-Signature header with your secret." },
  });
  const delivery = await WebhookDelivery.create({
    _id,
    userId: endpoint.userId,
    endpointId: endpoint._id,
    event: "webhook.test",
    payloadEnc: encrypt(payload),
    status: "sending",
    lockedAt: new Date(),
  });
  return deliver(delivery);
}

/* ---------------- worker ---------------- */

const state = { timer: null, ticking: false };

async function tick() {
  if (state.ticking) return;
  state.ticking = true;

  try {
    // Crash recovery (receivers de-duplicate with X-Webhook-Id).
    await WebhookDelivery.updateMany(
      { status: "sending", lockedAt: { $lt: new Date(Date.now() - 5 * 60e3) } },
      { $set: { status: "pending", lockedAt: null } },
    );

    const claimed = [];
    for (let i = 0; i < BATCH; i++) {
      const d = await WebhookDelivery.findOneAndUpdate(
        { status: "pending", nextAttemptAt: { $lte: new Date() } },
        { $set: { status: "sending", lockedAt: new Date() } },
        { sort: { nextAttemptAt: 1 }, returnDocument: "after" },
      );
      if (!d) break;
      claimed.push(d);
    }

    await Promise.all(
      claimed.map((d) =>
        deliver(d).catch((err) => logger.error({ err: err.message, delivery: String(d._id) }, "Webhook delivery error")),
      ),
    );
  } finally {
    state.ticking = false;
  }
}

function start() {
  if (state.timer) return;
  state.timer = setInterval(() => {
    tick().catch((err) => logger.error({ err: err.message }, "Webhook worker tick failed"));
  }, WORKER_TICK_MS);
  state.timer.unref?.();
}

function stop() {
  clearInterval(state.timer);
  state.timer = null;
}

module.exports = { emit, hasSubscribers, sendTest, deliver, tick, start, stop, signature, BACKOFF_MS, MAX_ATTEMPTS, DISABLE_AFTER };
