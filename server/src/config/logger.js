const path = require("path");
const pino = require("pino");
const env = require("./env");
const { dailyFileStream, format } = require("./dailyFileStream");

/*
 Logs go to the terminal and to day-wise files (logs/YYYY-MM-DD.log at the
 project root), both as readable lines. In production (Render) they go only
 to the console as JSON, which the host keeps. See LOG_* in .env.example.

 Secrets never reach the logs: these paths are replaced with [REDACTED]
 wherever they appear in a logged object.
*/
const redact = {
  paths: [
    "password",
    "*.password",
    "newPassword",
    "*.newPassword",
    "code",
    "*.code",
    "token",
    "*.token",
    "refreshToken",
    "*.refreshToken",
    "authorization",
    "*.authorization",
    "headers.authorization",
    "headers.cookie",
    "req.headers.authorization",
    "req.headers.cookie",
    "secret",
    "*.secret",
  ],
  censor: "[REDACTED]",
};

const toFile = env.isTest ? false : (env.LOG_TO_FILE ?? (env.isProd ? "false" : "true")) === "true";
const logDir = path.resolve(env.LOG_DIR || path.join(__dirname, "..", "..", "..", "logs"));
const consoleLevel = env.LOG_CONSOLE_LEVEL || env.LOG_LEVEL;

function build() {
  if (env.isTest) return pino({ level: "silent" });

  const streams = [];
  if (toFile && env.LOG_LEVEL !== "silent") {
    streams.push({ level: env.LOG_LEVEL, stream: dailyFileStream({ dir: logDir, retentionDays: env.LOG_RETENTION_DAYS }) });
  }
  if (consoleLevel !== "silent") {
    // Readable lines in development; JSON in production (log services parse it).
    const stream = env.isProd ? pino.destination({ fd: 1, sync: true }) : { write: (line) => process.stdout.write(format(line)) };
    streams.push({ level: consoleLevel, stream });
  }
  if (!streams.length) return pino({ level: "silent" });

  const levels = streams.map((s) => pino.levels.values[s.level]);
  const lowest = pino.levels.labels[Math.min(...levels)];
  return pino({ level: lowest, redact }, pino.multistream(streams));
}

const logger = build();
logger.toFile = toFile;
logger.logDir = logDir;

module.exports = logger;
