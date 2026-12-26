const crypto = require('crypto');
const { query, withTransaction } = require('../../config/db');
const { env } = require('../../config/env');
const { ApiError } = require('../../utils/apiError');
const { sendResponse, asyncHandler } = require('../../utils/apiResponse');

const createRazorpayOrder = async ({ amountPaise, currency = 'INR', receipt, notes = {} }) => {
  const authToken = Buffer.from(
    `${env.RAZORPAY_KEY_ID}:${env.RAZORPAY_KEY_SECRET}`
  ).toString('base64');

  const response = await fetch('https://api.razorpay.com/v1/orders', {
    method: 'POST',
    headers: {
      Authorization: `Basic ${authToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      amount: amountPaise,
      currency,
      receipt: receipt.slice(0, 40),
      notes,
    }),
  });

  const payload = await response.json().catch(() => ({}));
  if (!response.ok || !payload.id) {
    const rzpError =
      payload?.error?.description || payload?.error?.reason || 'Failed to create Razorpay order.';
    throw new ApiError(502, `Razorpay error: ${rzpError}`);
  }

  return payload;
};

const createOrder = asyncHandler(async (req, res) => {
  const { pdfId } = req.body;
  const userId = req.user.id;

  const pdfRes = await query(
    `SELECT id, title, slug, price_paise, thumbnail_url, category
     FROM pdf_products
     WHERE id = $1 AND is_published = TRUE AND is_archived = FALSE`,
    [pdfId]
  );

  if (pdfRes.rows.length === 0) {
    throw new ApiError(404, 'Course is not available for purchase.');
  }
  const pdf = pdfRes.rows[0];

  const enrolledRes = await query(
    'SELECT id FROM enrollments WHERE user_id = $1 AND pdf_id = $2',
    [userId, pdfId]
  );
  if (enrolledRes.rows.length > 0) {
    throw new ApiError(409, 'You already own this course. Open it in My Courses.');
  }

  const receipt = `nf_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`;
  const rzpOrder = await createRazorpayOrder({
    amountPaise: pdf.price_paise,
    currency: 'INR',
    receipt,
    notes: {
      pdfId: pdf.id,
      userId,
      courseTitle: pdf.title.slice(0, 120),
    },
  });

  const orderRes = await query(
    `INSERT INTO orders (user_id, pdf_id, amount_paise, currency, gateway_order_id, status)
     VALUES ($1, $2, $3, 'INR', $4, 'PENDING')
     RETURNING id, user_id, pdf_id, amount_paise, currency, gateway_order_id, status, created_at`,
    [userId, pdf.id, pdf.price_paise, rzpOrder.id]
  );

  return sendResponse(res, 201, {
    data: {
      orderId: orderRes.rows[0].id,
      order: orderRes.rows[0],
      course: pdf,
      razorpayKeyId: env.RAZORPAY_KEY_ID,
    },
    message: 'Razorpay order created. Proceed to checkout.',
  });
});

const getOrderById = asyncHandler(async (req, res) => {
  const { orderId } = req.params;

  const result = await query(
    `SELECT
      o.id,
      o.user_id,
      o.pdf_id,
      o.amount_paise,
      o.currency,
      o.gateway_order_id,
      o.gateway_payment_id,
      o.status,
      o.created_at,
      p.title AS course_title,
      p.slug AS course_slug,
      p.category AS course_category,
      p.thumbnail_url AS course_thumbnail,
      p.page_count AS course_page_count
     FROM orders o
     JOIN pdf_products p ON p.id = o.pdf_id
     WHERE o.id = $1 AND o.user_id = $2`,
    [orderId, req.user.id]
  );

  if (result.rows.length === 0) {
    throw new ApiError(404, 'Order not found.');
  }

  return sendResponse(res, 200, {
    data: {
      order: result.rows[0],
      razorpayKeyId: env.RAZORPAY_KEY_ID,
    },
    message: 'Order details fetched.',
  });
});

const verifyPayment = asyncHandler(async (req, res) => {
  const { orderId, razorpay_order_id, razorpay_payment_id, razorpay_signature } = req.body;
  const userId = req.user.id;

  const expectedSignature = crypto
    .createHmac('sha256', env.RAZORPAY_KEY_SECRET)
    .update(`${razorpay_order_id}|${razorpay_payment_id}`)
    .digest('hex');

  const sigValid =
    expectedSignature.length === razorpay_signature.length &&
    crypto.timingSafeEqual(Buffer.from(expectedSignature), Buffer.from(razorpay_signature));

  if (!sigValid) {
    await query(
      `UPDATE orders SET status = 'FAILED' WHERE id = $1 AND user_id = $2 AND status = 'PENDING'`,
      [orderId, userId]
    );
    throw new ApiError(400, 'Invalid payment signature verification failed.');
  }

  const result = await withTransaction(async (client) => {
    const orderRes = await client.query(
      'SELECT * FROM orders WHERE id = $1 AND user_id = $2 FOR UPDATE',
      [orderId, userId]
    );
    if (orderRes.rows.length === 0) {
      throw new ApiError(404, 'Order not found.');
    }

    const order = orderRes.rows[0];
    if (order.status === 'PAID') {
      return { order, enrolled: true };
    }

    if (order.gateway_order_id && order.gateway_order_id !== razorpay_order_id) {
      throw new ApiError(400, 'Payment order ID mismatch.');
    }

    const updated = await client.query(
      `UPDATE orders
       SET status = 'PAID', gateway_order_id = $1, gateway_payment_id = $2
       WHERE id = $3
       RETURNING id, status, gateway_order_id, gateway_payment_id, pdf_id, amount_paise, currency`,
      [razorpay_order_id, razorpay_payment_id, orderId]
    );

    await client.query(
      `INSERT INTO enrollments (user_id, pdf_id, order_id)
       VALUES ($1, $2, $3)
       ON CONFLICT (user_id, pdf_id) DO NOTHING`,
      [userId, order.pdf_id, orderId]
    );

    return { order: updated.rows[0], enrolled: true };
  });

  return sendResponse(res, 200, {
    data: result,
    message: 'Payment verified and course unlocked!',
  });
});

module.exports = { createOrder, getOrderById, verifyPayment };
