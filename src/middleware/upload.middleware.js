const multer = require('multer');
const { ApiError } = require('../utils/apiError');

const ALLOWED_IMAGE_TYPES = new Set(['image/jpeg', 'image/jpg', 'image/png', 'image/webp']);
const ALLOWED_PDF_TYPES = new Set(['application/pdf']);

const storage = multer.memoryStorage();

const fileFilter = (_req, file, cb) => {
  if (file.fieldname === 'thumbnail') {
    if (!ALLOWED_IMAGE_TYPES.has(file.mimetype)) {
      return cb(new ApiError(400, 'Thumbnail must be a JPEG, PNG, or WebP image.'));
    }
    return cb(null, true);
  }

  if (file.fieldname === 'pdf' || file.fieldname === 'preview' || file.fieldname === 'solution_pdf') {
    if (!ALLOWED_PDF_TYPES.has(file.mimetype)) {
      return cb(
        new ApiError(
          400,
          `${
            file.fieldname === 'preview'
              ? 'Preview'
              : file.fieldname === 'solution_pdf'
              ? 'Solutions'
              : 'Course'
          } file must be a valid PDF.`
        )
      );
    }
    return cb(null, true);
  }

  return cb(new ApiError(400, `Unexpected upload field: ${file.fieldname}`));
};

const uploadCourseFiles = multer({
  storage,
  fileFilter,
  limits: {
    fileSize: 100 * 1024 * 1024, // 100MB max per file (individual checks in controller)
    files: 4,
  },
}).fields([
  { name: 'thumbnail', maxCount: 1 },
  { name: 'preview', maxCount: 1 },
  { name: 'pdf', maxCount: 1 },
  { name: 'solution_pdf', maxCount: 1 },
]);

module.exports = { uploadCourseFiles };
