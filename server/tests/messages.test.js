const { test, before, after, beforeEach, describe } = require("node:test");
const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
const mongoose = require("mongoose");
const request = require("supertest");
const { setup, teardown, clearDb, makeAccount } = require("./helpers");

let app;
let wa;
let worker;
let Plan;
let Subscription;
let WaSession;
let Message;
let UsageDaily;
let WaContact;
let antiBan;
const sockets = [];

function fakeSocket(opts) {
  const ev = new EventEmitter();
  const s = {
    ev,
    opts,
    user: null,
    sent: [],
    lookups: 0,
    onWhatsAppResult: (jid) => [{ exists: true, jid }],
    failSends: 0,
    logout: async () => {},
    end: () => {},
    ws: { close() {} },
    onWhatsApp: async (jid) => {
      s.lookups += 1;
      return s.onWhatsAppResult(jid);
    },
    sendPresenceUpdate: async () => {},
    sendMessage: async (jid, content) => {
      if (s.failSends > 0) {
        s.failSends -= 1;
        throw new Error("socket hiccup");
      }
      s.sent.push({ jid, content });
      return { key: { id: `WAID${s.sent.length}` } };
    },
  };
  sockets.push(s);
  setImmediate(() => ev.emit("connection.update", { qr: "QR" }));
  return s;
}

const last = () => sockets[sockets.length - 1];

async function waitFor(fn, ms = 3000) {
  const end = Date.now() + ms;
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() > end) throw new Error("waitFor timed out");
    await new Promise((r) => setTimeout(r, 20));
  }
}

before(async () => {
  app = await setup();
  require("../src/whatsapp/baileys").setSocketFactory(fakeSocket);
  wa = require("../src/whatsapp/sessionManager");
  worker = require("../src/whatsapp/sendWorker");
  Plan = require("../src/models/Plan");
  Subscription = require("../src/models/Subscription");
  WaSession = require("../src/models/WaSession");
  Message = require("../src/models/Message");
  UsageDaily = require("../src/models/UsageDaily");
  WaContact = require("../src/models/WaContact");
  antiBan = require("../src/whatsapp/antiBan");
});

after(async () => {
  wa.stopAll();
  await teardown();
});

beforeEach(async () => {
  wa.stopAll();
  worker.reset();
  sockets.length = 0;
  await clearDb();
});

const PAID_LIMITS = { textPerDay: 500, mediaAllowed: true, mediaPerDay: 100, maxMediaMB: 16 };

// A connected user with an API token. `limits` go into the plan snapshot.
async function setupUser(limits = PAID_LIMITS, { pairedDaysAgo = 30 } = {}) {
  const acc = await makeAccount();
  const plan = await Plan.create({ code: `p_${Math.random().toString(36).slice(2, 10)}`, name: "Plan", durationType: "monthly", durationDays: 30, basePrice: 99900 });
  const sub = await Subscription.create({
    userId: acc.user._id, planId: plan._id, planSnapshot: { name: "Plan", durationDays: 30, limits },
    startAt: new Date(Date.now() - 864e5), endAt: new Date(Date.now() + 30 * 864e5), source: "payment",
  });

  await request(app).post("/api/whatsapp/session/pair").set(acc.auth).expect(201);
  const s = last();
  const id = `${acc.user.mobile}:3@s.whatsapp.net`;
  s.opts.auth.creds.me = { id };
  s.ev.emit("creds.update");
  s.user = { id, name: "Phone" };
  s.ev.emit("connection.update", { connection: "open" });
  await waitFor(async () => (await WaSession.findOne({ userId: acc.user._id }))?.status === "connected");
  await WaSession.updateOne({ userId: acc.user._id }, { pairedAt: new Date(Date.now() - pairedDaysAgo * 864e5) });

  const t = await request(app).post("/api/whatsapp/tokens").set(acc.auth).send({ name: "api" }).expect(201);
  return { ...acc, sub, socket: s, api: { Authorization: `Bearer ${t.body.data.token}` } };
}

const sendText = (api, body) => request(app).post("/api/v1/messages").set(api).send(body);

