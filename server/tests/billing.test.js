const { test, before, after, beforeEach, describe } = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const request = require("supertest");
const { setup, teardown, clearDb, makeAccount } = require("./helpers");

let app;
let Plan;
let Subscription;
let Payment;
let Setting;
let razorpay;
let orderSeq = 0;

const sign = (secret, data) => crypto.createHmac("sha256", secret).update(data).digest("hex");

before(async () => {
  app = await setup();
  Plan = require("../src/models/Plan");
  Subscription = require("../src/models/Subscription");
  Payment = require("../src/models/Payment");
  Setting = require("../src/models/Setting");
  razorpay = require("../src/services/razorpayService");

  // Fake Razorpay: returns an order without any network call.
  razorpay.state.client = {
    orders: { create: async (o) => ({ id: `order_TEST${String(++orderSeq).padStart(6, "0")}`, ...o }) },
  };
});

after(teardown);
beforeEach(clearDb);

async function plans() {
  const trial = await Plan.create({
    code: "trial", name: "Free Trial", durationType: "trial", durationDays: 3, basePrice: 0,
    limits: { messagesTotal: 50, mediaAllowed: false },
  });
  const monthly = await Plan.create({
    code: "monthly", name: "Monthly", durationType: "monthly", durationDays: 30, basePrice: 99900, discountPercent: 0,
  });
  const yearly = await Plan.create({
    code: "yearly", name: "Yearly", durationType: "yearly", durationDays: 365, basePrice: 1198800, discountPercent: 30,
  });
  return { trial, monthly, yearly };
}

async function payFor(auth, planId, couponCode) {
  const order = await request(app).post("/api/checkout/order").set(auth).send({ planId: planId.toString(), ...(couponCode ? { couponCode } : {}) });
  assert.equal(order.status, 201, JSON.stringify(order.body));
  const orderId = order.body.data.razorpay.orderId;
  const paymentId = `pay_TEST${String(orderSeq).padStart(6, "0")}`;
  const verify = await request(app).post("/api/checkout/verify").set(auth).send({
    razorpayOrderId: orderId,
    razorpayPaymentId: paymentId,
    razorpaySignature: sign("unit_test_key_secret", `${orderId}|${paymentId}`),
  });
  return { order, verify, orderId, paymentId };
}

describe("plans and pricing", () => {
  test("public plan list shows original, discount and final price, GST excluded", async () => {
    await plans();
    const r = await request(app).get("/api/plans");
    assert.equal(r.status, 200);
    const yearly = r.body.data.plans.find((p) => p.code === "yearly");
    assert.equal(yearly.originalPrice, 11988);
    assert.equal(yearly.discountPercent, 30);
    assert.equal(yearly.price, 8391.6);
    assert.equal(yearly.gstExcluded, true);
    assert.equal(r.body.data.gstEnabled, false);
  });

  test("inactive plans are hidden and cannot be bought", async () => {
    const { monthly } = await plans();
    await Plan.updateOne({ _id: monthly._id }, { isActive: false });
    const list = await request(app).get("/api/plans");
    assert.ok(!list.body.data.plans.some((p) => p.code === "monthly"));

    const { auth } = await makeAccount();
    const r = await request(app).post("/api/checkout/order").set(auth).send({ planId: monthly._id.toString() });
    assert.equal(r.status, 404);
  });

  test("quote: no GST while disabled; GST added when enabled", async () => {
    const { monthly } = await plans();
    const { auth } = await makeAccount();

    const q1 = await request(app).post("/api/checkout/quote").set(auth).send({ planId: monthly._id.toString() });
    assert.equal(q1.body.data.amountsPaise.total, 99900);
    assert.equal(q1.body.data.amountsPaise.gst, 0);

    await Setting.updateOne({ key: "global" }, { gstEnabled: true, gstRate: 18, gstin: "27ABCDE1234F1Z5" }, { upsert: true });
    const q2 = await request(app).post("/api/checkout/quote").set(auth).send({ planId: monthly._id.toString() });
    assert.equal(q2.body.data.amountsPaise.gst, 17982);
    assert.equal(q2.body.data.amountsPaise.total, 117882);
  });

  test("checkout requires login", async () => {
    const { monthly } = await plans();
    const r = await request(app).post("/api/checkout/order").send({ planId: monthly._id.toString() });
    assert.equal(r.status, 401);
  });

  test("client cannot send its own amount", async () => {
    const { monthly } = await plans();
    const { auth } = await makeAccount();
    const r = await request(app).post("/api/checkout/order").set(auth).send({ planId: monthly._id.toString(), amount: 100 });
    assert.equal(r.status, 400);
  });
});

