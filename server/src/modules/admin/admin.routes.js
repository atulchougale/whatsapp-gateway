const express = require("express");
const Plan = require("../../models/Plan");
const Coupon = require("../../models/Coupon");
const User = require("../../models/User");
const Payment = require("../../models/Payment");
const Subscription = require("../../models/Subscription");
const Setting = require("../../models/Setting");
const Page = require("../../models/Page");
const pageService = require("../../services/pageService");
const AuditLog = require("../../models/AuditLog");
const AppError = require("../../utils/AppError");
const validate = require("../../middlewares/validate");
const { requireAdmin } = require("../../middlewares/auth");
const subs = require("../../services/subscriptionService");
const tokens = require("../../services/tokenService");
const { audit } = require("../../services/auditService");
const wa = require("../../whatsapp/sessionManager");
const s = require("./admin.validators");

/*
 Everything under /api/admin (except /api/admin/auth, mounted before this)
 requires an admin access token. Every change is written to the audit log.
*/
const router = express.Router();

router.use(requireAdmin);

const escapeRegex = (str) => str.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

async function paginate(model, filter, { page, limit }, sort = { createdAt: -1 }, populate = null) {
  let query = model.find(filter).sort(sort).skip((page - 1) * limit).limit(limit);
  if (populate) query = query.populate(populate, "name mobile");
  const [items, total] = await Promise.all([
    query,
    model.countDocuments(filter),
  ]);
  return { items, page, limit, total, pages: Math.ceil(total / limit) };
}

const adminPlan = (p) => ({ ...p.toPublic(), createdAt: p.createdAt, updatedAt: p.updatedAt });

const adminCoupon = (c) => ({
  id: c._id.toString(),
  code: c.code,
  description: c.description,
  type: c.type,
  value: c.type === "flat" ? c.value / 100 : c.value,
  maxUses: c.maxUses,
  usedCount: c.usedCount,
  perUserLimit: c.perUserLimit,
  validFrom: c.validFrom,
  validTo: c.validTo,
  applicablePlans: c.applicablePlans.map(String),
  isActive: c.isActive,
  createdAt: c.createdAt,
});

const userRef = (u) => (u && u._id ? { id: u._id.toString(), name: u.name, mobile: u.mobile } : null);
const refId = (v) => (v && v._id ? v._id.toString() : v?.toString());

const adminPayment = (p) => ({
  ...p.toPublic(),
  userId: refId(p.userId),
  user: userRef(p.userId),
  razorpayOrderId: p.razorpayOrderId,
  failureReason: p.failureReason,
});

/* ─── Plans ─────────────────────────────────────────────── */

router.get("/plans", async (req, res) => {
  const plans = await Plan.find().sort({ sortOrder: 1, durationDays: 1 });
  res.json({ success: true, data: { plans: plans.map(adminPlan) } });
});

router.post("/plans", validate({ body: s.createPlan }), async (req, res) => {
  const body = { ...req.body };
  body.durationDays ??= Plan.DEFAULT_DAYS[body.durationType];

  const plan = await Plan.create(body);
  await audit(req, { action: "plan.create", targetType: "plan", targetId: plan._id, meta: { code: plan.code } });

  res.status(201).json({ success: true, data: { plan: adminPlan(plan) } });
});

router.patch("/plans/:id", validate({ params: s.idParam, body: s.updatePlan }), async (req, res) => {
  const plan = await Plan.findById(req.params.id);
  if (!plan) throw AppError.notFound("Plan not found.");

  const { limits, ...rest } = req.body;
  Object.assign(plan, rest);
  if (limits) plan.limits = { ...plan.limits.toObject(), ...limits };
  await plan.save();

  await audit(req, { action: "plan.update", targetType: "plan", targetId: plan._id, meta: { fields: Object.keys(req.body) } });
  res.json({ success: true, data: { plan: adminPlan(plan) } });
});

router.delete("/plans/:id", validate({ params: s.idParam }), async (req, res) => {
  const used = (await Subscription.exists({ planId: req.params.id })) || (await Payment.exists({ planId: req.params.id }));
  if (used) throw AppError.conflict("This plan has been purchased. Deactivate it instead of deleting.", "PLAN_IN_USE");

  const r = await Plan.deleteOne({ _id: req.params.id });
  if (!r.deletedCount) throw AppError.notFound("Plan not found.");

  await audit(req, { action: "plan.delete", targetType: "plan", targetId: req.params.id });
  res.json({ success: true, message: "Plan deleted." });
});

