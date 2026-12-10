const Message = require("../models/Message");
const Subscription = require("../models/Subscription");
const UsageDaily = require("../models/UsageDaily");
const RecipientDay = require("../models/RecipientDay");
const AppError = require("../utils/AppError");
const { encrypt } = require("../utils/crypto");
const { normalizeMobile, isValidMobile } = require("../utils/phone");
const { capsFor, dayKey } = require("../whatsapp/antiBan");
const mediaStore = require("../whatsapp/mediaStore");
const wa = require("../whatsapp/sessionManager");

/*
 Accepts a message into the queue (202). Every limit is reserved
 atomically in MongoDB, so parallel requests cannot go over a cap; if a
 later step fails, the reservations made so far are given back.
*/
const MAX_TEXT = 4096;
const MAX_CAPTION = 1024;

function normalizeRecipient(input) {
  let digits = String(input || "").trim();
  if (digits.startsWith("+")) digits = digits.slice(1);
  if (digits.startsWith("00")) digits = digits.slice(2);
  digits = normalizeMobile(digits);

  if (!isValidMobile(digits)) {
    throw AppError.badRequest("Invalid recipient number. Use the full number with country code, e.g. 919876543210.", "INVALID_RECIPIENT");
  }
  return digits;
}

async function sessionFor(userId) {
  const doc = await wa.getDoc("user", userId);
  if (!doc || !["connected", "reconnecting"].includes(doc.status)) {
    throw AppError.conflict("Your WhatsApp number is not connected. Scan the QR code in your dashboard.", "WHATSAPP_NOT_CONNECTED");
  }
  return doc;
}

async function enqueue({ user, subscription, to, text = "", media = null, tokenId = null, source = "api", idempotencyKey }) {
  const recipient = normalizeRecipient(to);
  const session = await sessionFor(user._id);
  const limits = subscription.planSnapshot?.limits || {};
  const isMedia = !!media;
  const body = String(text || "");

  if (!isMedia && !body.trim()) throw AppError.badRequest("Message text is required.", "TEXT_REQUIRED");
  if (!isMedia && body.length > MAX_TEXT) throw AppError.badRequest(`Text can be at most ${MAX_TEXT} characters.`, "TEXT_TOO_LONG");
  if (isMedia && body.length > MAX_CAPTION) throw AppError.badRequest(`Caption can be at most ${MAX_CAPTION} characters.`, "CAPTION_TOO_LONG");

  if (isMedia) {
    if (!limits.mediaAllowed) throw AppError.forbidden("Your plan does not include media messages. Upgrade to send media.", "MEDIA_NOT_ALLOWED");
    const maxBytes = (limits.maxMediaMB || 16) * 1024 * 1024;
    if (media.size > maxBytes) {
      throw new AppError(413, `Media can be at most ${limits.maxMediaMB || 16} MB on your plan.`, "MEDIA_TOO_LARGE");
    }
  }

  if (idempotencyKey) {
    const existing = await Message.findOne({ userId: user._id, idempotencyKey });
    if (existing) return { message: existing, duplicate: true };
  }

  const day = dayKey();
  const caps = capsFor(limits, session.pairedAt);
  const undo = [];
  const kind = isMedia ? "media" : "text";

  try {
    // 1. Whole-plan total (trial).
    if (caps.planTotal !== Infinity) {
      const ok = await Subscription.findOneAndUpdate(
        { _id: subscription._id, messagesUsed: { $lt: caps.planTotal } },
        { $inc: { messagesUsed: 1 } },
      );
      if (!ok) throw AppError.tooMany(`Your plan allows ${caps.planTotal} messages in total, and they are used up. Upgrade to continue.`, "PLAN_MESSAGE_LIMIT");
      undo.push(() => Subscription.updateOne({ _id: subscription._id }, { $inc: { messagesUsed: -1 } }));
    }

    // 2. Daily caps: plan cap for this kind, and the number's anti-ban cap.
    await UsageDaily.updateOne({ userId: user._id, day }, { $setOnInsert: { userId: user._id, day } }, { upsert: true });

    const kindCap = isMedia ? caps.media : caps.text;
    const dailyFilter = {
      userId: user._id,
      day,
      $expr: { $lt: [{ $add: ["$text", "$media"] }, caps.total === Infinity ? Number.MAX_SAFE_INTEGER : caps.total] },
      ...(kindCap !== Infinity ? { [kind]: { $lt: kindCap } } : {}),
    };
    const daily = await UsageDaily.findOneAndUpdate(dailyFilter, { $inc: { [kind]: 1 } });

    if (!daily) {
      const usage = await UsageDaily.findOne({ userId: user._id, day });
      const usedTotal = (usage?.text || 0) + (usage?.media || 0);
      if (usedTotal >= caps.total) {
        throw AppError.tooMany(
          `Daily safety limit of ${caps.total} messages reached for your number. New numbers start low and grow over the first week to avoid WhatsApp bans.`,
          "DAILY_SAFETY_LIMIT",
        );
      }
      throw AppError.tooMany(`Your plan allows ${kindCap} ${kind} messages per day. Try again tomorrow or upgrade.`, "DAILY_LIMIT");
    }
    undo.push(() => UsageDaily.updateOne({ userId: user._id, day }, { $inc: { [kind]: -1 } }));

    // 3. Distinct new recipients today.
    let newRecipient = false;
    try {
      await RecipientDay.create({ userId: user._id, day, to: recipient });
      newRecipient = true;
    } catch (err) {
      if (err?.code !== 11000) throw err;
    }

    if (newRecipient) {
      undo.push(() => RecipientDay.deleteOne({ userId: user._id, day, to: recipient }));
      const ok = await UsageDaily.findOneAndUpdate(
        { userId: user._id, day, recipients: { $lt: caps.recipients } },
        { $inc: { recipients: 1 } },
      );
      if (!ok) {
        throw AppError.tooMany(
          `You can message at most ${caps.recipients} different numbers per day. This protects your number from being banned.`,
          "NEW_RECIPIENT_LIMIT",
        );
      }
      undo.push(() => UsageDaily.updateOne({ userId: user._id, day }, { $inc: { recipients: -1 } }));
    }

    // 4. Store content (encrypted) and queue.
    let fileId = null;
    if (isMedia) {
      fileId = await mediaStore.save(media.buffer, { userId: user._id });
      undo.push(() => mediaStore.remove(fileId));
    }

    try {
      const message = await Message.create({
        userId: user._id,
        subscriptionId: subscription._id,
        tokenId,
        source,
        to: recipient,
        type: isMedia ? media.type : "text",
        textEnc: body ? encrypt(body) : null,
        media: isMedia ? { fileId, mime: media.mime, fileName: media.fileName, size: media.size } : undefined,
        usageDay: day,
        newRecipient,
        idempotencyKey: idempotencyKey || undefined,
      });
      return { message, duplicate: false };
    } catch (err) {
      // Same Idempotency-Key sent twice at the same moment.
      if (err?.code === 11000 && idempotencyKey) {
        await rollback(undo);
        return { message: await Message.findOne({ userId: user._id, idempotencyKey }), duplicate: true };
      }
      throw err;
    }
  } catch (err) {
    await rollback(undo);
    throw err;
  }
}

