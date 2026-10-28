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
  maxConcurrentUploadsPerIp: 2,
  rateLimitWindowMs: 60_000,
  rateLimitMaxRequests: 10,
  requestTimeoutMs: 30_000,
  timeoutOutputGraceMs: 60_000,
  retentionMs: 60 * 60 * 1000,
  cleanupIntervalMs: 10 * 60 * 1000,
  shutdownTimeoutMs: 12_000,
  maxImagePixels: 30_000_000,
  maxOutputSide: 3000,
  maxFaces: 10,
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

  const requestTimeoutMs = readInteger(env, 'REQUEST_TIMEOUT_MS', DEFAULTS.requestTimeoutMs, {
    min: 1_000,
    max: 300_000,
  });
  const retentionMs = readInteger(env, 'UPLOAD_RETENTION_MS', DEFAULTS.retentionMs, {
    min: Math.max(60_000, requestTimeoutMs * 2),
  });
  const cleanupIntervalMs = readInteger(
    env,
    'CLEANUP_INTERVAL_MS',
    Math.min(DEFAULTS.cleanupIntervalMs, retentionMs),
    { min: 1_000, max: retentionMs }
  );
  const maxImagePixels = readInteger(
    env,
    'MAX_IMAGE_PIXELS',
    DEFAULTS.maxImagePixels,
    { min: 1_000_000, max: 100_000_000 }
  );
  const maxOutputSide = readInteger(
    env,
    'MAX_OUTPUT_SIDE',
    DEFAULTS.maxOutputSide,
    { min: 256, max: 10_000 }
  );
  const maxFaces = readInteger(env, 'MAX_FACES', DEFAULTS.maxFaces, {
    min: 1,
    max: 50,
  });
  const insightfaceCtxId = readInteger(
    env,
    'INSIGHTFACE_CTX_ID',
    -1,
    { min: -1, max: 16 }
  );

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
    maxConcurrentUploadsPerIp: readInteger(
      env,
      'MAX_CONCURRENT_UPLOADS_PER_IP',
      DEFAULTS.maxConcurrentUploadsPerIp,
      { min: 1, max: 100 }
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
    requestTimeoutMs,
    timeoutOutputGraceMs: readInteger(
      env,
      'TIMEOUT_OUTPUT_GRACE_MS',
      DEFAULTS.timeoutOutputGraceMs,
      { min: 0, max: 600_000 }
    ),
    retentionMs,
    cleanupIntervalMs,
    maxImagePixels,
    maxOutputSide,
    maxFaces,
    shutdownTimeoutMs: readInteger(
      env,
      'SHUTDOWN_TIMEOUT_MS',
      DEFAULTS.shutdownTimeoutMs,
      { min: 1_000, max: 120_000 }
    ),
    trustProxy: readTrustProxy(env),
    logLevel: env.LOG_LEVEL || (isProduction ? 'info' : 'debug'),
    messages: {
      generic: env.GENERIC_ERROR_MESSAGE || 'Swap failed. Please try again.',
      noFaces:
        env.NO_FACES_DETECTED_ERROR_MESSAGE ||
        'No faces detected in the image. Try a different photo.',
      unsupported: 'Unsupported image format. Use a JPEG, PNG, or WebP file.',
      imageTooLarge: 'Image dimensions are too large. Please use a smaller photo.',
      timeout: 'Swap timed out. Please try again.',
      engineRestarting: 'The kirkifier is restarting. Try again in a few seconds.',
      warmingUp: 'The kirkifier is still warming up. Try again in a few seconds.',
      busy: 'The kirkifier is busy. Try again shortly.',
      rateLimited: 'Too many uploads. Please wait a minute.',
      noFile: 'No file uploaded',
      invalidEffect: 'Choose a valid effect: Kirk or MrBeast.',
      fileTooLarge:
        env.FILE_TOO_LARGE_MESSAGE || `Image is too large (${maxFileSizeMb} MB maximum).`,
    },
    python: {
      command: env.PYTHON_BIN || 'python3',
      args: [path.join(root, 'kirkifier.py')],
      cwd: root,
      env: Object.fromEntries(
        Object.entries({
          PATH: env.PATH || process.env.PATH || '',
          HOME: env.HOME || process.env.HOME || '',
          LANG: env.LANG || '',
          LC_ALL: env.LC_ALL || '',
          TZ: env.TZ || '',
          MPLCONFIGDIR: env.MPLCONFIGDIR || '',
          PYTHONUNBUFFERED: '1',
          PYTHONDONTWRITEBYTECODE: '1',
          INSIGHTFACE_HOME: env.INSIGHTFACE_HOME,
          INSWAPPER_MODEL: env.INSWAPPER_MODEL,
          INSIGHTFACE_CTX_ID: String(insightfaceCtxId),
          MAX_IMAGE_PIXELS: String(maxImagePixels),
          MAX_OUTPUT_SIDE: String(maxOutputSide),
          MAX_FACES: String(maxFaces),
        }).filter(([, value]) => value !== undefined && value !== '')
      ),
    },
  };
}

module.exports = { loadConfig, DEFAULTS, ROOT };
