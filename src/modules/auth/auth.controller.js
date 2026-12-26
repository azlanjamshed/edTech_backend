const bcrypt = require("bcryptjs");
const jwt = require("jsonwebtoken");
const { query } = require("../../config/db");
const { env } = require("../../config/env");
const { ApiError } = require("../../utils/apiError");
const { sendResponse, asyncHandler } = require("../../utils/apiResponse");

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

const register = asyncHandler(async (req, res) => {
  const { name, email, password } = req.body;

  const existing = await query("SELECT id FROM users WHERE email = $1", [
    email,
  ]);
  if (existing.rows.length > 0) {
    throw new ApiError(409, "An account with this email already exists.");
  }

  const passwordHash = await bcrypt.hash(password, 12);
  const result = await query(
    `INSERT INTO users (name, email, password_hash, role)
     VALUES ($1, $2, $3, 'STUDENT')
     RETURNING id, name, email, role, created_at`,
    [name, email, passwordHash],
  );

  const user = result.rows[0];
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
    "SELECT id, name, email, password_hash, role, created_at FROM users WHERE email = $1",
    [email],
  );

  const user = result.rows[0];
  if (!user) {
    throw new ApiError(401, "Invalid email or password.");
  }

  const isMatch = await bcrypt.compare(password, user.password_hash);
  if (!isMatch) {
    throw new ApiError(401, "Invalid email or password.");
  }

  const safeUser = {
    id: user.id,
    name: user.name,
    email: user.email,
    role: user.role,
    created_at: user.created_at,
  };

  const token = signToken(safeUser);
  setAuthCookie(res, token);

  return sendResponse(res, 200, {
    data: { user: safeUser, token },
    message: "Logged in successfully.",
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
  const stats = await query(
    "SELECT COUNT(*)::int AS enrolled_count FROM enrollments WHERE user_id = $1",
    [req.user.id],
  );
  return sendResponse(res, 200, {
    data: {
      user: req.user,
      enrolledCount: stats.rows[0]?.enrolled_count || 0,
    },
    message: "Profile fetched successfully.",
  });
});

module.exports = { register, login, logout, me };
