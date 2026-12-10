const { test, before, after, beforeEach, describe } = require("node:test");
const assert = require("node:assert/strict");
const request = require("supertest");
const { setup, teardown, clearDb, refreshCookie } = require("./helpers");

let app;
let otp;
let User;

const MOBILE = "9876543210"; // stored as 919876543210
const PASSWORD = "Secret123";

before(async () => {
  app = await setup();
  otp = require("../src/services/otpService");
  User = require("../src/models/User");
});

after(teardown);
beforeEach(clearDb);

async function registerAndVerify() {
  const reg = await request(app).post("/api/auth/register").send({
    name: "Test User", mobile: MOBILE, email: "t@example.com", password: PASSWORD,
  });
  assert.equal(reg.status, 201, JSON.stringify(reg.body));

  const { code } = otp._lastIssuedForTests();
  const ver = await request(app).post("/api/auth/register/verify").send({ mobile: MOBILE, code });
  assert.equal(ver.status, 200, JSON.stringify(ver.body));

  return ver;
}

describe("user registration and login", () => {
  test("register -> verify -> me", async () => {
    const ver = await registerAndVerify();
    assert.ok(ver.body.data.accessToken);
    assert.equal(ver.body.data.user.mobile, "919876543210");
    assert.equal(ver.body.data.user.passwordHash, undefined);
    assert.ok(refreshCookie(ver), "refresh cookie set");

    const me = await request(app).get("/api/me").set("Authorization", `Bearer ${ver.body.data.accessToken}`);
    assert.equal(me.status, 200);
    assert.equal(me.body.data.user.name, "Test User");
  });

  test("cannot log in before verifying mobile", async () => {
    await request(app).post("/api/auth/register").send({ name: "A B", mobile: MOBILE, email: "a@b.com", password: PASSWORD });
    const res = await request(app).post("/api/auth/login").send({ mobile: MOBILE, password: PASSWORD });
    assert.equal(res.status, 403);
    assert.equal(res.body.code, "MOBILE_NOT_VERIFIED");
  });

  test("verified number cannot be registered again", async () => {
    await registerAndVerify();
    const res = await request(app).post("/api/auth/register").send({ name: "X Y", mobile: MOBILE, email: "x@y.com", password: PASSWORD });
    assert.equal(res.status, 409);
  });

  test("wrong OTP is rejected and attempts are limited", async () => {
    await request(app).post("/api/auth/register").send({ name: "A B", mobile: MOBILE, email: "a@b.com", password: PASSWORD });
    const { code } = otp._lastIssuedForTests();
    const wrong = code === "000000" ? "111111" : "000000";

    for (let i = 0; i < 5; i++) {
      const r = await request(app).post("/api/auth/register/verify").send({ mobile: MOBILE, code: wrong });
      assert.equal(r.status, 400);
    }
    // Even the right code no longer works after 5 wrong attempts.
    const r = await request(app).post("/api/auth/register/verify").send({ mobile: MOBILE, code });
    assert.equal(r.status, 429);
  });

  test("OTP resend has a cooldown", async () => {
    await request(app).post("/api/auth/register").send({ name: "A B", mobile: MOBILE, email: "a@b.com", password: PASSWORD });
    const r = await request(app).post("/api/auth/register/resend").send({ mobile: MOBILE });
    assert.equal(r.status, 429);
    assert.equal(r.body.code, "OTP_COOLDOWN");
  });

  test("login: wrong password is generic, 5 failures lock the account", async () => {
    await registerAndVerify();

    for (let i = 0; i < 5; i++) {
      const r = await request(app).post("/api/auth/login").send({ mobile: MOBILE, password: "Wrong1234" });
      assert.equal(r.status, 401);
      assert.equal(r.body.message, "Invalid mobile number or password.");
    }

    const locked = await request(app).post("/api/auth/login").send({ mobile: MOBILE, password: PASSWORD });
    assert.equal(locked.status, 429);
    assert.equal(locked.body.code, "ACCOUNT_LOCKED");
  });

  test("unknown number gets the same error as wrong password", async () => {
    const r = await request(app).post("/api/auth/login").send({ mobile: "9123456789", password: PASSWORD });
    assert.equal(r.status, 401);
    assert.equal(r.body.message, "Invalid mobile number or password.");
  });
});

