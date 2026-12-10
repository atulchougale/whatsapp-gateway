const AppError = require("../utils/AppError");

/*
 Rejects request bodies / query strings containing keys that MongoDB would
 treat as operators ("$gt") or paths ("a.b"). Defence in depth on top of
 the zod schemas.
*/
function hasBadKey(value, depth = 0) {
  if (depth > 20) return true;
  if (Array.isArray(value)) return value.some((v) => hasBadKey(v, depth + 1));
  if (value && typeof value === "object") {
    return Object.keys(value).some((k) => k.startsWith("$") || k.includes(".") || hasBadKey(value[k], depth + 1));
  }
  return false;
}

function noOperators(req, res, next) {
  if (hasBadKey(req.body) || hasBadKey(req.query) || hasBadKey(req.params)) {
    return next(AppError.badRequest("Invalid characters in request.", "VALIDATION_ERROR"));
  }
  return next();
}

module.exports = noOperators;