// Smallest valid PNG.
const PNG = Buffer.from(
  "89504E470D0A1A0A0000000D49484452000000010000000108060000001F15C4890000000D4944415478DA63F8FFFF3F0005FE02FEA7A6A4E30000000049454E44AE426082",
  "hex",
);

describe("text messages", () => {
  test("queued (encrypted), sent by the worker, content deleted", async () => {
    const u = await setupUser();
    const r = await sendText(u.api, { to: "+91 98765 43210", text: "Hello from the API" });
    assert.equal(r.status, 202);
    assert.equal(r.body.data.message.status, "queued");
    assert.equal(r.body.data.message.to, "919876543210");

    const queued = await Message.findById(r.body.data.message.id).lean();
    assert.match(queued.textEnc, /^v1:/);
    assert.ok(!queued.textEnc.includes("Hello"));

    await worker.tick();
    assert.equal(u.socket.sent.length, 1);
    assert.equal(u.socket.sent[0].jid, "919876543210@s.whatsapp.net");
    assert.equal(u.socket.sent[0].content.text, "Hello from the API");

    const done = await Message.findById(r.body.data.message.id).lean();
    assert.equal(done.status, "sent");
    assert.equal(done.waMessageId, "WAID1");
    assert.equal(done.textEnc, null);
    assert.ok(done.contentDeletedAt);

    const st = await request(app).get(`/api/v1/messages/${done._id}`).set(u.api);
    assert.equal(st.body.data.message.status, "sent");
    assert.ok(!JSON.stringify(st.body).includes("Hello"), "content never returned");
  });

  test("numbers not on WhatsApp are never messaged; lookup is cached", async () => {
    const u = await setupUser();
    u.socket.onWhatsAppResult = () => [];
    const r = await sendText(u.api, { to: "919800000001", text: "hi" });
    await worker.tick();

    const m = await Message.findById(r.body.data.message.id);
    assert.equal(m.status, "failed");
    assert.equal(m.error.code, "NOT_ON_WHATSAPP");
    assert.equal(u.socket.sent.length, 0);

    await sendText(u.api, { to: "919800000001", text: "again" });
    await worker.tick();
    assert.equal(u.socket.lookups, 1, "second message used the cache");
    assert.equal(await WaContact.countDocuments({}), 1);
  });

  test("invalid recipient and missing text are rejected", async () => {
    const u = await setupUser();
    assert.equal((await sendText(u.api, { to: "12345678", text: "x" })).status, 400);
    assert.equal((await sendText(u.api, { to: "919876543210", text: "" })).status, 400);
    assert.equal((await sendText(u.api, { to: "919876543210", text: "x", extra: 1 })).status, 400);
  });

  test("WhatsApp not connected: 409", async () => {
    const u = await setupUser();
    await request(app).delete("/api/whatsapp/session").set(u.auth).expect(200);
    const r = await sendText(u.api, { to: "919876543210", text: "x" });
    assert.equal(r.status, 409);
    assert.equal(r.body.code, "WHATSAPP_NOT_CONNECTED");
  });

  test("Idempotency-Key: the same request is accepted once", async () => {
    const u = await setupUser();
    const a = await sendText(u.api, { to: "919876543210", text: "x" }).set("Idempotency-Key", "order-1001-confirm");
    const b = await sendText(u.api, { to: "919876543210", text: "x" }).set("Idempotency-Key", "order-1001-confirm");
    assert.equal(a.status, 202);
    assert.equal(b.status, 200);
    assert.equal(b.body.data.duplicate, true);
    assert.equal(a.body.data.message.id, b.body.data.message.id);
    assert.equal(await Message.countDocuments({}), 1);
  });

  test("transient send errors are retried, then marked failed after 3 attempts", async () => {
    const u = await setupUser();
    u.socket.failSends = 5;
    const r = await sendText(u.api, { to: "919876543210", text: "x" });

    for (let i = 0; i < 3; i++) {
      await Message.updateOne({ _id: r.body.data.message.id }, { notBefore: new Date(0) });
      worker.reset();
      await worker.tick();
    }
    const m = await Message.findById(r.body.data.message.id);
    assert.equal(m.status, "failed");
    assert.equal(m.error.code, "SEND_FAILED");
    assert.equal(m.attempts, 3);
    assert.equal(m.textEnc, null);
  });

  test("plan expired while queued: not sent", async () => {
    const u = await setupUser();
    const r = await sendText(u.api, { to: "919876543210", text: "x" });
    await Subscription.updateOne({ _id: u.sub._id }, { endAt: new Date(Date.now() - 1000) });
    await worker.tick();
    const m = await Message.findById(r.body.data.message.id);
    assert.equal(m.status, "failed");
    assert.equal(m.error.code, "PLAN_EXPIRED");
    assert.equal(u.socket.sent.length, 0);
  });

  test("maintenance: stale 'sending' goes back to queue; old queued messages expire", async () => {
    const u = await setupUser();
    const a = await sendText(u.api, { to: "919876543210", text: "a" });
    const b = await sendText(u.api, { to: "919876543211", text: "b" });
    await Message.updateOne({ _id: a.body.data.message.id }, { status: "sending", lockedAt: new Date(Date.now() - 10 * 60e3) });
    await Message.collection.updateOne({ _id: new mongoose.Types.ObjectId(b.body.data.message.id) }, { $set: { createdAt: new Date(Date.now() - 25 * 3600e3) } });

    await worker.maintenance();
    assert.equal((await Message.findById(a.body.data.message.id)).status, "queued");
    const exp = await Message.findById(b.body.data.message.id);
    assert.equal(exp.status, "failed");
    assert.equal(exp.error.code, "EXPIRED");
  });

  test("crash after handing a message to WhatsApp: not sent again", async () => {
    const u = await setupUser();
    const r = await sendText(u.api, { to: "919876543210", text: "maybe delivered" });
    await Message.updateOne(
      { _id: r.body.data.message.id },
      { status: "sending", lockedAt: new Date(Date.now() - 10 * 60e3), sendStartedAt: new Date(Date.now() - 10 * 60e3) },
    );
    await worker.maintenance();
    await worker.tick();
    const m = await Message.findById(r.body.data.message.id);
    assert.equal(m.status, "failed");
    assert.equal(m.error.code, "INTERRUPTED");
    assert.equal(m.textEnc, null);
    assert.equal(u.socket.sent.length, 0);
  });

  test("cancel a queued message gives the quota back", async () => {
    const u = await setupUser({ textPerDay: 1 });
    const r = await sendText(u.api, { to: "919876543210", text: "x" });
    assert.equal((await sendText(u.api, { to: "919876543210", text: "y" })).status, 429);

    const c = await request(app).delete(`/api/v1/messages/${r.body.data.message.id}`).set(u.api);
    assert.equal(c.body.data.message.status, "cancelled");
    assert.equal((await sendText(u.api, { to: "919876543210", text: "z" })).status, 202);
  });

  test("users cannot see each other's messages", async () => {
    const a = await setupUser();
    const b = await setupUser();
    const r = await sendText(a.api, { to: "919876543210", text: "x" });
    assert.equal((await request(app).get(`/api/v1/messages/${r.body.data.message.id}`).set(b.api)).status, 404);
    assert.equal((await request(app).delete(`/api/v1/messages/${r.body.data.message.id}`).set(b.api)).status, 404);
    const list = await request(app).get("/api/v1/messages").set(b.api);
    assert.equal(list.body.data.total, 0);
  });

  test("dashboard can send with a login (no API token)", async () => {
    const u = await setupUser();
    const r = await request(app).post("/api/messages/text").set(u.auth).send({ to: "919876543210", text: "from panel" });
    assert.equal(r.status, 202);
    assert.equal(r.body.data.message.source, "panel");
    const logs = await request(app).get("/api/messages").set(u.auth);
    assert.equal(logs.body.data.total, 1);
  });
});

