const env = require("../config/env");
const logger = require("../config/logger");
const Message = require("../models/Message");
const WaContact = require("../models/WaContact");
const { decrypt } = require("../utils/crypto");
const subs = require("../services/subscriptionService");
const wa = require("./sessionManager");
const mediaStore = require("./mediaStore");
const { nextGap, typingMs } = require("./antiBan");
const webhooks = require("../webhooks/webhookService");

/*
 Sends queued messages. One message at a time per WhatsApp number, with
 human-like pacing (random gaps, rests, typing indicator), an hourly cap,
 and a WhatsApp-existence check before the first message to a number.
 Content is deleted the moment a message is finished.

 Queue state lives in MongoDB, so nothing is lost on restart; a message
 left "sending" by a crash goes back to the queue after 5 minutes.
*/
const MAX_ATTEMPTS = 3;
const TICK_MS = 1000;

const state = {
  timer: null,
  ticking: false,
  busy: new Set(), // userIds currently sending
  nextAt: new Map(), // userId -> earliest time for the next message
  inRow: new Map(), // userId -> messages sent since the last rest
  lastMaintenance: 0,
};

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function finish(msg, status, error = null, waMessageId = null) {
  const now = new Date();
  await mediaStore.remove(msg.media?.fileId);
  await Message.updateOne(
    { _id: msg._id },
    {
      $set: {
        status,
        error: error || undefined,
        waMessageId: waMessageId || undefined,
        sentAt: status === "sent" ? now : undefined,
        finishedAt: now,
        textEnc: null,
        "media.fileId": null,
        contentDeletedAt: now,
        lockedAt: null,
        sendStartedAt: null,
      },
    },
  );

  if (status === "sent" || status === "failed") {
    webhooks
      .emit(msg.userId, `message.${status}`, {
        messageId: String(msg._id),
        to: msg.to,
        type: msg.type,
        status,
        error: error || null,
        sentAt: status === "sent" ? now : null,
      })
      .catch(() => {});
  }
}

async function retryOrFail(msg, code, message) {
  const attempts = msg.attempts + 1;

  if (attempts >= MAX_ATTEMPTS) {
    await Message.updateOne({ _id: msg._id }, { $set: { attempts } });
    await finish({ ...msg.toObject(), attempts }, "failed", { code, message: String(message).slice(0, 200) });
    return;
  }

  await Message.updateOne(
    { _id: msg._id },
    {
      $set: {
        status: "queued",
        attempts,
        lockedAt: null,
        notBefore: new Date(Date.now() + 30 * 1000 * attempts),
        error: { code, message: String(message).slice(0, 200) },
      },
    },
  );
}

// WhatsApp JID of a number, or null when it is not on WhatsApp (cached 7 days).
async function resolveRecipient(socket, number) {
  const cached = await WaContact.findOne({ number }).lean();
  if (cached) return cached.exists ? cached.jid || `${number}@s.whatsapp.net` : null;

  const [found] = (await socket.onWhatsApp(`${number}@s.whatsapp.net`)) || [];
  const exists = !!found?.exists;

  await WaContact.updateOne(
    { number },
    { $set: { exists, jid: found?.jid || null, checkedAt: new Date() } },
    { upsert: true },
  );

  return exists ? found.jid || `${number}@s.whatsapp.net` : null;
}

async function buildContent(msg) {
  const text = msg.textEnc ? decrypt(msg.textEnc) : "";
  if (msg.type === "text") return { content: { text }, length: text.length };

  const buffer = await mediaStore.load(msg.media.fileId);
  const { mime, fileName } = msg.media;
  const caption = text || undefined;

  const content = {
    image: { image: buffer, caption, mimetype: mime },
    video: { video: buffer, caption, mimetype: mime },
    audio: { audio: buffer, mimetype: mime, ptt: false },
    document: { document: buffer, mimetype: mime, fileName, caption },
  }[msg.type];

  return { content, length: text.length };
}

async function showTyping(socket, jid, length) {
  if (env.WA_TYPING !== "true") return;
  try {
    await socket.sendPresenceUpdate("composing", jid);
    await sleep(typingMs(length));
    await socket.sendPresenceUpdate("paused", jid);
  } catch {
    /* presence is cosmetic */
  }
}

function pace(userId) {
  const count = (state.inRow.get(userId) || 0) + 1;
  state.inRow.set(userId, count);
  state.nextAt.set(userId, Date.now() + nextGap(count));
}

