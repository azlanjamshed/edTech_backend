const { z } = require('zod');

const uuidRegex = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const booleanLike = z.preprocess((val) => {
  if (typeof val === 'boolean') return val;
  if (val === 'true' || val === '1') return true;
  if (val === 'false' || val === '0') return false;
  return val;
}, z.boolean());

const createCourseSchema = z.object({
  body: z.object({
    title: z.string().trim().min(3, 'Title must be at least 3 characters').max(200),
    category: z.enum(['HANDWRITTEN_NOTES', 'ROADMAP']),
    short_desc: z.string().trim().min(10, 'Short description must be at least 10 characters').max(400),
    full_desc: z.string().trim().min(20, 'Full description must be at least 20 characters').max(8000),
    price_paise: z.coerce.number().int().min(0, 'Price cannot be negative').max(10000000),
    page_count: z.preprocess(
      (val) => (val === '' || val === undefined || val === null ? undefined : Number(val)),
      z.number().int().positive().max(10000).optional()
    ),
    is_published: booleanLike.optional().default(true),
    // Optional direct-to-R2 pre-uploaded asset keys/URLs
    thumbnail_url: z.string().url().optional(),
    preview_url: z.string().url().optional(),
    storage_key: z.string().trim().min(5).max(500).optional(),
    solution_storage_key: z.string().trim().min(5).max(500).optional(),
    solution_page_count: z.preprocess(
      (val) => (val === '' || val === undefined || val === null ? undefined : Number(val)),
      z.number().int().positive().max(10000).optional()
    ),
  }),
});

const updateCourseSchema = z.object({
  params: z.object({
    id: z.string().regex(uuidRegex, 'Invalid course ID'),
  }),
  body: z.object({
    title: z.string().trim().min(3).max(200).optional(),
    category: z.enum(['HANDWRITTEN_NOTES', 'ROADMAP']).optional(),
    short_desc: z.string().trim().min(10).max(400).optional(),
    full_desc: z.string().trim().min(20).max(8000).optional(),
    price_paise: z.coerce.number().int().min(0).max(10000000).optional(),
    page_count: z.preprocess(
      (val) => (val === '' || val === undefined || val === null ? undefined : Number(val)),
      z.number().int().positive().max(10000).optional()
    ),
    is_published: booleanLike.optional(),
    is_archived: booleanLike.optional(),
    thumbnail_url: z.string().url().optional(),
    preview_url: z.string().url().optional(),
    storage_key: z.string().trim().min(5).max(500).optional(),
    solution_storage_key: z.string().trim().min(5).max(500).optional(),
    solution_page_count: z.preprocess(
      (val) => (val === '' || val === undefined || val === null ? undefined : Number(val)),
      z.number().int().positive().max(10000).optional()
    ),
  }),
});

const courseIdParamSchema = z.object({
  params: z.object({
    id: z.string().regex(uuidRegex, 'Invalid course ID'),
  }),
});

const presignUploadSchema = z.object({
  body: z.object({
    fileName: z.string().trim().min(1).max(200),
    contentType: z.enum(['application/pdf', 'image/jpeg', 'image/jpg', 'image/png', 'image/webp']),
    slot: z.enum(['thumbnail', 'preview', 'pdf', 'solution_pdf']),
    fileSize: z.coerce.number().int().positive().max(100 * 1024 * 1024),
  }),
});

module.exports = {
  createCourseSchema,
  updateCourseSchema,
  courseIdParamSchema,
  presignUploadSchema,
};