/* ─── Coupons ───────────────────────────────────────────── */

// Flat coupon values arrive in rupees and are stored in paise.
const couponToDb = (b) => (b.type === "flat" ? { ...b, value: Math.round(b.value * 100) } : b);

router.get("/coupons", async (req, res) => {
  const list = await Coupon.find().sort({ createdAt: -1 });
  res.json({ success: true, data: { coupons: list.map(adminCoupon) } });
});

router.post("/coupons", validate({ body: s.createCoupon }), async (req, res) => {
  const coupon = await Coupon.create(couponToDb(req.body));
  await audit(req, { action: "coupon.create", targetType: "coupon", targetId: coupon._id, meta: { code: coupon.code } });
  res.status(201).json({ success: true, data: { coupon: adminCoupon(coupon) } });
});

router.patch("/coupons/:id", validate({ params: s.idParam, body: s.updateCoupon }), async (req, res) => {
  const coupon = await Coupon.findById(req.params.id);
  if (!coupon) throw AppError.notFound("Coupon not found.");

  if (coupon.type === "percent" && req.body.value > 100) {
    throw AppError.badRequest("Percent must be 1–100.", "VALIDATION_ERROR");
  }

  Object.assign(coupon, coupon.type === "flat" && req.body.value !== undefined ? { ...req.body, value: Math.round(req.body.value * 100) } : req.body);
  await coupon.save();

  await audit(req, { action: "coupon.update", targetType: "coupon", targetId: coupon._id, meta: { fields: Object.keys(req.body) } });
  res.json({ success: true, data: { coupon: adminCoupon(coupon) } });
});

router.delete("/coupons/:id", validate({ params: s.idParam }), async (req, res) => {
  const coupon = await Coupon.findById(req.params.id);
  if (!coupon) throw AppError.notFound("Coupon not found.");
  if (coupon.usedCount > 0) throw AppError.conflict("This coupon has been used. Deactivate it instead.", "COUPON_IN_USE");

  await coupon.deleteOne();
  await audit(req, { action: "coupon.delete", targetType: "coupon", targetId: coupon._id, meta: { code: coupon.code } });
  res.json({ success: true, message: "Coupon deleted." });
});

/* ─── Users ─────────────────────────────────────────────── */

router.get("/users", validate({ query: s.listUsers }), async (req, res) => {
  const { search, status, page, limit } = req.validQuery;
  const filter = { role: "user" };

  if (status) filter.status = status;
  if (search) {
    const rx = new RegExp(escapeRegex(search), "i");
    filter.$or = [{ name: rx }, { email: rx }, { mobile: rx }];
  }

  const result = await paginate(User, filter, { page, limit });
  const now = new Date();
  const current = await Subscription.find({
    userId: { $in: result.items.map((u) => u._id) },
    status: "active",
    startAt: { $lte: now },
    endAt: { $gt: now },
  });
  const byUser = new Map(current.map((c) => [c.userId.toString(), c]));

  res.json({
    success: true,
    data: {
      ...result,
      items: result.items.map((u) => ({
        ...u.toPublic(),
        lastLoginAt: u.lastLoginAt,
        subscription: byUser.get(u._id.toString())?.toPublic(now) || null,
      })),
    },
  });
});

router.get("/users/:id", validate({ params: s.idParam }), async (req, res) => {
  const user = await User.findOne({ _id: req.params.id, role: "user" });
  if (!user) throw AppError.notFound("User not found.");

  const [subscriptions, payments] = await Promise.all([
    Subscription.find({ userId: user._id }).sort({ startAt: -1 }).limit(100),
    Payment.find({ userId: user._id }).sort({ createdAt: -1 }).limit(100),
  ]);

  res.json({
    success: true,
    data: {
      user: { ...user.toPublic(), lastLoginAt: user.lastLoginAt, trialUsed: user.trialUsed, lockedUntil: user.isLocked() ? user.lockUntil : null },
      subscriptions: subscriptions.map((x) => x.toPublic()),
      payments: payments.map(adminPayment),
    },
  });
});

