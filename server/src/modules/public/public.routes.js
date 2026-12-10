const express = require("express");
const { z } = require("zod");
const Plan = require("../../models/Plan");
const Page = require("../../models/Page");
const pageService = require("../../services/pageService");
const Setting = require("../../models/Setting");
const validate = require("../../middlewares/validate");
const AppError = require("../../utils/AppError");

const router = express.Router();

// GET /api/plans — active plans for the pricing page.
router.get("/plans", async (req, res) => {
  const plans = await Plan.find({ isActive: true }).sort({ sortOrder: 1, durationDays: 1 });
  const settings = await Setting.get();

  res.json({
    success: true,
    data: {
      plans: plans.map((p) => p.toPublic()),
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