describe("limits and anti-ban", () => {
  test("trial: text only, total message cap", async () => {
    const u = await setupUser({ messagesTotal: 2, mediaAllowed: false });
    assert.equal((await sendText(u.api, { to: "919876543210", text: "1" })).status, 202);
    assert.equal((await sendText(u.api, { to: "919876543210", text: "2" })).status, 202);
    const third = await sendText(u.api, { to: "919876543210", text: "3" });
    assert.equal(third.status, 429);
    assert.equal(third.body.code, "PLAN_MESSAGE_LIMIT");

    const media = await request(app).post("/api/v1/messages/media").set(u.api).field("to", "919876543210").attach("file", PNG, "a.png");
    assert.equal(media.status, 403);
    assert.equal(media.body.code, "MEDIA_NOT_ALLOWED");
  });

  test("plan daily text cap", async () => {
    const u = await setupUser({ textPerDay: 2 });
    await sendText(u.api, { to: "919876543210", text: "1" }).expect(202);
    await sendText(u.api, { to: "919876543210", text: "2" }).expect(202);
    const r = await sendText(u.api, { to: "919876543210", text: "3" });
    assert.equal(r.status, 429);
    assert.equal(r.body.code, "DAILY_LIMIT");
  });

  test("warm-up: a newly linked number has a low daily safety cap", async () => {
    const u = await setupUser(PAID_LIMITS, { pairedDaysAgo: 0 });
    await UsageDaily.create({ userId: u.user._id, day: antiBan.dayKey(), text: 50 });
    const r = await sendText(u.api, { to: "919876543210", text: "x" });
    assert.equal(r.status, 429);
    assert.equal(r.body.code, "DAILY_SAFETY_LIMIT");
  });

  test("warm-up caps grow over the first week and never pass the hard cap", () => {
    const now = new Date();
    const ago = (d) => new Date(now.getTime() - d * 864e5);
    assert.equal(antiBan.warmupCap(ago(0), now), 50);
    assert.equal(antiBan.warmupCap(ago(1.5), now), 100);
    assert.equal(antiBan.warmupCap(ago(2.5), now), 200);
    assert.equal(antiBan.warmupCap(ago(5), now), 400);
    assert.equal(antiBan.warmupCap(ago(30), now), 1000);
  });

  test("new recipients per day are capped; existing recipients still work", async () => {
    const u = await setupUser(PAID_LIMITS, { pairedDaysAgo: 0 }); // warm-up: 50 new recipients
    await sendText(u.api, { to: "919876543210", text: "first" }).expect(202);
    await UsageDaily.updateOne({ userId: u.user._id, day: antiBan.dayKey() }, { recipients: 50 });

    const fresh = await sendText(u.api, { to: "919876543299", text: "x" });
    assert.equal(fresh.status, 429);
    assert.equal(fresh.body.code, "NEW_RECIPIENT_LIMIT");
    assert.equal((await sendText(u.api, { to: "919876543210", text: "again" })).status, 202);
  });

  test("parallel requests cannot pass the daily cap", async () => {
    const u = await setupUser({ textPerDay: 3 });
    const results = await Promise.all(
      Array.from({ length: 8 }, (_, i) => sendText(u.api, { to: "919876543210", text: `m${i}` })),
    );
    assert.equal(results.filter((r) => r.status === 202).length, 3);
    assert.equal(await Message.countDocuments({}), 3);
  });

  test("pacing: random gaps, a longer rest every N messages", () => {
    const env = require("../src/config/env");
    const old = { ...env };
    Object.assign(env, { WA_MIN_GAP_MS: 4000, WA_MAX_GAP_MS: 10000, WA_REST_EVERY: 20, WA_REST_MIN_MS: 30000, WA_REST_MAX_MS: 90000 });
    try {
      for (let i = 1; i < 20; i++) {
        const g = antiBan.nextGap(i);
        assert.ok(g >= 4000 && g <= 10000);
      }
      const rest = antiBan.nextGap(20);
      assert.ok(rest >= 30000 && rest <= 90000);
    } finally {
      Object.assign(env, old);
    }
  });

  test("one message at a time per number", async () => {
    const env = require("../src/config/env");
    const u = await setupUser();
    await sendText(u.api, { to: "919876543210", text: "1" });
    await sendText(u.api, { to: "919876543211", text: "2" });
    const old = env.WA_MIN_GAP_MS;
    env.WA_MIN_GAP_MS = 60000;
    env.WA_MAX_GAP_MS = 60000;
    try {
      await worker.tick();
      await worker.tick();
      assert.equal(u.socket.sent.length, 1, "second message waits for the gap");
    } finally {
      env.WA_MIN_GAP_MS = old;
      env.WA_MAX_GAP_MS = 0;
    }
  });

  test("usage endpoint shows today's numbers", async () => {
    const u = await setupUser({ textPerDay: 10, mediaAllowed: true, mediaPerDay: 5, maxMediaMB: 8 });
    await sendText(u.api, { to: "919876543210", text: "1" });
    const r = await request(app).get("/api/v1/usage").set(u.api);
    assert.equal(r.body.data.used.text, 1);
    assert.equal(r.body.data.limits.text, 10);
    assert.equal(r.body.data.limits.media, 5);
    assert.equal(r.body.data.plan.maxMediaMB, 8);
  });
});

