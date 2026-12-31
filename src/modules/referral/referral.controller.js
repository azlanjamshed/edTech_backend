const { query } = require('../../config/db');
const { env } = require('../../config/env');
const {
  normalizeReferralCode,
  findRegisteredReferrer,
  ensureUserReferralCode,
  linkReferralForNewUser,
} = require('../../utils/referral');
const { ApiError } = require('../../utils/apiError');
const { sendResponse, asyncHandler } = require('../../utils/apiResponse');

const maskEmail = (email = '') => {
  const [local, domain] = String(email).split('@');
  if (!local || !domain) return '';
  if (local.length <= 2) return `${local[0] || ''}***@${domain}`;
  return `${local.slice(0, 2)}***@${domain}`;
};

/**
 * Public endpoint to verify a referral code before signup or checkout.
 */
const validateReferralCode = asyncHandler(async (req, res) => {
  const normalized = normalizeReferralCode(req.params.code);
  if (!normalized) {
    throw new ApiError(404, 'Referral code not found.');
  }

  const referrer = await findRegisteredReferrer(query, normalized);
  if (!referrer) {
    throw new ApiError(404, 'Referral code is not registered or no longer active.');
  }

  if (req.user && req.user.id === referrer.id) {
    throw new ApiError(400, 'You cannot use your own referral code.');
  }

  const firstName = referrer.name.split(/\s+/)[0] || 'A friend';

  return sendResponse(res, 200, {
    data: {
      valid: true,
      referralCode: referrer.referral_code,
      referrerName: firstName,
      discountPercent: env.REFERRAL_DISCOUNT_PERCENT,
      rewardPaise: env.REFERRAL_REWARD_PAISE,
    },
    message: 'Referral code is valid.',
  });
});

/**
 * Authenticated student referral dashboard: code, share link, wallet credits, stats, and invited list.
 */
const getMyReferralDashboard = asyncHandler(async (req, res) => {
  const userId = req.user.id;
  const referralCode = await ensureUserReferralCode(query, req.user);

  const [userRes, listRes, paidCountRes] = await Promise.all([
    query(
      `SELECT u.referral_credits_paise, u.referred_by, r.name AS referred_by_name
       FROM users u
       LEFT JOIN users r ON r.id = u.referred_by
       WHERE u.id = $1`,
      [userId]
    ),
    query(
      `SELECT
        ref.id,
        ref.status,
        ref.reward_paise,
        ref.created_at,
        ref.rewarded_at,
        u.name AS friend_name,
        u.email AS friend_email
       FROM referrals ref
       JOIN users u ON u.id = ref.referred_user_id
       WHERE ref.referrer_id = $1
       ORDER BY ref.created_at DESC
       LIMIT 50`,
      [userId]
    ),
    query("SELECT COUNT(*)::int AS c FROM orders WHERE user_id = $1 AND status = 'PAID'", [
      userId,
    ]),
  ]);

  const userRow = userRes.rows[0] || {};
  const referrals = listRes.rows.map((row) => ({
    id: row.id,
    friendName: row.friend_name,
    friendEmailMasked: maskEmail(row.friend_email),
    status: row.status,
    rewardPaise: row.reward_paise,
    createdAt: row.created_at,
    rewardedAt: row.rewarded_at,
  }));

  const totalInvited = referrals.length;
  const successfulReferrals = referrals.filter((r) => r.status === 'REWARDED').length;
  const totalEarnedPaise = referrals.reduce((sum, r) => sum + Number(r.rewardPaise || 0), 0);
  const clientBase = env.CLIENT_URL.replace(/\/$/, '');

  return sendResponse(res, 200, {
    data: {
      referralCode,
      shareUrl: `${clientBase}/?ref=${encodeURIComponent(referralCode)}`,
      walletBalancePaise: Number(userRow.referral_credits_paise || 0),
      rewardPerReferralPaise: env.REFERRAL_REWARD_PAISE,
      friendDiscountPercent: env.REFERRAL_DISCOUNT_PERCENT,
      referredByName: userRow.referred_by_name
        ? userRow.referred_by_name.split(/\s+/)[0]
        : null,
      canApplyReferralCode: !userRow.referred_by && (paidCountRes.rows[0]?.c || 0) === 0,
      stats: {
        totalInvited,
        successfulReferrals,
        totalEarnedPaise,
      },
      referrals,
    },
    message: 'Referral dashboard fetched successfully.',
  });
});

/**
 * Allows an authenticated student who hasn't made a paid purchase yet to apply a friend's referral code.
 */
const applyReferralCode = asyncHandler(async (req, res) => {
  const userId = req.user.id;
  const normalized = normalizeReferralCode(req.body.referralCode);

  if (!normalized) {
    throw new ApiError(400, 'Please enter a valid referral code.');
  }

  const [userRes, paidOrdersRes] = await Promise.all([
    query('SELECT referred_by, referral_code FROM users WHERE id = $1', [userId]),
    query("SELECT 1 FROM orders WHERE user_id = $1 AND status = 'PAID' LIMIT 1", [userId]),
  ]);

  if (userRes.rows[0]?.referred_by) {
    throw new ApiError(409, 'A referral code has already been applied to your account.');
  }

  if (paidOrdersRes.rows.length > 0) {
    throw new ApiError(400, 'Referral codes can only be applied before your first purchase.');
  }

  if (userRes.rows[0]?.referral_code === normalized) {
    throw new ApiError(400, 'You cannot use your own referral code.');
  }

  const referrer = await linkReferralForNewUser(query, {
    newUserId: userId,
    referralCode: normalized,
  });

  if (!referrer) {
    throw new ApiError(404, 'Referral code not found. Please check and try again.');
  }

  return sendResponse(res, 200, {
    data: {
      referralCode: referrer.referral_code,
      referrerName: referrer.name.split(/\s+/)[0],
      discountPercent: env.REFERRAL_DISCOUNT_PERCENT,
    },
    message: `Referral code applied! You'll get ${env.REFERRAL_DISCOUNT_PERCENT}% off your first eligible purchase.`,
  });
});

module.exports = {
  validateReferralCode,
  getMyReferralDashboard,
  applyReferralCode,
};
