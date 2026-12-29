const fs = require('fs');
const { query } = require('../../config/db');
const { env } = require('../../config/env');
const {
  getSignedPdfUrl,
  verifyLocalSignature,
  getLocalPrivateFilePath,
  privateObjectExists,
  readPrivateObjectBuffer,
  uploadPrivateObject,
  getWatermarkedCacheKey,
} = require('../../config/storage');
const { watermarkPdfForBuyer } = require('../../utils/pdfProcessor');
const { ApiError } = require('../../utils/apiError');
const { sendResponse, asyncHandler } = require('../../utils/apiResponse');

const getMyCourses = asyncHandler(async (req, res) => {
  const result = await query(
    `SELECT
      e.id AS enrollment_id,
      e.granted_at,
      p.id AS pdf_id,
      p.title,
      p.slug,
      p.category,
      p.short_desc,
      p.page_count,
      p.solution_page_count,
      (p.solution_storage_key IS NOT NULL) AS has_solutions,
      p.thumbnail_url,
      p.price_paise,
      o.gateway_payment_id,
      o.amount_paise AS paid_amount_paise,
      o.created_at AS purchased_at
     FROM enrollments e
     JOIN pdf_products p ON p.id = e.pdf_id
     LEFT JOIN orders o ON o.id = e.order_id
     WHERE e.user_id = $1
     ORDER BY e.granted_at DESC`,
    [req.user.id]
  );

  return sendResponse(res, 200, {
    data: { items: result.rows, total: result.rows.length },
    message: 'Enrolled courses fetched successfully.',
  });
});

/**
 * Shared helper: verifies enrollment, enforces daily view cap, prepares/caches the
 * per-buyer watermarked PDF in private storage, and logs the access audit entry.
 * Supports docType = 'questions' (default) or 'solutions' (bundled answer PDF).
 */
const resolveWatermarkedAccess = async (req, pdfId, docType = 'questions') => {
  const userId = req.user.id;
  const isSolutions = docType === 'solutions';

  const enrollmentRes = await query(
    `SELECT
      e.id,
      e.order_id,
      p.id AS pdf_id,
      p.title,
      p.slug,
      p.page_count,
      p.solution_page_count,
      p.storage_key,
      p.solution_storage_key
     FROM enrollments e
     JOIN pdf_products p ON p.id = e.pdf_id
     WHERE e.user_id = $1 AND e.pdf_id = $2`,
    [userId, pdfId]
  );

  if (enrollmentRes.rows.length === 0) {
    throw new ApiError(403, 'Access denied. Please purchase this course to read the PDF.');
  }

  const course = enrollmentRes.rows[0];
  const targetStorageKey = isSolutions ? course.solution_storage_key : course.storage_key;
  if (!targetStorageKey) {
    throw new ApiError(404, 'No solution PDF is bundled with this pack.');
  }

  const resolvedTitle = isSolutions ? `${course.title} — Solutions` : course.title;
  const resolvedPageCount = isSolutions ? course.solution_page_count : course.page_count;

  // Enforce per-course daily access cap for students
  if (req.user.role !== 'ADMIN') {
    const dailyRes = await query(
      `SELECT COUNT(*)::int AS count
       FROM download_logs
       WHERE user_id = $1
         AND pdf_id = $2
         AND downloaded_at >= NOW() - INTERVAL '24 hours'`,
      [userId, pdfId]
    );
    if ((dailyRes.rows[0]?.count || 0) >= env.MAX_DAILY_DOWNLOADS_PER_COURSE) {
      throw new ApiError(
        429,
        `Daily reading session limit (${env.MAX_DAILY_DOWNLOADS_PER_COURSE}/day) reached for this PDF. Please try again tomorrow.`
      );
    }
  }

  let deliveryKey = targetStorageKey;
  let watermarked = false;
  let pdfBuffer = null;

  try {
    const cacheKey = getWatermarkedCacheKey({
      userId,
      pdfId: course.pdf_id,
      storageKey: targetStorageKey,
      orderId: course.order_id,
    });

    const hasCached = await privateObjectExists(cacheKey);
    if (hasCached) {
      deliveryKey = cacheKey;
      watermarked = true;
    } else {
      const masterBuffer = await readPrivateObjectBuffer(targetStorageKey);
      const stampedBuffer = await watermarkPdfForBuyer(masterBuffer, {
        userName: req.user.name,
        userEmail: req.user.email,
        orderId: course.order_id || course.id,
        courseTitle: resolvedTitle,
      });
      await uploadPrivateObject({
        key: cacheKey,
        buffer: stampedBuffer,
        contentType: 'application/pdf',
      });
      deliveryKey = cacheKey;
      watermarked = true;
      pdfBuffer = stampedBuffer;
    }
  } catch (err) {
    console.warn(`[PDF Watermark] Fallback to master PDF for ${course.pdf_id}: ${err.message}`);
  }

  const ipAddress = (req.headers['x-forwarded-for'] || req.socket?.remoteAddress || '')
    .toString()
    .split(',')[0]
    .trim()
    .slice(0, 45);
  const userAgent = (req.headers['user-agent'] || '').toString().slice(0, 500);

  await query(
    `INSERT INTO download_logs (user_id, pdf_id, ip_address, user_agent)
     VALUES ($1, $2, $3, $4)`,
    [userId, pdfId, ipAddress || null, userAgent || null]
  );

  return {
    course,
    resolvedTitle,
    resolvedPageCount,
    docType: isSolutions ? 'solutions' : 'questions',
    deliveryKey,
    watermarked,
    pdfBuffer,
  };
};

