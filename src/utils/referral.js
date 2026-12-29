const crypto = require('crypto');

const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

const randomChars = (length = 4) => {
  const bytes = crypto.randomBytes(length);
  let out = '';
  for (let i = 0; i < length; i += 1) {
    out += ALPHABET[bytes[i] % ALPHABET.length];
  }
  return out;
};

const normalizeReferralCode = (code = '') =>
  String(code || '')
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '')
    .slice(0, 24);

/**
 * Generates a unique human-friendly referral code like "AARAV7K2M".
 */
const generateUniqueReferralCode = async (queryFn, name = 'USER') => {
  const prefix =
    String(name || 'USER')
      .toUpperCase()
      .replace(/[^A-Z]/g, '')
      .slice(0, 5) || 'NOTES';

  for (let attempt = 0; attempt < 8; attempt += 1) {
    const candidate = `${prefix}${randomChars(attempt < 4 ? 4 : 6)}`;
    const exists = await queryFn('SELECT 1 FROM users WHERE referral_code = $1', [candidate]);
    if (exists.rows.length === 0) {
      return candidate;
    }
  }
  return `NF${randomChars(8)}`;
};

/**
 * Ensures an existing user has a referral_code populated in DB.
 */
const ensureUserReferralCode = async (queryFn, user) => {
  if (user.referral_code) return user.referral_code;
  const code = await generateUniqueReferralCode(queryFn, user.name);
  await queryFn(
    'UPDATE users SET referral_code = $1 WHERE id = $2 AND referral_code IS NULL',
    [code, user.id]
  );
  const res = await queryFn('SELECT referral_code FROM users WHERE id = $1', [user.id]);
  return res.rows[0]?.referral_code || code;
};

/**
 * Links a newly registered user to a valid referrer (idempotent, blocks self-referrals).
 */
const linkReferralForNewUser = async (queryFn, { newUserId, referralCode }) => {
  const normalized = normalizeReferralCode(referralCode);
  if (!normalized) return null;

  const refRes = await queryFn(
    'SELECT id, name, referral_code FROM users WHERE referral_code = $1',
    [normalized]
  );
  if (refRes.rows.length === 0) return null;

  const referrer = refRes.rows[0];
  if (referrer.id === newUserId) return null;

  await queryFn(
    'UPDATE users SET referred_by = $1 WHERE id = $2 AND referred_by IS NULL',
    [referrer.id, newUserId]
  );

  await queryFn(
    `INSERT INTO referrals (referrer_id, referred_user_id, status, reward_paise)
     VALUES ($1, $2, 'SIGNED_UP', 0)
     ON CONFLICT (referred_user_id) DO NOTHING`,
    [referrer.id, newUserId]
  );

  return referrer;
};

module.exports = {
  normalizeReferralCode,
  generateUniqueReferralCode,
  ensureUserReferralCode,
  linkReferralForNewUser,
};
