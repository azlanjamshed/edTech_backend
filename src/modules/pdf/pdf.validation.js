const { z } = require('zod');

const listQuerySchema = z.object({
  query: z.object({
    category: z.enum(['HANDWRITTEN_NOTES', 'ROADMAP', 'ALL']).optional(),
    search: z.string().trim().max(100).optional(),
  }),
});

const slugParamSchema = z.object({
  params: z.object({
    slug: z.string().trim().min(1).max(220),
  }),
});

module.exports = { listQuerySchema, slugParamSchema };
