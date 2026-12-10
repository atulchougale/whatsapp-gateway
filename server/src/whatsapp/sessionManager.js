const pino = require("pino");
const QRCode = require("qrcode");
const env = require("../config/env");
const logger = require("../config/logger");
const WaSession = require("../models/WaSession");
const User = require("../models/User");
const AppError = require("../utils/AppError");
const { maskMobile } = require("../utils/phone");
const subs = require("../services/subscriptionService");
const notify = require("../services/notifyService");
const { audit } = require("../services/auditService");
const baileys = require("./baileys");
const { useMongoAuthState, clearAuthState, hasPairedCreds } = require("./mongoAuthState");
const Message = require("../models/Message");
const webhooks = require("../webhooks/webhookService");

/*
 Runs every WhatsApp connection (users' registered numbers and the admin's
 system number).

 - Only the user's registered mobile may be linked: if another number scans
   the QR, that device is logged out at once and its keys are deleted.
 - QR codes live only in memory and expire after WA_PAIRING_TTL_MINUTES.
 - Credentials are stored encrypted in MongoDB (mongoAuthState), so
   sessions survive restarts and redeploys.
 - Plan expired -> socket closed, keys kept ("paused"); renewed -> resumed;
   still expired after WA_PAUSED_LOGOUT_DAYS -> keys deleted.
 - Low-noise socket settings: no presence, no history sync, groups /
   broadcasts / channels ignored, nothing stored.
*/

const MAX_RECONNECT_ATTEMPTS = 8;
const RECONNECT_BASE_MS = 3000;
const DAY_MS = 24 * 60 * 60 * 1000;
const MISMATCH_LOCK_AFTER = 3;

const silentLogger = pino({ level: "silent" });
const records = new Map(); // WaSession id -> live record
let waVersion = null;

/* ------------------------------------------------------------------ */
/* helpers                                                            */
/* ------------------------------------------------------------------ */

function numberFromJid(jid) {
  return String(jid || "").split("@")[0].split(":")[0];
}

function reasons() {
  const { DisconnectReason: R } = baileys.getLib();
  return {
    loggedOut: new Set([R.loggedOut, R.forbidden, R.badSession]),
    restart: R.restartRequired,
    replaced: R.connectionReplaced,
  };
}

async function getVersion() {
  if (baileys.isFake()) return null;
  if (waVersion) return waVersion;

  try {
    const { version } = await baileys.getLib().fetchLatestBaileysVersion();
    waVersion = version;
  } catch {
    logger.warn("Could not fetch the latest WhatsApp Web version; using the Baileys default.");
  }

  return waVersion;
}

/*
 Removes this linked device from the WhatsApp account and waits for the
 server's acknowledgement before closing. (Baileys' logout() closes the
 connection right after sending, so the removal can be lost and the device
 stays listed on the phone.) Returns true when WhatsApp confirmed it.
*/
async function unlinkDevice(socket, sessionId) {
  const jid = socket.user?.id || socket.authState?.creds?.me?.id;

  if (jid && typeof socket.query === "function") {
    try {
      await socket.query(
        {
          tag: "iq",
          attrs: { to: "s.whatsapp.net", type: "set", xmlns: "md" },
          content: [{ tag: "remove-companion-device", attrs: { jid, reason: "user_initiated" } }],
        },
        15000,
      );
      try { socket.end?.(undefined); } catch { /* closed */ }
      return true;
    } catch (err) {
      logger.warn({ err: err.message, session: sessionId }, "WhatsApp did not confirm the device removal; using logout()");
    }
  }

  try {
    await socket.logout();
  } catch (err) {
    logger.warn({ err: err.message, session: sessionId }, "WhatsApp logout failed");
    return false;
  }
  return !!jid;
}

// Webhook for user sessions only; never blocks or throws.
function sessionEvent(owner, userId, event, data) {
  if (owner !== "user" || !userId) return;
  webhooks.emit(userId, event, data).catch(() => {});
}

function toMillis(ts) {
  if (ts && typeof ts === "object" && typeof ts.toNumber === "function") return ts.toNumber() * 1000;
  const n = Number(ts);
  return Number.isFinite(n) && n > 0 ? n * 1000 : Date.now();
}

const INCOMING_TYPES = {
  conversation: "text",
  extendedTextMessage: "text",
  imageMessage: "image",
  videoMessage: "video",
  audioMessage: "audio",
  documentMessage: "document",
  stickerMessage: "sticker",
  locationMessage: "location",
  contactMessage: "contact",
  reactionMessage: "reaction",
};