describe("payments", () => {
  test("pay -> verify activates a 30-day plan and issues a receipt", async () => {
    const { monthly } = await plans();
    const { auth } = await makeAccount();

    const { order, verify } = await payFor(auth, monthly._id);
    assert.equal(order.body.data.razorpay.amount, 99900);
    assert.equal(order.body.data.razorpay.keyId, "rzp_test_unit");
    assert.equal(verify.status, 200, JSON.stringify(verify.body));
    assert.equal(verify.body.data.payment.status, "paid");
    assert.match(verify.body.data.payment.receiptNumber, /^WG-\d{4}-000001$/);
    assert.equal(verify.body.data.subscription.daysLeft, 30);

    const sub = await request(app).get("/api/subscription").set(auth);
    assert.equal(sub.body.data.current.plan.code, "monthly");
  });

  test("bad signature is rejected and nothing is activated", async () => {
    const { monthly } = await plans();
    const { auth, user } = await makeAccount();
    const order = await request(app).post("/api/checkout/order").set(auth).send({ planId: monthly._id.toString() });

    const r = await request(app).post("/api/checkout/verify").set(auth).send({
      razorpayOrderId: order.body.data.razorpay.orderId,
      razorpayPaymentId: "pay_FAKE000001",
      razorpaySignature: "0".repeat(64),
    });
    assert.equal(r.status, 400);
    assert.equal(await Subscription.countDocuments({ userId: user._id }), 0);
  });

  test("verifying the same payment twice activates only one plan", async () => {
    const { monthly } = await plans();
    const { auth, user } = await makeAccount();
    const { orderId, paymentId } = await payFor(auth, monthly._id);

    const again = await request(app).post("/api/checkout/verify").set(auth).send({
      razorpayOrderId: orderId,
      razorpayPaymentId: paymentId,
      razorpaySignature: sign("unit_test_key_secret", `${orderId}|${paymentId}`),
    });
    assert.equal(again.status, 200);
    assert.equal(await Subscription.countDocuments({ userId: user._id }), 1);
  });

  test("a user cannot verify someone else's order", async () => {
    const { monthly } = await plans();
    const a = await makeAccount();
    const b = await makeAccount();
    const order = await request(app).post("/api/checkout/order").set(a.auth).send({ planId: monthly._id.toString() });
    const orderId = order.body.data.razorpay.orderId;

    const r = await request(app).post("/api/checkout/verify").set(b.auth).send({
      razorpayOrderId: orderId,
      razorpayPaymentId: "pay_X00000001",
      razorpaySignature: sign("unit_test_key_secret", `${orderId}|pay_X00000001`),
    });
    assert.equal(r.status, 404);
  });

  test("renewal during an active plan starts when the current one ends", async () => {
    const { monthly } = await plans();
    const { auth, user } = await makeAccount();
    await payFor(auth, monthly._id);
    await payFor(auth, monthly._id);

    const list = await Subscription.find({ userId: user._id }).sort({ startAt: 1 });
    assert.equal(list.length, 2);
    assert.equal(list[1].startAt.getTime(), list[0].endAt.getTime());

    const sub = await request(app).get("/api/subscription").set(auth);
    assert.equal(sub.body.data.upcoming.length, 1);
  });

  test("receipt amount in words (Indian numbering)", () => {
    const { amountInWords } = require("../src/services/receiptService");
    assert.equal(amountInWords(269730), "Two Thousand Six Hundred Ninety-Seven Rupees and Thirty Paise Only");
    assert.equal(amountInWords(100), "One Rupee Only");
    assert.equal(amountInWords(1234567800), "One Crore Twenty-Three Lakh Forty-Five Thousand Six Hundred Seventy-Eight Rupees Only");
    assert.equal(amountInWords(5), "Zero Rupees and Five Paise Only");
  });

  test("receipt PDF: owner gets it, other users get 404", async () => {
    const { monthly } = await plans();
    const a = await makeAccount();
    const b = await makeAccount();
    const { verify } = await payFor(a.auth, monthly._id);
    const id = verify.body.data.payment.id;

    const own = await request(app).get(`/api/payments/${id}/receipt`).set(a.auth).buffer(true).parse((res, cb) => {
      const chunks = [];
      res.on("data", (c) => chunks.push(c));
      res.on("end", () => cb(null, Buffer.concat(chunks)));
    });
    assert.equal(own.status, 200);
    assert.equal(own.headers["content-type"], "application/pdf");
    assert.equal(own.body.subarray(0, 4).toString(), "%PDF");

    const other = await request(app).get(`/api/payments/${id}/receipt`).set(b.auth);
    assert.equal(other.status, 404);
  });
});

