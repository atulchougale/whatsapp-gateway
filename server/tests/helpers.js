/*
 Test bootstrap: in-memory MongoDB + the Express app.
 Env vars are set BEFORE any app module is required (env.js reads them once).
*/
const { MongoMemoryServer } = require("mongodb-memory-server");

process.env.NODE_ENV = "test";
process.env.JWT_USER_ACCESS_SECRET = "u".repeat(48);
process.env.JWT_ADMIN_ACCESS_SECRET = "a".repeat(48);
process.env.JWT_CHALLENGE_SECRET = "c".repeat(48);
process.env.OTP_SECRET = "o".repeat(48);
process.env.ENCRYPTION_KEY = "1".repeat(64);
process.env.SMTP_HOST = "";

let mongod;

async function setup() {
  mongod = await MongoMemoryServer.create();
  process.env.MONGODB_URI = mongod.getUri();

  const { connectDB } = require("../src/config/db");
  await connectDB(process.env.MONGODB_URI);

  const mongoose = require("mongoose");
  await Promise.all(Object.values(mongoose.models).map((m) => m.syncIndexes()));

  return require("../src/app");
}

async function teardown() {
  const { disconnectDB } = require("../src/config/db");
  await disconnectDB();
  await mongod?.stop();
}

async function clearDb() {
  const mongoose = require("mongoose");
  await Promise.all(Object.values(mongoose.connection.collections).map((c) => c.deleteMany({})));
}

// Reads the refresh cookie value out of a supertest response.
function refreshCookie(res, name = "wg_rt") {
  const raw = (res.headers["set-cookie"] || []).find((c) => c.startsWith(`${name}=`));
  return raw ? raw.split(";")[0] : null;
}

module.exports = { setup, teardown, clearDb, refreshCookie };
