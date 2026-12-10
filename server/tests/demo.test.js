const { test, before, after, beforeEach, describe } = require("node:test");
const assert = require("node:assert/strict");
const request = require("supertest");

const { setup, teardown, clearDb, makeAccount } = require("./helpers");

let app;
let Plan;
let Subscription;
let Setting;

const DAY = 24 * 60 * 60 * 1000;

async function plans() {
  const trial = await Plan.create({
    code: "trial", name: "Free Trial", durationType: "trial", durationDays: 3, basePrice: 0,
    limits: { messagesTotal: 50, mediaAllowed: false },
  });
  const monthly = await Plan.create({ code: "monthly", name: "Monthly", durationType: "monthly", durationDays: 30, basePrice: 99900 });
  return { trial, monthly };
}

const setDemo = (demoMode, demoTrialDays = 7) => Setting.updateOne({ key: "global" }, { demoMode, demoTrialDays }, { upsert: true });
const start = (auth, planId) => request(app).post("/api/checkout/order").set(auth).send({ planId: planId.toString() });

describe("demo mode", () => {
  before(async () => {
    app = await setup();
    Plan = require("../src/models/Plan");
    Subscription = require("../src/models/Subscription");
    Setting = require("../src/models/Setting");
  });

  after(teardown);

  beforeEach(clearDb);

  test("only the free plan is listed, with the demo length", async () => {
    await plans();
    await setDemo(true, 7);
    const r = await request(app).get("/api/plans");
    assert.equal(r.body.data.demoMode, true);
    assert.deepEqual(r.body.data.plans.map((p) => p.code), ["trial"]);
    assert.equal(r.body.data.plans[0].durationDays, 7);
    assert.equal(r.body.data.plans[0].renewable, true);
    assert.equal(r.body.data.plans[0].description, "Try it free for 7 days.");

    await setDemo(false);
    const n = await request(app).get("/api/plans");
    assert.deepEqual(n.body.data.plans.map((p) => p.code).sort(), ["monthly", "trial"]);
  });

  test("paid plans cannot be quoted or bought", async () => {
    const { monthly } = await plans();
    await setDemo(true);
    const u = await makeAccount();
    const q = await request(app).post("/api/checkout/quote").set(u.auth).send({ planId: monthly._id.toString() });
    assert.equal(q.status, 403);
    assert.equal(q.body.code, "DEMO_MODE");
    const o = await start(u.auth, monthly._id);
    assert.equal(o.status, 403);
  });

  test("free plan lasts the demo length and can be renewed only after it ends", async () => {
    const { trial } = await plans();
    await setDemo(true, 7);
    const u = await makeAccount();

    let r = await start(u.auth, trial._id);
    assert.equal(r.status, 201);
    const sub = await Subscription.findById(r.body.data.subscription.id);
    assert.equal(Math.round((sub.endAt - sub.startAt) / DAY), 7);
    assert.equal(sub.planSnapshot.durationDays, 7);

    let s = await request(app).get("/api/subscription").set(u.auth);
    assert.equal(s.body.data.trialAvailable, false);

    r = await start(u.auth, trial._id);
    assert.equal(r.status, 409);
    assert.equal(r.body.code, "PLAN_STILL_ACTIVE");

    // Plan ends -> renew works, with a fresh message allowance.
    await Subscription.updateOne({ _id: sub._id }, { startAt: new Date(Date.now() - 8 * DAY), endAt: new Date(Date.now() - DAY), messagesUsed: 50 });
    await require("../src/models/User").updateOne({ _id: u.user._id }, { demoTrialClaimAt: new Date(Date.now() - 60000) });
    s = await request(app).get("/api/subscription").set(u.auth);
    assert.equal(s.body.data.trialAvailable, true);
    assert.equal(s.body.data.trialRenewal, true);

    r = await start(u.auth, trial._id);
    assert.equal(r.status, 201);
    const renewed = await Subscription.findById(r.body.data.subscription.id);
    assert.equal(renewed.messagesUsed || 0, 0);
  });

  test("free plan gets the chosen plan's benefits, but only the demo days", async () => {
    const { trial } = await plans();
    const quarterly = await Plan.create({
      code: "quarterly", name: "Quarterly", durationType: "quarterly", durationDays: 90, basePrice: 299700,
      limits: { textPerDay: 750, messagesTotal: 0, mediaAllowed: true, mediaPerDay: 100, maxMediaMB: 16, webhooksAllowed: true },
      features: ["750 text messages/day", "Webhooks"],
    });
    await setDemo(true, 7);
    await Setting.updateOne({ key: "global" }, { demoBenefitsPlan: "quarterly" });

    const list = await request(app).get("/api/plans");
    const free = list.body.data.plans[0];
    assert.equal(free.durationDays, 7);
    assert.equal(free.limits.textPerDay, 750);
    assert.equal(free.limits.webhooksAllowed, true);
    assert.deepEqual(free.features, quarterly.features);
    assert.equal(free.description, "All Quarterly plan benefits, free for 7 days.");

    const u = await makeAccount();
    const r = await start(u.auth, trial._id);
    assert.equal(r.status, 201);
    const sub = await Subscription.findById(r.body.data.subscription.id);
    assert.equal(Math.round((sub.endAt - sub.startAt) / DAY), 7);
    assert.equal(sub.planSnapshot.limits.textPerDay, 750);
    assert.equal(sub.planSnapshot.limits.messagesTotal, 0);
    assert.equal(sub.planSnapshot.limits.mediaAllowed, true);
    assert.equal(sub.planSnapshot.limits.webhooksAllowed, true);

    // Unknown code falls back to the trial's own limits.
    await Setting.updateOne({ key: "global" }, { demoBenefitsPlan: "nope" });
    const f = (await request(app).get("/api/plans")).body.data.plans[0];
    assert.equal(f.limits.messagesTotal, 50);
  });

  test("two clicks at the same moment start only one free plan", async () => {
    const { trial } = await plans();
    await setDemo(true);
    const u = await makeAccount();
    const results = await Promise.all([start(u.auth, trial._id), start(u.auth, trial._id), start(u.auth, trial._id)]);
    assert.equal(results.filter((r) => r.status === 201).length, 1);
    assert.equal(await Subscription.countDocuments({ userId: u.user._id }), 1);
  });

  test("a user with another active plan cannot stack the free plan", async () => {
    const { trial, monthly } = await plans();
    await setDemo(true);
    const u = await makeAccount();
    await Subscription.create({
      userId: u.user._id, planId: monthly._id, planSnapshot: { name: "Monthly", durationDays: 30 },
      startAt: new Date(), endAt: new Date(Date.now() + 30 * DAY), status: "active", source: "admin_grant",
    });
    const r = await start(u.auth, trial._id);
    assert.equal(r.status, 409);
  });

  test("turning demo off restores the once-only trial", async () => {
    const { trial } = await plans();
    await setDemo(true);
    const u = await makeAccount();
    assert.equal((await start(u.auth, trial._id)).status, 201);
    await Subscription.updateMany({ userId: u.user._id }, { endAt: new Date(Date.now() - DAY) });

    await setDemo(false);
    const r = await start(u.auth, trial._id);
    assert.equal(r.status, 409);
    assert.equal(r.body.code, "TRIAL_USED");
  });

  test("admin can switch demo mode and its length", async () => {
    const admin = await makeAccount("admin");
    const r = await request(app).patch("/api/admin/settings").set(admin.auth).send({ demoMode: true, demoTrialDays: 14 });
    assert.equal(r.status, 200);
    const pub = await request(app).get("/api/settings/public");
    assert.equal(pub.body.data.demoMode, true);
    assert.equal(pub.body.data.demoTrialDays, 14);
    assert.equal((await request(app).patch("/api/admin/settings").set(admin.auth).send({ demoTrialDays: 0 })).status, 400);
  });
});
