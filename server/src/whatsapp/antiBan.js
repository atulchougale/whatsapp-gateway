const env = require("../config/env");

/*
 Anti-ban rules shared by the API (limits at accept time) and the worker
 (pacing at send time).

 - Warm-up: a freshly linked number may send little, growing over a week.
 - Daily cap per number never exceeds WA_DAILY_HARD_CAP, whatever the plan.
 - New (distinct) recipients per day are capped: mass messaging of unknown
   numbers is the main ban trigger.
 - Hourly cap and random gaps between messages, longer rests every
   WA_REST_EVERY messages, "typing..." before each message.
 - Only numbers that are on WhatsApp are messaged (cached lookups).
*/
const WARMUP = [
  { days: 1, cap: 50 },
  { days: 2, cap: 100 },
  { days: 3, cap: 200 },
  { days: 7, cap: 400 },
];

const DAY_MS = 24 * 60 * 60 * 1000;

function warmupCap(pairedAt, now = new Date()) {
  const age = pairedAt ? (now - new Date(pairedAt)) / DAY_MS : 0;
  const step = WARMUP.find((w) => age < w.days);
  return Math.min(step ? step.cap : Infinity, env.WA_DAILY_HARD_CAP);
}

// Caps for today. 0 in a plan limit means "no plan cap" (anti-ban caps still apply).
function capsFor(limits = {}, pairedAt, now = new Date()) {
  const total = warmupCap(pairedAt, now);
  return {
    total,
    text: limits.textPerDay > 0 ? limits.textPerDay : Infinity,
    media: limits.mediaAllowed ? (limits.mediaPerDay > 0 ? limits.mediaPerDay : Infinity) : 0,
    recipients: Math.min(env.WA_NEW_RECIPIENTS_PER_DAY, total),
    planTotal: limits.messagesTotal > 0 ? limits.messagesTotal : Infinity,
  };
}

const rand = (min, max) => min + Math.floor(Math.random() * (Math.max(min, max) - min + 1));

// Pause before the next message of the same number.
function nextGap(sentInRow) {
  if (sentInRow > 0 && sentInRow % env.WA_REST_EVERY === 0) return rand(env.WA_REST_MIN_MS, env.WA_REST_MAX_MS);
  return rand(env.WA_MIN_GAP_MS, env.WA_MAX_GAP_MS);
}

// "typing..." time proportional to the text, 1–5 s.
function typingMs(textLength = 0) {
  return Math.min(1000 + textLength * 30, 5000);
}

// Calendar day in India, "YYYY-MM-DD".
function dayKey(d = new Date()) {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit" }).format(d);
}

module.exports = { warmupCap, capsFor, nextGap, typingMs, dayKey, WARMUP };