// Delivery / read receipts for messages this user sent.
async function onReceipts(rec, updates) {
  for (const { key, update } of updates || []) {
    if (!key?.fromMe || !key.id || typeof update?.status !== "number") continue;

    // WebMessageInfo.Status: 3 = delivered, 4 = read, 5 = played
    const field = update.status >= 4 ? "readAt" : update.status === 3 ? "deliveredAt" : null;
    if (!field) continue;

    const now = new Date();
    const msg = await Message.findOneAndUpdate(
      { userId: rec.userId, waMessageId: key.id, [field]: null },
      { $set: { [field]: now } },
      { returnDocument: "after" },
    );
    if (!msg) continue;

    if (field === "readAt" && !msg.deliveredAt) {
      await Message.updateOne({ _id: msg._id }, { $set: { deliveredAt: now } });
    }

    sessionEvent(rec.owner, rec.userId, field === "readAt" ? "message.read" : "message.delivered", {
      messageId: msg._id.toString(),
      to: msg.to,
      type: msg.type,
      at: now,
    });
  }
}

// Incoming 1:1 messages -> "message.received" (only if someone subscribed).
// Nothing is stored; text is passed to the webhook and dropped.
async function onIncoming(rec, { messages, type }, ignored) {
  if (type !== "notify" || !messages?.length) return;
  if (!(await webhooks.hasSubscribers(rec.userId, "message.received"))) return;

  for (const m of messages) {
    if (!m?.key || m.key.fromMe || !m.message) continue;

    const remote = m.key.remoteJid || "";
    if (ignored(remote)) continue;

    const pnJid = remote.endsWith("@lid") ? m.key.remoteJidAlt || m.key.senderPn || "" : remote;
    if (!pnJid.endsWith("@s.whatsapp.net")) continue;

    const content = m.message.ephemeralMessage?.message || m.message.viewOnceMessage?.message || m.message;
    const kind = Object.keys(content).find((k) => k !== "messageContextInfo");
    if (!kind || kind === "protocolMessage" || kind === "senderKeyDistributionMessage") continue;

    const text =
      content.conversation ||
      content.extendedTextMessage?.text ||
      content.imageMessage?.caption ||
      content.videoMessage?.caption ||
      content.documentMessage?.caption ||
      null;

    sessionEvent(rec.owner, rec.userId, "message.received", {
      from: numberFromJid(pnJid),
      type: INCOMING_TYPES[kind] || "other",
      text: text ? String(text).slice(0, 4096) : null,
      pushName: m.pushName || null,
      waMessageId: m.key.id,
      timestamp: new Date(toMillis(m.messageTimestamp)),
    });
  }
}

function setStatus(id, fields) {
  return WaSession.updateOne({ _id: id }, { $set: fields });
}

function stopRecord(rec) {
  rec.stopped = true;
  rec.connected = false;
  clearTimeout(rec.timer);
  clearTimeout(rec.pairingTimer);

  try { rec.socket?.end?.(undefined); } catch { /* already closed */ }
  try { rec.socket?.ws?.close?.(); } catch { /* already closed */ }

  rec.socket = null;
  rec.qr = null;

  if (records.get(rec.id) === rec) records.delete(rec.id);
  if (rec.owner === "system") notify.setWhatsAppSender(null);
}

/* ------------------------------------------------------------------ */
/* socket lifecycle                                                   */
/* ------------------------------------------------------------------ */

async function launch(doc, { pairing = false } = {}) {
  const id = String(doc._id);
  const old = records.get(id);
  if (old) stopRecord(old);

  const rec = {
    id,
    owner: doc.owner,
    userId: doc.userId ? String(doc.userId) : null,
    expectedMobile: doc.expectedMobile,
    pairing,
    socket: null,
    creds: null,
    qr: null,
    qrAt: null,
    attempts: 0,
    timer: null,
    pairingTimer: null,
    connected: false,
    stopped: false,
  };

  records.set(id, rec);

  if (pairing) {
    rec.pairingTimer = setTimeout(() => {
      pairingExpired(rec).catch((err) => logger.error({ err: err.message }, "Pairing expiry failed"));
    }, env.WA_PAIRING_TTL_MINUTES * 60 * 1000);
    rec.pairingTimer.unref?.();
  }

  await connect(rec);
  return rec;
}

