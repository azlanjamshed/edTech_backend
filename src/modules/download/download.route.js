const express = require('express');
const { getMyCourses, getSignedDownload, serveLocalSignedFile } = require('./download.controller');
const { authenticate, authorize } = require('../../middleware/auth.middleware');
const { validate } = require('../../middleware/validate.middleware');
const { downloadLimiter } = require('../../middleware/rateLimit.middleware');
const { pdfIdParamSchema } = require('./download.validation');

const myCoursesRouter = express.Router();
myCoursesRouter.get('/', authenticate, authorize('STUDENT', 'ADMIN'), getMyCourses);

const downloadRouter = express.Router();
// Signed local delivery endpoint (HMAC-verified, 5-min expiry, no JWT needed so browser opens directly in new tab)
downloadRouter.get('/file', serveLocalSignedFile);
downloadRouter.get(
  '/:pdfId',
  authenticate,
  authorize('STUDENT', 'ADMIN'),
  downloadLimiter,
  validate(pdfIdParamSchema),
  getSignedDownload
);

module.exports = { myCoursesRouter, downloadRouter };
