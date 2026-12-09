const dns = require("dns");
const mongoose = require("mongoose");
const env = require("./env");
const logger = require("./logger");

// Strip query operators ($gt, $ne, ...) from filter values built from user
// input: blocks NoSQL injection even if a value slips past validation.
mongoose.set("sanitizeFilter", true);
mongoose.set("strictQuery", true);

async function connectDB(uri) {
  const servers = env.DNS_SERVERS.split(",").map((s) => s.trim()).filter(Boolean);

  if (servers.length) {
    dns.setServers(servers);
  }

  await mongoose.connect(uri, {
    // Tests pass their own in-memory URI and keep its default database.
    ...(env.isTest ? {} : { dbName: env.MONGODB_DB_NAME }),
    autoIndex: true,
    serverSelectionTimeoutMS: 15000,
  });
  logger.info(`MongoDB connected (database: ${mongoose.connection.name})`);
}

async function disconnectDB() {
  await mongoose.disconnect();
}

module.exports = { connectDB, disconnectDB };
