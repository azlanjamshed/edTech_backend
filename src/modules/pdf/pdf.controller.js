const { query } = require('../../config/db');
const { env } = require('../../config/env');
const { ApiError } = require('../../utils/apiError');
const { sendResponse, asyncHandler } = require('../../utils/apiResponse');

const listPdfs = asyncHandler(async (req, res) => {
  const { category, search } = req.query;

  const conditions = ['p.is_published = TRUE', 'p.is_archived = FALSE'];
  const params = [];

  if (category && category !== 'ALL') {
    params.push(category);
    conditions.push(`p.category = $${params.length}`);
  }

  if (search) {
    params.push(`%${search}%`);
    conditions.push(`(p.title ILIKE $${params.length} OR p.short_desc ILIKE $${params.length})`);
  }

  const sql = `
    SELECT
      p.id,
      p.title,
      p.slug,
      p.category,
      p.short_desc,
      p.price_paise,
      p.page_count,
      p.solution_page_count,
      (p.solution_storage_key IS NOT NULL) AS has_solutions,
      p.thumbnail_url,
      p.preview_url,
      p.created_at,
      COALESCE(enr.buyer_count, 0)::int AS buyer_count
    FROM pdf_products p
    LEFT JOIN (
      SELECT pdf_id, COUNT(*)::int AS buyer_count
      FROM enrollments
      GROUP BY pdf_id
    ) enr ON enr.pdf_id = p.id
    WHERE ${conditions.join(' AND ')}
    ORDER BY p.created_at DESC
  `;

  const result = await query(sql, params);

  return sendResponse(res, 200, {
    data: { items: result.rows, total: result.rows.length },
    message: 'Courses fetched successfully.',
  });
});

const getPdfBySlug = asyncHandler(async (req, res) => {
  const { slug } = req.params;

  const result = await query(
    `SELECT
      p.id,
      p.title,
      p.slug,
      p.category,
      p.short_desc,
      p.full_desc,
      p.price_paise,
      p.page_count,
      p.solution_page_count,
      (p.solution_storage_key IS NOT NULL) AS has_solutions,
      p.thumbnail_url,
      p.preview_url,
      p.created_at,
      p.updated_at,
      (SELECT COUNT(*)::int FROM enrollments e WHERE e.pdf_id = p.id) AS buyer_count
     FROM pdf_products p
     WHERE p.slug = $1 AND p.is_published = TRUE AND p.is_archived = FALSE`,
    [slug]
  );

  if (result.rows.length === 0) {
    throw new ApiError(404, 'Course not found.');
  }

  const course = result.rows[0];
  let isEnrolled = false;
  let referralCheckout = null;

  if (req.user) {
    const [enrollCheck, paidCountRes] = await Promise.all([
      query('SELECT 1 FROM enrollments WHERE user_id = $1 AND pdf_id = $2', [
        req.user.id,
        course.id,
      ]),
      query("SELECT COUNT(*)::int AS c FROM orders WHERE user_id = $1 AND status = 'PAID'", [
        req.user.id,
      ]),
    ]);
    isEnrolled = enrollCheck.rows.length > 0;
    const hasPriorPaidOrder = (paidCountRes.rows[0]?.c || 0) > 0;
    referralCheckout = {
      walletBalancePaise: Number(req.user.referral_credits_paise || 0),
      hasReferrer: Boolean(req.user.referred_by),
      firstPurchaseDiscountEligible: Boolean(req.user.referred_by) && !hasPriorPaidOrder,
      canEnterReferralCode: !req.user.referred_by && !hasPriorPaidOrder,
      discountPercent: env.REFERRAL_DISCOUNT_PERCENT,
    };
  }

  return sendResponse(res, 200, {
    data: { course, isEnrolled, referralCheckout },
    message: 'Course details fetched successfully.',
  });
});

/**
 * Proxies the public watermarked sample preview PDF with strict inline headers
 * so the custom in-app PDF viewer can render it cleanly without CORS or browser download buttons.
 */
const streamPreviewPdf = asyncHandler(async (req, res) => {
  const { slug } = req.params;

  const result = await query(
    `SELECT title, preview_url
     FROM pdf_products
     WHERE slug = $1 AND is_published = TRUE AND is_archived = FALSE`,
    [slug]
  );

  if (result.rows.length === 0 || !result.rows[0].preview_url) {
    throw new ApiError(404, 'Sample preview not available for this course.');
  }

  const { preview_url: previewUrl } = result.rows[0];
  const upstream = await fetch(previewUrl);
  if (!upstream.ok) {
    throw new ApiError(502, 'Could not load sample preview PDF.');
  }

  const buffer = Buffer.from(await upstream.arrayBuffer());
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', 'inline');
  res.setHeader('Cache-Control', 'no-store, max-age=0');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  return res.status(200).send(buffer);
});

module.exports = { listPdfs, getPdfBySlug, streamPreviewPdf };
