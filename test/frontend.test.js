'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');

const PUBLIC_DIR = path.join(__dirname, '..', 'public');

function read(fileName) {
  return fs.readFileSync(path.join(PUBLIC_DIR, fileName), 'utf8');
}

function assertNoInlineCode(html, fileName) {
  assert.doesNotMatch(html, /\sstyle=/i, `${fileName} must not use inline styles`);
  assert.doesNotMatch(html, /\son[a-z]+\s*=/i, `${fileName} must not use inline event handlers`);
  assert.doesNotMatch(html, /<script(?![^>]*\bsrc=)[^>]*>/i, `${fileName} must not use inline scripts`);
}

function assertImagesHaveAlt(html, fileName) {
  const images = html.match(/<img\b[^>]*>/gi) || [];
  for (const image of images) {
    assert.match(image, /\balt=/, `${fileName} has an image without alt text: ${image}`);
  }
}

test('home page keeps the hooks required by the frontend controller', () => {
  const html = read('index.html');
  const requiredIds = [
    'main',
    'workspace',
    'uploadPanel',
    'resultSection',
    'resultTitle',
    'resultFrame',
    'resultImage',
    'originalImage',
    'compareSlider',
    'compareCaption',
    'compareHint',
    'downloadBtn',
    'newImageBtn',
    'dropZone',
    'effectSelect',
    'fileInput',
    'preview',
    'previewImage',
    'fileName',
    'fileMeta',
    'removeBtn',
    'uploadBtn',
    'btnText',
    'btnSpinner',
    'errorMsg',
    'statusMsg',
    'soundToggle',
    'trackSelect',
    'bgAudio',
  ];

  for (const id of requiredIds) {
    assert.match(html, new RegExp(`\\bid="${id}"`), `index.html is missing #${id}`);
  }

  assert.match(html, /<audio\b[^>]*\bpreload="none"/i);
  assert.match(html, /href="\/privacy\.html"/);
  assert.match(html, /<noscript>/i);
});

test('catalog and casting deck expose the same effects', () => {
  const html = read('index.html');
  const select = html.match(
    /<select\b[^>]*\bid="effectSelect"[^>]*>([\s\S]*?)<\/select>/i
  );
  assert.ok(select, 'index.html is missing the effect selector');

  const options = [...select[1].matchAll(/<option\b[^>]*\bvalue="([^"]+)"/gi)].map(
    (match) => match[1]
  );
  const cards = [...html.matchAll(/data-effect="([^"]+)"/g)].map((match) => match[1]);

  assert.ok(options.length >= 8, 'expected the full effect catalog');
  assert.deepEqual(new Set(cards), new Set(options), 'casting deck and select must match');

  for (const effect of options) {
    const thumb = path.join(PUBLIC_DIR, 'effects', `${effect}.jpg`);
    assert.equal(fs.existsSync(thumb), true, `missing effect thumbnail: ${effect}`);
  }

  assert.match(html, /class="effect-card is-active"[^>]*data-effect="kirk"/);
});

test('offers selectable background songs and ships every audio file', () => {
  const html = read('index.html');
  const select = html.match(
    /<select\b[^>]*\bid="trackSelect"[^>]*>([\s\S]*?)<\/select>/i
  );

  assert.ok(select, 'index.html is missing the track selector');
  assert.match(html, /<audio\b[^>]*\bsrc="\/bg\.mp3"/i);

  const sources = [...select[1].matchAll(/<option\b[^>]*\bvalue="([^"]+)"/gi)].map(
    (match) => match[1]
  );

  assert.ok(sources.length >= 3, 'expected at least three song choices');

  for (const source of sources) {
    assert.match(source, /^\/[A-Za-z0-9/._-]+\.mp3$/, `unexpected audio path: ${source}`);
    const filePath = path.join(PUBLIC_DIR, source.replace(/^\//, ''));
    assert.equal(fs.existsSync(filePath), true, `missing audio file: ${source}`);
  }
});

test('credits the original Kirkify.me project', () => {
  const html = read('index.html');

  assert.match(html, /Dylan Oonk/);
  assert.match(html, /https:\/\/github\.com\/dylanoonk\/kirkify\.me/);
});

test('static pages are compatible with the strict CSP', () => {
  for (const fileName of ['index.html', 'privacy.html']) {
    const html = read(fileName);
    assertNoInlineCode(html, fileName);
    assertImagesHaveAlt(html, fileName);
  }
});

test('privacy page explains retention without promising more than the server does', () => {
  const html = read('privacy.html');

  assert.match(html, /temporary directory/i);
  assert.match(html, /deleted after processing/i);
  assert.match(html, /generated result is kept temporarily/i);
  assert.match(html, /rate-limit uploads/i);
  assert.match(html, /no advertising cookies/i);
});

test('stylesheet keeps mobile, reduced-motion and focus support', () => {
  const css = read('style.css');

  assert.match(css, /@media \(max-width: 520px\)/);
  assert.match(css, /@media \(prefers-reduced-motion: reduce\)/);
  assert.match(css, /@media \(forced-colors: active\)/);
  assert.match(css, /:focus-visible/);
});
