'use strict';

const { AppError } = require('../errors');

function clientKey(req) {
  return req.ip || req.socket.remoteAddress || 'unknown';
}

/**
 * Fixed-window limiter kept in memory: cheap, dependency-free and good enough
 * for a single-container deployment. State is per app instance so tests are
 * isolated. Reset headers are seconds, matching the RateLimit-* convention.
 */
function createRateLimiter({ windowMs, max, message, maxBuckets = 10_000 }) {
  const buckets = new Map();

  let lastPruneAt = 0;

  const pruneExpired = (now) => {
    if (buckets.size <= maxBuckets && now - lastPruneAt < windowMs) return;
    lastPruneAt = now;
    for (const [bucketKey, value] of buckets) {
      if (value.resetAt <= now) buckets.delete(bucketKey);
    }
  };

  return function rateLimit(req, res, next) {
    const now = Date.now();
    const key = clientKey(req);
    let bucket = buckets.get(key);

    if (!bucket || bucket.resetAt <= now) {
      bucket = { count: 0, resetAt: now + windowMs };
      buckets.set(key, bucket);
    }

    bucket.count += 1;
    const resetSeconds = Math.max(1, Math.ceil((bucket.resetAt - now) / 1000));

    res.setHeader('RateLimit-Limit', String(max));
    res.setHeader('RateLimit-Remaining', String(Math.max(0, max - bucket.count)));
    res.setHeader('RateLimit-Reset', String(resetSeconds));

    pruneExpired(now);

    if (bucket.count > max) {
      res.setHeader('Retry-After', String(resetSeconds));
      next(new AppError(429, 'RATE_LIMITED', message));
      return;
    }

    next();
  };
}

module.exports = { createRateLimiter, clientKey };
