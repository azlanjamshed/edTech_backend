const crypto = require('crypto');
const { query } = require('../../config/db');
const { uploadPublicFile, uploadPrivatePdf } = require('../../config/storage');
const { ApiError } = require('../../utils/apiError');
const { sendResponse, asyncHandler } = require('../../utils/apiResponse');
const { toSlug } = require('../../utils/slug');

const getUniqueSlug = async (title) => {
  const base = toSlug(title) || `course-${Date.now()}`;
  const existing = await query('SELECT 1 FROM pdf_products WHERE slug = $1', [base]);
  if (existing.rows.length === 0) return base;
  return `${base}-${crypto.randomBytes(2).toString('hex')}`;
};

const getStats = asyncHandler(async (_req, res) => {
  const [summaryRes, recentOrdersRes, recentDownloadsRes] = await Promise.all([
    query(`
      SELECT
        (SELECT COALESCE(SUM(amount_paise), 0)::bigint FROM orders WHERE status = 'PAID') AS total_revenue_paise,
        (SELECT COUNT(*)::int FROM users WHERE role = 'STUDENT') AS total_students,
        (SELECT COUNT(*)::int FROM orders WHERE status = 'PAID') AS paid_orders,
        (SELECT COUNT(*)::int FROM orders) AS total_orders,
        (SELECT COUNT(*)::int FROM pdf_products WHERE is_published = TRUE AND is_archived = FALSE) AS active_courses,
        (SELECT COUNT(*)::int FROM pdf_products WHERE is_archived = FALSE) AS total_courses,
        (SELECT COUNT(*)::int FROM download_logs) AS total_downloads
    `),
    query(`
      SELECT
        o.id,
        o.amount_paise,
        o.currency,
        o.status,
        o.gateway_payment_id,
        o.created_at,
        u.name AS student_name,
        u.email AS student_email,
        p.title AS course_title,
        p.category AS course_category
      FROM orders o
      JOIN users u ON u.id = o.user_id
      JOIN pdf_products p ON p.id = o.pdf_id
      ORDER BY o.created_at DESC
      LIMIT 10
    `),
    query(`
      SELECT
        d.id,
        d.downloaded_at,
        d.ip_address,
        u.name AS student_name,
        p.title AS course_title
      FROM download_logs d
      JOIN users u ON u.id = d.user_id
      JOIN pdf_products p ON p.id = d.pdf_id
      ORDER BY d.downloaded_at DESC
      LIMIT 8
    `),
  ]);

  const row = summaryRes.rows[0];
  return sendResponse(res, 200, {
    data: {
      stats: {
        totalRevenuePaise: Number(row.total_revenue_paise),
        totalStudents: row.total_students,
        paidOrders: row.paid_orders,
        totalOrders: row.total_orders,
        activeCourses: row.active_courses,
        totalCourses: row.total_courses,
        totalDownloads: row.total_downloads,
      },
      recentOrders: recentOrdersRes.rows,
      recentDownloads: recentDownloadsRes.rows,
    },
    message: 'Admin stats fetched successfully.',
  });
});

const listCourses = asyncHandler(async (req, res) => {
  const includeArchived = req.query.includeArchived === 'true';
  const whereClause = includeArchived ? '' : 'WHERE p.is_archived = FALSE';

  const result = await query(`
    SELECT
      p.id,
      p.title,
      p.slug,
      p.category,
      p.short_desc,
      p.full_desc,
      p.price_paise,
      p.page_count,
      p.thumbnail_url,
      p.preview_url,
      p.storage_key,
      p.is_published,
      p.is_archived,
      p.created_at,
      p.updated_at,
      COUNT(DISTINCT e.id)::int AS enrolled_count,
      COALESCE(SUM(CASE WHEN o.status = 'PAID' THEN o.amount_paise ELSE 0 END), 0)::bigint AS revenue_paise
    FROM pdf_products p
    LEFT JOIN enrollments e ON e.pdf_id = p.id
    LEFT JOIN orders o ON o.pdf_id = p.id AND o.status = 'PAID'
    ${whereClause}
    GROUP BY p.id
    ORDER BY p.created_at DESC
  `);

  const items = result.rows.map((r) => ({
    ...r,
    revenue_paise: Number(r.revenue_paise),
  }));

  return sendResponse(res, 200, {
    data: { items, total: items.length },
    message: 'Admin courses fetched successfully.',
  });
});

