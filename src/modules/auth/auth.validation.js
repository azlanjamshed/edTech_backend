const { z } = require('zod');

const registerSchema = z.object({
  body: z.object({
    name: z.string().trim().min(2, 'Name must be at least 2 characters').max(100),
    email: z.string().trim().email('Enter a valid email address').max(150).toLowerCase(),
    password: z
      .string()
      .min(6, 'Password must be at least 6 characters')
      .max(128),
    referralCode: z.string().trim().max(24).optional(),
  }),
});

const loginSchema = z.object({
  body: z.object({
    email: z.string().trim().email('Enter a valid email address').toLowerCase(),
    password: z.string().min(1, 'Password is required'),
  }),
});

const googleAuthSchema = z.object({
  body: z.object({
    credential: z.string().min(20, 'Valid Google ID token is required'),
    referralCode: z.string().trim().max(24).optional(),
  }),
});

module.exports = { registerSchema, loginSchema, googleAuthSchema };
