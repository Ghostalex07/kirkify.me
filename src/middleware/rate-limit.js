'use strict';

const net = require('node:net');

const { AppError } = require('../errors');

function normalizeAddress(value) {
  const ip = String(value || '').split('%')[0];
  if (!ip) return 'unknown';

  // Express reports IPv4-mapped IPv6 addresses (::ffff:127.0.0.1) on dual-stack
  // sockets. Treat them as the IPv4 address so one client cannot dodge limits.
  if (ip.startsWith('::ffff:') && net.isIPv4(ip.slice(7))) {
    return ip.slice(7);
  }

  if (!net.isIPv6(ip)) return ip;

  // Bucket an IPv6 client by its /64, the smallest prefix a single host is
  // normally assigned. Without this, rotating addresses inside a /64 bypasses
  // the per-IP limit.
  const [head, tail] = ip.split('::');
  const headParts = head ? head.split(':') : [];
  const tailParts = tail ? tail.split(':') : [];
  const missing = Math.max(0, 8 - headParts.length - tailParts.length);
  const expanded = [...headParts, ...Array(missing).fill('0'), ...tailParts];
  const prefix = expanded.slice(0, 4).map((part) => part || '0').join(':');
  return `${prefix}::/64`;
}

function clientKey(req) {
  return normalizeAddress(req.ip || (req.socket && req.socket.remoteAddress));
}

/**
 * Fixed-window limiter kept in memory: cheap, dependency-free and good enough
 * for a single-container deployment. State is per app instance so tests are
 * isolated. Reset headers are seconds, matching the RateLimit-* convention.
 */
function createRateLimiter({ windowMs, max, message, maxBuckets = 10_000 }) {
  const buckets = new Map();

  return function rateLimit(req, res, next) {
    const now = Date.now();
    const key = clientKey(req);
    let bucket = buckets.get(key);

    if (!bucket || bucket.resetAt <= now) {
      // Hard-cap the map. Evicting the oldest bucket is O(1); an unexpired
      // bucket can be evicted under pressure, which is preferable to unbounded
      // memory growth.
      if (buckets.size >= maxBuckets) {
        const oldestKey = buckets.keys().next().value;
        if (oldestKey !== undefined) buckets.delete(oldestKey);
      }
      bucket = { count: 0, resetAt: now + windowMs };
      buckets.set(key, bucket);
    }

    bucket.count += 1;
    const resetSeconds = Math.max(1, Math.ceil((bucket.resetAt - now) / 1000));

    res.setHeader('RateLimit-Limit', String(max));
    res.setHeader('RateLimit-Remaining', String(Math.max(0, max - bucket.count)));
    res.setHeader('RateLimit-Reset', String(resetSeconds));

    if (bucket.count > max) {
      res.setHeader('Retry-After', String(resetSeconds));
      next(new AppError(429, 'RATE_LIMITED', message));
      return;
    }

    next();
  };
}

module.exports = { createRateLimiter, clientKey, normalizeAddress };
