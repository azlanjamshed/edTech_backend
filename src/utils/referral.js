const crypto = require('crypto');

const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const STRICT_CODE_REGEX = /^[A-Z0-9]{3,24}$/;

const randomChars = (length = 4) => {
  const bytes = crypto.randomBytes(length);
  let out = '';
  for (let i = 0; i < length; i += 1) {
    out += ALPHABET[bytes[i] % ALPHABET.length];
  }
  return out;
};

/**
 * Strictly trims & uppercases a referral code.
 * Returns null if the input contains invalid characters or does not match 3-24 alphanumeric chars.
 */
const normalizeReferralCode = (code = '') => {
  const cleaned = String(code || '').trim().toUpperCase();
  if (!cleaned || !STRICT_CODE_REGEX.test(cleaned)) {
    return null;
  }
  return cleaned;
};

/**
 * Looks up a DB-registered referrer strictly by exact referral_code in users.
 * Returns { id, name, referral_code } or null if not found (or self-referral).
 */
const findRegisteredReferrer = async (queryFn, referralCode, excludeUserId = null) => {
  const normalized = normalizeReferralCode(referralCode);
  if (!normalized) return null;

  const refRes = await queryFn(
    `SELECT id, name, referral_code
     FROM users
     WHERE referral_code = $1
       AND referral_code IS NOT NULL
     LIMIT 1`,
    [normalized]
  );

  if (refRes.rows.length === 0) return null;

  const referrer = refRes.rows[0];
  if (excludeUserId && referrer.id === excludeUserId) {
    return null;
  }

  return referrer;
};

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
 * Links a user to a strictly DB-registered referrer (idempotent, blocks self-referrals).
 */
const linkReferralForNewUser = async (queryFn, { newUserId, referralCode }) => {
  const referrer = await findRegisteredReferrer(queryFn, referralCode, newUserId);
  if (!referrer) return null;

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
  findRegisteredReferrer,
  generateUniqueReferralCode,
  ensureUserReferralCode,
  linkReferralForNewUser,
};
