const express = require('express');
const { listPdfs, getPdfBySlug, streamPreviewPdf } = require('./pdf.controller');
const { validate } = require('../../middleware/validate.middleware');
const { optionalAuthenticate } = require('../../middleware/auth.middleware');
const { listQuerySchema, slugParamSchema } = require('./pdf.validation');

const router = express.Router();

router.get('/', validate(listQuerySchema), listPdfs);
router.get('/:slug/preview', validate(slugParamSchema), streamPreviewPdf);
router.get('/:slug', optionalAuthenticate, validate(slugParamSchema), getPdfBySlug);

module.exports = router;