describe("media", () => {
  test("image: stored encrypted, sent with the original bytes, then deleted", async () => {
    const u = await setupUser();
    const r = await request(app)
      .post("/api/v1/messages/media")
      .set(u.api)
      .field("to", "919876543210")
      .field("caption", "Invoice photo")
      .attach("file", PNG, "photo.png");
    assert.equal(r.status, 202, JSON.stringify(r.body));
    assert.equal(r.body.data.message.type, "image");

    const chunk = await mongoose.connection.db.collection("media.chunks").findOne({});
    assert.ok(chunk, "media stored");
    assert.ok(!Buffer.from(chunk.data.buffer).includes(PNG.subarray(0, 8)), "stored encrypted");

    await worker.tick();
    const sent = u.socket.sent[0];
    assert.ok(Buffer.isBuffer(sent.content.image));
    assert.ok(sent.content.image.equals(PNG));
    assert.equal(sent.content.caption, "Invoice photo");
    assert.equal(sent.content.mimetype, "image/png");
    assert.equal(await mongoose.connection.db.collection("media.files").countDocuments(), 0, "deleted after send");
  });

  test("document keeps a safe file name", async () => {
    const u = await setupUser();
    const pdf = Buffer.concat([Buffer.from("%PDF-1.4\n"), Buffer.alloc(100, 32)]);
    await request(app).post("/api/v1/messages/media").set(u.api).field("to", "919876543210").attach("file", pdf, "../../etc/bill<1>.pdf").expect(202);
    await worker.tick();
    const c = u.socket.sent[0].content;
    assert.equal(c.mimetype, "application/pdf");
    assert.equal(c.fileName, "bill_1_.pdf");
  });

  test("files are checked by content, not by name", async () => {
    const u = await setupUser();
    const exe = Buffer.concat([Buffer.from("MZ"), Buffer.alloc(200)]);
    const r = await request(app).post("/api/v1/messages/media").set(u.api).field("to", "919876543210").attach("file", exe, "photo.jpg");
    assert.equal(r.status, 415);
    assert.equal(r.body.code, "UNSUPPORTED_MEDIA");
  });

  test("plan media size limit", async () => {
    const u = await setupUser({ mediaAllowed: true, maxMediaMB: 1 });
    const big = Buffer.concat([PNG, Buffer.alloc(1.5 * 1024 * 1024)]);
    const r = await request(app).post("/api/v1/messages/media").set(u.api).field("to", "919876543210").attach("file", big, "big.png");
    assert.equal(r.status, 413);
  });
});

describe("admin", () => {
  test("admin sees message metadata and stats; users cannot", async () => {
    const admin = await makeAccount("admin");
    const u = await setupUser();
    await sendText(u.api, { to: "919876543210", text: "secret text" });
    await worker.tick();

    const list = await request(app).get("/api/admin/messages").set(admin.auth);
    assert.equal(list.status, 200);
    assert.equal(list.body.data.items[0].status, "sent");
    assert.ok(!JSON.stringify(list.body).includes("secret text"));

    const stats = await request(app).get("/api/admin/stats").set(admin.auth);
    assert.equal(stats.body.data.messagesLast24h.sent, 1);
    assert.equal(stats.body.data.whatsappSessions.connected, 1);

    assert.equal((await request(app).get("/api/admin/stats").set(u.auth)).status, 401);
  });
});
