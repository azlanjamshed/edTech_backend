const { z } = require('zod');

const codeParamSchema = z.object({
  params: z.object({
    code: z.string().trim().min(3).max(24),
  }),
});

const applyCodeSchema = z.object({
  body: z.object({
    referralCode: z.string().trim().min(3, 'Enter a valid referral code').max(24),
  }),
});

module.exports = { codeParamSchema, applyCodeSchema };
