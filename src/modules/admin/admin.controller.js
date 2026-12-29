const crypto = require('crypto');
const { query } = require('../../config/db');
const { env } = require('../../config/env');
const {
  uploadPublicFile,
  uploadPrivatePdf,
  privateObjectExists,
  deletePrivateObject,
  getPresignedUploadUrl,
} = require('../../config/storage');
const {
  isValidPdfBuffer,
  isValidImageBuffer,
  inspectPdf,
  generateSamplePreviewPdf,
} = require('../../utils/pdfProcessor');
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

  // Aggregate enrollments and paid orders in separate subqueries to avoid join fan-out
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
      p.solution_page_count,
      (p.solution_storage_key IS NOT NULL) AS has_solutions,
      p.thumbnail_url,
      p.preview_url,
      p.storage_key,
      p.solution_storage_key,
      p.is_published,
      p.is_archived,
      p.created_at,
      p.updated_at,
      COALESCE(enr.enrolled_count, 0)::int AS enrolled_count,
      COALESCE(ord.revenue_paise, 0)::bigint AS revenue_paise
    FROM pdf_products p
    LEFT JOIN (
      SELECT pdf_id, COUNT(*)::int AS enrolled_count
      FROM enrollments
      GROUP BY pdf_id
    ) enr ON enr.pdf_id = p.id
    LEFT JOIN (
      SELECT pdf_id, SUM(amount_paise)::bigint AS revenue_paise
      FROM orders
      WHERE status = 'PAID'
      GROUP BY pdf_id
    ) ord ON ord.pdf_id = p.id
    ${whereClause}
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

/**
 * Generates a direct-to-R2/S3 Pre-Signed PUT URL for large admin file uploads.
 * Only active when STORAGE_MODE=S3 (Cloudflare R2 / AWS S3).
 */
const presignUpload = asyncHandler(async (req, res) => {
  if (env.STORAGE_MODE !== 'S3') {
    throw new ApiError(
      400,
      'Direct pre-signed uploads require STORAGE_MODE=S3 (Cloudflare R2 / AWS S3). Use multipart upload in LOCAL mode.'
    );
  }

  const { fileName, contentType, slot, fileSize } = req.body;

  if (slot === 'thumbnail') {
    if (!contentType.startsWith('image/')) {
      throw new ApiError(400, 'Thumbnail must be a JPEG, PNG, or WebP image.');
    }
    if (fileSize > 5 * 1024 * 1024) {
      throw new ApiError(400, 'Thumbnail image must be 5 MB or smaller.');
    }
  } else {
    if (contentType !== 'application/pdf') {
      throw new ApiError(400, 'Course and preview files must be PDF documents.');
    }
    if (slot === 'preview' && fileSize > 20 * 1024 * 1024) {
      throw new ApiError(400, 'Preview PDF must be 20 MB or smaller.');
    }
  }

  const presigned = await getPresignedUploadUrl({
    originalName: fileName,
    contentType,
    slot,
    expiresInSeconds: 300,
  });

  return sendResponse(res, 200, {
    data: presigned,
    message: 'Direct upload URL generated.',
  });
});

