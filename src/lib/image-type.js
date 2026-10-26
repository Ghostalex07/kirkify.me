'use strict';

const fsp = require('node:fs').promises;

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

/**
 * Multer only sees the client-declared MIME type. Read the first bytes from
 * disk and return the real image type, or null when the content is not a
 * supported image.
 *
 * @returns {Promise<'jpeg' | 'png' | 'webp' | null>}
 */
async function detectImageType(filePath) {
  let handle;

  try {
    handle = await fsp.open(filePath, 'r');
    const header = Buffer.alloc(12);
    const { bytesRead } = await handle.read(header, 0, header.length, 0);
    if (bytesRead < 12) return null;

    const isJpeg = header[0] === 0xff && header[1] === 0xd8 && header[2] === 0xff;
    const isPng = header.subarray(0, 8).equals(PNG_SIGNATURE);
    const isWebp =
      header.toString('ascii', 0, 4) === 'RIFF' &&
      header.toString('ascii', 8, 12) === 'WEBP';

    if (isJpeg) return 'jpeg';
    if (isPng) return 'png';
    if (isWebp) return 'webp';
    return null;
  } catch {
    return null;
  } finally {
    if (handle) await handle.close().catch(() => {});
  }
}

module.exports = { detectImageType };
