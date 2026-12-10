const { test, before, after, beforeEach, describe } = require("node:test");
const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
const request = require("supertest");
const { setup, teardown, clearDb, makeAccount } = require("./helpers");

let app;
let wa;
let Plan;
let Subscription;
let WaSession;
let WaAuthKey;
let notify;
const sockets = [];

// A stand-in for a Baileys socket: emits a QR, then whatever the test says.
function fakeSocket(opts) {
  const ev = new EventEmitter();
  const s = {
    ev,
    opts,
    user: null,
    sent: [],
    loggedOut: false,
    ended: false,
    logout: async () => { s.loggedOut = true; },
    end: () => { s.ended = true; },
    ws: { close() {} },
    onWhatsApp: async (jid) => [{ exists: true, jid }],
    sendMessage: async (jid, msg) => { s.sent.push({ jid, msg }); },
  };
  sockets.push(s);
  setImmediate(() => ev.emit("connection.update", { qr: `QR-${sockets.length}` }));
  return s;
}

const last = () => sockets[sockets.length - 1];

// Simulates scanning the QR with the WhatsApp account of `number`.
function scan(s, number) {
  const id = `${number}:7@s.whatsapp.net`;
  s.opts.auth.creds.me = { id, name: "Test" };
  s.ev.emit("creds.update");
  s.user = { id, name: "Test Phone" };
  s.ev.emit("connection.update", { connection: "open" });
}

async function waitFor(fn, ms = 3000) {
  const end = Date.now() + ms;
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() > end) throw new Error("waitFor timed out");
    await new Promise((r) => setTimeout(r, 20));
  }
}

const statusOf = async (userId) => (await WaSession.findOne({ owner: "user", userId }))?.status;

before(async () => {
  app = await setup();
  require("../src/whatsapp/baileys").setSocketFactory(fakeSocket);
  wa = require("../src/whatsapp/sessionManager");
  Plan = require("../src/models/Plan");
  Subscription = require("../src/models/Subscription");
  WaSession = require("../src/models/WaSession");
  WaAuthKey = require("../src/models/WaAuthKey");
  notify = require("../src/services/notifyService");
});

after(async () => {
  wa.stopAll();
  await teardown();
});

beforeEach(async () => {
  wa.stopAll();
  sockets.length = 0;
  await clearDb();
});

async function paidUser(extraDays = 30) {
  const acc = await makeAccount();
  const plan = await Plan.create({ code: `m_${Math.random().toString(36).slice(2, 10)}`, name: "Monthly", durationType: "monthly", durationDays: 30, basePrice: 99900 });
  await Subscription.create({
    userId: acc.user._id, planId: plan._id, planSnapshot: { name: "Monthly", durationDays: 30, limits: { textPerDay: 500 } },
    startAt: new Date(Date.now() - 864e5), endAt: new Date(Date.now() + extraDays * 864e5), source: "payment",
  });
  return acc;
}

async function connectedUser() {
  const acc = await paidUser();
  await request(app).post("/api/whatsapp/session/pair").set(acc.auth).expect(201);
  scan(last(), acc.user.mobile);
  await waitFor(async () => (await statusOf(acc.user._id)) === "connected");
  return acc;
}

