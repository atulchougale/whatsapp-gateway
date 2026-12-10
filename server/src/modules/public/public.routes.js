const express = require("express");
const { z } = require("zod");
const Plan = require("../../models/Plan");
const Page = require("../../models/Page");
const pageService = require("../../services/pageService");
const Setting = require("../../models/Setting");
const subs = require("../../services/subscriptionService");
const validate = require("../../middlewares/validate");
const AppError = require("../../utils/AppError");

const router = express.Router();

// GET /api/plans — active plans for the pricing page.
router.get("/plans", async (req, res) => {
  const [all, settings] = await Promise.all([Plan.find({ isActive: true }).sort({ sortOrder: 1, durationDays: 1 }), Setting.get()]);
  // Demo: only the free plan, with the demo length and the chosen plan's benefits.
  let plans = all.map((p) => p.toPublic());
  if (settings.demoMode) {
    const trial = all.find((p) => p.isTrial);
    plans = [];
    if (trial) {
      const demo = await subs.demoFreePlan(trial, settings);
      plans.push({
        ...trial.toPublic(),
        durationDays: demo.days,
        limits: demo.limits,
        features: demo.features,
        description: demo.benefitsOf
          ? `All ${demo.benefitsOf} plan benefits, free for ${demo.days} days.`
          : `Try it free for ${demo.days} days.`,
        renewable: true,
      });
    }
  }

  res.json({
    success: true,
    data: {
      demoMode: settings.demoMode,
      plans,
      gstEnabled: settings.gstEnabled,
      gstRate: settings.gstRate,
      priceNote: "Prices exclude GST.",
    },
  });
});

// GET /api/settings/public
router.get("/settings/public", async (req, res) => {
  res.json({ success: true, data: (await Setting.get()).toPublic() });
});

// GET /api/pages/:slug — terms, privacy, refund, contact.
router.get(
  "/pages/:slug",
  validate({ params: z.object({ slug: z.enum(Page.PAGE_SLUGS) }).strict() }),
  async (req, res) => {
    const page = await Page.findOne({ slug: req.params.slug });
    if (!page) throw AppError.notFound("Page not found.");

    res.json({ success: true, data: pageService.toPublic(page, await Setting.get()) });
  },
);

module.exports = router;
