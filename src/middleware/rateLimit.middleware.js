const rateLimit = require('express-rate-limit');

const buildLimiter = ({ windowMs, max, message }) =>
  rateLimit({
    windowMs,
    max,
    standardHeaders: true,
    legacyHeaders: false,
    handler: (_req, res) => {
      res.status(429).json({
        success: false,
        data: null,
        message,
      });
    },
  });

const apiLimiter = buildLimiter({
  windowMs: 15 * 60 * 1000,
  max: 300,
  message: 'Too many requests. Please slow down and try again shortly.',
});

const authLimiter = buildLimiter({
  windowMs: 15 * 60 * 1000,
  max: 30,
  message: 'Too many authentication attempts. Please wait 15 minutes and try again.',
});

const downloadLimiter = buildLimiter({
  windowMs: 10 * 60 * 1000,
  max: 25,
  message: 'Download limit reached. Please wait a few minutes before requesting another signed link.',
});

module.exports = { apiLimiter, authLimiter, downloadLimiter };
