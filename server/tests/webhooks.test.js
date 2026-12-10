const { test, before, after, beforeEach, describe } = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const http = require("node:http");
const { EventEmitter } = require("node:events");
const request = require("supertest");

process.env.WEBHOOK_ALLOW_PRIVATE = "true"; // the receiver below runs on localhost
const { setup, teardown, clearDb, makeAccount } = require("./helpers");

let app;
let env;
let wa;
let worker;
let webhooks;
let safe;
let Plan;
let Subscription;
let WaSession;
let Message;
let WebhookEndpoint;
let WebhookDelivery;
const sockets = [];

/* ---------- local receiver ---------- */
const received = [];
let respondWith = 200;
let receiver;
let receiverUrl;

function fakeSocket(opts) {
  const ev = new EventEmitter();
  const s = {
    ev, opts, user: null, sent: [],
    logout: async () => {}, end: () => {}, ws: { close() {} },
    onWhatsApp: async (jid) => [{ exists: true, jid }],
    sendPresenceUpdate: async () => {},
    sendMessage: async (jid, content) => {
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
  env = require("../src/config/env");
  require("../src/whatsapp/baileys").setSocketFactory(fakeSocket);
  wa = require("../src/whatsapp/sessionManager");
  worker = require("../src/whatsapp/sendWorker");
  webhooks = require("../src/webhooks/webhookService");
  safe = require("../src/webhooks/safeRequest");
  Plan = require("../src/models/Plan");
  Subscription = require("../src/models/Subscription");
  WaSession = require("../src/models/WaSession");
  Message = require("../src/models/Message");
  WebhookEndpoint = require("../src/models/WebhookEndpoint");
  WebhookDelivery = require("../src/models/WebhookDelivery");

  receiver = http.createServer((req, res) => {
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => {
      received.push({ headers: req.headers, body });
      if (respondWith === 302) {
        res.writeHead(302, { Location: "http://169.254.169.254/latest/meta-data" });
        return res.end();
      }
      res.writeHead(respondWith);
      res.end("ok");
    });
  });
  await new Promise((r) => receiver.listen(8080, "127.0.0.1", r));
  receiverUrl = "http://127.0.0.1:8080/hook";
});

after(async () => {
  wa.stopAll();
  receiver.close();
  await teardown();
});

beforeEach(async () => {
  wa.stopAll();
  worker.reset();
  sockets.length = 0;
  received.length = 0;
  respondWith = 200;
  env.WEBHOOK_ALLOW_PRIVATE = "true";
  await clearDb();
});

async function userWithPlan(limits = { textPerDay: 500, webhooksAllowed: true }) {
  const acc = await makeAccount();
  const plan = await Plan.create({ code: `p_${Math.random().toString(36).slice(2, 10)}`, name: "Plan", durationType: "monthly", durationDays: 30, basePrice: 99900 });
  await Subscription.create({
    userId: acc.user._id, planId: plan._id, planSnapshot: { name: "Plan", durationDays: 30, limits },
    startAt: new Date(Date.now() - 864e5), endAt: new Date(Date.now() + 30 * 864e5), source: "payment",
  });
  return acc;
}

async function connect(acc) {
  await request(app).post("/api/whatsapp/session/pair").set(acc.auth).expect(201);
  const s = last();
  const id = `${acc.user.mobile}:3@s.whatsapp.net`;
  s.opts.auth.creds.me = { id };
  s.ev.emit("creds.update");
  s.user = { id, name: "Phone" };
  s.ev.emit("connection.update", { connection: "open" });
  await waitFor(async () => (await WaSession.findOne({ userId: acc.user._id }))?.status === "connected");
  await WaSession.updateOne({ userId: acc.user._id }, { pairedAt: new Date(Date.now() - 30 * 864e5) });
  return s;
}

async function addEndpoint(acc, events = WebhookEndpoint.EVENTS) {
  const r = await request(app).post("/api/webhook-endpoints").set(acc.auth).send({ url: receiverUrl, events });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  return r.body.data;
}

function verify(secret, { headers, body }) {
  const expected = "sha256=" + crypto.createHmac("sha256", secret).update(`${headers["x-webhook-timestamp"]}.${body}`).digest("hex");
  return expected === headers["x-webhook-signature"];
}