async function connect(rec) {
  const { state, saveCreds } = await useMongoAuthState(rec.id);
  if (rec.stopped) return;

  const l = baileys.getLib();
  const version = await getVersion();
  rec.creds = state.creds;

  const ignored = (jid) =>
    !jid || jid === "status@broadcast" || !!l.isJidGroup?.(jid) || !!l.isJidBroadcast?.(jid) || !!l.isJidNewsletter?.(jid);

  const socket = baileys.makeSocket({
    auth: {
      creds: state.creds,
      keys: l.makeCacheableSignalKeyStore ? l.makeCacheableSignalKeyStore(state.keys, silentLogger) : state.keys,
    },
    ...(version ? { version } : {}),
    logger: silentLogger,
    browser: l.Browsers?.ubuntu ? l.Browsers.ubuntu("Chrome") : ["Ubuntu", "Chrome", "22.04.4"],
    markOnlineOnConnect: false,
    syncFullHistory: false,
    generateHighQualityLinkPreview: false,
    shouldIgnoreJid: ignored,
    getMessage: async () => undefined,
  });

  rec.socket = socket;

  socket.ev.on("creds.update", saveCreds);

  if (rec.owner === "user") {
    socket.ev.on("messages.update", (updates) => {
      if (rec.stopped || rec.socket !== socket) return;
      onReceipts(rec, updates).catch((err) => logger.warn({ err: err.message }, "Receipt handling failed"));
    });
    socket.ev.on("messages.upsert", (upsert) => {
      if (rec.stopped || rec.socket !== socket) return;
      onIncoming(rec, upsert, ignored).catch((err) => logger.warn({ err: err.message }, "Incoming message handling failed"));
    });
  }
  socket.ev.on("connection.update", (update) => {
    if (rec.stopped || rec.socket !== socket) return;
    onUpdate(rec, socket, update).catch((err) =>
      logger.error({ err: err.message, session: rec.id }, "WhatsApp connection update failed"),
    );
  });
}

async function onUpdate(rec, socket, { connection, qr, lastDisconnect }) {
  if (qr) {
    rec.qr = qr;
    rec.qrAt = new Date();
  }

  if (connection === "open") await onOpen(rec, socket);
  if (connection === "close") await onClose(rec, lastDisconnect);
}

async function onOpen(rec, socket) {
  const number = numberFromJid(socket.user?.id);

  if (rec.owner === "user" && number !== rec.expectedMobile) {
    await onMismatch(rec, socket, number);
    return;
  }

  const firstPair = rec.pairing;
  clearTimeout(rec.pairingTimer);
  rec.pairing = false;
  rec.qr = null;
  rec.attempts = 0;
  rec.connected = true;

  const now = new Date();
  await setStatus(rec.id, {
    status: "connected",
    phone: number,
    jid: `${number}@s.whatsapp.net`,
    displayName: socket.user?.name || null,
    lastError: null,
    connectedAt: now,
    pausedAt: null,
    ...(firstPair ? { pairedAt: now, mismatchCount: 0, mismatchWindowStart: null } : {}),
  });

  if (rec.owner === "system") notify.setWhatsAppSender(sendSystemText);

  if (firstPair) {
    await audit(null, {
      action: "whatsapp.paired",
      actorRole: "system",
      targetType: "wa_session",
      targetId: rec.id,
      meta: { owner: rec.owner, userId: rec.userId, phone: maskMobile(number) },
    });
  }

  sessionEvent(rec.owner, rec.userId, "session.connected", { status: "connected", phone: number });
  logger.info({ session: rec.id, owner: rec.owner, phone: maskMobile(number) }, "WhatsApp connected");
}

async function onMismatch(rec, socket, scanned) {
  // Ignore the close event caused by our own logout.
  rec.stopped = true;

  const removed = await unlinkDevice(socket, rec.id);

  stopRecord(rec);
  await clearAuthState(rec.id);

  const doc = await WaSession.findById(rec.id);
  const now = new Date();
  const fresh = doc.mismatchWindowStart && now - doc.mismatchWindowStart < DAY_MS;
  const count = fresh ? doc.mismatchCount + 1 : 1;

  await setStatus(rec.id, {
    status: "mismatch",
    phone: null,
    jid: null,
    displayName: null,
    lastError: `The scanned number ${maskMobile(scanned)} is not your registered number. Scan the QR with the WhatsApp account of ${maskMobile(rec.expectedMobile)}.`,
    mismatchCount: count,
    mismatchWindowStart: fresh ? doc.mismatchWindowStart : now,
    ...(count >= MISMATCH_LOCK_AFTER ? { pairingLockedUntil: new Date(now.getTime() + DAY_MS) } : {}),
  });

  logger.warn({ session: rec.id, scanned: maskMobile(scanned), deviceRemoved: removed }, "WhatsApp number mismatch: device unlinked");

  await audit(null, {
    action: "whatsapp.number_mismatch",
    actorRole: "system",
    targetType: "wa_session",
    targetId: rec.id,
    meta: { userId: rec.userId, scanned: maskMobile(scanned), count, deviceRemoved: removed },
  });
}