describe("razorpay webhook", () => {
  async function webhook(body, secret = "unit_test_webhook_secret", eventId = "evt_1") {
    const raw = JSON.stringify(body);
    return request(app)
      .post("/api/webhooks/razorpay")
      .set("Content-Type", "application/json")
      .set("X-Razorpay-Signature", sign(secret, raw))
      .set("X-Razorpay-Event-Id", eventId)
      .send(raw);
  }

  test("payment.captured activates the plan even without the checkout callback", async () => {
    const { monthly } = await plans();
    const { auth, user } = await makeAccount();
    const order = await request(app).post("/api/checkout/order").set(auth).send({ planId: monthly._id.toString() });
    const orderId = order.body.data.razorpay.orderId;

    const body = { event: "payment.captured", payload: { payment: { entity: { id: "pay_WH0000001", order_id: orderId, amount: 99900 } } } };
    const r = await webhook(body);
    assert.equal(r.status, 200);
    assert.equal(await Subscription.countDocuments({ userId: user._id }), 1);

    // Same event delivered again: no second plan.
    await webhook(body);
    assert.equal(await Subscription.countDocuments({ userId: user._id }), 1);
  });

  test("forged webhook signature is rejected", async () => {
    const r = await webhook({ event: "payment.captured" }, "wrong_secret");
    assert.equal(r.status, 400);
  });

  test("webhook with a different amount does not activate", async () => {
    const { monthly } = await plans();
    const { auth, user } = await makeAccount();
    const order = await request(app).post("/api/checkout/order").set(auth).send({ planId: monthly._id.toString() });
    await webhook({ event: "payment.captured", payload: { payment: { entity: { id: "pay_WH0000002", order_id: order.body.data.razorpay.orderId, amount: 100 } } } });
    assert.equal(await Subscription.countDocuments({ userId: user._id }), 0);
  });
});

