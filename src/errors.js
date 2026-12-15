'use strict';

const http = require('node:http');
const multer = require('multer');

class AppError extends Error {
  constructor(status, code, message, { expose = true, cause } = {}) {
    super(message, cause ? { cause } : undefined);
    this.name = 'AppError';
    this.status = status;
    this.code = code;
    this.expose = expose;
  }
}

function mapEngineError(error, config) {
  switch (error && error.code) {
    case 'NO_FACES_DETECTED':
      return new AppError(422, error.code, config.messages.noFaces);
    case 'INVALID_IMAGE':
      return new AppError(415, error.code, config.messages.unsupported);
    case 'IMAGE_TOO_LARGE':
      return new AppError(413, error.code, config.messages.imageTooLarge);
    case 'ENGINE_TIMEOUT':
      return new AppError(504, error.code, config.messages.timeout);
    case 'ENGINE_NOT_READY':
    case 'ENGINE_EXITED':
    case 'ENGINE_STOPPED':
    case 'ENGINE_STDIN_ERROR':
    case 'ENGINE_STDIO_ERROR':
    case 'ENGINE_WRITE_FAILED':
    case 'ENGINE_SPAWN_ERROR':
    case 'ENGINE_STUCK':
      return new AppError(503, error.code, config.messages.engineRestarting);
    case 'INVALID_EFFECT':
      return new AppError(400, error.code, config.messages.invalidEffect);
    case 'PROCESSING_FAILED':
      return new AppError(500, error.code, config.messages.generic);
    default:
      return null;
  }
}

function mapMulterError(error, config) {
  if (error.code === 'LIMIT_FILE_SIZE') {
    return new AppError(413, error.code, config.messages.fileTooLarge);
  }

  return new AppError(
    400,
    error.code,
    'Upload rejected. Send one image file in the "image" field.'
  );
}

function createErrorHandler({ config, logger }) {
  // Express identifies error handlers by their four-argument signature.
  return function errorHandler(error, req, res, next) {
    if (res.headersSent) {
      next(error);
      return;
    }

    const log = req.log || logger;
    let appError = null;

    if (error instanceof AppError) {
      appError = error;
    } else if (error instanceof multer.MulterError) {
      appError = mapMulterError(error, config);
    } else {
      appError = mapEngineError(error, config);
    }

    if (!appError && error && Number.isInteger(error.statusCode) && error.statusCode < 500) {
      const status = error.statusCode;
      appError = new AppError(
        status,
        status === 404 ? 'NOT_FOUND' : error.code || 'BAD_REQUEST',
        http.STATUS_CODES[status] || 'Request failed'
      );
    }

    if (!appError) {
      log.error('unhandled request error', {
        method: req.method,
        path: req.originalUrl,
        error: error instanceof Error ? error.message : String(error),
      });
      appError = new AppError(500, 'INTERNAL_ERROR', config.messages.generic, {
        expose: true,
      });
    } else if (appError.status >= 500) {
      log.error('request failed', {
        method: req.method,
        path: req.originalUrl,
        status: appError.status,
        code: appError.code,
        error: error instanceof Error ? error.message : String(error),
      });
    } else {
      log.debug('request rejected', {
        method: req.method,
        path: req.originalUrl,
        status: appError.status,
        code: appError.code,
      });
    }

    const requestPath = req.path || req.originalUrl || '';
    const wantsHtml = typeof req.accepts === 'function' && req.accepts('html');
    if (
      appError.status >= 500 &&
      !requestPath.startsWith('/api') &&
      !requestPath.startsWith('/uploads/') &&
      wantsHtml
    ) {
      res.status(appError.status).sendFile('500.html', { root: config.publicDir }, (error) => {
        if (error) next(error);
      });
      return;
    }

    res.status(appError.status).json({
      success: false,
      error: appError.expose ? appError.message : config.messages.generic,
    });
  };
}

function notFoundHandler(req, res) {
  res.status(404).json({ success: false, error: 'Not found' });
}

module.exports = { AppError, createErrorHandler, notFoundHandler, mapEngineError };
