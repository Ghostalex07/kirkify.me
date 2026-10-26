'use strict';

const assert = require('node:assert/strict');
const path = require('node:path');
const { test } = require('node:test');

const { staticCacheHeaders } = require('../src/app');

const PUBLIC_DIR = path.join(__dirname, '..', 'public');

function headerFor(fileName) {
  const headers = new Map();
  const res = {
    setHeader(name, value) {
      headers.set(name, value);
    },
    getHeader(name) {
      return headers.get(name);
    },
  };

  staticCacheHeaders(res, path.join(PUBLIC_DIR, fileName));

  return res;
}

test('marks HTML, JavaScript and CSS as no-cache', () => {
  for (const file of ['index.html', 'privacy.html', 'script.js', 'style.css']) {
    const res = headerFor(file);

    assert.equal(res.getHeader('Cache-Control'), 'no-cache', file);
    assert.equal(res.getHeader('X-Content-Type-Options'), 'nosniff', file);
  }
});

test('lets images and audio be cached publicly for an hour', () => {
  for (const file of [
    'bg-kirk.jpg',
    'bg.mp3',
    'audio/charlie-kirk-phonk.mp3',
    'audio/charlie-kirk-persona-3.mp3',
    'audio/we-are-charlie-kirk.mp3',
  ]) {
    const res = headerFor(file);

    assert.equal(res.getHeader('Cache-Control'), 'public, max-age=3600', file);
    assert.equal(res.getHeader('X-Content-Type-Options'), 'nosniff', file);
  }
});
