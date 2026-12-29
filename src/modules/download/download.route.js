const express = require('express');
const {
  getMyCourses,
  getSignedDownload,
  streamEnrolledPdf,
  serveLocalSignedFile,
} = require('./download.controller');
const { authenticate, authorize } = require('../../middleware/auth.middleware');
const { validate } = require('../../middleware/validate.middleware');
const { downloadLimiter } = require('../../middleware/rateLimit.middleware');
const { pdfIdParamSchema } = require('./download.validation');

const myCoursesRouter = express.Router();
myCoursesRouter.get('/', authenticate, authorize('STUDENT', 'ADMIN'), getMyCourses);

const downloadRouter = express.Router();
// Signed local delivery endpoint (view-only inline)
downloadRouter.get('/file', serveLocalSignedFile);
// Authenticated in-app view-only stream for custom PDF reader (no download attachment header)
downloadRouter.get(
  '/:pdfId/stream',
  authenticate,
  authorize('STUDENT', 'ADMIN'),
  downloadLimiter,
  validate(pdfIdParamSchema),
  streamEnrolledPdf
);
downloadRouter.get(
  '/:pdfId',
  authenticate,
  authorize('STUDENT', 'ADMIN'),
  downloadLimiter,
  validate(pdfIdParamSchema),
  getSignedDownload
);

module.exports = { myCoursesRouter, downloadRouter };
