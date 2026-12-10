const express = require("express");
const AppError = require("../../utils/AppError");
const { requireUser } = require("../../middlewares/auth");
const subs = require("../../services/subscriptionService");
const { handlers } = require("./messageHandlers");

/*
 /api/messages and /api/usage: the logged-in user's message log, usage,
 and sending from the dashboard (same rules as the API).
*/
const router = express.Router();
router.use(["/messages", "/usage"], requireUser);

async function loadPlan(req, res, next) {
  req.subscription = await subs.getCurrent(req.user._id);
  next();
}

function needPlan(req, res, next) {
  if (!req.subscription) {
    return next(AppError.paymentRequired("Your plan is not active. Buy or renew a plan to send messages.", "PLAN_REQUIRED"));
  }
  return next();
}

const h = handlers((req) => ({ user: req.user, subscription: req.subscription, tokenId: null, source: "panel" }));

router.get("/usage", loadPlan, h.usage);
router.get("/messages", h.list);
router.post("/messages/text", loadPlan, needPlan, h.sendText);
router.post("/messages/media", loadPlan, needPlan, ...h.sendMedia);
router.get("/messages/:id", h.get);
router.delete("/messages/:id", h.cancel);

module.exports = router;
