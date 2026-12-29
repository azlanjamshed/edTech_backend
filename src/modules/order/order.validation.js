const { z } = require('zod');

const uuidRegex = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const createOrderSchema = z.object({
  body: z.object({
    pdfId: z.string().regex(uuidRegex, 'Invalid course ID'),
    useCredits: z.boolean().optional().default(false),
    referralCode: z.string().trim().max(24).optional(),
  }),
});

const orderIdParamSchema = z.object({
  params: z.object({
    orderId: z.string().regex(uuidRegex, 'Invalid order ID'),
  }),
});

const verifySchema = z.object({
  body: z.object({
    orderId: z.string().regex(uuidRegex, 'Invalid order ID'),
    razorpay_order_id: z.string().min(1),
    razorpay_payment_id: z.string().min(1),
    razorpay_signature: z.string().min(1),
  }),
});

module.exports = { createOrderSchema, orderIdParamSchema, verifySchema };
