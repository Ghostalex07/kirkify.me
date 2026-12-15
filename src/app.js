'use strict';

const express = require('express');

const { createErrorHandler, notFoundHandler } = require('./errors');
const { createLogger } = require('./logger');
const { createRateLimiter } = require('./middleware/rate-limit');
const { requestContext } = require('./middleware/request-context');
const { securityHeaders } = require('./middleware/security');
const { createUploadMiddleware } = require('./middleware/upload');
const { createHealthRouter } = require('./routes/health');
const { createUploadRouter } = require('./routes/upload');
const { createUploadGate } = require('./upload-gate');

function staticCacheHeaders(res, filePath) {
  res.setHeader('X-Content-Type-Options', 'nosniff');

  if (filePath.endsWith('.html') || /\.(?:js|mjs|css)$/.test(filePath)) {
    res.setHeader('Cache-Control', 'no-cache');
    return;
  }

  res.setHeader('Cache-Control', 'public, max-age=3600');
}

function createApp({ config, engine, logger }) {
  if (!config) throw new TypeError('createApp requires a config object');
  if (!engine) throw new TypeError('createApp requires an engine');

  const log = logger || createLogger({ level: config.logLevel });
  const state = { activeUploads: 0 };
  const app = express();

  app.disable('x-powered-by');
  app.set('query parser', 'simple');
  if (config.trustProxy !== false) app.set('trust proxy', config.trustProxy);

  app.use(requestContext({ logger: log }));
  app.use(securityHeaders);

  app.use('/healthz', createHealthRouter({ engine, state, version: config.version }));

  app.use(
    express.static(config.publicDir, {
      index: 'index.html',
      dotfiles: 'deny',
      setHeaders: staticCacheHeaders,
    })
  );

  // Only generated results are public. uploads/temp is never exposed.
  app.use(
    '/uploads/output',
    express.static(config.outputDir, {
      index: false,
      dotfiles: 'deny',
      fallthrough: false,
      setHeaders: (res) => {
        res.setHeader('X-Content-Type-Options', 'nosniff');
        res.setHeader('Cache-Control', 'private, max-age=3600, immutable');
      },
    })
  );

  const rateLimit = createRateLimiter({
    windowMs: config.rateLimitWindowMs,
    max: config.rateLimitMaxRequests,
    message: config.messages.rateLimited,
  });
  const gate = createUploadGate({ engine, config, state });
  const uploadSingle = createUploadMiddleware({ config });

  app.use('/api', (req, res, next) => {
    res.setHeader('Cache-Control', 'no-store');
    next();
  });

  app.use(
    '/api/upload',
    createUploadRouter({ config, engine, logger: log, uploadSingle, rateLimit, gate })
  );

  app.use('/api', notFoundHandler);

  app.use((req, res, next) => {
    if (req.accepts('html')) {
      res.status(404).sendFile('404.html', { root: config.publicDir }, (error) => {
        if (error) next(error);
      });
      return;
    }
    res.status(404).json({ success: false, error: 'Not found' });
  });

  app.use(createErrorHandler({ config, logger: log }));

  app.locals.state = state;
  app.locals.config = config;

  return app;
}

module.exports = { createApp, staticCacheHeaders };
