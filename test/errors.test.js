'use strict';

const assert = require('node:assert/strict');
const path = require('node:path');
const { test } = require('node:test');

const { loadConfig } = require('../src/config');
const { createErrorHandler } = require('../src/errors');
const { createLogger } = require('../src/logger');

const silentLogger = createLogger({ level: 'silent' });
const config = loadConfig(
  { NODE_ENV: 'test' },
  { root: path.join('/tmp', 'kirkify-errors-test') }
);
const handler = createErrorHandler({ config, logger: silentLogger });

function createRequest() {
  return { method: 'POST', originalUrl: '/api/upload' };
}

function createResponse() {
  return {
    headersSent: false,
    statusCode: null,
    body: null,
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(payload) {
      this.body = payload;
      return this;
    },
  };
}

function engineError(code) {
  const error = new Error(`worker failed with ${code}`);
  error.code = code;
  return error;
}

function dispatch(error) {
  const res = createResponse();
  const forwarded = [];
  handler(error, createRequest(), res, (value) => forwarded.push(value));

  return { res, forwarded };
}

test('maps IMAGE_TOO_LARGE to 413 with the image size message', () => {
  const { res, forwarded } = dispatch(engineError('IMAGE_TOO_LARGE'));

  assert.deepEqual(forwarded, []);
  assert.equal(res.statusCode, 413);
  assert.deepEqual(res.body, { success: false, error: config.messages.imageTooLarge });
});

test('maps ENGINE_TIMEOUT to 504 with the timeout message', () => {
  const { res, forwarded } = dispatch(engineError('ENGINE_TIMEOUT'));

  assert.deepEqual(forwarded, []);
  assert.equal(res.statusCode, 504);
  assert.deepEqual(res.body, { success: false, error: config.messages.timeout });
});

test('hides internal error details behind a generic 500 message', () => {
  const error = new Error('postgres://app:secret@db.internal:5432 failed');
  const { res, forwarded } = dispatch(error);

  assert.deepEqual(forwarded, []);
  assert.equal(res.statusCode, 500);
  assert.deepEqual(res.body, { success: false, error: config.messages.generic });
  assert.equal(res.body.error.includes('secret'), false);
});

test('forwards the error when the response has already started', () => {
  const error = new Error('late failure');
  const res = createResponse();
  res.headersSent = true;
  const forwarded = [];

  handler(error, createRequest(), res, (value) => forwarded.push(value));

  assert.deepEqual(forwarded, [error]);
  assert.equal(res.statusCode, null);
  assert.equal(res.body, null);
});