async function rollback(undo) {
  for (const fn of undo.reverse()) {
    try {
      await fn();
    } catch {
      /* best effort */
    }
  }
  undo.length = 0;
}

// Cancels a queued message and gives its quota back.
async function cancel(userId, messageId) {
  const msg = await Message.findOneAndUpdate(
    { _id: messageId, userId, status: "queued" },
    { $set: { status: "cancelled", finishedAt: new Date(), textEnc: null, contentDeletedAt: new Date() } },
  );

  if (!msg) {
    const exists = await Message.exists({ _id: messageId, userId });
    if (!exists) throw AppError.notFound("Message not found.");
    throw AppError.conflict("Only queued messages can be cancelled.", "NOT_CANCELLABLE");
  }

  await mediaStore.remove(msg.media?.fileId);
  const kind = msg.type === "text" ? "text" : "media";
  await UsageDaily.updateOne({ userId, day: msg.usageDay }, { $inc: { [kind]: -1 } });
  if (msg.subscriptionId) {
    await Subscription.updateOne({ _id: msg.subscriptionId, messagesUsed: { $gt: 0 } }, { $inc: { messagesUsed: -1 } });
  }

  return Message.findById(msg._id);
}

async function usageSummary(userId, subscription) {
  const doc = await wa.getDoc("user", userId);
  const limits = subscription?.planSnapshot?.limits || {};
  const caps = capsFor(limits, doc?.pairedAt);
  const day = dayKey();
  const usage = await UsageDaily.findOne({ userId, day });
  const cap = (n) => (n === Infinity ? null : n);

  return {
    day,
    used: { text: usage?.text || 0, media: usage?.media || 0, newRecipients: usage?.recipients || 0 },
    limits: {
      text: cap(caps.text),
      media: cap(caps.media),
      dailySafety: cap(caps.total),
      newRecipients: cap(caps.recipients),
    },
    plan: {
      messagesUsed: subscription?.messagesUsed || 0,
      messagesTotal: cap(caps.planTotal),
      mediaAllowed: !!limits.mediaAllowed,
      maxMediaMB: limits.mediaAllowed ? limits.maxMediaMB || 16 : 0,
    },
  };
}

module.exports = { enqueue, cancel, usageSummary, normalizeRecipient, MAX_TEXT, MAX_CAPTION };
