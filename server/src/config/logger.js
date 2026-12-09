const pino = require("pino");
const env = require("./env");

/*
 Secrets never reach the logs: these paths are replaced with [REDACTED]
 wherever they appear in a logged object.
*/
const logger = pino({
  level: env.isTest ? "silent" : env.LOG_LEVEL,
  redact: {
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
  },
});

module.exports = logger;
