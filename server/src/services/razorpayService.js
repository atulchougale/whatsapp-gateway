const Razorpay = require("razorpay");
const env = require("../config/env");
const AppError = require("../utils/AppError");
const { hmac, safeEqual } = require("../utils/crypto");

/*
 Thin wrapper around Razorpay. `client` can be replaced in tests.
 Signatures are always verified with constant-time comparison.
*/
const state = { client: null };

function isConfigured() {
  return !!(env.RAZORPAY_KEY_ID && env.RAZORPAY_KEY_SECRET && !/x{8}/i.test(env.RAZORPAY_KEY_SECRET));
}

function getClient() {
  if (state.client) return state.client;

  if (!isConfigured()) {
    throw AppError.unavailable("Online payments are not configured yet.", "PAYMENTS_NOT_CONFIGURED");
  }

  state.client = new Razorpay({ key_id: env.RAZORPAY_KEY_ID, key_secret: env.RAZORPAY_KEY_SECRET });
  return state.client;
}

async function createOrder({ amount, receipt, notes }) {
  try {
    return await getClient().orders.create({ amount, currency: "INR", receipt, notes });
  } catch (err) {
    if (err instanceof AppError) throw err;
    // Razorpay SDK errors may include request details: do not pass them on.
    throw AppError.unavailable("Could not start the payment. Please try again.", "PAYMENT_PROVIDER_ERROR");
  }
}

// Checkout callback: HMAC_SHA256(order_id + "|" + payment_id, key_secret)
function verifyPaymentSignature({ orderId, paymentId, signature }) {
  const expected = hmac(env.RAZORPAY_KEY_SECRET, `${orderId}|${paymentId}`);
  return safeEqual(expected, signature);
}

// Webhook: HMAC_SHA256(raw body, webhook_secret)
function verifyWebhookSignature(rawBody, signature) {
  if (!env.RAZORPAY_WEBHOOK_SECRET || !signature) return false;
  const expected = hmac(env.RAZORPAY_WEBHOOK_SECRET, rawBody);
  return safeEqual(expected, signature);
}

module.exports = {
  state,
  isConfigured,
  createOrder,
  verifyPaymentSignature,
  verifyWebhookSignature,
  keyId: () => env.RAZORPAY_KEY_ID,
};