/**
 * Streams the per-buyer watermarked PDF bytes directly to our custom view-only in-app reader.
 * Always inline, never attachment, never cached.
 */
const streamEnrolledPdf = asyncHandler(async (req, res) => {
  const { pdfId } = req.params;
  const docType = req.query.doc === 'solutions' ? 'solutions' : 'questions';
  const { resolvedTitle, deliveryKey, watermarked, pdfBuffer } = await resolveWatermarkedAccess(
    req,
    pdfId,
    docType
  );

  const buffer = pdfBuffer || (await readPrivateObjectBuffer(deliveryKey));

  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', 'inline');
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private, max-age=0');
  res.setHeader('Pragma', 'no-cache');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-PDF-Title', encodeURIComponent(resolvedTitle));
  res.setHeader('X-PDF-Watermarked', watermarked ? 'true' : 'false');
  res.setHeader('Access-Control-Expose-Headers', 'X-PDF-Title, X-PDF-Watermarked');

  return res.status(200).send(buffer);
});

const getSignedDownload = asyncHandler(async (req, res) => {
  const { pdfId } = req.params;
  const docType = req.query.doc === 'solutions' ? 'solutions' : 'questions';
  const { course, resolvedTitle, resolvedPageCount, deliveryKey, watermarked } =
    await resolveWatermarkedAccess(req, pdfId, docType);
  const suffix = docType === 'solutions' ? '-solutions' : '';
  const fileName = `${course.slug || 'notes'}${suffix}.pdf`;

  // View-only: always inline, never attachment
  const signed = await getSignedPdfUrl({
    key: deliveryKey,
    userId: req.user.id,
    downloadFileName: fileName,
    disposition: 'inline',
    expiresInSeconds: env.SIGNED_URL_TTL_SECONDS,
  });

  return sendResponse(res, 200, {
    data: {
      pdfId: course.pdf_id,
      doc: docType,
      title: resolvedTitle,
      pageCount: resolvedPageCount,
      url: signed.url,
      mode: 'inline',
      watermarked,
      expiresAt: signed.expiresAt,
      expiresInSeconds: signed.expiresInSeconds,
    },
    message: 'Secure view-only PDF session created.',
  });
});

/**
 * Local storage signed file delivery handler (active ONLY when STORAGE_MODE=LOCAL).
 * Strictly inline view-only.
 */
const serveLocalSignedFile = asyncHandler(async (req, res) => {
  if (env.STORAGE_MODE !== 'LOCAL') {
    throw new ApiError(404, 'Not found.');
  }

  const { key, uid, exp, name, sig } = req.query;

  const isValid = verifyLocalSignature({
    key: String(key || ''),
    userId: String(uid || ''),
    expiresAt: String(exp || ''),
    fileName: String(name || ''),
    disposition: 'inline',
    signature: String(sig || ''),
  });

  if (!isValid) {
    throw new ApiError(403, 'Invalid or expired reading session. Please reopen from My Courses.');
  }

  let filePath;
  try {
    filePath = getLocalPrivateFilePath(String(key));
  } catch {
    throw new ApiError(400, 'Invalid file path.');
  }

  if (!fs.existsSync(filePath)) {
    throw new ApiError(404, 'PDF file not found in private storage.');
  }

  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', 'inline');
  res.setHeader('Cache-Control', 'no-store, private, max-age=0');
  res.setHeader('X-Content-Type-Options', 'nosniff');

  const stream = fs.createReadStream(filePath);
  stream.on('error', () => {
    if (!res.headersSent) {
      res.status(500).json({ success: false, data: null, message: 'Failed to stream PDF.' });
    }
  });
  stream.pipe(res);
});

module.exports = {
  getMyCourses,
  getSignedDownload,
  streamEnrolledPdf,
  serveLocalSignedFile,
};
