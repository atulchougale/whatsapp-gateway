const { z } = require("zod");
const Plan = require("../../models/Plan");
const Page = require("../../models/Page");
const v = require("../../validators/common");

// Rupees with up to 2 decimals -> integer paise.
const rupeesToPaise = z
  .number()
  .min(0)
  .max(10_000_000)
  .refine((n) => Math.round(n * 100) === Number((n * 100).toFixed(2)), "At most 2 decimal places.")
  .transform((n) => Math.round(n * 100));

const limits = z
  .object({
    textPerDay: z.number().int().min(0).max(100000),
    messagesTotal: z.number().int().min(0).max(10_000_000),
    mediaAllowed: z.boolean(),
    mediaPerDay: z.number().int().min(0).max(100000),
    maxMediaMB: z.number().int().min(0).max(100),
    webhooksAllowed: z.boolean(),
  })
  .partial()
  .strict();

const planFields = {
  code: z.string().trim().toLowerCase().regex(/^[a-z0-9_-]{2,40}$/, "Use a-z, 0-9, - or _ (2–40 chars)."),
  name: z.string().trim().min(2).max(60),
  description: z.string().trim().max(300),
  durationType: z.enum(Plan.DURATION_TYPES),
  durationDays: z.number().int().min(1).max(3650),
  basePrice: rupeesToPaise,
  discountPercent: z.number().min(0).max(100),
  limits,
  features: z.array(z.string().trim().min(1).max(100)).max(20),
  isActive: z.boolean(),
  sortOrder: z.number().int().min(-1000).max(1000),
};

const createPlan = z
  .object({
    ...planFields,
    description: planFields.description.optional(),
    durationDays: planFields.durationDays.optional(),
    discountPercent: planFields.discountPercent.optional(),
    limits: limits.optional(),
    features: planFields.features.optional(),
    isActive: planFields.isActive.optional(),
    sortOrder: planFields.sortOrder.optional(),
  })
  .strict();

const updatePlan = z.object(planFields).partial().strict().refine((b) => Object.keys(b).length, "Nothing to update.");

const couponFields = {
  code: z.string().trim().toUpperCase().regex(/^[A-Z0-9_-]{3,30}$/, "Use A-Z, 0-9, - or _ (3–30 chars)."),
  description: z.string().trim().max(200),
  type: z.enum(["percent", "flat"]),
  // percent: 1–100, flat: rupees
  value: z.number().positive().max(10_000_000),
  maxUses: z.number().int().min(0).max(10_000_000),
  perUserLimit: z.number().int().min(0).max(1000),
  validFrom: z.coerce.date().nullable(),
  validTo: z.coerce.date().nullable(),
  applicablePlans: z.array(v.objectId).max(50),
  isActive: z.boolean(),
};

const createCoupon = z
  .object({
    code: couponFields.code,
    type: couponFields.type,
    value: couponFields.value,
    description: couponFields.description.optional(),
    maxUses: couponFields.maxUses.optional(),
    perUserLimit: couponFields.perUserLimit.optional(),
    validFrom: couponFields.validFrom.optional(),
    validTo: couponFields.validTo.optional(),
    applicablePlans: couponFields.applicablePlans.optional(),
    isActive: couponFields.isActive.optional(),
  })
  .strict()
  .refine((b) => b.type !== "percent" || b.value <= 100, { message: "Percent must be 1–100.", path: ["value"] });

const updateCoupon = z
  .object(couponFields)
  .omit({ code: true, type: true })
  .partial()
  .strict()
  .refine((b) => Object.keys(b).length, "Nothing to update.");

const paging = {
  page: z.coerce.number().int().min(1).max(10000).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
};

const listUsers = z
  .object({
    ...paging,
    search: z.string().trim().max(60).optional(),
    status: z.enum(["pending", "active", "blocked"]).optional(),
  })
  .strict();

const listSimple = (statuses) =>
  z.object({ ...paging, status: z.enum(statuses).optional() }).strict();

const settings = z
  .object({
    gstEnabled: z.boolean(),
    gstRate: z.number().min(0).max(28),
    gstin: z.string().trim().toUpperCase().regex(/^$|^[0-9]{2}[A-Z0-9]{13}$/, "Invalid GSTIN."),
    businessName: z.string().trim().max(120),
    businessAddress: z.string().trim().max(400),
    supportEmail: z.union([z.literal(""), v.email]),
    supportPhone: z.string().trim().max(20),
    receiptPrefix: z.string().trim().toUpperCase().regex(/^[A-Z0-9]{1,10}$/),
    brandName: z.string().trim().max(60),
    demoMode: z.boolean(),
    demoTrialDays: z.number().int().min(1).max(90),
    demoBenefitsPlan: z.string().trim().max(40).regex(/^[a-z0-9_-]*$/, "Use a plan code."),
    jurisdiction: z.string().trim().max(120),
    grievanceOfficerName: z.string().trim().max(120),
    grievanceOfficerEmail: z.union([z.literal(""), v.email]),
    supportHours: z.string().trim().max(120),
    refundWindowDays: z.number().int().min(0).max(365),
  })
  .partial()
  .strict()
  .refine((b) => Object.keys(b).length, "Nothing to update.");

const page = z
  .object({ title: z.string().trim().min(2).max(120), content: z.string().max(20000) })
  .strict();

const pageSlug = z.object({ slug: z.enum(Page.PAGE_SLUGS) }).strict();
const sectionParams = z.object({ slug: z.enum(Page.PAGE_SLUGS), sectionId: v.objectId }).strict();

const sectionFields = {
  heading: z.string().trim().min(1, "Heading is required.").max(200),
  body: z.string().trim().min(1, "Text is required.").max(10000),
};

// position: where to insert (0 = first); default is at the end.
const sectionCreate = z
  .object({ ...sectionFields, position: z.number().int().min(0).max(Page.MAX_SECTIONS).optional() })
  .strict();

const sectionUpdate = z
  .object(sectionFields)
  .partial()
  .strict()
  .refine((b) => Object.keys(b).length, "Nothing to update.");

const sectionOrder = z.object({ ids: z.array(v.objectId).max(Page.MAX_SECTIONS) }).strict();
const idParam = z.object({ id: v.objectId }).strict();

module.exports = {
  createPlan,
  updatePlan,
  createCoupon,
  updateCoupon,
  listUsers,
  listSimple,
  settings,
  page,
  pageSlug,
  sectionParams,
  sectionCreate,
  sectionUpdate,
  sectionOrder,
  idParam,
  paging,
  grant: z.object({ planId: v.objectId, days: z.number().int().min(1).max(3650).optional(), note: z.string().trim().max(200).optional() }).strict(),
  extend: z.object({ days: z.number().int().min(1).max(3650), note: z.string().trim().max(200).optional() }).strict(),
  userStatus: z.object({ status: z.enum(["active", "blocked"]), reason: z.string().trim().max(200).optional() }).strict(),
  auditList: z.object({ ...paging, action: z.string().trim().max(60).optional() }).strict(),
};
