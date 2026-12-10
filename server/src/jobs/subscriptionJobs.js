const env = require("../config/env");
const logger = require("../config/logger");
const Subscription = require("../models/Subscription");
const User = require("../models/User");
const Payment = require("../models/Payment");
const subs = require("../services/subscriptionService");
const { sendSystemMessage } = require("../services/notifyService");
const wa = require("../whatsapp/sessionManager");

const REMINDER_DAYS = [7, 3, 1];
const HOUR_MS = 60 * 60 * 1000;

/*
 Sends "your plan expires in N days" once per threshold, only to users who
 have not already bought a renewal.
*/
async function sendExpiryReminders(now = new Date()) {
  let sent = 0;
  const horizon = new Date(now.getTime() + REMINDER_DAYS[0] * subs.DAY_MS);

  const ending = await Subscription.find({
    status: "active",
    startAt: { $lte: now },
    endAt: { $gt: now, $lte: horizon },
  });

  for (const sub of ending) {
    const daysLeft = Math.ceil((sub.endAt - now) / subs.DAY_MS);
    const due = REMINDER_DAYS.filter((d) => daysLeft <= d && !sub.remindersSent.includes(d));
    if (!due.length) continue;

    // Mark every passed threshold so a late run does not send three messages.
    sub.remindersSent.push(...due);

    const renewed = await Subscription.exists({ userId: sub.userId, status: "active", startAt: { $gte: sub.endAt } });
    if (renewed) {
      await sub.save();
      continue;
    }

    const user = await User.findById(sub.userId);
    if (!user || user.status !== "active") {
      await sub.save();
      continue;
    }

    try {
      await sendSystemMessage({
        mobile: user.mobile,
        email: user.email,
        subject: `${env.APP_NAME}: your plan expires in ${daysLeft} day(s)`,
        text: `Hi ${user.name}, your ${env.APP_NAME} plan "${sub.planSnapshot.name}" expires in ${daysLeft} day(s). Renew now to keep your WhatsApp gateway running without interruption.`,
      });
      sent++;
    } catch (err) {
      logger.warn({ err: err.message }, "Expiry reminder could not be sent");
    }

    await sub.save();
  }

  return sent;
}

/*
 A checkout interrupted between saving the payment and creating the
 Razorpay order (server restart, network) leaves a record with no order.
 It can never be paid, so it is removed. Records WITH an order are kept:
 Razorpay may still confirm them later by webhook.
*/
async function removeOrphanPayments(now = new Date()) {
  const r = await Payment.deleteMany({
    status: "created",
    provider: "razorpay",
    razorpayOrderId: { $in: [null, ""] },
    createdAt: { $lt: new Date(now.getTime() - HOUR_MS) },
  });
  return r.deletedCount;
}

async function runOnce() {
  try {
    const orphans = await removeOrphanPayments();
    if (orphans) logger.info({ orphans }, "Removed unpaid checkouts without an order");
    const expired = await subs.expireDue();
    const reminded = await sendExpiryReminders();
    const whatsapp = await wa.enforceSubscriptions();
    if (expired || reminded || whatsapp.paused || whatsapp.resumed || whatsapp.loggedOut) {
      logger.info({ expired, reminded, whatsapp }, "Subscription job run");
    }
  } catch (err) {
    logger.error({ err }, "Subscription job failed");
  }
}

let timer = null;

function start() {
  if (timer) return;
  runOnce();
  timer = setInterval(runOnce, HOUR_MS);
  timer.unref();
}

function stop() {
  clearInterval(timer);
  timer = null;
}

module.exports = { start, stop, runOnce, sendExpiryReminders, removeOrphanPayments };
