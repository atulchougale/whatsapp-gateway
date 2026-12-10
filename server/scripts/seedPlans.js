/*
 Creates the default plans and legal page placeholders if they do not
 exist yet. Safe to run again: existing plans/pages are never changed.
 All values can be edited later from the admin panel.

   npm run seed:plans
*/
const env = require("../src/config/env");
const { connectDB, disconnectDB } = require("../src/config/db");
const Plan = require("../src/models/Plan");
const Page = require("../src/models/Page");
const Setting = require("../src/models/Setting");

const paid = (textPerDay, mediaPerDay) => ({
  textPerDay,
  messagesTotal: 0,
  mediaAllowed: true,
  mediaPerDay,
  maxMediaMB: 16,
  webhooksAllowed: true,
});

// Prices in paise (₹1 = 100), GST excluded.
const PLANS = [
  {
    code: "trial", name: "Free Trial", durationType: "trial", durationDays: 3, basePrice: 0, discountPercent: 0, sortOrder: 0,
    description: "Try the gateway free for 3 days.",
    limits: { textPerDay: 50, messagesTotal: 50, mediaAllowed: false, mediaPerDay: 0, maxMediaMB: 0, webhooksAllowed: false },
    features: ["50 text messages in total", "Text messages only", "1 WhatsApp number"],
  },
  {
    code: "monthly", name: "Monthly", durationType: "monthly", durationDays: 30, basePrice: 99900, discountPercent: 0, sortOrder: 1,
    limits: paid(500, 50), features: ["500 text messages/day", "50 media messages/day", "Webhooks", "1 WhatsApp number"],
  },
  {
    code: "quarterly", name: "Quarterly", durationType: "quarterly", durationDays: 90, basePrice: 299700, discountPercent: 10, sortOrder: 2,
    limits: paid(750, 100), features: ["750 text messages/day", "100 media messages/day", "Webhooks", "1 WhatsApp number"],
  },
  {
    code: "half_yearly", name: "Half Yearly", durationType: "half_yearly", durationDays: 180, basePrice: 599400, discountPercent: 20, sortOrder: 3,
    limits: paid(1000, 150), features: ["1000 text messages/day", "150 media messages/day", "Webhooks", "1 WhatsApp number"],
  },
  {
    code: "yearly", name: "Yearly", durationType: "yearly", durationDays: 365, basePrice: 1198800, discountPercent: 30, sortOrder: 4,
    limits: paid(1000, 200), features: ["1000 text messages/day", "200 media messages/day", "Webhooks", "1 WhatsApp number"],
  },
  {
    code: "two_years", name: "2 Years", durationType: "two_years", durationDays: 730, basePrice: 2397600, discountPercent: 40, sortOrder: 5,
    limits: paid(1000, 200), features: ["1000 text messages/day", "200 media messages/day", "Webhooks", "1 WhatsApp number"],
  },
];

const PAGES = [
  { slug: "terms", title: "Terms & Conditions" },
  { slug: "privacy", title: "Privacy Policy" },
  { slug: "refund", title: "Refund & Cancellation Policy" },
  { slug: "contact", title: "Contact Us" },
];

async function main() {
  await connectDB(env.mongoUri);
  await Setting.get();

  for (const p of PLANS) {
    const r = await Plan.updateOne({ code: p.code }, { $setOnInsert: p }, { upsert: true });
    console.log(`${r.upsertedCount ? "created" : "exists "}  plan ${p.code}`);
  }

  for (const pg of PAGES) {
    const r = await Page.updateOne(
      { slug: pg.slug },
      { $setOnInsert: { ...pg, content: "To be updated by the admin." } },
      { upsert: true },
    );
    console.log(`${r.upsertedCount ? "created" : "exists "}  page ${pg.slug}`);
  }
}

main()
  .catch((err) => {
    console.error("Seed failed:", err.message);
    process.exitCode = 1;
  })
  .finally(() => disconnectDB());
