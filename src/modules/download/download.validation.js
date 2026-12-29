const { z } = require('zod');

const uuidRegex = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const pdfIdParamSchema = z.object({
  params: z.object({
    pdfId: z.string().regex(uuidRegex, 'Invalid PDF course ID'),
  }),
  query: z
    .object({
      doc: z.enum(['questions', 'solutions']).optional(),
    })
    .optional(),
});

module.exports = { pdfIdParamSchema };
