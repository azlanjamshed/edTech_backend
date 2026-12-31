const bcrypt = require("bcryptjs");
const jwt = require("jsonwebtoken");
const { OAuth2Client } = require("google-auth-library");
const { query } = require("../../config/db");
const { env } = require("../../config/env");
const { ApiError } = require("../../utils/apiError");
const { sendResponse, asyncHandler } = require("../../utils/apiResponse");
const {
  findRegisteredReferrer,
  generateUniqueReferralCode,
  ensureUserReferralCode,
  linkReferralForNewUser,
} = require("../../utils/referral");

const googleClient = env.GOOGLE_CLIENT_ID
  ? new OAuth2Client(env.GOOGLE_CLIENT_ID)
  : null;

const signToken = (user) =>
  jwt.sign({ sub: user.id, role: user.role }, env.JWT_SECRET, {
    expiresIn: env.JWT_EXPIRES_IN,
  });

const setAuthCookie = (res, token) => {
  res.cookie("access_token", token, {
    httpOnly: true,
    secure: env.NODE_ENV === "production",
    sameSite: env.NODE_ENV === "production" ? "none" : "lax",
    maxAge: 7 * 24 * 60 * 60 * 1000,
    path: "/",
  });
};

const toSafeUser = (row) => ({
  id: row.id,
  name: row.name,
  email: row.email,
  role: row.role,
  avatar_url: row.avatar_url || null,
  auth_provider: row.auth_provider || "LOCAL",
  referral_code: row.referral_code || null,
  referred_by: row.referred_by || null,
  referral_credits_paise: Number(row.referral_credits_paise || 0),
  created_at: row.created_at,
});

const register = asyncHandler(async (req, res) => {
  const { name, email, password, referralCode } = req.body;

  const existing = await query("SELECT id FROM users WHERE email = $1", [
    email,
  ]);
  if (existing.rows.length > 0) {
    throw new ApiError(409, "An account with this email already exists.");
  }

  // Strictly reject unregistered/random referral codes when explicitly entered on signup
  let verifiedReferrer = null;
  if (referralCode && String(referralCode).trim().length > 0) {
    verifiedReferrer = await findRegisteredReferrer(query, referralCode);
    if (!verifiedReferrer) {
      throw new ApiError(
        400,
        "Invalid referral code. Only registered user referral codes are accepted — leave blank if you don't have one.",
      );
    }
  }

  const passwordHash = await bcrypt.hash(password, 12);
  const myReferralCode = await generateUniqueReferralCode(query, name);

  const result = await query(
    `INSERT INTO users (name, email, password_hash, auth_provider, referral_code, role)
     VALUES ($1, $2, $3, 'LOCAL', $4, 'STUDENT')
     RETURNING id, name, email, role, avatar_url, auth_provider, referral_code, referred_by, referral_credits_paise, created_at`,
    [name, email, passwordHash, myReferralCode],
  );

  let userRow = result.rows[0];
  if (verifiedReferrer) {
    const referrer = await linkReferralForNewUser(query, {
      newUserId: userRow.id,
      referralCode: verifiedReferrer.referral_code,
    });
    if (referrer) {
      userRow = { ...userRow, referred_by: referrer.id };
    }
  }

  const user = toSafeUser(userRow);
  const token = signToken(user);
  setAuthCookie(res, token);

  return sendResponse(res, 201, {
    data: { user, token },
    message: "Account created successfully.",
  });
});

const login = asyncHandler(async (req, res) => {
  const { email, password } = req.body;

  const result = await query(
    "SELECT id, name, email, password_hash, role, avatar_url, auth_provider, referral_code, referred_by, referral_credits_paise, created_at FROM users WHERE email = $1",
    [email],
  );

  const user = result.rows[0];
  if (!user) {
    throw new ApiError(401, "Invalid email or password.");
  }

  if (!user.password_hash) {
    throw new ApiError(
      401,
      "This account uses Google Sign-In. Please click 'Continue with Google' to log in.",
    );
  }

  const isMatch = await bcrypt.compare(password, user.password_hash);
  if (!isMatch) {
    throw new ApiError(401, "Invalid email or password.");
  }

  const referralCode = await ensureUserReferralCode(query, user);
  const safeUser = toSafeUser({ ...user, referral_code: referralCode });
  const token = signToken(safeUser);
  setAuthCookie(res, token);

  return sendResponse(res, 200, {
    data: { user: safeUser, token },
    message: "Logged in successfully.",
  });
});

