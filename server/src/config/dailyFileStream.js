const fs = require("fs");
const path = require("path");

/*
 Writes pino log lines to one readable file per day: <dir>/YYYY-MM-DD.log
 (India time). Writes are synchronous so the last lines before a crash are
 never lost. Files older than retentionDays are deleted.
*/

const LEVELS = { 10: "TRACE", 20: "DEBUG", 30: "INFO", 40: "WARN", 50: "ERROR", 60: "FATAL" };
const SKIP = new Set(["level", "time", "pid", "hostname", "msg", "req", "err"]);

function istParts(ms) {
  // IST = UTC + 5:30, no daylight saving.
  const d = new Date(ms + 330 * 60 * 1000).toISOString();
  return { day: d.slice(0, 10), time: `${d.slice(0, 10)} ${d.slice(11, 23)}` };
}

function value(v) {
  if (v === null || v === undefined) return String(v);
  if (typeof v === "object") return JSON.stringify(v);
  const s = String(v);
  return /\s/.test(s) ? JSON.stringify(s) : s;
}

function errorText(err) {
  if (!err) return "";
  if (typeof err !== "object") return `\n    error: ${err}`;
  const lines = [`    error: ${err.type || err.name || "Error"}: ${err.message || ""}`];
  if (err.code) lines.push(`    code: ${err.code}`);
  if (err.details) lines.push(`    details: ${JSON.stringify(err.details)}`);
  if (err.stack) lines.push(...err.stack.split("\n").slice(1, 12).map((l) => `    ${l.trim()}`));
  return `\n${lines.join("\n")}`;
}

// One pino JSON line -> one readable line (+ error block).
function format(line) {
  let o;
  try {
    o = JSON.parse(line);
  } catch {
    return line.endsWith("\n") ? line : `${line}\n`;
  }
  const { time } = istParts(o.time || Date.now());
  const level = (LEVELS[o.level] || o.level || "").toString().padEnd(5);
  const fields = Object.entries(o)
    .filter(([k]) => !SKIP.has(k))
    .map(([k, v]) => `${k}=${value(v)}`)
    .join(" ");
  return `${time} ${level} ${o.msg || ""}${fields ? `  ${fields}` : ""}${errorText(o.err)}\n`;
}

function dailyFileStream({ dir, retentionDays = 30 }) {
  fs.mkdirSync(dir, { recursive: true });
  let day = null;
  let fd = null;

  function cleanup() {
    const cutoff = istParts(Date.now() - retentionDays * 24 * 60 * 60 * 1000).day;
    for (const name of fs.readdirSync(dir)) {
      const m = /^(\d{4}-\d{2}-\d{2})\.log$/.exec(name);
      if (m && m[1] < cutoff) {
        try {
          fs.unlinkSync(path.join(dir, name));
        } catch {
          /* in use or already gone */
        }
      }
    }
  }

  function fdFor(ms) {
    const today = istParts(ms).day;
    if (today !== day) {
      if (fd !== null) fs.closeSync(fd);
      day = today;
      fd = fs.openSync(path.join(dir, `${today}.log`), "a");
      cleanup();
    }
    return fd;
  }

  return {
    write(line) {
      try {
        fs.writeSync(fdFor(Date.now()), format(line));
      } catch {
        /* never let logging crash the app */
      }
    },
  };
}

module.exports = { dailyFileStream, format, istParts };
