const express = require('express');
const { createOrder, getOrderById, verifyPayment } = require('./order.controller');
const { authenticate, authorize } = require('../../middleware/auth.middleware');
const { validate } = require('../../middleware/validate.middleware');
const {
  createOrderSchema,
  orderIdParamSchema,
  verifySchema,
} = require('./order.validation');

const router = express.Router();

router.use(authenticate, authorize('STUDENT', 'ADMIN'));

router.post('/', validate(createOrderSchema), createOrder);
router.post('/verify', validate(verifySchema), verifyPayment);
router.get('/:orderId', validate(orderIdParamSchema), getOrderById);

module.exports = router;
