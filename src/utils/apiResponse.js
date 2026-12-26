const sendResponse = (res, statusCode, { success = true, data = null, message = 'OK' } = {}) => {
  return res.status(statusCode).json({
    success,
    data,
    message,
  });
};

const asyncHandler = (fn) => (req, res, next) => {
  Promise.resolve(fn(req, res, next)).catch(next);
};

module.exports = { sendResponse, asyncHandler };
