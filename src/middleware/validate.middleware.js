const { ApiError } = require('../utils/apiError');

/**
 * Validates req.body, req.params, and/or req.query using a Zod schema object.
 * Schema shape: z.object({ body: ..., params: ..., query: ... }) OR plain body schema.
 */
const validate = (schema, source = null) => (req, _res, next) => {
  try {
    if (source) {
      const parsed = schema.parse(req[source]);
      req[source] = parsed;
      return next();
    }

    const shape = schema.shape || {};
    if (shape.body || shape.params || shape.query) {
      const result = schema.parse({
        body: req.body,
        params: req.params,
        query: req.query,
      });
      if (result.body !== undefined) req.body = result.body;
      if (result.params !== undefined) req.params = result.params;
      if (result.query !== undefined) req.query = result.query;
    } else {
      req.body = schema.parse(req.body);
    }
    return next();
  } catch (err) {
    if (err.name === 'ZodError') {
      const firstIssue = err.issues[0];
      const msg = firstIssue ? `${firstIssue.path.join('.') || 'input'}: ${firstIssue.message}` : 'Validation failed';
      return next(new ApiError(400, msg, err.issues));
    }
    return next(err);
  }
};

module.exports = { validate };