describe("QR pairing", () => {
  test("needs an active plan", async () => {
    const { auth } = await makeAccount();
    const r = await request(app).post("/api/whatsapp/session/pair").set(auth);
    assert.equal(r.status, 402);
    assert.equal(r.body.code, "PLAN_REQUIRED");
  });

  test("QR is shown only to its owner", async () => {
    const a = await paidUser();
    const b = await paidUser();
    await request(app).post("/api/whatsapp/session/pair").set(a.auth).expect(201);

    const mine = await waitFor(async () => {
      const r = await request(app).get("/api/whatsapp/session").set(a.auth);
      return r.body.data.session.qr ? r : null;
    });
    assert.match(mine.body.data.session.qr, /^data:image\/png;base64,/);
    assert.equal(mine.headers["cache-control"], "no-store");

    const other = await request(app).get("/api/whatsapp/session").set(b.auth);
    assert.equal(other.body.data.session.qr, null);
  });

  test("scan from a different number: device logged out, keys deleted, no token", async () => {
    const acc = await paidUser();
    await request(app).post("/api/whatsapp/session/pair").set(acc.auth).expect(201);
    const s = last();
    scan(s, "919999999999");

    await waitFor(async () => (await statusOf(acc.user._id)) === "mismatch");
    assert.equal(s.loggedOut, true);
    assert.equal(await WaAuthKey.countDocuments({}), 0);

    const view = await request(app).get("/api/whatsapp/session").set(acc.auth);
    assert.match(view.body.data.session.lastError, /not your registered number/);
    assert.ok(!view.body.data.session.lastError.includes("919999999999"), "scanned number is masked");

    const t = await request(app).post("/api/whatsapp/tokens").set(acc.auth).send({ name: "x" });
    assert.equal(t.status, 409);
    assert.equal(t.body.code, "WHATSAPP_NOT_CONNECTED");
  });

  test("wrong number: removal is confirmed by WhatsApp before the socket closes", async () => {
    const acc = await paidUser();
    await request(app).post("/api/whatsapp/session/pair").set(acc.auth).expect(201);
    const s = last();
    const calls = [];
    s.query = async (node) => { calls.push({ node, endedBefore: s.ended }); return { tag: "iq", attrs: { type: "result" } }; };
    scan(s, "919999999999");

    await waitFor(async () => (await statusOf(acc.user._id)) === "mismatch");
    assert.equal(calls.length, 1);
    assert.equal(calls[0].endedBefore, false, "query sent while the socket was open");
    assert.equal(calls[0].node.content[0].tag, "remove-companion-device");
    assert.equal(calls[0].node.content[0].attrs.jid, "919999999999:7@s.whatsapp.net");
    assert.equal(s.loggedOut, false, "no fire-and-forget logout needed");
    assert.equal(s.ended, true);
  });

  test("three wrong-number scans lock QR login for 24 hours", async () => {
    const acc = await paidUser();
    for (let i = 0; i < 3; i++) {
      await request(app).post("/api/whatsapp/session/pair").set(acc.auth).expect(201);
      scan(last(), "919999999999");
      await waitFor(async () => (await statusOf(acc.user._id)) === "mismatch");
    }
    const r = await request(app).post("/api/whatsapp/session/pair").set(acc.auth);
    assert.equal(r.status, 429);
    assert.equal(r.body.code, "PAIRING_LOCKED");
  });

  test("WhatsApp closing the QR early: a fresh QR is fetched within the pairing window", async () => {
    const acc = await paidUser();
    await request(app).post("/api/whatsapp/session/pair").set(acc.auth).expect(201);
    const first = last();
    first.ev.emit("connection.update", { connection: "close", lastDisconnect: { error: { output: { statusCode: 408 } } } });

    await waitFor(() => sockets.length === 2 && sockets[1] !== first);
    assert.equal(await statusOf(acc.user._id), "pairing");
    scan(last(), acc.user.mobile);
    await waitFor(async () => (await statusOf(acc.user._id)) === "connected");
  });

  test("registered number connects; credentials are stored encrypted", async () => {
    const acc = await connectedUser();
    const view = await request(app).get("/api/whatsapp/session").set(acc.auth);
    assert.equal(view.body.data.session.status, "connected");
    assert.equal(view.body.data.session.phone, acc.user.mobile);
    assert.equal(view.body.data.session.qr, null);

    const creds = await waitFor(() => WaAuthKey.findOne({ type: "creds" }).lean());
    assert.match(creds.valueEnc, /^v1:/);
    assert.ok(!creds.valueEnc.includes("noiseKey") && !creds.valueEnc.includes(acc.user.mobile));
  });

  test("a second pair request while connected is refused", async () => {
    const acc = await connectedUser();
    const r = await request(app).post("/api/whatsapp/session/pair").set(acc.auth);
    assert.equal(r.status, 409);
  });

  test("WhatsApp logging the device out wipes the saved login", async () => {
    const acc = await connectedUser();
    last().ev.emit("connection.update", { connection: "close", lastDisconnect: { error: { output: { statusCode: 401 } } } });
    await waitFor(async () => (await statusOf(acc.user._id)) === "logged_out");
    assert.equal(await WaAuthKey.countDocuments({}), 0);
  });

  test("user disconnect unlinks the device", async () => {
    const acc = await connectedUser();
    const s = last();
    await request(app).delete("/api/whatsapp/session").set(acc.auth).expect(200);
    assert.equal(s.loggedOut, true);
    assert.equal(await statusOf(acc.user._id), "idle");
    assert.equal(await WaAuthKey.countDocuments({}), 0);
  });
});

