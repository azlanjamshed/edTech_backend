const fs = require('fs');
const { query } = require('../../config/db');
const { env } = require('../../config/env');
const {
  getSignedPdfUrl,
  verifyLocalSignature,
  getLocalPrivateFilePath,
} = require('../../config/storage');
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

const getSignedDownload = asyncHandler(async (req, res) => {
  const { pdfId } = req.params;
  const userId = req.user.id;

  const enrollmentRes = await query(
    `SELECT
      e.id,
      p.id AS pdf_id,
      p.title,
      p.slug,
      p.storage_key
     FROM enrollments e
     JOIN pdf_products p ON p.id = e.pdf_id
     WHERE e.user_id = $1 AND e.pdf_id = $2`,
    [userId, pdfId]
  );

  if (enrollmentRes.rows.length === 0) {
    throw new ApiError(403, 'Access denied. Please purchase this course to view or download the PDF.');
  }

  const course = enrollmentRes.rows[0];
  const fileName = `${course.slug || 'notes'}.pdf`;

  const signed = await getSignedPdfUrl({
    key: course.storage_key,
    userId,
    downloadFileName: fileName,
    expiresInSeconds: 300, // 5 minutes
  });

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

  return sendResponse(res, 200, {
    data: {
      pdfId: course.pdf_id,
      title: course.title,
      fileName,
      url: signed.url,
      expiresAt: signed.expiresAt,
      expiresInSeconds: signed.expiresInSeconds,
    },
    message: 'Secure 5-minute PDF access link generated.',
  });
});

/**
 * Local storage signed file delivery handler (active ONLY when STORAGE_MODE=LOCAL).
 * Validates HMAC-SHA256 signature & expiration before streaming private PDF.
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
    signature: String(sig || ''),
  });

  if (!isValid) {
    throw new ApiError(403, 'Invalid or expired download link. Please request a fresh link from My Courses.');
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

  const safeName = String(name || 'notes.pdf').replace(/[^a-zA-Z0-9._-]/g, '_');
  const disposition = req.query.dl === '1' ? 'attachment' : 'inline';

  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `${disposition}; filename="${safeName}"`);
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

module.exports = { getMyCourses, getSignedDownload, serveLocalSignedFile };
