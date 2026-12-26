const { query } = require('../../config/db');
const { ApiError } = require('../../utils/apiError');
const { sendResponse, asyncHandler } = require('../../utils/apiResponse');

const listPdfs = asyncHandler(async (req, res) => {
  const { category, search } = req.query;

  const conditions = ['is_published = TRUE', 'is_archived = FALSE'];
  const params = [];

  if (category && category !== 'ALL') {
    params.push(category);
    conditions.push(`category = $${params.length}`);
  }

  if (search) {
    params.push(`%${search}%`);
    conditions.push(`(title ILIKE $${params.length} OR short_desc ILIKE $${params.length})`);
  }

  const sql = `
    SELECT
      id,
      title,
      slug,
      category,
      short_desc,
      price_paise,
      page_count,
      thumbnail_url,
      preview_url,
      created_at
    FROM pdf_products
    WHERE ${conditions.join(' AND ')}
    ORDER BY created_at DESC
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
      id,
      title,
      slug,
      category,
      short_desc,
      full_desc,
      price_paise,
      page_count,
      thumbnail_url,
      preview_url,
      created_at,
      updated_at
     FROM pdf_products
     WHERE slug = $1 AND is_published = TRUE AND is_archived = FALSE`,
    [slug]
  );

  if (result.rows.length === 0) {
    throw new ApiError(404, 'Course not found.');
  }

  const course = result.rows[0];
  let isEnrolled = false;

  if (req.user) {
    const enrollCheck = await query(
      'SELECT 1 FROM enrollments WHERE user_id = $1 AND pdf_id = $2',
      [req.user.id, course.id]
    );
    isEnrolled = enrollCheck.rows.length > 0;
  }

  return sendResponse(res, 200, {
    data: { course, isEnrolled },
    message: 'Course details fetched successfully.',
  });
});

module.exports = { listPdfs, getPdfBySlug };
