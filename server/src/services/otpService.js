const crypto = require("crypto");
const env = require("../config/env");
const Otp = require("../models/Otp");
const AppError = require("../utils/AppError");
const { hmac, safeEqual } = require("../utils/crypto");
const { sendSystemMessage } = require("./notifyService");

const OTP_TTL_MS = 5 * 60 * 1000;
const RESEND_COOLDOWN_MS = 60 * 1000;
const MAX_SENDS_PER_HOUR = 5;
const MAX_ATTEMPTS = 5;

const PURPOSE_TEXT = {
  register: "verify your mobile number",
  admin_login: "complete your admin login",
  forgot_password: "reset your password",
};

function hashCode(purpose, target, code) {
  return hmac(env.OTP_SECRET, `${purpose}:${target}:${code}`);
}

// For tests: lets a test read the code that was "sent".
let lastIssuedForTests = null;

/*
 Creates (or replaces) the OTP for (purpose, mobile) and sends it.
 Enforces a 60 s resend cooldown and 5 sends per hour per number.
*/
async function issueOtp({ purpose, mobile, email }) {
  const now = new Date();
  const existing = await Otp.findOne({ purpose, target: mobile });

  let sendCount = 1;
  let windowStartedAt = now;

  if (existing) {
    if (now - existing.lastSentAt < RESEND_COOLDOWN_MS) {
      const wait = Math.ceil((RESEND_COOLDOWN_MS - (now - existing.lastSentAt)) / 1000);
      throw AppError.tooMany(`Please wait ${wait} seconds before requesting a new code.`, "OTP_COOLDOWN");
    }

    if (now - existing.windowStartedAt < 60 * 60 * 1000) {
      if (existing.sendCount >= MAX_SENDS_PER_HOUR) {
        throw AppError.tooMany("Too many codes requested for this number. Try again in an hour.", "OTP_HOURLY_LIMIT");
      }

      sendCount = existing.sendCount + 1;
      windowStartedAt = existing.windowStartedAt;
    }
  }

  const code = crypto.randomInt(0, 1_000_000).toString().padStart(6, "0");

  const channel = await sendSystemMessage({
    mobile,
    email,
    subject: `${env.APP_NAME} verification code`,
    text: `${code} is your ${env.APP_NAME} code to ${PURPOSE_TEXT[purpose]}. It expires in 5 minutes. Do not share it with anyone.`,
  });

  await Otp.findOneAndUpdate(
    { purpose, target: mobile },
    {
      purpose,
      target: mobile,
      codeHash: hashCode(purpose, mobile, code),
      attempts: 0,
      channel,
      lastSentAt: now,
      sendCount,
      windowStartedAt,
      expiresAt: new Date(now.getTime() + OTP_TTL_MS),
    },
    { upsert: true, returnDocument: "after", setDefaultsOnInsert: true },
  );

  if (env.isTest) {
    lastIssuedForTests = { purpose, mobile, code };
  }

  return { channel, expiresInSeconds: OTP_TTL_MS / 1000 };
}

/*
 Checks a code. On success the OTP is consumed (deleted). Wrong codes count
 towards MAX_ATTEMPTS, after which the OTP is invalidated.
*/
async function verifyOtp({ purpose, mobile, code }) {
  const otp = await Otp.findOne({ purpose, target: mobile });

  if (!otp || otp.expiresAt < new Date()) {
    throw AppError.badRequest("The code has expired. Please request a new one.", "OTP_EXPIRED");
  }

  if (otp.attempts >= MAX_ATTEMPTS) {
    throw AppError.tooMany("Too many wrong attempts. Please request a new code.", "OTP_LOCKED");
  }

  if (!safeEqual(otp.codeHash, hashCode(purpose, mobile, String(code)))) {
    otp.attempts += 1;
    await otp.save();

    const left = MAX_ATTEMPTS - otp.attempts;
    throw AppError.badRequest(
      left > 0 ? `Incorrect code. ${left} attempt(s) left.` : "Too many wrong attempts. Please request a new code.",
      "OTP_INVALID",
    );
  }

  // Consume, but keep the send-window counters by expiring it instead of deleting.
  otp.expiresAt = new Date(0);
  otp.codeHash = "consumed";
  await otp.save();

  return true;
}

module.exports = {
  issueOtp,
  verifyOtp,
  _lastIssuedForTests: () => lastIssuedForTests,
};
