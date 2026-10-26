'use strict';

const path = require('node:path');

function safeOriginalName(file) {
  const original = file && file.originalname ? file.originalname : 'unknown';
  return path
    .basename(original)
    // Strip control characters so they cannot forge/mangle log lines.
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u001f\u007f]/g, '')
    .slice(0, 120);
}

module.exports = { safeOriginalName };
