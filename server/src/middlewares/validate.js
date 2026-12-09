const AppError = require("../utils/AppError");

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