describe("trial and coupons", () => {
  test("trial works once; not after a paid plan", async () => {
    const { trial } = await plans();
    const { auth } = await makeAccount();

    const t1 = await request(app).post("/api/checkout/order").set(auth).send({ planId: trial._id.toString() });
    assert.equal(t1.status, 201);
    assert.equal(t1.body.data.type, "trial");
    assert.equal(t1.body.data.subscription.daysLeft, 3);

    const t2 = await request(app).post("/api/checkout/order").set(auth).send({ planId: trial._id.toString() });
    assert.equal(t2.status, 409);
  });

  test("percent coupon, per-user limit, and 100% coupon activates without Razorpay", async () => {
    const { monthly } = await plans();
    const admin = await makeAccount("admin");
    const { auth, user } = await makeAccount();

    await request(app).post("/api/admin/coupons").set(admin.auth).send({ code: "SAVE20", type: "percent", value: 20, perUserLimit: 1 });
    const q = await request(app).post("/api/checkout/quote").set(auth).send({ planId: monthly._id.toString(), couponCode: "save20" });
    assert.equal(q.body.data.amountsPaise.coupon, 19980);
    assert.equal(q.body.data.amountsPaise.total, 79920);

    await payFor(auth, monthly._id, "SAVE20");
    const reuse = await request(app).post("/api/checkout/quote").set(auth).send({ planId: monthly._id.toString(), couponCode: "SAVE20" });
    assert.equal(reuse.status, 400);
    assert.equal(reuse.body.code, "COUPON_INVALID");

    await request(app).post("/api/admin/coupons").set(admin.auth).send({ code: "FREE100", type: "percent", value: 100 });
    const free = await request(app).post("/api/checkout/order").set(auth).send({ planId: monthly._id.toString(), couponCode: "FREE100" });
    assert.equal(free.status, 201);
    assert.equal(free.body.data.type, "free");
    assert.equal(await Subscription.countDocuments({ userId: user._id }), 2);
  });

  test("expired coupon is rejected", async () => {
    const { monthly } = await plans();
    const admin = await makeAccount("admin");
    const { auth } = await makeAccount();
    await request(app).post("/api/admin/coupons").set(admin.auth).send({ code: "OLD10", type: "flat", value: 100, validTo: "2020-01-01" });
    const r = await request(app).post("/api/checkout/quote").set(auth).send({ planId: monthly._id.toString(), couponCode: "OLD10" });
    assert.equal(r.status, 400);
  });
});

describe("admin management", () => {
  test("user token cannot use admin APIs", async () => {
    const { auth } = await makeAccount();
    const r = await request(app).get("/api/admin/plans").set(auth);
    assert.equal(r.status, 401);
  });

  test("admin creates and edits a plan (price in rupees, stored in paise)", async () => {
    const admin = await makeAccount("admin");
    const c = await request(app).post("/api/admin/plans").set(admin.auth).send({
      code: "quarterly", name: "Quarterly", durationType: "quarterly", basePrice: 2997, discountPercent: 10,
      limits: { textPerDay: 750, mediaAllowed: true, mediaPerDay: 100 },
    });
    assert.equal(c.status, 201, JSON.stringify(c.body));
    assert.equal(c.body.data.plan.durationDays, 90);
    assert.equal(c.body.data.plan.pricePaise, 269730);

    const u = await request(app).patch(`/api/admin/plans/${c.body.data.plan.id}`).set(admin.auth).send({ discountPercent: 15, limits: { mediaPerDay: 120 } });
    assert.equal(u.status, 200);
    assert.equal(u.body.data.plan.limits.mediaPerDay, 120);
    assert.equal(u.body.data.plan.limits.textPerDay, 750);
  });

  test("price change does not affect an existing subscription", async () => {
    const { monthly } = await plans();
    const admin = await makeAccount("admin");
    const { auth, user } = await makeAccount();
    await payFor(auth, monthly._id);
    await request(app).patch(`/api/admin/plans/${monthly._id}`).set(admin.auth).send({ basePrice: 1 });
    const sub = await Subscription.findOne({ userId: user._id });
    assert.equal(sub.planSnapshot.finalPrice, 99900);
  });

  test("purchased plan cannot be deleted", async () => {
    const { monthly } = await plans();
    const admin = await makeAccount("admin");
    const { auth } = await makeAccount();
    await payFor(auth, monthly._id);
    const r = await request(app).delete(`/api/admin/plans/${monthly._id}`).set(admin.auth);
    assert.equal(r.status, 409);
  });

  test("admin grants, extends, and lists users with validity", async () => {
    const { monthly } = await plans();
    const admin = await makeAccount("admin");
    const { user } = await makeAccount();

    const g = await request(app).post(`/api/admin/users/${user._id}/subscriptions/grant`).set(admin.auth).send({ planId: monthly._id.toString(), days: 10 });
    assert.equal(g.status, 201);
    assert.equal(g.body.data.subscription.daysLeft, 10);

    const e = await request(app).post(`/api/admin/users/${user._id}/subscriptions/extend`).set(admin.auth).send({ days: 5 });
    assert.equal(e.body.data.subscription.daysLeft, 15);

    const list = await request(app).get("/api/admin/users?search=user").set(admin.auth);
    assert.equal(list.status, 200);
    const row = list.body.data.items.find((x) => x.id === user._id.toString());
    assert.equal(row.subscription.daysLeft, 15);
  });

  test("blocking a user logs them out immediately", async () => {
    const admin = await makeAccount("admin");
    const { auth, user } = await makeAccount();
    const b = await request(app).patch(`/api/admin/users/${user._id}/status`).set(admin.auth).send({ status: "blocked" });
    assert.equal(b.status, 200);
    const me = await request(app).get("/api/me").set(auth);
    assert.equal(me.status, 401);
  });

  test("GST cannot be enabled without a GSTIN", async () => {
    const admin = await makeAccount("admin");
    const r = await request(app).patch("/api/admin/settings").set(admin.auth).send({ gstEnabled: true });
    assert.equal(r.status, 400);
    assert.equal(r.body.code, "GSTIN_REQUIRED");
  });

  test("search input is treated as text, not a regex", async () => {
    const admin = await makeAccount("admin");
    const r = await request(app).get("/api/admin/users?search=.*(a+)+$").set(admin.auth);
    assert.equal(r.status, 200);
  });

  test("admin edits legal pages; public can read them", async () => {
    const admin = await makeAccount("admin");
    await request(app).put("/api/admin/pages/refund").set(admin.auth).send({ title: "Refund Policy", content: "No refunds after 7 days." });
    const r = await request(app).get("/api/pages/refund");
    assert.equal(r.body.data.content, "No refunds after 7 days.");
  });

  test("admin actions are audited", async () => {
    const admin = await makeAccount("admin");
    await request(app).post("/api/admin/coupons").set(admin.auth).send({ code: "AUDIT1", type: "percent", value: 5 });
    const logs = await request(app).get("/api/admin/audit-logs?action=coupon.").set(admin.auth);
    assert.ok(logs.body.data.items.some((l) => l.action === "coupon.create"));
  });
});

