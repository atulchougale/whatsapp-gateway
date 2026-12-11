const logger = require("../config/logger");

/*
 One log line per API call: who, which API, status, time taken and, when it
 failed, the error (set by errorHandler in res.locals.error).
 Query strings are not logged (they may carry search text or ids); request
 bodies are never logged.
*/

const SKIP = new Set(["/api/health"]);

// 918600809017 -> 9186****9017
function mask(mobile) {
  const m = String(mobile || "");
  return m.length > 6 ? `${m.slice(0, 4)}****${m.slice(-4)}` : m;
}

function who(req) {
  if (req.user) {
    const role = req.user.role === "admin" ? "admin" : "user";
    return `${role}:${req.user._id}(${mask(req.user.mobile)})`;
  }
  if (req.apiToken) return `api-token:${req.apiToken._id}(user ${req.apiToken.userId})`;
  return "guest";
}

module.exports = function requestLogger(req, res, next) {
  if (!req.originalUrl.startsWith("/api") || SKIP.has(req.path)) return next();

  const started = process.hrtime.bigint();
  let done = false;

  function log(aborted) {
    if (done) return;
    done = true;

    const ms = Number(process.hrtime.bigint() - started) / 1e6;
    const status = aborted ? 499 : res.statusCode;
    const e = res.locals.error;
    const entry = {
      user: who(req),
      status,
      ms: Math.round(ms),
      ip: req.ip,
      ...(e ? { errorCode: e.code, error: e.message } : {}),
      ...(e?.details ? { details: e.details } : {}),
      ...(aborted ? { note: "client closed the connection before the response" } : {}),
    };
    const msg = `${req.method} ${req.originalUrl.split("?")[0]} ${status} ${Math.round(ms)}ms`;

    if (status >= 500) logger.error({ ...entry, ...(e?.err ? { err: e.err } : {}) }, msg);
    else if (status >= 400) logger.warn(entry, msg);
    else logger.info(entry, msg);
  }

  res.on("finish", () => log(false));
  res.on("close", () => log(!res.writableFinished));
  next();
};
