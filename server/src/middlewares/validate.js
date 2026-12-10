const { z } = require("zod");
const AppError = require("../utils/AppError");

// Plain-English messages for zod's default wording. Custom messages set in
// schemas still win (zod only calls this when none was given).
const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;

z.setErrorMap((issue, ctx) => {
  if (issue.code === "invalid_type" && issue.received === "undefined") {
    return { message: "Required." };
  }
  if (issue.code === "too_small") {
    if (issue.type === "string") return { message: issue.minimum === 1 ? "Required." : `Must be at least ${plural(issue.minimum, "character")}.` };
    if (issue.type === "number") return { message: `Must be ${issue.inclusive ? "at least" : "more than"} ${issue.minimum}.` };
    if (issue.type === "array") return { message: `Choose at least ${issue.minimum}.` };
  }
  if (issue.code === "too_big") {
    if (issue.type === "string") return { message: `Must be at most ${plural(issue.maximum, "character")}.` };
    if (issue.type === "number") return { message: `Must be ${issue.inclusive ? "at most" : "less than"} ${issue.maximum}.` };
    if (issue.type === "array") return { message: `Choose at most ${issue.maximum}.` };
  }
  if (issue.code === "invalid_enum_value") {
    return { message: "Choose a valid option." };
  }
  if (issue.code === "unrecognized_keys") {
    return { message: `Unknown field: ${issue.keys.join(", ")}.` };
  }
  return { message: ctx.defaultError };
});

/*
 validate({ body, query, params }) — each a zod schema. Schemas should be
 .strict() so unknown fields are rejected. The parsed (typed, trimmed)
 values replace the raw ones; req.query is read-only in Express 5, so the
 parsed query goes to req.validQuery.
*/
function validate(schemas) {
  return (req, res, next) => {
    for (const part of ["params", "query", "body"]) {
      if (!schemas[part]) {
        continue;
      }

      const result = schemas[part].safeParse(req[part] ?? {});

      if (!result.success) {
        const details = result.error.issues.map((i) => ({
          field: i.path.join("."),
          message: i.message,
        }));

        return next(AppError.badRequest("Validation failed.", "VALIDATION_ERROR", details));
      }

      if (part === "query") {
        req.validQuery = result.data;
      } else {
        req[part] = result.data;
      }
    }

    return next();
  };
}

module.exports = validate;