async function onClose(rec, lastDisconnect) {
  const code = lastDisconnect?.error?.output?.statusCode;
  const r = reasons();
  const paired = !!rec.creds?.me?.id;
  const now = new Date();

  rec.connected = false;
  rec.socket = null;
  if (rec.owner === "system") notify.setWhatsAppSender(null);

  if (r.loggedOut.has(code)) {
    stopRecord(rec);
    await clearAuthState(rec.id);
    await setStatus(rec.id, {
      status: "logged_out",
      lastError: "WhatsApp logged this device out. Scan the QR code again.",
      disconnectedAt: now,
    });
    sessionEvent(rec.owner, rec.userId, "session.disconnected", { status: "logged_out", reason: "logged_out_by_whatsapp" });
    return;
  }

  // WhatsApp stops sending QR codes after ~1-2 minutes: while our pairing
  // window is still open, fetch a fresh set instead of giving up.
  if (!paired && code !== r.restart && rec.pairing && !rec.stopped) {
    rec.qr = null;
    rec.timer = setTimeout(() => {
      rec.timer = null;
      if (!rec.stopped && rec.pairing) {
        connect(rec).catch((err) => logger.error({ err: err.message, session: rec.id }, "WhatsApp QR refresh failed"));
      }
    }, 500);
    rec.timer.unref?.();
    return;
  }

  // QR shown but never scanned (WhatsApp closes it after a while).
  if (!paired && code !== r.restart) {
    stopRecord(rec);
    await clearAuthState(rec.id);
    await setStatus(rec.id, { status: "idle", lastError: "The QR code expired. Start again." });
    return;
  }

  if (code === r.replaced) {
    stopRecord(rec);
    await setStatus(rec.id, {
      status: "disconnected",
      lastError: "Another WhatsApp Web connection replaced this one.",
      disconnectedAt: now,
    });
    sessionEvent(rec.owner, rec.userId, "session.disconnected", { status: "disconnected", reason: "replaced" });
    return;
  }

  if (rec.attempts >= MAX_RECONNECT_ATTEMPTS) {
    stopRecord(rec);
    await setStatus(rec.id, { status: "disconnected", lastError: "Could not reconnect to WhatsApp.", disconnectedAt: now });
    sessionEvent(rec.owner, rec.userId, "session.disconnected", { status: "disconnected", reason: "connection_lost" });
    return;
  }

  rec.attempts += 1;

  // restartRequired right after a QR scan is normal: reconnect at once.
  if (code !== r.restart) {
    await setStatus(rec.id, { status: "reconnecting", disconnectedAt: now });
  }

  const delay = code === r.restart ? 300 : Math.min(RECONNECT_BASE_MS * 2 ** (rec.attempts - 1), 60000);
  rec.timer = setTimeout(() => {
    rec.timer = null;
    if (!rec.stopped) {
      connect(rec).catch((err) => logger.error({ err: err.message, session: rec.id }, "WhatsApp reconnect failed"));
    }
  }, delay);
  rec.timer.unref?.();
}

async function pairingExpired(rec) {
  if (rec.stopped || !rec.pairing || rec.creds?.me?.id) return;

  stopRecord(rec);
  await clearAuthState(rec.id);
  await setStatus(rec.id, { status: "idle", lastError: "The QR code expired. Start again." });
}

/* ------------------------------------------------------------------ */
/* system number                                                      */
/* ------------------------------------------------------------------ */

function liveSystemRecord() {
  for (const rec of records.values()) {
    if (rec.owner === "system" && rec.connected && rec.socket) return rec;
  }
  return null;
}