/**
 * Verifies a Google Identity Services ID token (credential) and signs in or creates a Student account.
 */
const googleAuth = asyncHandler(async (req, res) => {
  if (!googleClient || !env.GOOGLE_CLIENT_ID) {
    throw new ApiError(
      503,
      "Google Sign-In is not configured on the server yet. Add GOOGLE_CLIENT_ID to backend/.env.",
    );
  }

  const { credential, referralCode } = req.body;

  let payload;
  try {
    const ticket = await googleClient.verifyIdToken({
      idToken: credential,
      audience: env.GOOGLE_CLIENT_ID,
    });
    payload = ticket.getPayload();
  } catch {
    throw new ApiError(401, "Invalid or expired Google Sign-In token. Please try again.");
  }

  if (!payload || !payload.sub || !payload.email || !payload.email_verified) {
    throw new ApiError(401, "Your Google account must have a verified email address.");
  }

  const googleId = String(payload.sub);
  const email = String(payload.email).trim().toLowerCase();
  const displayName = String(payload.name || email.split("@")[0]).trim().slice(0, 100);
  const avatarUrl = payload.picture ? String(payload.picture) : null;

  const existingRes = await query(
    `SELECT id, name, email, password_hash, google_id, avatar_url, auth_provider, referral_code, referred_by, referral_credits_paise, role, created_at
     FROM users
     WHERE google_id = $1 OR email = $2
     LIMIT 1`,
    [googleId, email],
  );

  let userRow;

  if (existingRes.rows.length > 0) {
    const existing = existingRes.rows[0];
    const nextProvider = existing.password_hash ? "BOTH" : "GOOGLE";
    const ensuredCode = await ensureUserReferralCode(query, existing);

    const updatedRes = await query(
      `UPDATE users
       SET
         google_id = COALESCE(google_id, $1),
         avatar_url = COALESCE($2, avatar_url),
         auth_provider = $3,
         referral_code = COALESCE(referral_code, $4)
       WHERE id = $5
       RETURNING id, name, email, role, avatar_url, auth_provider, referral_code, referred_by, referral_credits_paise, created_at`,
      [googleId, avatarUrl, nextProvider, ensuredCode, existing.id],
    );
    userRow = updatedRes.rows[0];
  } else {
    const myReferralCode = await generateUniqueReferralCode(query, displayName);
    const insertedRes = await query(
      `INSERT INTO users (name, email, password_hash, google_id, avatar_url, auth_provider, referral_code, role)
       VALUES ($1, $2, NULL, $3, $4, 'GOOGLE', $5, 'STUDENT')
       RETURNING id, name, email, role, avatar_url, auth_provider, referral_code, referred_by, referral_credits_paise, created_at`,
      [displayName, email, googleId, avatarUrl, myReferralCode],
    );
    userRow = insertedRes.rows[0];

    if (referralCode) {
      const referrer = await linkReferralForNewUser(query, {
        newUserId: userRow.id,
        referralCode,
      });
      if (referrer) {
        userRow = { ...userRow, referred_by: referrer.id };
      }
    }
  }

  const safeUser = toSafeUser(userRow);
  const token = signToken(safeUser);
  setAuthCookie(res, token);

  return sendResponse(res, 200, {
    data: { user: safeUser, token },
    message: "Signed in with Google successfully.",
  });
});

const logout = asyncHandler(async (_req, res) => {
  res.clearCookie("access_token", {
    httpOnly: true,
    secure: env.NODE_ENV === "production",
    sameSite: env.NODE_ENV === "production" ? "none" : "lax",
    path: "/",
  });
  return sendResponse(res, 200, {
    data: null,
    message: "Logged out successfully.",
  });
});

const me = asyncHandler(async (req, res) => {
  const referralCode = await ensureUserReferralCode(query, req.user);
  const stats = await query(
    "SELECT COUNT(*)::int AS enrolled_count FROM enrollments WHERE user_id = $1",
    [req.user.id],
  );
  return sendResponse(res, 200, {
    data: {
      user: toSafeUser({ ...req.user, referral_code: referralCode }),
      enrolledCount: stats.rows[0]?.enrolled_count || 0,
    },
    message: "Profile fetched successfully.",
  });
});

module.exports = { register, login, googleAuth, logout, me };
