const path = require('path');
const { z } = require('zod');
const dotenv = require('dotenv');

dotenv.config({ path: path.resolve(__dirname, '../../.env') });

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'production', 'test']).default('development'),
  PORT: z.coerce.number().int().positive().default(5000),
  CLIENT_URL: z.string().url().default('http://localhost:5173'),
  DATABASE_URL: z.string().min(1, 'DATABASE_URL is required'),
  JWT_SECRET: z.string().min(16, 'JWT_SECRET must be at least 16 characters'),
  JWT_EXPIRES_IN: z.string().default('7d'),
  GOOGLE_CLIENT_ID: z.string().optional().default(''),
  RAZORPAY_KEY_ID: z.string().trim().min(1, 'RAZORPAY_KEY_ID is required'),
  RAZORPAY_KEY_SECRET: z.string().trim().min(1, 'RAZORPAY_KEY_SECRET is required'),
  STORAGE_MODE: z.enum(['LOCAL', 'S3']).default('LOCAL'),
  STORAGE_SIGNING_SECRET: z.string().optional().default(''),
  PUBLIC_ASSET_BASE_URL: z.string().optional().default('http://localhost:5000'),
  SIGNED_URL_TTL_SECONDS: z.coerce.number().int().min(15).max(3600).default(60),
  MAX_DAILY_DOWNLOADS_PER_COURSE: z.coerce.number().int().min(1).max(1000).default(15),
  REFERRAL_REWARD_PAISE: z.coerce.number().int().min(0).max(500000).default(3000),
  REFERRAL_DISCOUNT_PERCENT: z.coerce.number().int().min(0).max(50).default(15),
  STORAGE_ENDPOINT: z.string().optional().default(''),
  STORAGE_REGION: z.string().optional().default('auto'),
  STORAGE_ACCESS_KEY: z.string().optional().default(''),
  STORAGE_SECRET_KEY: z.string().optional().default(''),
  STORAGE_BUCKET_PRIVATE: z.string().optional().default('startup-pdfs-private'),
  STORAGE_BUCKET_PUBLIC: z.string().optional().default('startup-assets-public'),
  STORAGE_PUBLIC_URL: z.string().optional().default(''),
});

const parsed = envSchema.safeParse(process.env);

if (!parsed.success) {
  console.error('Invalid environment configuration:');
  console.error(parsed.error.flatten().fieldErrors);
  process.exit(1);
}

const env = parsed.data;

if (env.STORAGE_MODE === 'S3') {
  const requiredS3 = ['STORAGE_ENDPOINT', 'STORAGE_ACCESS_KEY', 'STORAGE_SECRET_KEY', 'STORAGE_BUCKET_PRIVATE'];
  const missing = requiredS3.filter((key) => !env[key]);
  if (missing.length > 0) {
    console.error(`Missing S3/R2 storage environment variables: ${missing.join(', ')}`);
    process.exit(1);
  }
}

module.exports = { env };
