/*
 An error that is safe to show to the client: its message and status are
 returned as-is. Any other error is answered with a generic 500.
*/
class AppError extends Error {
  constructor(statusCode, message, code = undefined, details = undefined) {
    super(message);
    this.name = "AppError";
    this.statusCode = statusCode;
    this.code = code;
    this.details = details;
  }

  static badRequest(msg, code, details) { return new AppError(400, msg, code || "BAD_REQUEST", details); }
  static unauthorized(msg = "Authentication required.", code = "UNAUTHORIZED") { return new AppError(401, msg, code); }
  static paymentRequired(msg = "Your plan has expired.", code = "PLAN_EXPIRED") { return new AppError(402, msg, code); }
  static forbidden(msg = "You are not allowed to do this.", code = "FORBIDDEN") { return new AppError(403, msg, code); }
  static notFound(msg = "Not found.", code = "NOT_FOUND") { return new AppError(404, msg, code); }
  static conflict(msg, code = "CONFLICT") { return new AppError(409, msg, code); }
  static tooMany(msg = "Too many requests. Please try again later.", code = "RATE_LIMITED") { return new AppError(429, msg, code); }
  static unavailable(msg = "Service temporarily unavailable.", code = "UNAVAILABLE") { return new AppError(503, msg, code); }
}

module.exports = AppError;
