'use strict';

const { AppError } = require('./errors');
const { clientKey } = require('./middleware/rate-limit');

/**
 * Rejects before multer writes the body to disk when the worker is starting,
 * the job queue is full, or too many uploads are already in flight. This bounds
 * temporary disk usage independently of the per-IP rate limit.
 */
function createUploadGate({ engine, config, state }) {
  const activeByIp = new Map();
  const maxPerIp = config.maxConcurrentUploadsPerIp ?? 2;

  return function uploadGate(req, res, next) {
    if (!engine.ready) {
      next(new AppError(503, 'ENGINE_NOT_READY', config.messages.warmingUp));
      return;
    }

    const ipKey = clientKey(req);
    const inFlightForIp = activeByIp.get(ipKey) || 0;

    if (
      inFlightForIp >= maxPerIp ||
      engine.pendingCount >= config.maxPendingRequests ||
      state.activeUploads >= config.maxConcurrentUploads
    ) {
      res.setHeader('Retry-After', '5');
      next(new AppError(503, 'ENGINE_BUSY', config.messages.busy));
      return;
    }

    state.activeUploads += 1;
    activeByIp.set(ipKey, inFlightForIp + 1);

    let released = false;
    const release = () => {
      if (released) return;
      released = true;
      state.activeUploads = Math.max(0, state.activeUploads - 1);
      const left = (activeByIp.get(ipKey) || 1) - 1;
      if (left <= 0) activeByIp.delete(ipKey);
      else activeByIp.set(ipKey, left);
    };

    res.once('finish', release);
    res.once('close', release);
    next();
  };
}

module.exports = { createUploadGate };
