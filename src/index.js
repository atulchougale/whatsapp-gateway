require("dotenv").config();

const http = require("http");

const app = require("./app");

const logger = require("./utils/logger");

const {
  restoreSessions,
  shutdownAllSessions,
} = require("./config/sessionManager");

const PORT = process.env.PORT || 3000;

logger.initializeLogger();

const server = http.createServer(app);

let shuttingDown = false;

server.listen(PORT, () => {
  logger.info("======================================");
  logger.info("WhatsApp Gateway Started");
  logger.info(`Server Running : http://localhost:${PORT}`);
  logger.info("======================================");

  restoreSessions().catch((error) => {
    logger.error("Failed to restore WhatsApp sessions.", error);
  });
});

async function shutdown(signal) {
  if (shuttingDown) {
    return;
  }

  shuttingDown = true;

  logger.warn("======================================");
  logger.warn(`${signal} received.`);
  logger.warn("Shutting down application...");
  logger.warn("======================================");

  const forceExitTimer = setTimeout(() => {
    logger.error("Graceful shutdown timed out. Forcing exit.");

    process.exit(1);
  }, 10000);

  try {
    // Close WhatsApp sockets first, without logging out: credentials and
    // tokens stay on disk so sessions are restored on the next start.
    await shutdownAllSessions();

    logger.info("All WhatsApp sockets closed (sessions kept for restart).");

    server.close(() => {
      logger.info("Express Server Closed.");

      clearTimeout(forceExitTimer);

      logger.info("Application Stopped Successfully.");

      process.exit(0);
    });

    server.closeIdleConnections?.();
  } catch (error) {
    clearTimeout(forceExitTimer);

    logger.error("Error occurred during application shutdown.", error);

    process.exit(1);
  }
}

process.on("SIGINT", () => {
  shutdown("SIGINT");
});

process.on("SIGTERM", () => {
  shutdown("SIGTERM");
});

process.on("uncaughtException", (error) => {
  logger.error("Uncaught Exception.", error);
});

process.on("unhandledRejection", (reason) => {
  logger.error("Unhandled Promise Rejection.", reason);
});
