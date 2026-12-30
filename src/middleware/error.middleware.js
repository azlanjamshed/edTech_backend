const multer = require('multer');
const { ApiError } = require('../utils/apiError');
const { env } = require('../config/env');

const notFoundHandler = (req, _res, next) => {
  next(new ApiError(404, `Route not found: ${req.method} ${req.originalUrl}`));
};

// eslint-disable-next-line no-unused-vars
const errorHandler = (err, _req, res, _next) => {
  let statusCode = err.statusCode || 500;
  let message = err.message || 'Internal server error';
  let data = null;

  if (err.name === 'ZodError') {
    statusCode = 400;
    const first = err.issues?.[0];
    message = first ? `${first.path.join('.') || 'input'}: ${first.message}` : 'Validation failed';
    data = { issues: err.issues };
  } else if (err instanceof multer.MulterError) {
    statusCode = 400;
    message = err.code === 'LIMIT_FILE_SIZE'
      ? 'Uploaded file exceeds the maximum allowed size.'
      : `File upload error: ${err.message}`;
  } else if (err.code === '23505') {
    statusCode = 409;
    message = 'A record with this unique value already exists.';
  } else if (err.code === '22P02') {
    statusCode = 400;
    message = 'Invalid ID or parameter format.';
  } else if (err.code === '23503') {
    statusCode = 400;
    message = 'Referenced record does not exist or cannot be removed.';
  } else if (err.isOperational && err.details) {
    data = { details: err.details };
  }

  if (statusCode >= 500 && env.NODE_ENV !== 'test') {
    console.error('[ERROR]', err);
    if (env.NODE_ENV === 'production' && !err.isOperational) {
      message = 'Something went wrong on the server.';
    }
  }

  return res.status(statusCode).json({
    success: false,
    data,
    message,
  });
};

module.exports = { notFoundHandler, errorHandler };