describe("input security", () => {
  test("NoSQL operator injection is rejected", async () => {
    const r = await request(app).post("/api/auth/login").send({ mobile: { $gt: "" }, password: { $ne: "" } });
    assert.equal(r.status, 400);
    assert.equal(r.body.code, "VALIDATION_ERROR");
  });

  test("unknown fields are rejected (no mass assignment)", async () => {
    const r = await request(app).post("/api/auth/register").send({
      name: "A B", mobile: MOBILE, email: "a@b.com", password: PASSWORD, role: "admin",
    });
    assert.equal(r.status, 400);
  });

  test("weak password is rejected", async () => {
    const r = await request(app).post("/api/auth/register").send({ name: "A B", mobile: MOBILE, email: "a@b.com", password: "password" });
    assert.equal(r.status, 400);
  });

  test("malformed JSON gives 400, not a stack trace", async () => {
    const r = await request(app).post("/api/auth/login").set("Content-Type", "application/json").send("{bad json");
    assert.equal(r.status, 400);
    assert.equal(r.body.code, "INVALID_JSON");
    assert.ok(!JSON.stringify(r.body).includes("at "));
  });

  test("security headers are present", async () => {
    const r = await request(app).get("/api/health");
    assert.equal(r.headers["x-powered-by"], undefined);
    assert.ok(r.headers["x-content-type-options"]);
    assert.equal(r.headers["cache-control"], "no-store");
  });
});

describe("sessions and refresh tokens", () => {
  test("refresh rotates the token; replaying the old one revokes the family", async () => {
    const ver = await registerAndVerify();
    const first = refreshCookie(ver);

    const r1 = await request(app).post("/api/auth/refresh").set("Cookie", first);
    assert.equal(r1.status, 200);
    const second = refreshCookie(r1);
    assert.notEqual(first, second);

    // Replay the first (already used) token after the grace window ->
    // rejected, family revoked.
    await require("../src/models/RefreshToken").updateMany({ usedAt: { $ne: null } }, { usedAt: new Date(Date.now() - 60e3) });
    const replay = await request(app).post("/api/auth/refresh").set("Cookie", first);
    assert.equal(replay.status, 401);
    assert.equal(replay.body.code, "REFRESH_REUSED");

    // The second token was in the same family, so it is dead too.
    const r2 = await request(app).post("/api/auth/refresh").set("Cookie", second);
    assert.equal(r2.status, 401);
  });

  test("two tabs refreshing at the same moment both stay logged in", async () => {
    const ver = await registerAndVerify();
    const cookie = refreshCookie(ver);
    const [a, b] = await Promise.all([
      request(app).post("/api/auth/refresh").set("Cookie", cookie),
      request(app).post("/api/auth/refresh").set("Cookie", cookie),
    ]);
    assert.equal(a.status, 200);
    assert.equal(b.status, 200);
    // Both new tokens keep working.
    await request(app).post("/api/auth/refresh").set("Cookie", refreshCookie(a)).expect(200);
    await request(app).post("/api/auth/refresh").set("Cookie", refreshCookie(b)).expect(200);
  });

  test("refresh from a foreign origin is refused", async () => {
    const ver = await registerAndVerify();
    const r = await request(app).post("/api/auth/refresh").set("Cookie", refreshCookie(ver)).set("Origin", "https://evil.example");
    assert.equal(r.status, 403);
  });

  test("logout revokes the refresh token", async () => {
    const ver = await registerAndVerify();
    const cookie = refreshCookie(ver);
    await request(app).post("/api/auth/logout").set("Cookie", cookie);
    const r = await request(app).post("/api/auth/refresh").set("Cookie", cookie);
    assert.equal(r.status, 401);
  });

  test("password reset invalidates existing access tokens", async () => {
    const ver = await registerAndVerify();
    const access = ver.body.data.accessToken;

    // Wait out the 60 s OTP cooldown on the same number by clearing it.
    await require("../src/models/Otp").deleteMany({});

    const f = await request(app).post("/api/auth/password/forgot").send({ mobile: MOBILE });
    assert.equal(f.status, 200);
    const { code } = otp._lastIssuedForTests();

    const reset = await request(app).post("/api/auth/password/reset").send({ mobile: MOBILE, code, newPassword: "NewPass456" });
    assert.equal(reset.status, 200);

    const me = await request(app).get("/api/me").set("Authorization", `Bearer ${access}`);
    assert.equal(me.status, 401);

    const login = await request(app).post("/api/auth/login").send({ mobile: MOBILE, password: "NewPass456" });
    assert.equal(login.status, 200);
  });

  test("forgot password does not reveal unknown numbers", async () => {
    const r = await request(app).post("/api/auth/password/forgot").send({ mobile: "9000000001" });
    assert.equal(r.status, 200);
  });

  test("blocked user's access token stops working immediately", async () => {
    const ver = await registerAndVerify();
    await User.updateOne({ mobile: "919876543210" }, { status: "blocked" });
    const me = await request(app).get("/api/me").set("Authorization", `Bearer ${ver.body.data.accessToken}`);
    assert.equal(me.status, 403);
  });
});