router.patch("/users/:id/status", validate({ params: s.idParam, body: s.userStatus }), async (req, res) => {
  const user = await User.findOne({ _id: req.params.id, role: "user" });
  if (!user) throw AppError.notFound("User not found.");
  if (!user.mobileVerified) throw AppError.badRequest("User has not verified the mobile number yet.");

  user.status = req.body.status;
  if (req.body.status === "blocked") {
    // Kick the user out everywhere, immediately.
    user.tokenVersion += 1;
    await tokens.revokeAllForUser(user._id);
  }
  await user.save();

  // A blocked user's WhatsApp stops at once; it resumes after unblocking.
  if (req.body.status === "blocked") await wa.pauseUser(user._id, "Your account is blocked. Contact support.");

  await audit(req, { action: `user.${req.body.status === "blocked" ? "block" : "unblock"}`, targetType: "user", targetId: user._id, meta: { reason: req.body.reason } });
  res.json({ success: true, data: { user: user.toPublic() } });
});

/* ─── Subscriptions ─────────────────────────────────────── */

router.get("/subscriptions", validate({ query: s.listSimple(["active", "expired", "cancelled"]) }), async (req, res) => {
  const { status, page, limit } = req.validQuery;
  const result = await paginate(Subscription, status ? { status } : {}, { page, limit }, { endAt: -1 }, "userId");

  res.json({ success: true, data: { ...result, items: result.items.map((x) => ({ ...x.toPublic(), userId: refId(x.userId), user: userRef(x.userId), note: x.note })) } });
});

router.post("/users/:id/subscriptions/grant", validate({ params: s.idParam, body: s.grant }), async (req, res) => {
  const user = await User.findOne({ _id: req.params.id, role: "user" });
  if (!user) throw AppError.notFound("User not found.");

  const plan = await Plan.findById(req.body.planId);
  if (!plan) throw AppError.notFound("Plan not found.");

  const sub = await subs.grant({ userId: user._id, plan, days: req.body.days, adminId: req.user._id, note: req.body.note });
  await audit(req, { action: "subscription.grant", targetType: "user", targetId: user._id, meta: { plan: plan.code, days: req.body.days || plan.durationDays } });

  res.status(201).json({ success: true, data: { subscription: sub.toPublic() } });
});

router.post("/users/:id/subscriptions/extend", validate({ params: s.idParam, body: s.extend }), async (req, res) => {
  const user = await User.findOne({ _id: req.params.id, role: "user" });
  if (!user) throw AppError.notFound("User not found.");

  const sub = await subs.extend({ userId: user._id, days: req.body.days, adminId: req.user._id, note: req.body.note });
  await audit(req, { action: "subscription.extend", targetType: "user", targetId: user._id, meta: { days: req.body.days } });

  res.json({ success: true, data: { subscription: sub.toPublic() } });
});

router.post("/subscriptions/:id/cancel", validate({ params: s.idParam }), async (req, res) => {
  const sub = await subs.cancel(req.params.id);
  await audit(req, { action: "subscription.cancel", targetType: "subscription", targetId: sub._id });
  res.json({ success: true, data: { subscription: sub.toPublic() } });
});

/* ─── Payments ──────────────────────────────────────────── */

router.get("/payments", validate({ query: s.listSimple(["created", "paid", "failed"]) }), async (req, res) => {
  const { status, page, limit } = req.validQuery;
  const result = await paginate(Payment, status ? { status } : {}, { page, limit }, { createdAt: -1 }, "userId");
  res.json({ success: true, data: { ...result, items: result.items.map(adminPayment) } });
});

/* ─── Settings ──────────────────────────────────────────── */

router.get("/settings", async (req, res) => {
  const st = await Setting.get();
  const { _id, __v, key, ...rest } = st.toObject();
  res.json({ success: true, data: { settings: rest } });
});

router.patch("/settings", validate({ body: s.settings }), async (req, res) => {
  const st = await Setting.get();

  if (req.body.gstEnabled === true && !(req.body.gstin ?? st.gstin)) {
    throw AppError.badRequest("Add your GSTIN before enabling GST.", "GSTIN_REQUIRED");
  }

  Object.assign(st, req.body);
  await st.save();

  await audit(req, { action: "settings.update", meta: { fields: Object.keys(req.body) } });
  const { _id, __v, key, ...rest } = st.toObject();
  res.json({ success: true, data: { settings: rest } });
});

