const { test, before, after, describe } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const request = require("supertest");

const { setup, teardown } = require("./helpers");

const SERVER_DIR = path.join(__dirname, "..");
const hasClientBuild = fs.existsSync(path.join(SERVER_DIR, "..", "client", "dist", "index.html"));

// Loads env.js in a child process with a production config.
function loadProdEnv(overrides = {}) {
  const good = {
    NODE_ENV: "production",
    MONGODB_URI: "mongodb://127.0.0.1:27017/x",
    MONGODB_USERNAME: "",
    MONGODB_PASSWORD: "",
    JWT_USER_ACCESS_SECRET: "u".repeat(48),
    JWT_ADMIN_ACCESS_SECRET: "a".repeat(48),
    JWT_CHALLENGE_SECRET: "c".repeat(48),
    OTP_SECRET: "o".repeat(48),
    ENCRYPTION_KEY: "0123456789abcdef".repeat(4),
    CLIENT_ORIGINS: "https://msgbridge.example",
    WEBHOOK_ALLOW_PRIVATE: "false",
    RAZORPAY_KEY_ID: "",
    RAZORPAY_KEY_SECRET: "",
    RAZORPAY_WEBHOOK_SECRET: "",
    SMTP_HOST: "",
  };
  const r = spawnSync(process.execPath, ["-e", "require('./src/config/env')"], {
    cwd: SERVER_DIR,
    env: { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot, ...good, ...overrides },
    encoding: "utf8",
  });
  return { code: r.status, err: r.stderr };
}

describe("production config", () => {
  test("a proper config starts", () => {
    const r = loadProdEnv();
    assert.equal(r.code, 0, r.err);
  });

  for (const [name, overrides, expected] of [
    ["all-zero encryption key", { ENCRYPTION_KEY: "0".repeat(64) }, /ENCRYPTION_KEY/],
    ["reused secrets", { JWT_ADMIN_ACCESS_SECRET: "u".repeat(48) }, /must all be different/],
    ["http origin", { CLIENT_ORIGINS: "http://msgbridge.example" }, /CLIENT_ORIGINS/],
    ["localhost origin", { CLIENT_ORIGINS: "https://localhost:5173" }, /CLIENT_ORIGINS/],
    ["trailing slash origin", { CLIENT_ORIGINS: "https://msgbridge.example/" }, /CLIENT_ORIGINS/],
    ["private webhooks", { WEBHOOK_ALLOW_PRIVATE: "true" }, /WEBHOOK_ALLOW_PRIVATE/],
    ["half Razorpay config", { RAZORPAY_KEY_ID: "rzp_live_x" }, /RAZORPAY/],
    ["placeholder secret", { OTP_SECRET: "CHANGE_ME_otp_hmac_secret_at_least_32_characters" }, /placeholder/],
  ]) {
    test(`refuses ${name}`, () => {
      const r = loadProdEnv(overrides);
      assert.equal(r.code, 1);
      assert.match(r.err, expected);
    });
  }
});

describe("http hardening", () => {
  let app;

  before(async () => {
    app = await setup();
  });

  after(teardown);

  test("security headers allow Razorpay Checkout and nothing else external", async () => {
    const res = await request(app).get("/api/health");
    assert.equal(res.status, 200);
    assert.equal(res.body.db, "up");
    const csp = res.headers["content-security-policy"];
    assert.match(csp, /script-src 'self' https:\/\/checkout\.razorpay\.com/);
    assert.match(csp, /frame-ancestors 'none'/);
    assert.match(csp, /object-src 'none'/);
    assert.equal(res.headers["cross-origin-opener-policy"], "same-origin-allow-popups");
    assert.equal(res.headers["x-powered-by"], undefined);
    assert.equal(res.headers["cache-control"], "no-store");
  });

  test("unknown API paths stay JSON 404", async () => {
    const res = await request(app).get("/api/nope");
    assert.equal(res.status, 404);
    assert.equal(res.body.success, false);
  });

  test("serves the React app for page routes", { skip: !hasClientBuild && "client/dist not built" }, async () => {
    for (const p of ["/", "/admin/users", "/app/messages"]) {
      const res = await request(app).get(p);
      assert.equal(res.status, 200, p);
      assert.match(res.headers["content-type"], /text\/html/);
      assert.equal(res.headers["cache-control"], "no-cache");
      assert.match(res.text, /<div id="root">/);
    }
    const html = (await request(app).get("/")).text;
    const asset = html.match(/\/assets\/[^"]+\.js/)[0];
    const js = await request(app).get(asset);
    assert.equal(js.status, 200);
    assert.match(js.headers["cache-control"], /immutable/);
  });
});
