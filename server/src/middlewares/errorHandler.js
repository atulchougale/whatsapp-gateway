const logger = require("../config/logger");
const AppError = require("../utils/AppError");

function notFound(req, res, next) {
  next(AppError.notFound("Route not found."));
}

// eslint-disable-next-line no-unused-vars
function errorHandler(err, req, res, next) {
  // Malformed JSON body.
  if (err?.type === "entity.parse.failed") {
    err = AppError.badRequest("Invalid JSON body.", "INVALID_JSON");
  }

  if (err?.type === "entity.too.large") {
    err = new AppError(413, "Request body is too large.", "PAYLOAD_TOO_LARGE");
  }

  // Duplicate key from a unique index.
  if (err?.code === 11000) {
    err = AppError.conflict("This record already exists.", "DUPLICATE");
  }

  if (err instanceof AppError) {
    // The request logger writes this into the API call's log line.
    res.locals.error = { code: err.code, message: err.message, details: err.details, ...(err.statusCode >= 500 ? { err } : {}) };

    return res.status(err.statusCode).json({
      success: false,
      code: err.code,
      message: err.message,
      ...(err.details ? { details: err.details } : {}),
    });
  }

  // Unknown error: log everything (with the stack), tell the client nothing.
  res.locals.error = { code: "INTERNAL_ERROR", message: err?.message || String(err), err };
  if (res.headersSent) {
    logger.error({ err, path: req.path, method: req.method }, "Error after the response was sent");
    return undefined;
  }

  return res.status(500).json({
    success: false,
    code: "INTERNAL_ERROR",
    message: "Something went wrong. Please try again.",
  });
}

module.exports = { notFound, errorHandler };