// Plugged into notifyService for OTPs and reminders.
async function sendSystemText(mobile, text) {
  const rec = liveSystemRecord();
  if (!rec) throw new Error("System WhatsApp number is not connected.");

  const jid = `${mobile}@s.whatsapp.net`;
  const [found] = (await rec.socket.onWhatsApp(jid)) || [];

  // Messaging numbers that are not on WhatsApp is a ban signal.
  if (!found?.exists) throw new Error("This number is not on WhatsApp.");

  await rec.socket.sendMessage(found.jid || jid, { text });
}

/* ------------------------------------------------------------------ */
/* public API                                                         */
/* ------------------------------------------------------------------ */

function getDoc(owner, userId = null) {
  return WaSession.findOne({ owner, userId: owner === "system" ? null : userId });
}

async function ensureDoc(owner, user) {
  const userId = owner === "system" ? null : user._id;

  return WaSession.findOneAndUpdate(
    { owner, userId },
    {
      $setOnInsert: { owner, userId },
      ...(owner === "user" ? { $set: { expectedMobile: user.mobile } } : {}),
    },
    { upsert: true, returnDocument: "after" },
  );
}

function liveRecord(doc) {
  return doc ? records.get(String(doc._id)) || null : null;
}

function isConnected(doc) {
  const rec = liveRecord(doc);
  return !!(rec && rec.connected && !rec.stopped);
}

function countPairing() {
  let n = 0;
  for (const rec of records.values()) if (rec.pairing && !rec.stopped) n += 1;
  return n;
}

/*
 Starts a fresh QR login. Any saved login of this session is discarded.
 Reuses the running pairing if a QR is already being shown.
*/
async function startPairing(owner, user = null) {
  const doc = await ensureDoc(owner, user);
  const now = new Date();

  if (doc.pairingLockedUntil && doc.pairingLockedUntil > now) {
    throw AppError.tooMany(
      "Too many scans from a wrong number. QR login is locked for 24 hours. Contact support if you need help.",
      "PAIRING_LOCKED",
    );
  }

  const rec = liveRecord(doc);
  if (rec?.connected) throw AppError.conflict("WhatsApp is already connected.", "ALREADY_CONNECTED");
  if (rec?.pairing && !rec.stopped) return doc;

  if (countPairing() >= env.WA_MAX_PENDING_PAIRINGS) {
    throw AppError.unavailable("Too many QR logins are in progress. Please try again in a few minutes.", "PAIRING_BUSY");
  }

  if (rec) stopRecord(rec);
  await clearAuthState(doc._id);
  await setStatus(doc._id, {
    status: "pairing",
    pairingStartedAt: now,
    lastError: null,
    phone: null,
    jid: null,
    displayName: null,
    pausedAt: null,
  });

  await launch(doc, { pairing: true });
  return WaSession.findById(doc._id);
}

// Reconnects with the saved login (after a restart, a pause or a drop).
async function reconnect(doc) {
  const rec = liveRecord(doc);
  if (rec && !rec.stopped) return;

  if (!(await hasPairedCreds(doc._id))) {
    throw AppError.badRequest("No saved WhatsApp login. Scan the QR code to connect.", "NOT_PAIRED");
  }

  await setStatus(doc._id, { status: "reconnecting", pausedAt: null, lastError: null });
  await launch(doc);
}

// Unlinks the device (when connected) and deletes the saved login.
async function disconnect(doc, { logout = true, status = "idle", reason = null } = {}) {
  const rec = liveRecord(doc);

  if (rec) {
    rec.stopped = true;
    if (logout && rec.socket && rec.connected) {
      await unlinkDevice(rec.socket, rec.id);
    }
    stopRecord(rec);
  }

  await clearAuthState(doc._id);
  await setStatus(doc._id, {
    status,
    phone: null,
    jid: null,
    displayName: null,
    lastError: reason,
    disconnectedAt: new Date(),
    pausedAt: null,
  });
  sessionEvent(doc.owner, doc.userId, "session.disconnected", { status, reason: reason || "disconnected" });
}

// Closes the socket but keeps the saved login (plan expired, user blocked).
async function pause(doc, reason = "Your plan has expired. Renew it to reconnect WhatsApp.") {
  const rec = liveRecord(doc);
  if (rec) stopRecord(rec);

  await setStatus(doc._id, { status: "paused", pausedAt: doc.pausedAt || new Date(), lastError: reason });
  sessionEvent(doc.owner, doc.userId, "session.disconnected", { status: "paused", reason });
}