describe("API tokens", () => {
  test("token is shown once, stored hashed, works, and stops after delete", async () => {
    const acc = await connectedUser();
    const c = await request(app).post("/api/whatsapp/tokens").set(acc.auth).send({ name: "CRM" });
    assert.equal(c.status, 201);
    assert.equal(c.headers["cache-control"], "no-store");
    const token = c.body.data.token;
    assert.match(token, /^wgk_[A-Za-z0-9_-]{43}$/);

    const list = await request(app).get("/api/whatsapp/tokens").set(acc.auth);
    const row = list.body.data.tokens[0];
    assert.equal(row.prefix, token.slice(0, 12));
    assert.ok(!JSON.stringify(list.body).includes(token), "token never listed again");
    assert.match(list.body.data.note, /shown only once/);

    const ApiToken = require("../src/models/ApiToken");
    const stored = await ApiToken.findOne({}).lean();
    assert.ok(!JSON.stringify(stored).includes(token.slice(12)));

    const st = await request(app).get("/api/v1/status").set("Authorization", `Bearer ${token}`);
    assert.equal(st.status, 200);
    assert.equal(st.body.data.whatsapp.connected, true);
    assert.equal(st.body.data.plan.name, "Monthly");

    const viaHeader = await request(app).get("/api/v1/status").set("X-API-Key", token);
    assert.equal(viaHeader.status, 200);

    await request(app).delete(`/api/whatsapp/tokens/${row.id}`).set(acc.auth).expect(200);
    const after = await request(app).get("/api/v1/status").set("Authorization", `Bearer ${token}`);
    assert.equal(after.status, 401);
  });

  test("token in the query string is not accepted", async () => {
    const acc = await connectedUser();
    const { body } = await request(app).post("/api/whatsapp/tokens").set(acc.auth).send({ name: "q" });
    const r = await request(app).get(`/api/v1/status?token=${body.data.token}`);
    assert.equal(r.status, 401);
  });

  test("users cannot delete each other's tokens", async () => {
    const a = await connectedUser();
    const b = await paidUser();
    const { body } = await request(app).post("/api/whatsapp/tokens").set(a.auth).send({ name: "mine" });
    const r = await request(app).delete(`/api/whatsapp/tokens/${body.data.apiToken.id}`).set(b.auth);
    assert.equal(r.status, 404);
  });

  test("at most 5 active tokens", async () => {
    const acc = await connectedUser();
    for (let i = 0; i < 5; i++) {
      await request(app).post("/api/whatsapp/tokens").set(acc.auth).send({ name: `t${i}` }).expect(201);
    }
    const r = await request(app).post("/api/whatsapp/tokens").set(acc.auth).send({ name: "t6" });
    assert.equal(r.status, 409);
    assert.equal(r.body.code, "TOKEN_LIMIT");
  });

  test("expired plan: token rejected, socket paused, resumed after renewal", async () => {
    const acc = await connectedUser();
    const { body } = await request(app).post("/api/whatsapp/tokens").set(acc.auth).send({ name: "x" });
    const s = last();

    await Subscription.updateMany({ userId: acc.user._id }, { endAt: new Date(Date.now() - 1000) });

    const r = await request(app).get("/api/v1/status").set("Authorization", `Bearer ${body.data.token}`);
    assert.equal(r.status, 402);

    const res = await wa.enforceSubscriptions();
    assert.equal(res.paused, 1);
    assert.equal(s.ended, true);
    assert.equal(await statusOf(acc.user._id), "paused");
    assert.ok(await WaAuthKey.countDocuments({}) > 0, "login kept while paused");

    const noToken = await request(app).post("/api/whatsapp/tokens").set(acc.auth).send({ name: "y" });
    assert.equal(noToken.status, 402);

    await Subscription.updateMany({ userId: acc.user._id }, { endAt: new Date(Date.now() + 10 * 864e5) });
    const res2 = await wa.enforceSubscriptions();
    assert.equal(res2.resumed, 1);
    assert.equal(sockets.length, 2, "a new socket was opened with the saved login");
  });

  test("login is deleted after the plan stays expired for 30 days", async () => {
    const acc = await connectedUser();
    await Subscription.updateMany({ userId: acc.user._id }, { endAt: new Date(Date.now() - 1000) });
    await wa.enforceSubscriptions();
    await WaSession.updateOne({ userId: acc.user._id }, { pausedAt: new Date(Date.now() - 31 * 864e5) });

    const res = await wa.enforceSubscriptions();
    assert.equal(res.loggedOut, 1);
    assert.equal(await statusOf(acc.user._id), "logged_out");
    assert.equal(await WaAuthKey.countDocuments({}), 0);
  });
});

