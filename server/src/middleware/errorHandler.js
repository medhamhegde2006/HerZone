const { ZodError } = require('zod');
const { AppError } = require('../utils/errors');

function errorHandler(err, req, res, _next) {
  // Zod validation error
  if (err instanceof ZodError) {
    return res.status(400).json({
      success: false,
      code: 'VALIDATION_ERROR',
      message: 'Please review the highlighted input fields.',
      errors: err.issues.map((issue) => ({
        field: issue.path.join('.'),
        message: issue.message,
      })),
    });
  }

  // Known operational AppError
  if (err instanceof AppError) {
    const body = {
      success: false,
      code: err.code,
      message: err.message,
    };
    if (err.details) {
      body.details = err.details;
    }
    return res.status(err.statusCode).json(body);
  }

  // Firestore / gRPC error codes
  if (err && (err.code === 6 || err.code === 'already-exists')) {
    return res.status(409).json({
      success: false,
      code: 'ALREADY_EXISTS',
      message: 'A record with this identifier already exists.',
    });
  }
  if (err && (err.code === 5 || err.code === 'not-found')) {
    return res.status(404).json({
      success: false,
      code: 'NOT_FOUND',
      message: 'The requested document was not found.',
    });
  }
  if (err && (err.code === 9 || err.code === 'failed-precondition')) {
    return res.status(503).json({
      success: false,
      code: 'INDEX_OR_PRECONDITION_REQUIRED',
      message:
        process.env.NODE_ENV === 'development'
          ? err.message
          : 'A required Firestore index or precondition is missing.',
    });
  }

  // Unexpected internal error
  if (process.env.NODE_ENV !== 'test') {
    console.error('[HerZone Error]', err);
  }

  return res.status(500).json({
    success: false,
    code: 'INTERNAL_SERVER_ERROR',
    message:
      process.env.NODE_ENV === 'development'
        ? err.message || 'An unexpected server error occurred.'
        : 'An unexpected server error occurred. Please try again later.',
  });
}

function notFoundHandler(req, res) {
  res.status(404).json({
    success: false,
    code: 'ROUTE_NOT_FOUND',
    message: `Endpoint not found: ${req.method} ${req.originalUrl}`,
  });
}

module.exports = {
  errorHandler,
  notFoundHandler,
};
