const jwt = require('jsonwebtoken');
const { env } = require('../config/env');
const { query } = require('../config/db');
const { ApiError } = require('../utils/apiError');

const extractToken = (req) => {
  const authHeader = req.headers.authorization;
  if (authHeader && authHeader.startsWith('Bearer ')) {
    return authHeader.slice(7).trim();
  }
  if (req.cookies && req.cookies.access_token) {
    return req.cookies.access_token;
  }
  return null;
};

const authenticate = async (req, _res, next) => {
  try {
    const token = extractToken(req);
    if (!token) {
      throw new ApiError(401, 'Authentication required. Please log in.');
    }

    let decoded;
    try {
      decoded = jwt.verify(token, env.JWT_SECRET);
    } catch {
      throw new ApiError(401, 'Invalid or expired session token. Please log in again.');
    }

    const result = await query(
      'SELECT id, name, email, role, avatar_url, auth_provider, referral_code, referred_by, referral_credits_paise, created_at FROM users WHERE id = $1',
      [decoded.sub]
    );

    if (result.rows.length === 0) {
      throw new ApiError(401, 'User account no longer exists.');
    }

    req.user = result.rows[0];
    next();
  } catch (err) {
    next(err);
  }
};

const optionalAuthenticate = async (req, _res, next) => {
  try {
    const token = extractToken(req);
    if (!token) {
      req.user = null;
      return next();
    }
    const decoded = jwt.verify(token, env.JWT_SECRET);
    const result = await query(
      'SELECT id, name, email, role, avatar_url, auth_provider, referral_code, referred_by, referral_credits_paise, created_at FROM users WHERE id = $1',
      [decoded.sub]
    );
    req.user = result.rows[0] || null;
  } catch {
    req.user = null;
  }
  next();
};

const authorize = (...allowedRoles) => (req, _res, next) => {
  if (!req.user) {
    return next(new ApiError(401, 'Authentication required.'));
  }
  if (!allowedRoles.includes(req.user.role)) {
    return next(new ApiError(403, 'You do not have permission to perform this action.'));
  }
  return next();
};

module.exports = { authenticate, optionalAuthenticate, authorize };