describe("admin and system number", () => {
  test("user token cannot use admin WhatsApp APIs", async () => {
    const { auth } = await makeAccount();
    const r = await request(app).get("/api/admin/whatsapp/sessions").set(auth);
    assert.equal(r.status, 401);
  });

  test("admin sees sessions and can disconnect a user", async () => {
    const admin = await makeAccount("admin");
    const acc = await connectedUser();

    const list = await request(app).get("/api/admin/whatsapp/sessions").set(admin.auth);
    assert.equal(list.status, 200);
    assert.equal(list.body.data.items[0].status, "connected");
    assert.equal(list.body.data.items[0].live, true);

    await request(app).post(`/api/admin/users/${acc.user._id}/whatsapp/disconnect`).set(admin.auth).expect(200);
    assert.equal(await statusOf(acc.user._id), "idle");
  });

  test("blocking a user pauses their WhatsApp", async () => {
    const admin = await makeAccount("admin");
    const acc = await connectedUser();
    await request(app).patch(`/api/admin/users/${acc.user._id}/status`).set(admin.auth).send({ status: "blocked" }).expect(200);
    assert.equal(await statusOf(acc.user._id), "paused");
  });

  test("system number: any number can link; OTPs then go over WhatsApp", async () => {
    const admin = await makeAccount("admin");
    await request(app).post("/api/admin/system-whatsapp/pair").set(admin.auth).expect(201);
    scan(last(), "918888888888");
    await waitFor(async () => (await WaSession.findOne({ owner: "system" }))?.status === "connected");

    const channel = await notify.sendSystemMessage({ mobile: "919111111111", text: "Your code is 123456" });
    assert.equal(channel, "whatsapp");
    assert.equal(last().sent[0].jid, "919111111111@s.whatsapp.net");

    await request(app).delete("/api/admin/system-whatsapp").set(admin.auth).expect(200);
    const after = await notify.sendSystemMessage({ mobile: "919111111111", text: "x" });
    assert.equal(after, "console");
  });

  test("system number does not message numbers that are not on WhatsApp", async () => {
    const admin = await makeAccount("admin");
    await request(app).post("/api/admin/system-whatsapp/pair").set(admin.auth).expect(201);
    const s = last();
    s.onWhatsApp = async () => [];
    scan(s, "918888888888");
    await waitFor(async () => (await WaSession.findOne({ owner: "system" }))?.status === "connected");

    const channel = await notify.sendSystemMessage({ mobile: "919111111111", text: "x" });
    assert.equal(channel, "console");
    assert.equal(s.sent.length, 0);
  });
});
