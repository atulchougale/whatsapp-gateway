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
process.env.RAZORPAY_KEY_ID = "rzp_test_unit";
process.env.RAZORPAY_KEY_SECRET = "unit_test_key_secret";
process.env.RAZORPAY_WEBHOOK_SECRET = "unit_test_webhook_secret";
process.env.WA_MIN_GAP_MS = "0";
process.env.WA_MAX_GAP_MS = "0";
process.env.WA_REST_MIN_MS = "0";
process.env.WA_REST_MAX_MS = "0";
process.env.WA_TYPING = "false";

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
  // GridFS buckets have no model.
  for (const name of ["media.files", "media.chunks"]) {
    await mongoose.connection.db.collection(name).deleteMany({});
  }
}

// Reads the refresh cookie value out of a supertest response.
function refreshCookie(res, name = "wg_rt") {
  const raw = (res.headers["set-cookie"] || []).find((c) => c.startsWith(`${name}=`));
  return raw ? raw.split(";")[0] : null;
}

let seq = 0;

// Creates an active user (or admin) directly and returns it with a token.
async function makeAccount(role = "user", extra = {}) {
  const User = require("../src/models/User");
  const { signAccessToken } = require("../src/services/tokenService");
  seq += 1;

  const user = await User.create({
    name: `${role} ${seq}`,
    mobile: `9190000${String(seq).padStart(5, "0")}`,
    email: `${role}${seq}@example.com`,
    passwordHash: "x",
    role,
    status: "active",
    mobileVerified: true,
    ...extra,
  });

  return { user, token: signAccessToken(user), auth: { Authorization: `Bearer ${signAccessToken(user)}` } };
}

module.exports = { setup, teardown, clearDb, refreshCookie, makeAccount };