describe("SSRF protection", () => {
  test("private, loopback, metadata and mapped addresses are not public", () => {
    for (const ip of ["127.0.0.1", "10.1.2.3", "172.20.0.1", "192.168.1.1", "169.254.169.254", "100.64.0.1", "0.0.0.0",
      "::1", "::", "fe80::1", "fd00::1", "::ffff:127.0.0.1", "::ffff:169.254.169.254", "224.0.0.1"]) {
      assert.equal(safe.isPublicAddress(ip), false, ip);
    }
    for (const ip of ["8.8.8.8", "1.1.1.1", "2606:4700:4700::1111"]) assert.equal(safe.isPublicAddress(ip), true, ip);
  });

  test("URLs to private networks, odd ports, credentials or other schemes are rejected", async () => {
    env.WEBHOOK_ALLOW_PRIVATE = "false";
    const acc = await userWithPlan();
    for (const url of [
      "http://127.0.0.1:8080/hook", "http://localhost/hook", "http://169.254.169.254/latest", "http://[::1]/x",
      "http://10.0.0.5/x", "http://2130706433/x", "http://0x7f000001/x", "https://example.com:22/x",
      "https://user:pass@example.com/x", "ftp://example.com/x", "file:///etc/passwd", "http://foo.internal/x",
    ]) {
      const r = await request(app).post("/api/webhook-endpoints").set(acc.auth).send({ url, events: ["message.sent"] });
      assert.equal(r.status, 400, url);
    }
    assert.equal(await WebhookEndpoint.countDocuments(), 0);
  });

  test("an endpoint whose address turns private later is refused at send time", async () => {
    const acc = await userWithPlan();
    const { endpoint } = await addEndpoint(acc, ["message.sent"]);
    env.WEBHOOK_ALLOW_PRIVATE = "false";
    const r = await request(app).post(`/api/webhook-endpoints/${endpoint.id}/test`).set(acc.auth).expect(200);
    assert.equal(r.body.data.delivered, false);
    assert.equal(received.length, 0);
  });

  test("redirects are not followed", async () => {
    const acc = await userWithPlan();
    const { endpoint } = await addEndpoint(acc, ["message.sent"]);
    respondWith = 302;
    const r = await request(app).post(`/api/webhook-endpoints/${endpoint.id}/test`).set(acc.auth).expect(200);
    assert.equal(r.body.data.delivered, false);
    assert.equal(r.body.data.responseStatus, 302);
    assert.equal(received.length, 1);
  });
});

describe("endpoints API", () => {
  test("plan without webhooks or no plan: refused", async () => {
    const noHooks = await userWithPlan({ textPerDay: 50, webhooksAllowed: false });
    let r = await request(app).post("/api/webhook-endpoints").set(noHooks.auth).send({ url: receiverUrl, events: ["message.sent"] });
    assert.equal(r.status, 403);
    assert.equal(r.body.code, "WEBHOOKS_NOT_ALLOWED");

    const noPlan = await makeAccount();
    r = await request(app).post("/api/webhook-endpoints").set(noPlan.auth).send({ url: receiverUrl, events: ["message.sent"] });
    assert.equal(r.status, 402);
  });

  test("secret shown once, stored encrypted; rotate gives a new one; limit enforced", async () => {
    const acc = await userWithPlan();
    const { endpoint, secret } = await addEndpoint(acc);
    assert.match(secret, /^whsec_/);

    const stored = await WebhookEndpoint.findById(endpoint.id).lean();
    assert.ok(!stored.secretEnc.includes(secret.slice(6)));

    const list = await request(app).get("/api/webhook-endpoints").set(acc.auth).expect(200);
    assert.ok(!JSON.stringify(list.body).includes(secret));
    assert.ok(!JSON.stringify(list.body).includes(stored.secretEnc));

    const rot = await request(app).post(`/api/webhook-endpoints/${endpoint.id}/rotate-secret`).set(acc.auth).expect(200);
    assert.notEqual(rot.body.data.secret, secret);

    await addEndpoint(acc);
    await addEndpoint(acc);
    const r = await request(app).post("/api/webhook-endpoints").set(acc.auth).send({ url: receiverUrl, events: ["message.sent"] });
    assert.equal(r.status, 409);
  });

  test("other users' webhooks cannot be read, changed or deleted", async () => {
    const a = await userWithPlan();
    const b = await userWithPlan();
    const { endpoint } = await addEndpoint(a);
    await request(app).patch(`/api/webhook-endpoints/${endpoint.id}`).set(b.auth).send({ isActive: false }).expect(404);
    await request(app).delete(`/api/webhook-endpoints/${endpoint.id}`).set(b.auth).expect(404);
    await request(app).get(`/api/webhook-endpoints/${endpoint.id}/deliveries`).set(b.auth).expect(404);
    await request(app).post(`/api/webhook-endpoints/${endpoint.id}/test`).set(b.auth).expect(404);
  });

  test("unknown events and extra fields are rejected", async () => {
    const acc = await userWithPlan();
    let r = await request(app).post("/api/webhook-endpoints").set(acc.auth).send({ url: receiverUrl, events: ["everything"] });
    assert.equal(r.status, 400);
    r = await request(app).post("/api/webhook-endpoints").set(acc.auth).send({ url: receiverUrl, events: ["message.sent"], userId: "x" });
    assert.equal(r.status, 400);
  });
});

