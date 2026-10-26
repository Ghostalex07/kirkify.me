'use strict';

const assert = require('node:assert/strict');
const { setTimeout: delay } = require('node:timers/promises');
const { test } = require('node:test');

const { AppError } = require('../src/errors');
const { createRateLimiter } = require('../src/middleware/rate-limit');

function createContext(ip = '198.51.100.10') {
  const headers = new Map();
  const calls = [];

  return {
    req: { ip },
    res: {
      setHeader(name, value) {
        headers.set(name, value);
      },
      getHeader(name) {
        return headers.get(name);
      },
    },
    calls,
    next(error) {
      calls.push(error);
    },
  };
}

test('sets RateLimit headers and decrements the remaining count', () => {
  const limiter = createRateLimiter({ windowMs: 1_000, max: 3, message: 'slow down' });
  const { req, res, calls, next } = createContext();

  limiter(req, res, next);

  assert.equal(res.getHeader('RateLimit-Limit'), '3');
  assert.equal(res.getHeader('RateLimit-Remaining'), '2');
  assert.match(res.getHeader('RateLimit-Reset'), /^\d+$/);
  assert.deepEqual(calls, [undefined]);

  limiter(req, res, next);

  assert.equal(res.getHeader('RateLimit-Remaining'), '1');
  assert.deepEqual(calls, [undefined, undefined]);
});

test('rejects requests above the limit with retry metadata', () => {
  const limiter = createRateLimiter({
    windowMs: 60_000,
    max: 1,
    message: 'Too many uploads.',
  });
  const { req, res, calls, next } = createContext();

  limiter(req, res, next);
  limiter(req, res, next);

  const error = calls[1];
  assert.ok(error instanceof AppError);
  assert.equal(error.status, 429);
  assert.equal(error.code, 'RATE_LIMITED');
  assert.equal(error.message, 'Too many uploads.');
  assert.equal(res.getHeader('RateLimit-Remaining'), '0');
  assert.match(res.getHeader('Retry-After'), /^\d+$/);
});

test('resets the counter once the window expires', async () => {
  const limiter = createRateLimiter({ windowMs: 25, max: 1, message: 'slow down' });
  const { req, res, calls, next } = createContext();

  limiter(req, res, next);
  limiter(req, res, next);

  assert.equal(calls[0], undefined);
  assert.ok(calls[1] instanceof AppError);
  assert.equal(calls[1].status, 429);

  await delay(75);

  limiter(req, res, next);

  assert.equal(calls[2], undefined);
  assert.equal(res.getHeader('RateLimit-Limit'), '1');
  assert.equal(res.getHeader('RateLimit-Remaining'), '0');
});