const createCourse = asyncHandler(async (req, res) => {
  const files = req.files || {};
  const thumbnailFile = files.thumbnail?.[0];
  const pdfFile = files.pdf?.[0];
  const previewFile = files.preview?.[0];
  const solutionPdfFile = files.solution_pdf?.[0];

  const {
    title,
    category,
    short_desc,
    full_desc,
    price_paise,
    page_count,
    solution_page_count,
    is_published,
    thumbnail_url: preUploadedThumbUrl,
    preview_url: preUploadedPreviewUrl,
    storage_key: preUploadedStorageKey,
    solution_storage_key: preUploadedSolutionKey,
  } = req.body;

  if (!thumbnailFile && !preUploadedThumbUrl) {
    throw new ApiError(400, 'Cover thumbnail image is required.');
  }
  if (!pdfFile && !preUploadedStorageKey) {
    throw new ApiError(400, 'Full course PDF file is required.');
  }

  // Validate file magic bytes & sizes for multipart uploads
  if (thumbnailFile) {
    if (thumbnailFile.size > 5 * 1024 * 1024) {
      throw new ApiError(400, 'Thumbnail image must be 5 MB or smaller.');
    }
    if (!isValidImageBuffer(thumbnailFile.buffer)) {
      throw new ApiError(400, 'Thumbnail file is not a valid JPEG, PNG, or WebP image.');
    }
  }

  if (previewFile) {
    if (previewFile.size > 20 * 1024 * 1024) {
      throw new ApiError(400, 'Preview PDF must be 20 MB or smaller.');
    }
    if (!isValidPdfBuffer(previewFile.buffer)) {
      throw new ApiError(400, 'Sample preview file is not a valid PDF document.');
    }
  }

  if (pdfFile && !isValidPdfBuffer(pdfFile.buffer)) {
    throw new ApiError(400, 'Course file is not a valid PDF document (%PDF header missing).');
  }

  if (solutionPdfFile && !isValidPdfBuffer(solutionPdfFile.buffer)) {
    throw new ApiError(400, 'Solutions file is not a valid PDF document (%PDF header missing).');
  }

  if (!pdfFile && preUploadedStorageKey) {
    const exists = await privateObjectExists(preUploadedStorageKey);
    if (!exists) {
      throw new ApiError(400, 'Uploaded private PDF could not be verified in object storage.');
    }
  }

  if (!solutionPdfFile && preUploadedSolutionKey) {
    const exists = await privateObjectExists(preUploadedSolutionKey);
    if (!exists) {
      throw new ApiError(400, 'Uploaded solutions PDF could not be verified in object storage.');
    }
  }

  const slug = await getUniqueSlug(title);

  // 1. Cover Thumbnail (public)
  let thumbnailUrl = preUploadedThumbUrl;
  if (thumbnailFile) {
    const thumbUpload = await uploadPublicFile({
      buffer: thumbnailFile.buffer,
      originalName: thumbnailFile.originalname,
      contentType: thumbnailFile.mimetype,
      folder: 'thumbnails',
    });
    thumbnailUrl = thumbUpload.url;
  }

  // 2. Inspect master PDF for exact page count if not provided
  let resolvedPageCount = page_count || null;
  if (pdfFile && !resolvedPageCount) {
    try {
      const info = await inspectPdf(pdfFile.buffer);
      if (info.pageCount > 0) resolvedPageCount = info.pageCount;
    } catch (err) {
      console.warn(`[PDF Inspect] Could not count pages for "${title}": ${err.message}`);
    }
  }

  // 3. Preview PDF (manual upload OR auto-generated 3-page watermarked sample from master PDF)
  let previewUrl = preUploadedPreviewUrl || null;
  if (previewFile) {
    const previewUpload = await uploadPublicFile({
      buffer: previewFile.buffer,
      originalName: previewFile.originalname,
      contentType: previewFile.mimetype,
      folder: 'previews',
    });
    previewUrl = previewUpload.url;
  } else if (!previewUrl && pdfFile) {
    try {
      const sampleBuffer = await generateSamplePreviewPdf(pdfFile.buffer, {
        maxPages: 3,
        title,
      });
      const previewUpload = await uploadPublicFile({
        buffer: sampleBuffer,
        originalName: `${slug}-sample-preview.pdf`,
        contentType: 'application/pdf',
        folder: 'previews',
      });
      previewUrl = previewUpload.url;
    } catch (err) {
      console.warn(`[PDF Preview] Auto-preview skipped for "${title}": ${err.message}`);
    }
  }

  // 4. Master Full PDF (strictly private storage)
  let storageKey = preUploadedStorageKey;
  if (pdfFile) {
    const privatePdfUpload = await uploadPrivatePdf({
      buffer: pdfFile.buffer,
      originalName: pdfFile.originalname,
      contentType: pdfFile.mimetype,
    });
    storageKey = privatePdfUpload.key;
  }

  // 5. Optional Bundled Solutions PDF (strictly private storage)
  let solutionStorageKey = preUploadedSolutionKey || null;
  let resolvedSolutionPageCount = solution_page_count || null;
  if (solutionPdfFile) {
    if (!resolvedSolutionPageCount) {
      try {
        const solInfo = await inspectPdf(solutionPdfFile.buffer);
        if (solInfo.pageCount > 0) resolvedSolutionPageCount = solInfo.pageCount;
      } catch (err) {
        console.warn(`[PDF Inspect] Could not count solution pages for "${title}": ${err.message}`);
      }
    }
    const solUpload = await uploadPrivatePdf({
      buffer: solutionPdfFile.buffer,
      originalName: solutionPdfFile.originalname,
      contentType: solutionPdfFile.mimetype,
    });
    solutionStorageKey = solUpload.key;
  }

  const result = await query(
    `INSERT INTO pdf_products (
      title, slug, category, short_desc, full_desc,
      price_paise, page_count, thumbnail_url, preview_url,
      storage_key, solution_storage_key, solution_page_count, is_published, created_by
    ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)
    RETURNING *`,
    [
      title,
      slug,
      category,
      short_desc,
      full_desc,
      price_paise,
      resolvedPageCount,
      thumbnailUrl,
      previewUrl,
      storageKey,
      solutionStorageKey,
      resolvedSolutionPageCount,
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
  const solutionPdfFile = files.solution_pdf?.[0];
  const updates = req.body;

  let thumbnailUrl = updates.thumbnail_url || existing.thumbnail_url;
  let previewUrl = updates.preview_url || existing.preview_url;
  let storageKey = updates.storage_key || existing.storage_key;
  let solutionStorageKey =
    updates.solution_storage_key !== undefined
      ? updates.solution_storage_key
      : existing.solution_storage_key;
  let resolvedPageCount =
    updates.page_count !== undefined ? updates.page_count : existing.page_count;
  let resolvedSolutionPageCount =
    updates.solution_page_count !== undefined
      ? updates.solution_page_count
      : existing.solution_page_count;
  let oldPrivateKeyToDelete = null;
  let oldSolutionKeyToDelete = null;

  if (thumbnailFile) {
    if (thumbnailFile.size > 5 * 1024 * 1024) {
      throw new ApiError(400, 'Thumbnail image must be 5 MB or smaller.');
    }
    if (!isValidImageBuffer(thumbnailFile.buffer)) {
      throw new ApiError(400, 'Thumbnail file is not a valid JPEG, PNG, or WebP image.');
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
    if (!isValidPdfBuffer(previewFile.buffer)) {
      throw new ApiError(400, 'Sample preview file is not a valid PDF document.');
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
    if (!isValidPdfBuffer(pdfFile.buffer)) {
      throw new ApiError(400, 'Replacement file is not a valid PDF document (%PDF header missing).');
    }

    if (updates.page_count === undefined) {
      try {
        const info = await inspectPdf(pdfFile.buffer);
        if (info.pageCount > 0) resolvedPageCount = info.pageCount;
      } catch (err) {
        console.warn(`[PDF Inspect] Could not count replacement pages: ${err.message}`);
      }
    }

    const uploaded = await uploadPrivatePdf({
      buffer: pdfFile.buffer,
      originalName: pdfFile.originalname,
      contentType: pdfFile.mimetype,
    });
    oldPrivateKeyToDelete = existing.storage_key;
    storageKey = uploaded.key;
  } else if (updates.storage_key && updates.storage_key !== existing.storage_key) {
    const exists = await privateObjectExists(updates.storage_key);
    if (!exists) {
      throw new ApiError(400, 'Replacement private PDF could not be verified in object storage.');
    }
    oldPrivateKeyToDelete = existing.storage_key;
  }

  if (solutionPdfFile) {
    if (!isValidPdfBuffer(solutionPdfFile.buffer)) {
      throw new ApiError(400, 'Solutions file is not a valid PDF document (%PDF header missing).');
    }
    if (updates.solution_page_count === undefined) {
      try {
        const info = await inspectPdf(solutionPdfFile.buffer);
        if (info.pageCount > 0) resolvedSolutionPageCount = info.pageCount;
      } catch (err) {
        console.warn(`[PDF Inspect] Could not count replacement solution pages: ${err.message}`);
      }
    }
    const uploaded = await uploadPrivatePdf({
      buffer: solutionPdfFile.buffer,
      originalName: solutionPdfFile.originalname,
      contentType: solutionPdfFile.mimetype,
    });
    oldSolutionKeyToDelete = existing.solution_storage_key;
    solutionStorageKey = uploaded.key;
  } else if (
    updates.solution_storage_key &&
    updates.solution_storage_key !== existing.solution_storage_key
  ) {
    const exists = await privateObjectExists(updates.solution_storage_key);
    if (!exists) {
      throw new ApiError(400, 'Replacement solutions PDF could not be verified in object storage.');
    }
    oldSolutionKeyToDelete = existing.solution_storage_key;
  }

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
       solution_storage_key = $10,
       solution_page_count = $11,
       is_published = $12,
       is_archived = $13,
       updated_at = NOW()
     WHERE id = $14
     RETURNING *`,
    [
      updates.title ?? existing.title,
      updates.category ?? existing.category,
      updates.short_desc ?? existing.short_desc,
      updates.full_desc ?? existing.full_desc,
      updates.price_paise ?? existing.price_paise,
      resolvedPageCount,
      thumbnailUrl,
      previewUrl,
      storageKey,
      solutionStorageKey,
      resolvedSolutionPageCount,
      updates.is_published !== undefined ? updates.is_published : existing.is_published,
      updates.is_archived !== undefined ? updates.is_archived : existing.is_archived,
      id,
    ]
  );

  // Best-effort cleanup of replaced master PDFs so storage doesn't accumulate orphaned files
  if (oldPrivateKeyToDelete && oldPrivateKeyToDelete !== storageKey) {
    deletePrivateObject(oldPrivateKeyToDelete).catch((err) => {
      console.warn(`[Storage Cleanup] Failed to remove old PDF ${oldPrivateKeyToDelete}: ${err.message}`);
    });
  }
  if (oldSolutionKeyToDelete && oldSolutionKeyToDelete !== solutionStorageKey) {
    deletePrivateObject(oldSolutionKeyToDelete).catch((err) => {
      console.warn(
        `[Storage Cleanup] Failed to remove old solution PDF ${oldSolutionKeyToDelete}: ${err.message}`
      );
    });
  }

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

module.exports = {
  getStats,
  listCourses,
  presignUpload,
  createCourse,
  updateCourse,
  archiveCourse,
};