async function sendNext(userId) {
  const socket = wa.socketForUser(userId);
  if (!socket) {
    state.nextAt.set(userId, Date.now() + 15 * 1000); // wait for the connection
    return;
  }

  const sentLastHour = await Message.countDocuments({
    userId,
    status: "sent",
    sentAt: { $gte: new Date(Date.now() - 60 * 60 * 1000) },
  });
  if (sentLastHour >= env.WA_HOURLY_CAP) {
    state.nextAt.set(userId, Date.now() + 60 * 1000);
    return;
  }

  const msg = await Message.findOneAndUpdate(
    { userId, status: "queued", notBefore: { $lte: new Date() } },
    { $set: { status: "sending", lockedAt: new Date() } },
    { sort: { createdAt: 1 }, returnDocument: "after" },
  );
  if (!msg) return;

  try {
    if (!(await subs.getCurrent(userId))) {
      await finish(msg, "failed", { code: "PLAN_EXPIRED", message: "The plan expired before this message was sent." });
      return;
    }

    let jid;
    try {
      jid = await resolveRecipient(socket, msg.to);
    } catch (err) {
      await retryOrFail(msg, "LOOKUP_FAILED", err.message);
      return;
    }

    if (!jid) {
      await finish(msg, "failed", { code: "NOT_ON_WHATSAPP", message: "This number is not on WhatsApp." });
      return;
    }

    try {
      const { content, length } = await buildContent(msg);
      await showTyping(socket, jid, length);
      await Message.updateOne({ _id: msg._id }, { $set: { sendStartedAt: new Date() } });
      const sent = await socket.sendMessage(jid, content);
      await finish(msg, "sent", null, sent?.key?.id);
    } catch (err) {
      logger.warn({ err: err.message, message: String(msg._id) }, "WhatsApp send failed");
      await retryOrFail(msg, "SEND_FAILED", err.message);
    }
  } finally {
    pace(userId);
  }
}

async function maintenance(now = new Date()) {
  // Crash recovery for messages stuck in "sending" for 5+ minutes:
  // - never handed to WhatsApp -> back to the queue;
  // - handed to WhatsApp -> may already be delivered, so it is NOT sent
  //   again (duplicates annoy recipients and are a ban signal).
  const stale = new Date(now.getTime() - 5 * 60 * 1000);
  await Message.updateMany(
    { status: "sending", lockedAt: { $lt: stale }, sendStartedAt: null },
    { $set: { status: "queued", lockedAt: null } },
  );
  const interrupted = await Message.find({ status: "sending", lockedAt: { $lt: stale }, sendStartedAt: { $ne: null } }).limit(500);
  for (const msg of interrupted) {
    await finish(msg, "failed", {
      code: "INTERRUPTED",
      message: "Sending was interrupted; it may or may not have been delivered, so it was not sent again.",
    });
  }

  // Messages that could not be sent in time (number disconnected) expire.
  const expired = await Message.find({
    status: "queued",
    createdAt: { $lt: new Date(now.getTime() - env.WA_QUEUE_EXPIRE_HOURS * 60 * 60 * 1000) },
  }).limit(500);

  for (const msg of expired) {
    await finish(msg, "failed", {
      code: "EXPIRED",
      message: `Not sent within ${env.WA_QUEUE_EXPIRE_HOURS} hours (WhatsApp was not connected).`,
    });
  }
}

async function tick() {
  if (state.ticking) return;
  state.ticking = true;

  try {
    if (Date.now() - state.lastMaintenance > 60 * 1000) {
      state.lastMaintenance = Date.now();
      await maintenance();
    }

    const now = Date.now();
    const userIds = (await Message.distinct("userId", { status: "queued", notBefore: { $lte: new Date() } })).map(String);

    await Promise.all(
      userIds
        .filter((id) => !state.busy.has(id) && (state.nextAt.get(id) || 0) <= now)
        .map(async (id) => {
          state.busy.add(id);
          try {
            await sendNext(id);
          } catch (err) {
            logger.error({ err: err.message }, "Send worker error");
          } finally {
            state.busy.delete(id);
          }
        }),
    );
  } finally {
    state.ticking = false;
  }
}

function start() {
  if (state.timer) return;
  state.timer = setInterval(() => {
    tick().catch((err) => logger.error({ err: err.message }, "Send worker tick failed"));
  }, TICK_MS);
  state.timer.unref?.();
}

function stop() {
  clearInterval(state.timer);
  state.timer = null;
}

// For tests: forget pacing state.
function reset() {
  state.busy.clear();
  state.nextAt.clear();
  state.inRow.clear();
  state.lastMaintenance = 0;
}

module.exports = { start, stop, tick, maintenance, reset, _state: state };
