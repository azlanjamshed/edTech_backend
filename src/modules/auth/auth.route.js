const express = require('express');
const { register, login, googleAuth, logout, me } = require('./auth.controller');
const { validate } = require('../../middleware/validate.middleware');
const { authenticate } = require('../../middleware/auth.middleware');
const { authLimiter } = require('../../middleware/rateLimit.middleware');
const { registerSchema, loginSchema, googleAuthSchema } = require('./auth.validation');

const router = express.Router();

router.post('/register', authLimiter, validate(registerSchema), register);
router.post('/login', authLimiter, validate(loginSchema), login);
router.post('/google', authLimiter, validate(googleAuthSchema), googleAuth);
router.post('/logout', logout);
router.get('/me', authenticate, me);

module.exports = router;
