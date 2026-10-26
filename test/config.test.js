'use strict';

const assert = require('node:assert/strict');
const path = require('node:path');
const { test } = require('node:test');

const { loadConfig } = require('../src/config');

const ROOT = path.join('/tmp', 'kirkify-config-test');

function load(env = {}) {
  return loadConfig(env, { root: ROOT, publicDir: path.join(ROOT, 'public') });
}

test('uses safe defaults', () => {
  const config = load();

  assert.equal(config.port, 3000);
  assert.equal(config.host, '0.0.0.0');
  assert.equal(config.maxFileSizeBytes, 10 * 1024 * 1024);
  assert.equal(config.maxPendingRequests, 4);
  assert.equal(config.maxConcurrentUploads, 8);
  assert.equal(config.requestTimeoutMs, 30_000);
  assert.equal(config.cleanupIntervalMs, config.retentionMs);
  assert.equal(config.trustProxy, false);
  assert.equal(config.logLevel, 'debug');
  assert.equal(config.tempDir, path.join(ROOT, 'uploads', 'temp'));
  assert.equal(config.outputDir, path.join(ROOT, 'uploads', 'output'));
});

test('parses and validates numeric environment values', () => {
  const config = load({
    PORT: '8080',
    MAX_FILE_SIZE_BYTES: '1048576',
    MAX_PENDING_REQUESTS: '2',
    MAX_CONCURRENT_UPLOADS: '3',
    RATE_LIMIT_MAX_REQUESTS: '7',
    REQUEST_TIMEOUT_MS: '15000',
    UPLOAD_RETENTION_MS: '7200000',
    CLEANUP_INTERVAL_MS: '60000',
    SHUTDOWN_TIMEOUT_MS: '5000',
    NODE_ENV: 'production',
  });

  assert.equal(config.port, 8080);
  assert.equal(config.maxFileSizeBytes, 1024 * 1024);
  assert.equal(config.maxPendingRequests, 2);
  assert.equal(config.maxConcurrentUploads, 3);
  assert.equal(config.rateLimitMaxRequests, 7);
  assert.equal(config.requestTimeoutMs, 15_000);
  assert.equal(config.retentionMs, 7_200_000);
  assert.equal(config.cleanupIntervalMs, 60_000);
  assert.equal(config.shutdownTimeoutMs, 5_000);
  assert.equal(config.logLevel, 'info');
  assert.match(config.messages.fileTooLarge, /1 MB/);
});

test('rejects invalid numeric values instead of silently disabling limits', () => {
  assert.throws(() => load({ PORT: 'not-a-port' }), /PORT must be an integer/);
  assert.throws(() => load({ PORT: '70000' }), /PORT must be an integer/);
  assert.throws(() => load({ MAX_PENDING_REQUESTS: '0' }), /MAX_PENDING_REQUESTS/);
  assert.throws(() => load({ RATE_LIMIT_MAX_REQUESTS: '-1' }), /RATE_LIMIT_MAX_REQUESTS/);
});

test('rejects a max file size below the 1 KiB floor', () => {
  assert.throws(() => load({ MAX_FILE_SIZE_BYTES: '512' }), /MAX_FILE_SIZE_BYTES/);
  assert.throws(() => load({ MAX_FILE_SIZE_BYTES: '1.5' }), /MAX_FILE_SIZE_BYTES/);
});

test('parses trust proxy values without accepting negatives', () => {
  assert.equal(load({ TRUST_PROXY: 'true' }).trustProxy, true);
  assert.equal(load({ TRUST_PROXY: 'false' }).trustProxy, false);
  assert.equal(load({ TRUST_PROXY: '2' }).trustProxy, 2);
  assert.equal(load({ TRUST_PROXY: 'loopback' }).trustProxy, 'loopback');
  assert.throws(() => load({ TRUST_PROXY: '-1' }), /TRUST_PROXY/);
});
