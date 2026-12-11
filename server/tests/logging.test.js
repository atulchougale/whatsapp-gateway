const { test, describe } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { dailyFileStream, format, istParts } = require("../src/config/dailyFileStream");

describe("day-wise log files", () => {
  test("formats an API call line with user, status, time and error", () => {
    const line = JSON.stringify({ level: 40, time: Date.UTC(2026, 11, 11, 4, 10, 52, 5), msg: "POST /api/auth/login 401 12ms", user: "guest", status: 401, ms: 12, errorCode: "BAD_LOGIN", error: "Wrong mobile or password." });
    const out = format(line);
    assert.match(out, /^2026-12-11 09:40:52\.005 WARN  POST \/api\/auth\/login 401 12ms/);
    assert.match(out, /user=guest status=401 ms=12 errorCode=BAD_LOGIN error="Wrong mobile or password\."/);
  });

  test("500 errors include the error type, message and stack", () => {
    const err = new TypeError("x is undefined");
    const out = format(JSON.stringify({ level: 50, time: Date.now(), msg: "GET /api/x 500 3ms", err: { type: "TypeError", message: err.message, stack: err.stack } }));
    assert.match(out, /ERROR GET \/api\/x 500 3ms/);
    assert.match(out, /\n    error: TypeError: x is undefined/);
    assert.match(out, /\n    at /);
  });

  test("writes to <dir>/<today>.log and deletes files older than retention", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "logs-"));
    fs.writeFileSync(path.join(dir, "2000-01-01.log"), "old\n");
    fs.writeFileSync(path.join(dir, "notes.txt"), "keep\n");
    const s = dailyFileStream({ dir, retentionDays: 30 });
    s.write(JSON.stringify({ level: 30, time: Date.now(), msg: "hello" }) + "\n");
    const today = `${istParts(Date.now()).day}.log`;
    assert.ok(fs.existsSync(path.join(dir, today)));
    assert.match(fs.readFileSync(path.join(dir, today), "utf8"), /INFO  hello/);
    assert.ok(!fs.existsSync(path.join(dir, "2000-01-01.log")));
    assert.ok(fs.existsSync(path.join(dir, "notes.txt")));
  });
});
