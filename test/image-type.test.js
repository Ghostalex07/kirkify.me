'use strict';

const assert = require('node:assert/strict');
const fsp = require('node:fs').promises;
const os = require('node:os');
const path = require('node:path');
const { test } = require('node:test');

const { detectImageType } = require('../src/lib/image-type');

function header(kind) {
  if (kind === 'jpeg') return Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0x10, 0x4a, 0x46, 0x49, 0x46, 0, 1]);
  if (kind === 'png') return Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);
  if (kind === 'webp') return Buffer.from('RIFF0000WEBP', 'ascii');
  return Buffer.from('not an image at all', 'ascii');
}

test('detects real image signatures and rejects everything else', async (t) => {
  const root = await fsp.mkdtemp(path.join(os.tmpdir(), 'kirkify-signature-'));
  t.after(() => fsp.rm(root, { recursive: true, force: true }));

  const cases = [
    ['jpeg', 'jpeg'],
    ['png', 'png'],
    ['webp', 'webp'],
    ['text', null],
  ];

  for (const [kind, expected] of cases) {
    const filePath = path.join(root, `${kind}.bin`);
    await fsp.writeFile(filePath, header(kind));
    assert.equal(await detectImageType(filePath), expected, kind);
  }

  const shortPath = path.join(root, 'short.bin');
  await fsp.writeFile(shortPath, Buffer.from([0xff, 0xd8]));
  assert.equal(await detectImageType(shortPath), null);
  assert.equal(await detectImageType(path.join(root, 'missing.bin')), null);
});
