const { z } = require("zod");
const AppError = require("../utils/AppError");

// Plain-English messages for zod's default wording. Messages set in the
// schemas still win (zod only falls back to this when none was given).
const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;

z.config({
  customError(issue) {
    const min = Number(issue.minimum);
    const max = Number(issue.maximum);
    switch (issue.code) {
      case "invalid_type":
        return issue.input === undefined ? "Required." : "Invalid value.";
      case "too_small":
        if (issue.origin === "string") return min === 1 ? "Required." : `Must be at least ${plural(min, "character")}.`;
        if (issue.origin === "number") return `Must be ${issue.inclusive ? "at least" : "more than"} ${min}.`;
        if (issue.origin === "array") return `Choose at least ${min}.`;
        return undefined;
      case "too_big":
        if (issue.origin === "string") return `Must be at most ${plural(max, "character")}.`;
        if (issue.origin === "number") return `Must be ${issue.inclusive ? "at most" : "less than"} ${max}.`;
        if (issue.origin === "array") return `Choose at most ${max}.`;
        return undefined;
      case "invalid_value":
        return "Choose a valid option.";
      case "unrecognized_keys":
        return `Unknown field: ${issue.keys.join(", ")}.`;
      default:
        return undefined;
    }
  },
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