const createCourse = asyncHandler(async (req, res) => {
  const files = req.files || {};
  const thumbnailFile = files.thumbnail?.[0];
  const pdfFile = files.pdf?.[0];
  const previewFile = files.preview?.[0];

  if (!thumbnailFile) {
    throw new ApiError(400, 'Cover thumbnail image is required.');
  }
  if (!pdfFile) {
    throw new ApiError(400, 'Full course PDF file is required.');
  }
  if (thumbnailFile.size > 5 * 1024 * 1024) {
    throw new ApiError(400, 'Thumbnail image must be 5 MB or smaller.');
  }
  if (previewFile && previewFile.size > 20 * 1024 * 1024) {
    throw new ApiError(400, 'Preview PDF must be 20 MB or smaller.');
  }

  const { title, category, short_desc, full_desc, price_paise, page_count, is_published } = req.body;
  const slug = await getUniqueSlug(title);

  const thumbUpload = await uploadPublicFile({
    buffer: thumbnailFile.buffer,
    originalName: thumbnailFile.originalname,
    contentType: thumbnailFile.mimetype,
    folder: 'thumbnails',
  });

  let previewUrl = null;
  if (previewFile) {
    const previewUpload = await uploadPublicFile({
      buffer: previewFile.buffer,
      originalName: previewFile.originalname,
      contentType: previewFile.mimetype,
      folder: 'previews',
    });
    previewUrl = previewUpload.url;
  }

  const privatePdfUpload = await uploadPrivatePdf({
    buffer: pdfFile.buffer,
    originalName: pdfFile.originalname,
    contentType: pdfFile.mimetype,
  });

  const result = await query(
    `INSERT INTO pdf_products (
      title, slug, category, short_desc, full_desc,
      price_paise, page_count, thumbnail_url, preview_url,
      storage_key, is_published, created_by
    ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)
    RETURNING *`,
    [
      title,
      slug,
      category,
      short_desc,
      full_desc,
      price_paise,
      page_count || null,
      thumbUpload.url,
      previewUrl,
      privatePdfUpload.key,
      is_published,
      req.user.id,
    ]
  );

  return sendResponse(res, 201, {
    data: { course: result.rows[0] },
    message: 'Course uploaded and saved successfully.',
  });
});

const updateCourse = asyncHandler(async (req, res) => {
  const { id } = req.params;
  const existingRes = await query('SELECT * FROM pdf_products WHERE id = $1', [id]);
  if (existingRes.rows.length === 0) {
    throw new ApiError(404, 'Course not found.');
  }
  const existing = existingRes.rows[0];

  const files = req.files || {};
  const thumbnailFile = files.thumbnail?.[0];
  const pdfFile = files.pdf?.[0];
  const previewFile = files.preview?.[0];

  let thumbnailUrl = existing.thumbnail_url;
  let previewUrl = existing.preview_url;
  let storageKey = existing.storage_key;

  if (thumbnailFile) {
    if (thumbnailFile.size > 5 * 1024 * 1024) {
      throw new ApiError(400, 'Thumbnail image must be 5 MB or smaller.');
    }
    const uploaded = await uploadPublicFile({
      buffer: thumbnailFile.buffer,
      originalName: thumbnailFile.originalname,
      contentType: thumbnailFile.mimetype,
      folder: 'thumbnails',
    });
    thumbnailUrl = uploaded.url;
  }

  if (previewFile) {
    if (previewFile.size > 20 * 1024 * 1024) {
      throw new ApiError(400, 'Preview PDF must be 20 MB or smaller.');
    }
    const uploaded = await uploadPublicFile({
      buffer: previewFile.buffer,
      originalName: previewFile.originalname,
      contentType: previewFile.mimetype,
      folder: 'previews',
    });
    previewUrl = uploaded.url;
  }

  if (pdfFile) {
    const uploaded = await uploadPrivatePdf({
      buffer: pdfFile.buffer,
      originalName: pdfFile.originalname,
      contentType: pdfFile.mimetype,
    });
    storageKey = uploaded.key;
  }

  const updates = req.body;
  const result = await query(
    `UPDATE pdf_products
     SET
       title = $1,
       category = $2,
       short_desc = $3,
       full_desc = $4,
       price_paise = $5,
       page_count = $6,
       thumbnail_url = $7,
       preview_url = $8,
       storage_key = $9,
       is_published = $10,
       is_archived = $11,
       updated_at = NOW()
     WHERE id = $12
     RETURNING *`,
    [
      updates.title ?? existing.title,
      updates.category ?? existing.category,
      updates.short_desc ?? existing.short_desc,
      updates.full_desc ?? existing.full_desc,
      updates.price_paise ?? existing.price_paise,
      updates.page_count !== undefined ? updates.page_count : existing.page_count,
      thumbnailUrl,
      previewUrl,
      storageKey,
      updates.is_published !== undefined ? updates.is_published : existing.is_published,
      updates.is_archived !== undefined ? updates.is_archived : existing.is_archived,
      id,
    ]
  );

  return sendResponse(res, 200, {
    data: { course: result.rows[0] },
    message: 'Course updated successfully.',
  });
});

const archiveCourse = asyncHandler(async (req, res) => {
  const { id } = req.params;
  const result = await query(
    `UPDATE pdf_products
     SET is_published = FALSE, is_archived = TRUE, updated_at = NOW()
     WHERE id = $1
     RETURNING id, title, is_published, is_archived`,
    [id]
  );

  if (result.rows.length === 0) {
    throw new ApiError(404, 'Course not found.');
  }

  return sendResponse(res, 200, {
    data: { course: result.rows[0] },
    message: 'Course archived successfully.',
  });
});

module.exports = { getStats, listCourses, createCourse, updateCourse, archiveCourse };
