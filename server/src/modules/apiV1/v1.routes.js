const express = require("express");
const { rateLimit } = require("express-rate-limit");
const env = require("../../config/env");
const AppError = require("../../utils/AppError");
const { requireApiToken } = require("../../middlewares/apiToken");
const wa = require("../../whatsapp/sessionManager");

/*
 /api/v1: public API used with an API token. Sending arrives in M4.
*/
const router = express.Router();

router.use(requireApiToken);
router.use(
  rateLimit({
    windowMs: 60 * 1000,
    limit: env.isTest ? 1000 : 120,
    keyGenerator: (req) => `t:${req.apiToken._id}`,
    standardHeaders: "draft-7",
    legacyHeaders: false,
    handler: (req, res, next) => next(AppError.tooMany()),
  }),
);

router.get("/status", async (req, res) => {
  const doc = await wa.getDoc("user", req.apiUser._id);
  const sub = req.subscription.toPublic();

  res.json({
    success: true,
    data: {
      whatsapp: {
        connected: !!doc && doc.status === "connected" && wa.isConnected(doc),
        status: doc?.status || "idle",
        phone: doc?.phone || null,
      },
      plan: { name: sub.plan?.name, endAt: sub.endAt, daysLeft: sub.daysLeft, limits: req.subscription.planSnapshot?.limits || {} },
    },
  });
});

module.exports = router;