describe("admin authentication", () => {
  const ADMIN_MOBILE = "919999999999";
  let authenticator;

  async function createAdmin() {
    const { hashPassword } = require("../src/services/passwordService");
    const totp = require("../src/services/totpService");
    authenticator = require("otplib").authenticator;

    const secret = totp.generateSecret();
    await User.create({
      name: "Admin", mobile: ADMIN_MOBILE, email: "admin@example.com",
      passwordHash: await hashPassword(PASSWORD), role: "admin", status: "active",
      mobileVerified: true, totpEnabled: true, totpSecretEnc: totp.encrypt(secret),
    });
    return secret;
  }

  test("admin cannot log in through the user login", async () => {
    await createAdmin();
    const r = await request(app).post("/api/auth/login").send({ mobile: ADMIN_MOBILE, password: PASSWORD });
    assert.equal(r.status, 401);
  });

  test("password alone gives no session; TOTP completes login; code cannot be reused", async () => {
    const secret = await createAdmin();

    const step1 = await request(app).post("/api/admin/auth/login").send({ mobile: ADMIN_MOBILE, password: PASSWORD });
    assert.equal(step1.status, 200);
    assert.equal(step1.body.data.accessToken, undefined);
    assert.deepEqual(step1.body.data.methods.sort(), ["otp", "totp"]);
    const { challengeToken } = step1.body.data;

    const code = authenticator.generate(secret);
    const step2 = await request(app).post("/api/admin/auth/verify").send({ challengeToken, method: "totp", code });
    assert.equal(step2.status, 200, JSON.stringify(step2.body));
    assert.ok(step2.body.data.accessToken);
    assert.ok(refreshCookie(step2, "wg_art"));

    const replay = await request(app).post("/api/admin/auth/verify").send({ challengeToken, method: "totp", code });
    assert.equal(replay.status, 400);

    const me = await request(app).get("/api/admin/auth/me").set("Authorization", `Bearer ${step2.body.data.accessToken}`);
    assert.equal(me.status, 200);
    assert.equal(me.body.data.user.role, "admin");
  });

  test("admin login with OTP method", async () => {
    await createAdmin();
    const step1 = await request(app).post("/api/admin/auth/login").send({ mobile: ADMIN_MOBILE, password: PASSWORD });
    const { challengeToken } = step1.body.data;

    const send = await request(app).post("/api/admin/auth/otp/send").send({ challengeToken });
    assert.equal(send.status, 200);
    const { code } = otp._lastIssuedForTests();

    const step2 = await request(app).post("/api/admin/auth/verify").send({ challengeToken, method: "otp", code });
    assert.equal(step2.status, 200);
  });

  test("user access token is rejected on admin routes", async () => {
    const ver = await registerAndVerify();
    const r = await request(app).get("/api/admin/auth/me").set("Authorization", `Bearer ${ver.body.data.accessToken}`);
    assert.equal(r.status, 401);
  });

  test("forged challenge token is rejected", async () => {
    const r = await request(app).post("/api/admin/auth/verify").send({ challengeToken: "x".repeat(40), method: "totp", code: "123456" });
    assert.equal(r.status, 401);
  });

  test("audit log records admin login failures", async () => {
    await createAdmin();
    await request(app).post("/api/admin/auth/login").send({ mobile: ADMIN_MOBILE, password: "Wrong1234" });
    const AuditLog = require("../src/models/AuditLog");
    const entry = await AuditLog.findOne({ action: "admin.login_failed" });
    assert.ok(entry);
    assert.ok(!JSON.stringify(entry).includes("Wrong1234"));
  });
});
