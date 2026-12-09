const nodemailer = require("nodemailer");
const env = require("../config/env");
const logger = require("../config/logger");
const AppError = require("../utils/AppError");
const { maskMobile } = require("../utils/phone");

/*
 Delivers short system messages (OTPs, reminders).

 Order: WhatsApp from the admin's "system number" -> email -> (outside
 production only) the server console. The WhatsApp sender is plugged in
 by the WhatsApp module (M3) through setWhatsAppSender().
*/

let whatsappSender = null; // async (mobile, text) => void, or null when not connected
let mailer = null;

function setWhatsAppSender(fn) {
  whatsappSender = fn;
}

function getMailer() {
  if (!env.smtpConfigured) {
    return null;
  }

  if (!mailer) {
    mailer = nodemailer.createTransport({
      host: env.SMTP_HOST,
      port: env.SMTP_PORT,
      secure: env.SMTP_SECURE === "true",
      auth: env.SMTP_USER ? { user: env.SMTP_USER, pass: env.SMTP_PASS } : undefined,
    });
  }

  return mailer;
}

/*
 Returns the channel used: "whatsapp" | "email" | "console".
 Throws 503 when nothing could deliver the message.
*/
async function sendSystemMessage({ mobile, email, subject, text }) {
  if (whatsappSender && mobile) {
    try {
      await whatsappSender(mobile, text);
      return "whatsapp";
    } catch (err) {
      logger.warn({ err: err.message, to: maskMobile(mobile) }, "WhatsApp system message failed, trying email");
    }
  }

  const transport = getMailer();

  if (transport && email) {
    try {
      await transport.sendMail({ from: env.SMTP_FROM, to: email, subject, text });
      return "email";
    } catch (err) {
      logger.warn({ err: err.message }, "Email system message failed");
    }
  }

  if (!env.isProd) {
    // Development/test only: no real channel configured yet.
    if (!env.isTest) {
      // eslint-disable-next-line no-console
      console.log(`\n[DEV MESSAGE] to ${mobile || email}: ${text}\n`);
    }
    return "console";
  }

  throw AppError.unavailable("Could not send the verification code right now. Please try again later.", "NOTIFY_FAILED");
}

function canDeliverOtp() {
  return !!whatsappSender || env.smtpConfigured || !env.isProd;
}

module.exports = { sendSystemMessage, setWhatsAppSender, canDeliverOtp };
