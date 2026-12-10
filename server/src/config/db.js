const dns = require("dns");
const mongoose = require("mongoose");
const env = require("./env");
const logger = require("./logger");

// NoSQL injection is blocked before queries are built: every input is
// validated by zod (scalars only) and middlewares/noOperators.js rejects
// any request key starting with "$" or containing ".".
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
