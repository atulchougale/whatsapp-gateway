/*
 Loads and validates environment variables once, at startup.
 The app refuses to start with missing or malformed configuration, and in
 production it also refuses the placeholder values from .env.example.
*/
const path = require("path");
const { z } = require("zod");

require("dotenv").config({ path: path.join(__dirname, "..", "..", ".env"), quiet: true });

const hex64 = z.string().regex(/^[0-9a-f]{64}$/i, "must be 64 hex characters (32 bytes)");
const secret = z.string().min(32, "must be at least 32 characters");

const schema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  PORT: z.coerce.number().int().positive().default(4000),
  APP_NAME: z.string().min(1).default("MsgBridge"),
  // Number of proxies in front of the app (Render, Nginx, Cloudflare: 1 each).
  TRUST_PROXY: z.coerce.number().int().min(0).max(5).default(1),
  // Serve the built React app (client/dist) from this server.
  SERVE_CLIENT: z.enum(["true", "false"]).default("true"),

  // Comma separated list of browser origins allowed to call the API.
  CLIENT_ORIGINS: z.string().default("http://localhost:5173"),

  // Atlas connection string; credentials may be given separately below.
  MONGODB_URI: z.string().regex(/^mongodb(\+srv)?:\/\//, "must start with mongodb:// or mongodb+srv://"),
  MONGODB_USERNAME: z.string().default(""),
  MONGODB_PASSWORD: z.string().default(""),
  // Database used regardless of what (if anything) the URI path says.
  MONGODB_DB_NAME: z.string().regex(/^[A-Za-z0-9_-]{1,63}$/).default("whatsapp_gateway"),
  // Optional, e.g. "8.8.8.8,1.1.1.1": DNS servers Node uses, for networks
  // whose DNS refuses the SRV lookup that mongodb+srv:// needs.
  DNS_SERVERS: z.string().default(""),

  JWT_USER_ACCESS_SECRET: secret,
  JWT_ADMIN_ACCESS_SECRET: secret,
  JWT_CHALLENGE_SECRET: secret,
  ACCESS_TOKEN_TTL: z.string().default("15m"),
  USER_REFRESH_TTL_DAYS: z.coerce.number().int().positive().default(7),
  ADMIN_REFRESH_TTL_DAYS: z.coerce.number().int().positive().default(1),

  OTP_SECRET: secret,
  ENCRYPTION_KEY: hex64,

  RAZORPAY_KEY_ID: z.string().default(""),
  RAZORPAY_KEY_SECRET: z.string().default(""),
  RAZORPAY_WEBHOOK_SECRET: z.string().default(""),

  SMTP_HOST: z.string().default(""),
  SMTP_PORT: z.coerce.number().int().positive().default(587),
  SMTP_SECURE: z.enum(["true", "false"]).default("false"),
  SMTP_USER: z.string().default(""),
  SMTP_PASS: z.string().default(""),
  SMTP_FROM: z.string().default(""),

  // WhatsApp sessions
  WA_PAIRING_TTL_MINUTES: z.coerce.number().int().min(1).max(15).default(5),
  WA_MAX_PENDING_PAIRINGS: z.coerce.number().int().positive().default(20),
  WA_MAX_TOKENS_PER_USER: z.coerce.number().int().positive().max(50).default(5),
  WA_PAUSED_LOGOUT_DAYS: z.coerce.number().int().positive().default(30),

  // Sending / anti-ban (per WhatsApp number)
  WA_MIN_GAP_MS: z.coerce.number().int().min(0).default(4000),
  WA_MAX_GAP_MS: z.coerce.number().int().min(0).default(10000),
  WA_REST_EVERY: z.coerce.number().int().positive().default(20),
  WA_REST_MIN_MS: z.coerce.number().int().min(0).default(30000),
  WA_REST_MAX_MS: z.coerce.number().int().min(0).default(90000),
  WA_TYPING: z.enum(["true", "false"]).default("true"),
  WA_HOURLY_CAP: z.coerce.number().int().positive().default(150),
  WA_DAILY_HARD_CAP: z.coerce.number().int().positive().default(1000),
  WA_NEW_RECIPIENTS_PER_DAY: z.coerce.number().int().positive().default(250),
  WA_QUEUE_EXPIRE_HOURS: z.coerce.number().int().positive().default(24),
  // Outgoing webhooks
  WEBHOOK_MAX_ENDPOINTS: z.coerce.number().int().positive().max(20).default(3),
  WEBHOOK_TIMEOUT_MS: z.coerce.number().int().positive().max(30000).default(10000),
  // Development/test only: lets webhooks reach localhost / private IPs.
  // Ignored in production.
  WEBHOOK_ALLOW_PRIVATE: z.enum(["true", "false"]).default("false"),

  MESSAGE_LOG_DAYS: z.coerce.number().int().positive().default(90),

  LOG_LEVEL: z.enum(["fatal", "error", "warn", "info", "debug", "trace", "silent"]).default("info"),
  // Day-wise log files (logs/YYYY-MM-DD.log). Default: on, except in production
  // (hosts like Render keep only the console and have no lasting disk).
  LOG_TO_FILE: z.enum(["true", "false"]).optional(),
  LOG_DIR: z.string().trim().optional(),
  LOG_RETENTION_DAYS: z.coerce.number().int().min(1).max(3650).default(30),
  // What still reaches the terminal. Default: only fatal errors when logging
  // to files, everything (LOG_LEVEL) otherwise.
  LOG_CONSOLE_LEVEL: z.enum(["fatal", "error", "warn", "info", "debug", "trace", "silent"]).optional(),
});

