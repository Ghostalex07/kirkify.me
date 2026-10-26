'use strict';

const crypto = require('node:crypto');
const fsp = require('node:fs').promises;
const multer = require('multer');

const { AppError } = require('../errors');

const ALLOWED_MIME_TYPES = new Set([
  'image/jpeg',
  'image/jpg',
  'image/png',
  'image/webp',
]);

function createUploadMiddleware({ config }) {
  const storage = multer.diskStorage({
    destination: (req, file, cb) => {
      fsp.mkdir(config.tempDir, { recursive: true }).then(() => cb(null, config.tempDir), cb);
    },
    filename: (req, file, cb) => {
      // Never use the client filename on disk: this blocks path traversal and
      // any content-type confusion based on the original extension.
      cb(null, `${crypto.randomBytes(16).toString('hex')}.upload`);
    },
  });

  const fileFilter = (req, file, cb) => {
    if (ALLOWED_MIME_TYPES.has(file.mimetype)) {
      cb(null, true);
      return;
    }

    cb(new AppError(415, 'UNSUPPORTED_IMAGE', config.messages.unsupported));
  };

  const upload = multer({
    storage,
    limits: {
      fileSize: config.maxFileSizeBytes,
      files: 1,
      fields: 4,
      parts: 8,
      fieldSize: 1024,
    },
    fileFilter,
  });

  return upload.single('image');
}

module.exports = { createUploadMiddleware, ALLOWED_MIME_TYPES };
