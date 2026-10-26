'use strict';

const { AppError } = require('./errors');

/**
 * Rejects before multer writes the body to disk when the worker is starting,
 * the job queue is full, or too many uploads are already in flight. This bounds
 * temporary disk usage independently of the per-IP rate limit.
 */
function createUploadGate({ engine, config, state }) {
  return function uploadGate(req, res, next) {
    if (!engine.ready) {
      next(new AppError(503, 'ENGINE_NOT_READY', config.messages.warmingUp));
      return;
    }

    if (
      engine.pendingCount >= config.maxPendingRequests ||
      state.activeUploads >= config.maxConcurrentUploads
    ) {
      res.setHeader('Retry-After', '5');
      next(new AppError(503, 'ENGINE_BUSY', config.messages.busy));
      return;
    }

    state.activeUploads += 1;
    let released = false;
    const release = () => {
      if (released) return;
      released = true;
      state.activeUploads = Math.max(0, state.activeUploads - 1);
    };

    res.once('finish', release);
    res.once('close', release);
    next();
  };
}

module.exports = { createUploadGate };