describe("delivery", () => {
  test("message.sent: signed, no message content, payload deleted after delivery", async () => {
    const acc = await userWithPlan();
    const s = await connect(acc);
    const { secret } = await addEndpoint(acc, ["message.sent"]);
    const t = await request(app).post("/api/whatsapp/tokens").set(acc.auth).send({ name: "api" }).expect(201);

    await request(app).post("/api/v1/messages").set({ Authorization: `Bearer ${t.body.data.token}` }).send({ to: "919876543210", text: "SECRET TEXT" }).expect(202);
    await worker.tick();
    assert.equal(s.sent.length, 1);

    await waitFor(async () => (await WebhookDelivery.countDocuments({ event: "message.sent" })) === 1);
    await webhooks.tick();
    assert.equal(received.length, 1);

    const call = received[0];
    assert.ok(verify(secret, call), "signature verifies");
    assert.ok(!verify("whsec_wrong", call));
    const payload = JSON.parse(call.body);
    assert.equal(payload.event, "message.sent");
    assert.equal(call.headers["x-webhook-id"], payload.id);
    assert.equal(payload.data.to, "919876543210");
    assert.ok(!call.body.includes("SECRET TEXT"));

    const d = await WebhookDelivery.findOne({ event: "message.sent" }).lean();
    assert.equal(d.status, "delivered");
    assert.equal(d.payloadEnc, null);
  });

  test("only subscribed events are sent", async () => {
    const acc = await userWithPlan();
    await addEndpoint(acc, ["message.failed"]);
    await webhooks.emit(acc.user._id, "message.sent", { x: 1 });
    assert.equal(await WebhookDelivery.countDocuments(), 0);
  });

  test("failures retry with backoff, then fail; endpoint switched off after 20 failures in a row", async () => {
    const acc = await userWithPlan();
    const { endpoint } = await addEndpoint(acc, ["message.sent"]);
    respondWith = 500;

    await webhooks.emit(acc.user._id, "message.sent", { n: 1 });
    await webhooks.tick();
    let d = await WebhookDelivery.findOne().lean();
    assert.equal(d.status, "pending");
    assert.equal(d.attempts, 1);
    assert.ok(d.nextAttemptAt > new Date(Date.now() + 50e3), "waits about a minute");

    for (let i = 1; i < webhooks.MAX_ATTEMPTS; i++) {
      await WebhookDelivery.updateOne({ _id: d._id }, { nextAttemptAt: new Date() });
      await webhooks.tick();
    }
    d = await WebhookDelivery.findById(d._id).lean();
    assert.equal(d.status, "failed");
    assert.equal(d.attempts, webhooks.MAX_ATTEMPTS);
    assert.equal(d.payloadEnc, null);

    await WebhookEndpoint.updateOne({ _id: endpoint.id }, { consecutiveFailures: webhooks.DISABLE_AFTER - 1 });
    await webhooks.emit(acc.user._id, "message.sent", { n: 2 });
    await webhooks.tick();
    const ep = await WebhookEndpoint.findById(endpoint.id);
    assert.equal(ep.isActive, false);
    assert.ok(ep.disabledReason);

    respondWith = 200;
    const on = await request(app).patch(`/api/webhook-endpoints/${endpoint.id}`).set(acc.auth).send({ isActive: true }).expect(200);
    assert.equal(on.body.data.endpoint.consecutiveFailures, 0);
  });

  test("plan expired: queued deliveries are dropped, nothing sent", async () => {
    const acc = await userWithPlan();
    await addEndpoint(acc, ["message.sent"]);
    await webhooks.emit(acc.user._id, "message.sent", { n: 1 });
    await Subscription.updateMany({ userId: acc.user._id }, { endAt: new Date(Date.now() - 1000) });
    await webhooks.tick();
    assert.equal(received.length, 0);
    assert.equal((await WebhookDelivery.findOne().lean()).status, "failed");
  });

  test("delivered and read receipts update the message and fire events", async () => {
    const acc = await userWithPlan();
    const s = await connect(acc);
    await addEndpoint(acc, ["message.delivered", "message.read"]);
    const t = await request(app).post("/api/whatsapp/tokens").set(acc.auth).send({ name: "api" }).expect(201);
    const r = await request(app).post("/api/v1/messages").set({ Authorization: `Bearer ${t.body.data.token}` }).send({ to: "919876543210", text: "hi" }).expect(202);
    await worker.tick();

    s.ev.emit("messages.update", [{ key: { id: "WAID1", fromMe: true, remoteJid: "919876543210@s.whatsapp.net" }, update: { status: 3 } }]);
    await waitFor(async () => (await Message.findById(r.body.data.message.id))?.deliveredAt);
    s.ev.emit("messages.update", [{ key: { id: "WAID1", fromMe: true }, update: { status: 4 } }]);
    s.ev.emit("messages.update", [{ key: { id: "WAID1", fromMe: true }, update: { status: 4 } }]); // repeat: ignored
    await waitFor(async () => (await Message.findById(r.body.data.message.id))?.readAt);
    await waitFor(async () => (await WebhookDelivery.countDocuments()) === 2);

    await webhooks.tick();
    assert.deepEqual(received.map((c) => JSON.parse(c.body).event).sort(), ["message.delivered", "message.read"]);
    const st = await request(app).get(`/api/v1/messages/${r.body.data.message.id}`).set({ Authorization: `Bearer ${t.body.data.token}` });
    assert.ok(st.body.data.message.readAt);
  });

  test("incoming 1:1 messages fire message.received; groups and own messages ignored; nothing stored", async () => {
    const acc = await userWithPlan();
    const s = await connect(acc);
    await addEndpoint(acc, ["message.received"]);

    s.ev.emit("messages.upsert", {
      type: "notify",
      messages: [
        { key: { id: "IN1", fromMe: false, remoteJid: "919811111111@s.whatsapp.net" }, message: { conversation: "Hello gateway" }, pushName: "Ravi", messageTimestamp: 1796890000 },
        { key: { id: "IN2", fromMe: false, remoteJid: "12345@g.us" }, message: { conversation: "group" } },
        { key: { id: "IN3", fromMe: true, remoteJid: "919811111111@s.whatsapp.net" }, message: { conversation: "mine" } },
        { key: { id: "IN4", fromMe: false, remoteJid: "status@broadcast" }, message: { conversation: "status" } },
        { key: { id: "IN5", fromMe: false, remoteJid: "55555@lid", remoteJidAlt: "919822222222@s.whatsapp.net" }, message: { imageMessage: { caption: "pic" } } },
      ],
    });
    await waitFor(async () => (await WebhookDelivery.countDocuments()) === 2);
    await webhooks.tick();

    const events = received.map((c) => JSON.parse(c.body).data);
    assert.deepEqual(events.map((e) => e.from).sort(), ["919811111111", "919822222222"]);
    const text = events.find((e) => e.from === "919811111111");
    assert.equal(text.text, "Hello gateway");
    assert.equal(text.type, "text");
    assert.equal(events.find((e) => e.from === "919822222222").type, "image");
    assert.equal(await Message.countDocuments(), 0);
    assert.equal((await WebhookDelivery.find().lean()).every((d) => d.payloadEnc === null), true);
  });

  test("session.connected and session.disconnected", async () => {
    const acc = await userWithPlan();
    await addEndpoint(acc, ["session.connected", "session.disconnected"]);
    await connect(acc);
    await waitFor(async () => (await WebhookDelivery.countDocuments({ event: "session.connected" })) === 1);
    await request(app).delete("/api/whatsapp/session").set(acc.auth).expect(200);
    await waitFor(async () => (await WebhookDelivery.countDocuments({ event: "session.disconnected" })) === 1);
  });

  test("test button delivers a signed webhook.test", async () => {
    const acc = await userWithPlan();
    const { endpoint, secret } = await addEndpoint(acc, ["message.sent"]);
    const r = await request(app).post(`/api/webhook-endpoints/${endpoint.id}/test`).set(acc.auth).expect(200);
    assert.equal(r.body.data.delivered, true);
    assert.equal(JSON.parse(received[0].body).event, "webhook.test");
    assert.ok(verify(secret, received[0]));
    const log = await request(app).get(`/api/webhook-endpoints/${endpoint.id}/deliveries`).set(acc.auth).expect(200);
    assert.equal(log.body.data.deliveries[0].status, "delivered");
  });
});