const parsed = schema.safeParse(process.env);

if (!parsed.success) {
  const issues = parsed.error.issues.map((i) => `  - ${i.path.join(".")}: ${i.message}`).join("\n");
  // eslint-disable-next-line no-console
  console.error(`Invalid environment configuration:\n${issues}`);
  process.exit(1);
}

const env = parsed.data;

if (env.NODE_ENV === "production") {
  const placeholders = Object.entries(env).filter(
    ([, v]) => typeof v === "string" && /CHANGE_ME|xxxxxxxx/i.test(v),
  );

  if (placeholders.length) {
    // eslint-disable-next-line no-console
    console.error(
      `Refusing to start in production with placeholder values: ${placeholders.map(([k]) => k).join(", ")}`,
    );
    process.exit(1);
  }

  const problems = [];

  // e.g. the all-zero key from .env.example
  if (/^(.)\1+$/.test(env.ENCRYPTION_KEY)) {
    problems.push("ENCRYPTION_KEY is a placeholder; generate a random one.");
  }

  const secrets = [env.JWT_USER_ACCESS_SECRET, env.JWT_ADMIN_ACCESS_SECRET, env.JWT_CHALLENGE_SECRET, env.OTP_SECRET];
  if (new Set(secrets).size !== secrets.length) {
    problems.push("JWT_*_SECRET and OTP_SECRET must all be different.");
  }

  const origins = env.CLIENT_ORIGINS.split(",").map((o) => o.trim()).filter(Boolean);
  const badOrigin = origins.find((o) => !/^https:\/\/[^/]+$/.test(o) || /localhost|127\.0\.0\.1/.test(o));
  if (!origins.length || badOrigin) {
    problems.push(`CLIENT_ORIGINS must be your https:// site address(es), no trailing slash${badOrigin ? ` (got "${badOrigin}")` : ""}.`);
  }

  if (env.WEBHOOK_ALLOW_PRIVATE === "true") {
    problems.push("WEBHOOK_ALLOW_PRIVATE=true is for development only; remove it.");
  }

  const rzp = [env.RAZORPAY_KEY_ID, env.RAZORPAY_KEY_SECRET, env.RAZORPAY_WEBHOOK_SECRET].filter(Boolean).length;
  if (rzp !== 0 && rzp !== 3) {
    problems.push("Set all three RAZORPAY_* values, or none.");
  }

  if (problems.length) {
    // eslint-disable-next-line no-console
    console.error(`Refusing to start in production:\n${problems.map((p) => `  - ${p}`).join("\n")}`);
    process.exit(1);
  }
}

/*
 Final MongoDB URI. When MONGODB_USERNAME/MONGODB_PASSWORD are set they are
 URL-encoded and put into MONGODB_URI, replacing any credentials or
 <db_username>:<db_password> placeholders already in it. Special characters
 in the password (@ : / ? #) therefore work as-is.
*/
function buildMongoUri() {
  const { MONGODB_URI: uri, MONGODB_USERNAME: user, MONGODB_PASSWORD: pass } = env;

  if (!user && !pass) {
    if (/<db_(username|password)>/.test(uri)) {
      fail("MONGODB_URI still contains <db_username>/<db_password>: set MONGODB_USERNAME and MONGODB_PASSWORD.");
    }
    return uri;
  }

  if (!user || !pass) {
    fail("Set both MONGODB_USERNAME and MONGODB_PASSWORD, or neither.");
  }

  return uri.replace(
    /^(mongodb(?:\+srv)?:\/\/)(?:[^@/]*@)?/,
    `$1${encodeURIComponent(user)}:${encodeURIComponent(pass)}@`,
  );
}

function fail(message) {
  // eslint-disable-next-line no-console
  console.error(`Invalid environment configuration:\n  - ${message}`);
  process.exit(1);
}

env.mongoUri = buildMongoUri();

env.isProd = env.NODE_ENV === "production";
env.isTest = env.NODE_ENV === "test";
env.clientOrigins = env.CLIENT_ORIGINS.split(",").map((s) => s.trim()).filter(Boolean);
env.smtpConfigured = !!(env.SMTP_HOST && env.SMTP_FROM && !/CHANGE_ME/i.test(env.SMTP_HOST));

module.exports = env;