/* ─── Pages ─────────────────────────────────────────────── */

router.get("/pages", async (req, res) => {
  const [pages, settings] = await Promise.all([Page.find().sort({ slug: 1 }), Setting.get()]);
  res.json({ success: true, data: { pages: pages.map(pageService.toAdmin), tokens: pageService.tokenValues(settings) } });
});

// Title and intro text.
router.put("/pages/:slug", validate({ params: s.pageSlug, body: s.page }), async (req, res) => {
  const page = await pageService.getOrCreate(req.params.slug);
  Object.assign(page, req.body, { updatedBy: req.user._id });
  await page.save();

  await audit(req, { action: "page.update", targetType: "page", targetId: page.slug });
  res.json({ success: true, data: { page: pageService.toAdmin(page) } });
});

router.post("/pages/:slug/sections", validate({ params: s.pageSlug, body: s.sectionCreate }), async (req, res) => {
  const page = await pageService.getOrCreate(req.params.slug);
  if (page.sections.length >= Page.MAX_SECTIONS) {
    throw AppError.badRequest(`A page can have at most ${Page.MAX_SECTIONS} sections.`, "TOO_MANY_SECTIONS");
  }

  const { position, ...fields } = req.body;
  const at = position === undefined ? page.sections.length : Math.min(position, page.sections.length);
  page.sections.splice(at, 0, fields);
  page.updatedBy = req.user._id;
  await page.save();

  await audit(req, { action: "page.section_add", targetType: "page", targetId: page.slug, meta: { heading: fields.heading.slice(0, 80) } });
  res.status(201).json({ success: true, data: { page: pageService.toAdmin(page) } });
});

async function findSection(req) {
  const page = await Page.findOne({ slug: req.params.slug });
  const section = page?.sections.id(req.params.sectionId);
  if (!section) throw AppError.notFound("Section not found.");
  return { page, section };
}

router.patch("/pages/:slug/sections/:sectionId", validate({ params: s.sectionParams, body: s.sectionUpdate }), async (req, res) => {
  const { page, section } = await findSection(req);
  Object.assign(section, req.body);
  page.updatedBy = req.user._id;
  await page.save();

  await audit(req, { action: "page.section_update", targetType: "page", targetId: page.slug, meta: { heading: section.heading.slice(0, 80) } });
  res.json({ success: true, data: { page: pageService.toAdmin(page) } });
});

router.delete("/pages/:slug/sections/:sectionId", validate({ params: s.sectionParams }), async (req, res) => {
  const { page, section } = await findSection(req);
  const heading = section.heading;
  section.deleteOne();
  page.updatedBy = req.user._id;
  await page.save();

  await audit(req, { action: "page.section_delete", targetType: "page", targetId: page.slug, meta: { heading: heading.slice(0, 80) } });
  res.json({ success: true, data: { page: pageService.toAdmin(page) } });
});

// New order: every current section id exactly once.
router.put("/pages/:slug/sections-order", validate({ params: s.pageSlug, body: s.sectionOrder }), async (req, res) => {
  const page = await Page.findOne({ slug: req.params.slug });
  if (!page) throw AppError.notFound("Page not found.");

  const { ids } = req.body;
  const current = page.sections.map((x) => x._id.toString());
  if (ids.length !== current.length || new Set(ids).size !== ids.length || !ids.every((id) => current.includes(id))) {
    throw AppError.conflict("The page changed meanwhile. Reload and try again.", "ORDER_MISMATCH");
  }

  const byId = new Map(page.sections.map((x) => [x._id.toString(), x.toObject()]));
  page.sections = ids.map((id) => byId.get(id));
  page.updatedBy = req.user._id;
  await page.save();

  await audit(req, { action: "page.section_reorder", targetType: "page", targetId: page.slug });
  res.json({ success: true, data: { page: pageService.toAdmin(page) } });
});

/* ─── Audit logs ────────────────────────────────────────── */

router.get("/audit-logs", validate({ query: s.auditList }), async (req, res) => {
  const { action, page, limit } = req.validQuery;
  const filter = action ? { action: new RegExp(`^${escapeRegex(action)}`) } : {};
  const result = await paginate(AuditLog, filter, { page, limit }, { createdAt: -1 }, "actorId");
  res.json({ success: true, data: result });
});

module.exports = router;
