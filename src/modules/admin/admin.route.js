const express = require('express');
const {
  getStats,
  listCourses,
  presignUpload,
  createCourse,
  updateCourse,
  archiveCourse,
} = require('./admin.controller');
const { authenticate, authorize } = require('../../middleware/auth.middleware');
const { validate } = require('../../middleware/validate.middleware');
const { uploadCourseFiles } = require('../../middleware/upload.middleware');
const {
  createCourseSchema,
  updateCourseSchema,
  courseIdParamSchema,
  presignUploadSchema,
} = require('./admin.validation');

const router = express.Router();

// Protect every admin route
router.use(authenticate, authorize('ADMIN'));

router.get('/stats', getStats);
router.get('/courses', listCourses);
router.post('/uploads/presign', validate(presignUploadSchema), presignUpload);
router.post('/courses', uploadCourseFiles, validate(createCourseSchema), createCourse);
router.patch('/courses/:id', uploadCourseFiles, validate(updateCourseSchema), updateCourse);
router.delete('/courses/:id', validate(courseIdParamSchema), archiveCourse);

module.exports = router;