describe("jobs", () => {
  test("expired plans are marked expired", async () => {
    const { monthly } = await plans();
    const { user } = await makeAccount();
    await Subscription.create({
      userId: user._id, planId: monthly._id, planSnapshot: { name: "Monthly", durationDays: 30 },
      startAt: new Date(Date.now() - 40 * 864e5), endAt: new Date(Date.now() - 864e5), source: "payment",
    });
    const subs = require("../src/services/subscriptionService");
    assert.equal(await subs.expireDue(), 1);
  });

  test("expiry reminder is sent once per threshold", async () => {
    const { monthly } = await plans();
    const { user } = await makeAccount();
    await Subscription.create({
      userId: user._id, planId: monthly._id, planSnapshot: { name: "Monthly", durationDays: 30 },
      startAt: new Date(Date.now() - 28 * 864e5), endAt: new Date(Date.now() + 2.5 * 864e5), source: "payment",
    });
    const jobs = require("../src/jobs/subscriptionJobs");
    assert.equal(await jobs.sendExpiryReminders(), 1);
    assert.equal(await jobs.sendExpiryReminders(), 0);
  });

  test("checkouts interrupted before the Razorpay order are cleaned up; ones with an order are kept", async () => {
    const { monthly } = await plans();
    const { user } = await makeAccount();
    const base = { userId: user._id, planId: monthly._id, planSnapshot: { name: "Monthly", durationDays: 30 }, amounts: { base: 99900, total: 99900 }, provider: "razorpay" };
    const old = new Date(Date.now() - 2 * 3600e3);
    const orphan = await Payment.create({ ...base, createdAt: old });
    const withOrder = await Payment.create({ ...base, razorpayOrderId: "order_KeepMe12345", createdAt: old });
    const fresh = await Payment.create({ ...base });
    await Payment.collection.updateMany({ _id: { $in: [orphan._id, withOrder._id] } }, { $set: { createdAt: old } });

    const jobs = require("../src/jobs/subscriptionJobs");
    assert.equal(await jobs.removeOrphanPayments(), 1);
    assert.equal(await Payment.exists({ _id: orphan._id }), null);
    assert.ok(await Payment.exists({ _id: withOrder._id }));
    assert.ok(await Payment.exists({ _id: fresh._id }));
  });
});
