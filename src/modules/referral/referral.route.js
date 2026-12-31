const express = require('express');
const {
  validateReferralCode,
  getMyReferralDashboard,
  applyReferralCode,
} = require('./referral.controller');
const { authenticate, optionalAuthenticate, authorize } = require('../../middleware/auth.middleware');
const { validate } = require('../../middleware/validate.middleware');
const { codeParamSchema, applyCodeSchema } = require('./referral.validation');

const router = express.Router();

router.get('/validate/:code', optionalAuthenticate, validate(codeParamSchema), validateReferralCode);
router.get('/me', authenticate, authorize('STUDENT', 'ADMIN'), getMyReferralDashboard);
router.post('/apply', authenticate, authorize('STUDENT', 'ADMIN'), validate(applyCodeSchema), applyReferralCode);

module.exports = router;