async function pauseUser(userId, reason) {
  const doc = await getDoc("user", userId);
  if (doc && !["idle", "logged_out", "mismatch", "paused"].includes(doc.status)) {
    await pause(doc, reason);
  }
}

async function view(doc) {
  if (!doc) return { status: "idle", qr: null };

  const rec = liveRecord(doc);
  const showQr = !!(rec?.pairing && rec.qr && !rec.stopped);

  return {
    status: doc.status,
    phone: doc.phone,
    displayName: doc.displayName,
    pairedAt: doc.pairedAt || null,
    connectedAt: doc.connectedAt || null,
    lastError: doc.lastError,
    pairingLockedUntil: doc.pairingLockedUntil && doc.pairingLockedUntil > new Date() ? doc.pairingLockedUntil : null,
    qr: showQr ? await QRCode.toDataURL(rec.qr, { margin: 1, width: 300 }) : null,
    qrExpiresAt:
      showQr && doc.pairingStartedAt
        ? new Date(doc.pairingStartedAt.getTime() + env.WA_PAIRING_TTL_MINUTES * 60 * 1000)
        : null,
  };
}

async function userMayRun(userId, now = new Date()) {
  const user = await User.findById(userId).select("status");
  if (!user || user.status !== "active") return false;
  return !!(await subs.getCurrent(userId, now));
}

// On startup: reconnect saved sessions (QRs in progress cannot survive).
async function restoreAll() {
  await WaSession.updateMany(
    { status: "pairing" },
    { $set: { status: "idle", lastError: "The server restarted. Start the QR login again." } },
  );

  const docs = await WaSession.find({ status: { $in: ["connected", "reconnecting"] } });
  let restored = 0;

  for (const doc of docs) {
    try {
      if (doc.owner === "user" && !(await userMayRun(doc.userId))) {
        await pause(doc);
        continue;
      }

      if (!(await hasPairedCreds(doc._id))) {
        await setStatus(doc._id, { status: "logged_out", lastError: "Saved login not found. Scan the QR code again." });
        continue;
      }

      await launch(doc);
      restored += 1;
    } catch (err) {
      logger.error({ err: err.message, session: String(doc._id) }, "Could not restore WhatsApp session");
    }
  }

  logger.info(`Restored ${restored} WhatsApp session(s).`);
  return restored;
}

// Hourly: pause sessions of expired plans, resume renewed ones, and delete
// logins that stayed expired for WA_PAUSED_LOGOUT_DAYS.
async function enforceSubscriptions(now = new Date()) {
  const result = { paused: 0, resumed: 0, loggedOut: 0 };

  const running = await WaSession.find({ owner: "user", status: { $in: ["connected", "reconnecting", "disconnected"] } });
  for (const doc of running) {
    if (!(await userMayRun(doc.userId, now))) {
      await pause(doc);
      result.paused += 1;
    }
  }

  const cutoff = new Date(now.getTime() - env.WA_PAUSED_LOGOUT_DAYS * DAY_MS);
  const paused = await WaSession.find({ owner: "user", status: "paused" });

  for (const doc of paused) {
    if (await userMayRun(doc.userId, now)) {
      try {
        await reconnect(doc);
        result.resumed += 1;
      } catch (err) {
        logger.warn({ err: err.message, session: String(doc._id) }, "Could not resume WhatsApp session");
      }
    } else if (doc.pausedAt && doc.pausedAt < cutoff) {
      await disconnect(doc, {
        logout: false,
        status: "logged_out",
        reason: `Logged out because the plan stayed expired for ${env.WA_PAUSED_LOGOUT_DAYS} days.`,
      });
      result.loggedOut += 1;
    }
  }

  return result;
}

// The live socket of a user's connected number, or null.
function socketForUser(userId) {
  const id = String(userId);
  for (const rec of records.values()) {
    if (rec.owner === "user" && rec.userId === id && rec.connected && !rec.stopped && rec.socket) return rec.socket;
  }
  return null;
}

// On shutdown: close sockets, keep saved logins.
function stopAll() {
  for (const rec of Array.from(records.values())) stopRecord(rec);
}

module.exports = {
  getDoc,
  ensureDoc,
  startPairing,
  reconnect,
  disconnect,
  pause,
  pauseUser,
  view,
  isConnected,
  restoreAll,
  enforceSubscriptions,
  stopAll,
  liveRecord,
  sendSystemText,
  socketForUser,
  _records: records,
};
