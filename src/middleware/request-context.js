'use strict';

const crypto = require('node:crypto');

const REQUEST_ID_PATTERN = /^[A-Za-z0-9._-]{8,128}$/;
const ASSET_PATTERN = /\.(?:css|js|mjs|jpg|jpeg|png|webp|ico|mp3|woff2?|map)$/i;

function isAssetRequest(req) {
  return (
    req.path === '/healthz' ||
    req.path === '/favicon.ico' ||
    req.path.startsWith('/uploads/') ||
    ASSET_PATTERN.test(req.path)
  );
}

/**
 * Gives every request a correlation id (honouring a sane client-provided one)
 * and writes one structured access-log line when the response finishes.
 */
function requestContext({ logger }) {
  return function requestContextMiddleware(req, res, next) {
    const incoming = req.get('x-request-id');
    req.id = incoming && REQUEST_ID_PATTERN.test(incoming) ? incoming : crypto.randomUUID();
    res.setHeader('X-Request-Id', req.id);
    req.log = typeof logger.child === 'function' ? logger.child({ requestId: req.id }) : logger;

    const startedAt = process.hrtime.bigint();
    res.once('finish', () => {
      if (isAssetRequest(req)) return;

      const durationMs = Number(process.hrtime.bigint() - startedAt) / 1e6;
      const status = res.statusCode;
      const level = status >= 500 ? 'error' : status >= 400 ? 'warn' : 'info';

      req.log[level]('request completed', {
        method: req.method,
        path: req.originalUrl,
        status,
        durationMs: Math.round(durationMs * 10) / 10,
      });
    });

    next();
  };
}

module.exports = { requestContext, isAssetRequest };
