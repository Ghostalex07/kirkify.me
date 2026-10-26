'use strict';

const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');
const pkg = require('../package.json');

const MEGABYTE = 1024 * 1024;

const DEFAULTS = Object.freeze({
  port: 3000,
  host: '0.0.0.0',
  maxFileSizeBytes: 10 * MEGABYTE,
  maxPendingRequests: 4,
  maxConcurrentUploads: 8,
  rateLimitWindowMs: 60_000,
  rateLimitMaxRequests: 10,
  requestTimeoutMs: 30_000,
  retentionMs: 60 * 60 * 1000,
  cleanupIntervalMs: 60 * 60 * 1000,
  shutdownTimeoutMs: 12_000,
  logLevel: 'info',
});

function readInteger(env, name, fallback, { min = 0, max = Number.MAX_SAFE_INTEGER } = {}) {
  const raw = env[name];

  if (raw === undefined || raw === '') return fallback;

  const value = Number(raw);
  if (!Number.isInteger(value) || value < min || value > max) {
    throw new Error(
      `${name} must be an integer between ${min} and ${max} (received "${raw}")`
    );
  }

  return value;
}

function readTrustProxy(env) {
  const raw = env.TRUST_PROXY;

  if (raw === undefined || raw.trim() === '') return false;

  const normalized = raw.trim().toLowerCase();
  if (normalized === 'true') return true;
  if (normalized === 'false') return false;
  if (/^\d+$/.test(normalized)) return Number(normalized);
  if (normalized.startsWith('-')) {
    throw new Error(`TRUST_PROXY must be "true", "false", a hop count or a subnet (received "${raw}")`);
  }

  return raw.trim();
}

function loadConfig(env = process.env, overrides = {}) {
  const root = overrides.root ? path.resolve(overrides.root) : ROOT;
  const publicDir = overrides.publicDir
    ? path.resolve(overrides.publicDir)
    : path.join(root, 'public');
  const uploadsDir = overrides.uploadsDir
    ? path.resolve(overrides.uploadsDir)
    : path.join(root, 'uploads');

  const nodeEnv = env.NODE_ENV || 'development';
  const isProduction = nodeEnv === 'production';

  const maxFileSizeBytes =
    overrides.maxFileSizeBytes ??
    readInteger(env, 'MAX_FILE_SIZE_BYTES', DEFAULTS.maxFileSizeBytes, { min: 1024 });
  const maxFileSizeMb = Math.max(1, Math.round(maxFileSizeBytes / MEGABYTE));

  const retentionMs = readInteger(env, 'UPLOAD_RETENTION_MS', DEFAULTS.retentionMs, {
    min: 1_000,
  });
  const cleanupIntervalMs = readInteger(env, 'CLEANUP_INTERVAL_MS', retentionMs, {
    min: 1_000,
  });

  return {
    version: pkg.version,
    root,
    publicDir,
    uploadsDir,
    tempDir: path.join(uploadsDir, 'temp'),
    outputDir: path.join(uploadsDir, 'output'),
    port: readInteger(env, 'PORT', DEFAULTS.port, { min: 0, max: 65_535 }),
    host: env.HOST || DEFAULTS.host,
    nodeEnv,
    isProduction,
    maxFileSizeBytes,
    maxPendingRequests: readInteger(env, 'MAX_PENDING_REQUESTS', DEFAULTS.maxPendingRequests, {
      min: 1,
      max: 1_000,
    }),
    maxConcurrentUploads: readInteger(
      env,
      'MAX_CONCURRENT_UPLOADS',
      DEFAULTS.maxConcurrentUploads,
      { min: 1, max: 1_000 }
    ),
    rateLimitWindowMs: readInteger(env, 'RATE_LIMIT_WINDOW_MS', DEFAULTS.rateLimitWindowMs, {
      min: 1_000,
    }),
    rateLimitMaxRequests: readInteger(
      env,
      'RATE_LIMIT_MAX_REQUESTS',
      DEFAULTS.rateLimitMaxRequests,
      { min: 1, max: 100_000 }
    ),
    requestTimeoutMs: readInteger(env, 'REQUEST_TIMEOUT_MS', DEFAULTS.requestTimeoutMs, {
      min: 1_000,
      max: 300_000,
    }),
    retentionMs,
    cleanupIntervalMs,
    shutdownTimeoutMs: readInteger(
      env,
      'SHUTDOWN_TIMEOUT_MS',
      DEFAULTS.shutdownTimeoutMs,
      { min: 1_000, max: 120_000 }
    ),
    trustProxy: readTrustProxy(env),
    logLevel: env.LOG_LEVEL || (isProduction ? 'info' : 'debug'),
    messages: {
      generic: env.GENERIC_ERROR_MESSAGE || 'Kirkification failed. Please try again.',
      noFaces:
        env.NO_FACES_DETECTED_ERROR_MESSAGE ||
        'No faces detected in the image. Try a different photo.',
      unsupported: 'Unsupported image format. Use a JPEG, PNG, or WebP file.',
      imageTooLarge: 'Image dimensions are too large. Please use a smaller photo.',
      timeout: 'Kirkification timed out. Please try again.',
      engineRestarting: 'The kirkifier is restarting. Try again in a few seconds.',
      warmingUp: 'The kirkifier is still warming up. Try again in a few seconds.',
      busy: 'The kirkifier is busy. Try again shortly.',
      rateLimited: 'Too many uploads. Please wait a minute.',
      noFile: 'No file uploaded',
      fileTooLarge:
        env.FILE_TOO_LARGE_MESSAGE || `Image is too large (${maxFileSizeMb} MB maximum).`,
    },
    python: {
      command: env.PYTHON_BIN || 'python3',
      args: [path.join(root, 'kirkifier.py')],
      cwd: root,
      env: { ...env, PYTHONUNBUFFERED: '1' },
    },
  };
}

module.exports = { loadConfig, DEFAULTS, ROOT };
