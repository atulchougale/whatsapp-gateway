const env = require("./config/env");
const logger = require("./config/logger");
const { connectDB, disconnectDB } = require("./config/db");
const app = require("./app");
const subscriptionJobs = require("./jobs/subscriptionJobs");
const wa = require("./whatsapp/sessionManager");
const sendWorker = require("./whatsapp/sendWorker");
const webhooks = require("./webhooks/webhookService");

let server;
let shuttingDown = false;

async function start() {
  await connectDB(env.mongoUri);

  server = app.listen(env.PORT, () => {
    logger.info(`${env.APP_NAME} API listening on port ${env.PORT} (${env.NODE_ENV})`);
    // Logs go to files: one short line in the terminal so you know it is up.
    if (logger.toFile) console.log(`${env.APP_NAME} API on http://localhost:${env.PORT} - logs in ${logger.logDir}`);
  });

  if (env.isProd && env.RAZORPAY_KEY_ID.startsWith("rzp_test_")) {
    logger.warn("Razorpay TEST keys in production: payments are not real.");
  }
  if (env.isProd && !env.RAZORPAY_KEY_ID) {
    logger.warn("Razorpay is not configured: customers cannot buy plans.");
  }

  // Reconnect saved WhatsApp logins (paused if the plan has expired).
  wa.restoreAll().catch((err) => logger.error({ err: err.message }, "WhatsApp restore failed"));

  // Sends queued messages with anti-ban pacing.
  sendWorker.start();

  // Delivers queued webhook events with retries.
  webhooks.start();

  // Hourly: expire ended plans, send expiry reminders, pause/resume WhatsApp.
  subscriptionJobs.start();
}

async function shutdown(signal) {
  if (shuttingDown) return;
  shuttingDown = true;

  logger.warn(`${signal} received, shutting down`);

  const force = setTimeout(() => process.exit(1), 10000);
  force.unref();

  try {
    subscriptionJobs.stop();
    sendWorker.stop();
    webhooks.stop();
    wa.stopAll();
    if (server) {
      await new Promise((resolve) => {
        server.close(resolve);
        server.closeIdleConnections?.();
      });
    }
    await disconnectDB();
    process.exit(0);
  } catch (err) {
    logger.error({ err }, "Error during shutdown");
    process.exit(1);
  }
}

process.on("SIGINT", () => shutdown("SIGINT"));
process.on("SIGTERM", () => shutdown("SIGTERM"));

process.on("unhandledRejection", (reason) => {
  logger.error({ err: reason }, "Unhandled promise rejection");
});

// State after an uncaught exception is unknown: log and exit so the
// process manager (Render) restarts a clean process.
process.on("uncaughtException", (err) => {
  logger.fatal({ err }, "Uncaught exception, exiting");
  process.exit(1);
});

start().catch((err) => {
  logger.fatal({ err }, "Failed to start");
  process.exit(1);
});
