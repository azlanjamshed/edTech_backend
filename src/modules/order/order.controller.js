const crypto = require('crypto');
const { query, withTransaction } = require('../../config/db');
const { env } = require('../../config/env');
const {
  normalizeReferralCode,
  linkReferralForNewUser,
} = require('../../utils/referral');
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
    console.error('[Razorpay createOrder failed]', response.status, payload);
    const rzpError =
      payload?.error?.description || payload?.error?.reason || 'Failed to create Razorpay order.';
    throw new ApiError(502, `Razorpay error: ${rzpError}`);
  }

  return payload;
};

/**
 * Credits the referrer's wallet once when their invited friend completes their first paid order.
 * Runs inside an active PostgreSQL transaction.
 */
const grantReferrerRewardIfEligible = async (client, { buyerUserId, orderId }) => {
  if (!env.REFERRAL_REWARD_PAISE || env.REFERRAL_REWARD_PAISE <= 0) {
    return null;
  }

  const refRes = await client.query(
    `SELECT id, referrer_id, status
     FROM referrals
     WHERE referred_user_id = $1 AND status = 'SIGNED_UP'
     FOR UPDATE`,
    [buyerUserId]
  );

  if (refRes.rows.length === 0) {
    return null;
  }

  const ref = refRes.rows[0];
  await client.query(
    `UPDATE referrals
     SET status = 'REWARDED',
         trigger_order_id = $1,
         reward_paise = $2,
         rewarded_at = NOW()
     WHERE id = $3`,
    [orderId, env.REFERRAL_REWARD_PAISE, ref.id]
  );

  await client.query(
    `UPDATE users
     SET referral_credits_paise = referral_credits_paise + $1
     WHERE id = $2`,
    [env.REFERRAL_REWARD_PAISE, ref.referrer_id]
  );

  return { referrerId: ref.referrer_id, rewardPaise: env.REFERRAL_REWARD_PAISE };
};

const createOrder = asyncHandler(async (req, res) => {
  const { pdfId, useCredits = false, referralCode } = req.body;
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

  // Fetch user wallet + referral state + whether this is their first paid purchase
  const [userRes, paidOrdersRes] = await Promise.all([
    query(
      'SELECT id, referral_code, referred_by, referral_credits_paise FROM users WHERE id = $1',
      [userId]
    ),
    query("SELECT COUNT(*)::int AS c FROM orders WHERE user_id = $1 AND status = 'PAID'", [
      userId,
    ]),
  ]);

  let userRow = userRes.rows[0];
  const isFirstPaidPurchase = (paidOrdersRes.rows[0]?.c || 0) === 0;
  let appliedReferralCode = null;

  // If user typed a referral code at checkout and hasn't been referred or purchased yet, link it
  if (referralCode && !userRow.referred_by && isFirstPaidPurchase) {
    const normalized = normalizeReferralCode(referralCode);
    if (normalized) {
      if (normalized === userRow.referral_code) {
        throw new ApiError(400, 'You cannot use your own referral code.');
      }
      const referrer = await linkReferralForNewUser(query, {
        newUserId: userId,
        referralCode: normalized,
      });
      if (!referrer) {
        throw new ApiError(404, 'Invalid referral code. Please check and try again.');
      }
      userRow = { ...userRow, referred_by: referrer.id };
      appliedReferralCode = referrer.referral_code;
    }
  } else if (userRow.referred_by && isFirstPaidPurchase) {
    const refOwner = await query('SELECT referral_code FROM users WHERE id = $1', [
      userRow.referred_by,
    ]);
    appliedReferralCode = refOwner.rows[0]?.referral_code || null;
  }

  const originalAmountPaise = Number(pdf.price_paise);

  // 1. First-purchase referral discount (keep Razorpay minimum 100 paise intact)
  let discountPaise = 0;
  if (
    userRow.referred_by &&
    isFirstPaidPurchase &&
    env.REFERRAL_DISCOUNT_PERCENT > 0 &&
    originalAmountPaise > 100
  ) {
    const rawDiscount = Math.floor((originalAmountPaise * env.REFERRAL_DISCOUNT_PERCENT) / 100);
    discountPaise = Math.min(rawDiscount, originalAmountPaise - 100);
  }

  const afterDiscountPaise = Math.max(0, originalAmountPaise - discountPaise);

  // 2. Optional referral wallet credit redemption
  const availableCredits = Number(userRow.referral_credits_paise || 0);
  let creditsUsedPaise = 0;
  if (useCredits && availableCredits > 0 && afterDiscountPaise > 0) {
    if (availableCredits >= afterDiscountPaise) {
      creditsUsedPaise = afterDiscountPaise;
    } else if (afterDiscountPaise - availableCredits >= 100) {
      creditsUsedPaise = availableCredits;
    } else if (afterDiscountPaise > 100) {
      // Leave at least Rs. 1 (100 paise) for Razorpay minimum order requirement
      creditsUsedPaise = afterDiscountPaise - 100;
    }
  }

  const finalAmountPaise = Math.max(0, afterDiscountPaise - creditsUsedPaise);

  // 3. Instant unlock if course is free (Rs.0) OR covered 100% by wallet credits
  if (finalAmountPaise === 0) {
    const settled = await withTransaction(async (client) => {
      const lockedUser = await client.query(
        'SELECT referral_credits_paise FROM users WHERE id = $1 FOR UPDATE',
        [userId]
      );
      const currentCredits = Number(lockedUser.rows[0]?.referral_credits_paise || 0);
      if (creditsUsedPaise > currentCredits) {
        throw new ApiError(409, 'Insufficient referral wallet balance. Please refresh and try again.');
      }

      if (creditsUsedPaise > 0) {
        await client.query(
          'UPDATE users SET referral_credits_paise = referral_credits_paise - $1 WHERE id = $2',
          [creditsUsedPaise, userId]
        );
      }

      const creditPaymentId = `wallet_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`;
      const orderRes = await client.query(
        `INSERT INTO orders (
          user_id, pdf_id, amount_paise, original_amount_paise,
          discount_paise, credits_used_paise, referral_code_used,
          currency, gateway_payment_id, status
        ) VALUES ($1, $2, 0, $3, $4, $5, $6, 'INR', $7, 'PAID')
        RETURNING id, user_id, pdf_id, amount_paise, original_amount_paise, discount_paise, credits_used_paise, referral_code_used, currency, gateway_payment_id, status, created_at`,
        [
          userId,
          pdf.id,
          originalAmountPaise,
          discountPaise,
          creditsUsedPaise,
          appliedReferralCode,
          creditPaymentId,
        ]
      );

      const createdOrder = orderRes.rows[0];
      await client.query(
        `INSERT INTO enrollments (user_id, pdf_id, order_id)
         VALUES ($1, $2, $3)
         ON CONFLICT (user_id, pdf_id) DO NOTHING`,
        [userId, pdf.id, createdOrder.id]
      );

      if (originalAmountPaise > 0) {
        await grantReferrerRewardIfEligible(client, {
          buyerUserId: userId,
          orderId: createdOrder.id,
        });
      }

      return createdOrder;
    });

    return sendResponse(res, 201, {
      data: {
        orderId: settled.id,
        order: settled,
        course: pdf,
        instantUnlocked: true,
        razorpayKeyId: env.RAZORPAY_KEY_ID,
      },
      message:
        creditsUsedPaise > 0
          ? 'Unlocked instantly using your referral wallet credits!'
          : 'Course unlocked successfully!',
    });
  }

  // 4. Create Razorpay Order for remaining payable amount (>= 100 paise)
  const receipt = `nf_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`;
  const rzpOrder = await createRazorpayOrder({
    amountPaise: finalAmountPaise,
    currency: 'INR',
    receipt,
    notes: {
      pdfId: pdf.id,
      userId,
      courseTitle: pdf.title.slice(0, 120),
    },
  });

  const orderRes = await query(
    `INSERT INTO orders (
      user_id, pdf_id, amount_paise, original_amount_paise,
      discount_paise, credits_used_paise, referral_code_used,
      currency, gateway_order_id, status
    ) VALUES ($1, $2, $3, $4, $5, $6, $7, 'INR', $8, 'PENDING')
    RETURNING id, user_id, pdf_id, amount_paise, original_amount_paise, discount_paise, credits_used_paise, referral_code_used, currency, gateway_order_id, status, created_at`,
    [
      userId,
      pdf.id,
      finalAmountPaise,
      originalAmountPaise,
      discountPaise,
      creditsUsedPaise,
      appliedReferralCode,
      rzpOrder.id,
    ]
  );

  return sendResponse(res, 201, {
    data: {
      orderId: orderRes.rows[0].id,
      order: orderRes.rows[0],
      course: pdf,
      instantUnlocked: false,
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
      COALESCE(o.original_amount_paise, o.amount_paise) AS original_amount_paise,
      o.discount_paise,
      o.credits_used_paise,
      o.referral_code_used,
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

    // Deduct redeemed referral wallet credits atomically
    const creditsUsed = Number(order.credits_used_paise || 0);
    if (creditsUsed > 0) {
      await client.query(
        `UPDATE users
         SET referral_credits_paise = GREATEST(0, referral_credits_paise - $1)
         WHERE id = $2`,
        [creditsUsed, userId]
      );
    }

    const updated = await client.query(
      `UPDATE orders
       SET status = 'PAID', gateway_order_id = $1, gateway_payment_id = $2
       WHERE id = $3
       RETURNING id, status, gateway_order_id, gateway_payment_id, pdf_id, amount_paise, original_amount_paise, discount_paise, credits_used_paise, currency`,
      [razorpay_order_id, razorpay_payment_id, orderId]
    );

    await client.query(
      `INSERT INTO enrollments (user_id, pdf_id, order_id)
       VALUES ($1, $2, $3)
       ON CONFLICT (user_id, pdf_id) DO NOTHING`,
      [userId, order.pdf_id, orderId]
    );

    // Reward referrer if this is the buyer's first completed purchase
    const referralReward = await grantReferrerRewardIfEligible(client, {
      buyerUserId: userId,
      orderId,
    });

    return { order: updated.rows[0], enrolled: true, referralReward };
  });

  return sendResponse(res, 200, {
    data: result,
    message: 'Payment verified and course unlocked!',
  });
});

module.exports = { createOrder, getOrderById, verifyPayment };
