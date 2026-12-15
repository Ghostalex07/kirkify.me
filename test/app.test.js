'use strict';

const assert = require('node:assert/strict');
const { once } = require('node:events');
const fsp = require('node:fs').promises;
const os = require('node:os');
const path = require('node:path');
const { test } = require('node:test');

const { createApp } = require('../src/app');
const { loadConfig } = require('../src/config');
const { createLogger } = require('../src/logger');

const PUBLIC_DIR = path.join(__dirname, '..', 'public');
const silentLogger = createLogger({ level: 'silent' });
const JPEG = makeImage('jpeg');

function makeImage(kind = 'jpeg', size = 64) {
  const bytes = Buffer.alloc(size, 0);

  if (kind === 'png') {
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(bytes);
  } else if (kind === 'webp') {
    bytes.write('RIFF', 0, 'ascii');
    bytes.write('WEBP', 8, 'ascii');
  } else {
    bytes[0] = 0xff;
    bytes[1] = 0xd8;
    bytes[2] = 0xff;
    bytes[3] = 0xe0;
  }

  return bytes;
}

class FakeEngine {
  constructor({ ready = true, errorCode = null, pendingCount = 0 } = {}) {
    this.ready = ready;
    this.errorCode = errorCode;
    this.pendingCount = pendingCount;
    this.requests = [];
  }

  async request(payload) {
    this.requests.push(payload);

    if (this.errorCode) {
      const error = new Error(this.errorCode);
      error.code = this.errorCode;
      throw error;
    }

    await fsp.writeFile(payload.outputPath, JPEG);
    return { status: 'ok', request_id: payload.requestId };
  }
}

class PartialFailureEngine extends FakeEngine {
  async request(payload) {
    this.requests.push(payload);
    // Simulate the worker dying after it already started writing the result.
    await fsp.writeFile(payload.outputPath, JPEG.subarray(0, 16));

    const error = new Error('internal detail: worker crashed');
    error.code = 'ENGINE_EXITED';
    throw error;
  }
}

class TimeoutEngine extends FakeEngine {
  async request(payload) {
    this.requests.push(payload);
    // The worker is still processing; Node only gave up waiting.
    await fsp.writeFile(payload.outputPath, JPEG.subarray(0, 16));

    const error = new Error('internal detail: worker is slow');
    error.code = 'ENGINE_TIMEOUT';
    throw error;
  }
}

async function startApp(t, { engine = new FakeEngine(), env = {}, config: configOverrides = {} } = {}) {
  const root = await fsp.mkdtemp(path.join(os.tmpdir(), 'kirkify-app-'));
  t.after(() => fsp.rm(root, { recursive: true, force: true }));

  const config = loadConfig(
    {
      NODE_ENV: 'test',
      PORT: '0',
      RATE_LIMIT_MAX_REQUESTS: '1000',
      ...env,
    },
    { root, publicDir: PUBLIC_DIR, ...configOverrides }
  );
  const app = createApp({ config, engine, logger: silentLogger });
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');

  t.after(async () => {
    if (typeof server.closeAllConnections === 'function') server.closeAllConnections();
    await new Promise((resolve) => server.close(() => resolve()));
  });

  return {
    app,
    config,
    engine,
    server,
    baseUrl: `http://127.0.0.1:${server.address().port}`,
  };
}

async function upload(baseUrl, bytes, options = {}) {
  const { type = 'image/jpeg', filename = 'photo.jpg', field = 'image' } = options;
  const form = new FormData();
  form.append(field, new Blob([bytes], { type }), filename);

  return fetch(`${baseUrl}/api/upload`, { method: 'POST', body: form });
}

async function listFiles(directory) {
  try {
    return await fsp.readdir(directory);
  } catch (error) {
    if (error.code === 'ENOENT') return [];
    throw error;
  }
}

test('healthz reports readiness and exposes an opaque request id', async (t) => {
  const { baseUrl } = await startApp(t);
  const response = await fetch(`${baseUrl}/healthz`);

  assert.equal(response.status, 200);
  assert.match(response.headers.get('x-request-id'), /^[0-9a-f-]{36}$/);

  const body = await response.json();
  assert.equal(body.status, 'ok');
  assert.equal(body.pendingRequests, 0);
  assert.equal(body.activeUploads, 0);
  assert.equal(typeof body.version, 'string');
});

test('healthz is 503 while the worker is starting', async (t) => {
  const engine = new FakeEngine({ ready: false });
  const { baseUrl } = await startApp(t, { engine });
  const response = await fetch(`${baseUrl}/healthz`);

  assert.equal(response.status, 503);
  assert.equal((await response.json()).status, 'starting');

  const uploadResponse = await upload(baseUrl, JPEG);
  assert.equal(uploadResponse.status, 503);
  assert.equal(engine.requests.length, 0);
});

test('serves the public page with security headers', async (t) => {
  const { baseUrl } = await startApp(t);
  const response = await fetch(`${baseUrl}/`);

  assert.equal(response.status, 200);
  assert.match(response.headers.get('content-type'), /text\/html/);
  assert.equal(response.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(response.headers.get('x-frame-options'), 'DENY');
  assert.equal(response.headers.get('x-permitted-cross-domain-policies'), 'none');
  assert.equal(response.headers.get('cross-origin-opener-policy'), 'same-origin');
  assert.equal(response.headers.get('cross-origin-resource-policy'), 'same-origin');
  assert.match(response.headers.get('permissions-policy'), /camera=\(\)/);
  assert.match(response.headers.get('content-security-policy'), /default-src 'self'/);

  const body = await response.text();
  assert.match(body, /kirkify/i);
});

test('emits HSTS when the request arrives over HTTPS', async (t) => {
  const { baseUrl } = await startApp(t);
  const response = await fetch(`${baseUrl}/`, {
    headers: { 'x-forwarded-proto': 'https' },
  });

  assert.equal(
    response.headers.get('strict-transport-security'),
    'max-age=31536000; includeSubDomains'
  );
});

test('accepts a valid image, deletes the temp file and serves the result', async (t) => {
  const { baseUrl, config, engine } = await startApp(t);
  const response = await upload(baseUrl, JPEG);
  const body = await response.json();

  assert.equal(response.status, 200);
  assert.equal(body.success, true);
  assert.match(body.outputPath, /^\/uploads\/output\/kirkified_[0-9a-f-]{36}\.jpg$/);
  assert.equal(body.originalName, 'photo.jpg');
  assert.equal(engine.requests.length, 1);
  assert.deepEqual(await listFiles(config.tempDir), []);

  const result = await fetch(`${baseUrl}${body.outputPath}`);
  assert.equal(result.status, 200);
  assert.match(result.headers.get('content-type'), /image\/jpeg/);
  assert.match(result.headers.get('cache-control'), /private/);
});

test('rejects a file whose bytes are not a supported image', async (t) => {
  const { baseUrl, config, engine } = await startApp(t);
  const response = await upload(baseUrl, Buffer.from('this is not an image'), {
    type: 'image/png',
  });

  assert.equal(response.status, 415);
  assert.equal((await response.json()).success, false);
  assert.equal(engine.requests.length, 0);
  assert.deepEqual(await listFiles(config.tempDir), []);
});

test('rejects a request without a file', async (t) => {
  const { baseUrl } = await startApp(t);
  const response = await fetch(`${baseUrl}/api/upload`, {
    method: 'POST',
    body: new FormData(),
  });

  assert.equal(response.status, 400);
  assert.equal((await response.json()).error, 'No file uploaded');
});

test('maps oversized uploads to 413 and leaves no temp files', async (t) => {
  const { baseUrl, config } = await startApp(t, {
    config: { maxFileSizeBytes: 1024 },
  });
  const response = await upload(baseUrl, makeImage('jpeg', 2048));

  assert.equal(response.status, 413);
  assert.equal((await response.json()).success, false);
  assert.deepEqual(await listFiles(config.tempDir), []);
});

test('maps worker errors to client-friendly statuses', async (t) => {
  const { baseUrl, config } = await startApp(t, {
    engine: new FakeEngine({ errorCode: 'NO_FACES_DETECTED' }),
  });
  const response = await upload(baseUrl, JPEG);

  assert.equal(response.status, 422);
  assert.match((await response.json()).error, /No faces detected/);
  assert.deepEqual(await listFiles(config.outputDir), []);
});

test('applies the per-client rate limit before writing to disk', async (t) => {
  const { baseUrl, config } = await startApp(t, {
    env: { RATE_LIMIT_MAX_REQUESTS: '2' },
  });

  assert.equal((await upload(baseUrl, JPEG)).status, 200);
  assert.equal((await upload(baseUrl, JPEG)).status, 200);

  const limited = await upload(baseUrl, JPEG);
  assert.equal(limited.status, 429);
  assert.ok(Number(limited.headers.get('retry-after')) >= 1);
  assert.deepEqual(await listFiles(config.tempDir), []);
});

test('rejects when the worker queue is full', async (t) => {
  const engine = new FakeEngine({ pendingCount: 1 });
  const { baseUrl, config } = await startApp(t, {
    engine,
    env: { MAX_PENDING_REQUESTS: '1' },
  });
  const response = await upload(baseUrl, JPEG);

  assert.equal(response.status, 503);
  assert.match((await response.json()).error, /busy/i);
  assert.equal(engine.requests.length, 0);
  assert.deepEqual(await listFiles(config.tempDir), []);
});

test('returns JSON for unknown API routes and rejects the temp directory', async (t) => {
  const { baseUrl, config } = await startApp(t);

  const unknown = await fetch(`${baseUrl}/api/nope`);
  assert.equal(unknown.status, 404);
  assert.equal((await unknown.json()).success, false);

  await fsp.mkdir(config.tempDir, { recursive: true });
  await fsp.writeFile(path.join(config.tempDir, 'secret.jpg'), JPEG);

  const privateFile = await fetch(`${baseUrl}/uploads/temp/secret.jpg`);
  assert.equal(privateFile.status, 404);
});

test('serves a custom HTML 404 page for unknown browser routes', async (t) => {
  const { baseUrl } = await startApp(t);

  const response = await fetch(`${baseUrl}/not-a-real-page`, {
    headers: { Accept: 'text/html' },
  });

  assert.equal(response.status, 404);
  assert.match(response.headers.get('content-type'), /text\/html/);
  assert.match(await response.text(), /Wrong[\s\S]*set\./);
});

test('rejects an unexpected multipart field with a JSON error', async (t) => {
  const { baseUrl } = await startApp(t);
  const response = await upload(baseUrl, JPEG, { field: 'photo' });

  assert.equal(response.status, 400);
  assert.equal((await response.json()).success, false);
});

test('honours a valid client request id', async (t) => {
  const { baseUrl } = await startApp(t);
  const response = await fetch(`${baseUrl}/healthz`, {
    headers: { 'x-request-id': 'client-request-123' },
  });

  assert.equal(response.headers.get('x-request-id'), 'client-request-123');
});

test('accepts a PNG upload and removes the temp file', async (t) => {
  const { baseUrl, config, engine } = await startApp(t);
  const response = await upload(baseUrl, makeImage('png'), {
    type: 'image/png',
    filename: 'photo.png',
  });
  const body = await response.json();

  assert.equal(response.status, 200);
  assert.equal(body.success, true);
  assert.equal(body.originalName, 'photo.png');
  assert.match(body.outputPath, /^\/uploads\/output\/kirkified_[0-9a-f-]{36}\.jpg$/);
  assert.equal(engine.requests.length, 1);
  assert.deepEqual(await listFiles(config.tempDir), []);
});

test('accepts a WebP upload and removes the temp file', async (t) => {
  const { baseUrl, config, engine } = await startApp(t);
  const response = await upload(baseUrl, makeImage('webp'), {
    type: 'image/webp',
    filename: 'photo.webp',
  });
  const body = await response.json();

  assert.equal(response.status, 200);
  assert.equal(body.success, true);
  assert.equal(body.originalName, 'photo.webp');
  assert.match(body.outputPath, /^\/uploads\/output\/kirkified_[0-9a-f-]{36}\.jpg$/);
  assert.equal(engine.requests.length, 1);
  assert.deepEqual(await listFiles(config.tempDir), []);
});

test('removes the temp file and partial output when the worker fails', async (t) => {
  const engine = new PartialFailureEngine();
  const { baseUrl, config } = await startApp(t, { engine });
  const response = await upload(baseUrl, JPEG);
  const body = await response.json();

  assert.equal(response.status, 503);
  assert.match(body.error, /restarting/i);
  assert.equal(body.error.includes('internal detail'), false);
  assert.deepEqual(await listFiles(config.tempDir), []);
  assert.deepEqual(await listFiles(config.outputDir), []);
});

test('deletes the temp file and keeps the partial output briefly when the worker times out', async (t) => {
  const engine = new TimeoutEngine();
  const { baseUrl, config } = await startApp(t, { engine });
  const response = await upload(baseUrl, JPEG);
  const body = await response.json();

  assert.equal(response.status, 504);
  assert.match(body.error, /timed out/i);
  assert.equal(body.error.includes('internal detail'), false);
  // The worker may still be reading/writing these paths; retention owns them.
  assert.deepEqual(await listFiles(config.tempDir), []);
  assert.equal((await listFiles(config.outputDir)).length, 1);
});

test('passes the selected effect through to the worker', async (t) => {
  const engine = new FakeEngine();
  const { baseUrl, config } = await startApp(t, { engine });

  const form = new FormData();
  form.append('image', new Blob([JPEG], { type: 'image/jpeg' }), 'photo.jpg');
  form.append('effect', 'beast');

  const response = await fetch(`${baseUrl}/api/upload`, {
    method: 'POST',
    body: form,
  });
  const body = await response.json();

  assert.equal(response.status, 200);
  assert.match(body.outputPath, /^\/uploads\/output\/mrbeastified_[0-9a-f-]{36}\.jpg$/);
  assert.equal(engine.requests.length, 1);
  assert.equal(engine.requests[0].effect, 'beast');
  assert.deepEqual(await listFiles(config.tempDir), []);
});

test('rejects an unknown effect before contacting the worker', async (t) => {
  const engine = new FakeEngine();
  const { baseUrl } = await startApp(t, { engine });

  const form = new FormData();
  form.append('image', new Blob([JPEG], { type: 'image/jpeg' }), 'photo.jpg');
  form.append('effect', 'dragon');

  const response = await fetch(`${baseUrl}/api/upload`, {
    method: 'POST',
    body: form,
  });
  const body = await response.json();

  assert.equal(response.status, 400);
  assert.equal(body.success, false);
  assert.equal(engine.requests.length, 0);
});

test('defaults to kirk when effect is omitted', async (t) => {
  const engine = new FakeEngine();
  const { baseUrl, config } = await startApp(t, { engine });

  const response = await upload(baseUrl, JPEG);
  const body = await response.json();

  assert.equal(response.status, 200);
  assert.match(body.outputPath, /^\/uploads\/output\/kirkified_[0-9a-f-]{36}\.jpg$/);
  assert.equal(engine.requests.length, 1);
  assert.equal(engine.requests[0].effect, 'kirk');
  assert.deepEqual(await listFiles(config.tempDir), []);
});

test('treats non-beast effect values as kirk', async (t) => {
  const engine = new FakeEngine();
  const { baseUrl } = await startApp(t, { engine });

  const form = new FormData();
  form.append('image', new Blob([JPEG], { type: 'image/jpeg' }), 'photo.jpg');
  form.append('effect', 'KIRK');

  const response = await fetch(`${baseUrl}/api/upload`, {
    method: 'POST',
    body: form,
  });
  const body = await response.json();

  assert.equal(response.status, 200);
  assert.match(body.outputPath, /^\/uploads\/output\/kirkified_[0-9a-f-]{36}\.jpg$/);
  assert.equal(engine.requests[0].effect, 'kirk');
});

test('treats empty effect as kirk by default', async (t) => {
  const engine = new FakeEngine();
  const { baseUrl } = await startApp(t, { engine });

  const form = new FormData();
  form.append('image', new Blob([JPEG], { type: 'image/jpeg' }), 'photo.jpg');
  form.append('effect', '');

  const response = await fetch(`${baseUrl}/api/upload`, {
    method: 'POST',
    body: form,
  });
  const body = await response.json();

  assert.equal(response.status, 200);
  assert.match(body.outputPath, /^\/uploads\/output\/kirkified_[0-9a-f-]{36}\.jpg$/);
  assert.equal(engine.requests.length, 1);
  assert.equal(engine.requests[0].effect, 'kirk');
});

test('passes the tamames effect through to the worker', async (t) => {
  const engine = new FakeEngine();
  const { baseUrl, config } = await startApp(t, { engine });

  const form = new FormData();
  form.append('image', new Blob([JPEG], { type: 'image/jpeg' }), 'photo.jpg');
  form.append('effect', 'tamames');

  const response = await fetch(`${baseUrl}/api/upload`, {
    method: 'POST',
    body: form,
  });
  const body = await response.json();

  assert.equal(response.status, 200);
  assert.match(body.outputPath, /^\/uploads\/output\/tamamesified_[0-9a-f-]{36}\.jpg$/);
  assert.equal(engine.requests.length, 1);
  assert.equal(engine.requests[0].effect, 'tamames');
  assert.deepEqual(await listFiles(config.tempDir), []);
});

test('accepts tamames in mixed case', async (t) => {
  const engine = new FakeEngine();
  const { baseUrl } = await startApp(t, { engine });

  const form = new FormData();
  form.append('image', new Blob([JPEG], { type: 'image/jpeg' }), 'photo.jpg');
  form.append('effect', 'TAMAMES');

  const response = await fetch(`${baseUrl}/api/upload`, {
    method: 'POST',
    body: form,
  });
  const body = await response.json();

  assert.equal(response.status, 200);
  assert.match(body.outputPath, /^\/uploads\/output\/tamamesified_[0-9a-f-]{36}\.jpg$/);
  assert.equal(engine.requests[0].effect, 'tamames');
});

test('passes the speed effect through to the worker', async (t) => {
  const engine = new FakeEngine();
  const { baseUrl, config } = await startApp(t, { engine });

  const form = new FormData();
  form.append('image', new Blob([JPEG], { type: 'image/jpeg' }), 'photo.jpg');
  form.append('effect', 'speed');

  const response = await fetch(`${baseUrl}/api/upload`, {
    method: 'POST',
    body: form,
  });
  const body = await response.json();

  assert.equal(response.status, 200);
  assert.match(body.outputPath, /^\/uploads\/output\/speedified_[0-9a-f-]{36}\.jpg$/);
  assert.equal(engine.requests.length, 1);
  assert.equal(engine.requests[0].effect, 'speed');
  assert.deepEqual(await listFiles(config.tempDir), []);
});

test('accepts speed in mixed case', async (t) => {
  const engine = new FakeEngine();
  const { baseUrl } = await startApp(t, { engine });

  const form = new FormData();
  form.append('image', new Blob([JPEG], { type: 'image/jpeg' }), 'photo.jpg');
  form.append('effect', 'SPEED');

  const response = await fetch(`${baseUrl}/api/upload`, {
    method: 'POST',
    body: form,
  });
  const body = await response.json();

  assert.equal(response.status, 200);
  assert.match(body.outputPath, /^\/uploads\/output\/speedified_[0-9a-f-]{36}\.jpg$/);
  assert.equal(engine.requests[0].effect, 'speed');
});

test('passes the willyrex effect through to the worker', async (t) => {
  const engine = new FakeEngine();
  const { baseUrl, config } = await startApp(t, { engine });

  const form = new FormData();
  form.append('image', new Blob([JPEG], { type: 'image/jpeg' }), 'photo.jpg');
  form.append('effect', 'willyrex');

  const response = await fetch(`${baseUrl}/api/upload`, {
    method: 'POST',
    body: form,
  });
  const body = await response.json();

  assert.equal(response.status, 200);
  assert.match(body.outputPath, /^\/uploads\/output\/willyrexified_[0-9a-f-]{36}\.jpg$/);
  assert.equal(engine.requests.length, 1);
  assert.equal(engine.requests[0].effect, 'willyrex');
  assert.deepEqual(await listFiles(config.tempDir), []);
});

test('accepts willyrex in mixed case', async (t) => {
  const engine = new FakeEngine();
  const { baseUrl } = await startApp(t, { engine });

  const form = new FormData();
  form.append('image', new Blob([JPEG], { type: 'image/jpeg' }), 'photo.jpg');
  form.append('effect', 'WILLYREX');

  const response = await fetch(`${baseUrl}/api/upload`, {
    method: 'POST',
    body: form,
  });
  const body = await response.json();

  assert.equal(response.status, 200);
  assert.match(body.outputPath, /^\/uploads\/output\/willyrexified_[0-9a-f-]{36}\.jpg$/);
  assert.equal(engine.requests[0].effect, 'willyrex');
});

test('passes the netanyahu effect through to the worker', async (t) => {
  const engine = new FakeEngine();
  const { baseUrl, config } = await startApp(t, { engine });

  const form = new FormData();
  form.append('image', new Blob([JPEG], { type: 'image/jpeg' }), 'photo.jpg');
  form.append('effect', 'netanyahu');

  const response = await fetch(`${baseUrl}/api/upload`, {
    method: 'POST',
    body: form,
  });
  const body = await response.json();

  assert.equal(response.status, 200);
  assert.match(body.outputPath, /^\/uploads\/output\/netanyahuified_[0-9a-f-]{36}\.jpg$/);
  assert.equal(engine.requests.length, 1);
  assert.equal(engine.requests[0].effect, 'netanyahu');
  assert.deepEqual(await listFiles(config.tempDir), []);
});

test('accepts netanyahu in mixed case', async (t) => {
  const engine = new FakeEngine();
  const { baseUrl } = await startApp(t, { engine });

  const form = new FormData();
  form.append('image', new Blob([JPEG], { type: 'image/jpeg' }), 'photo.jpg');
  form.append('effect', 'NETANYAHU');

  const response = await fetch(`${baseUrl}/api/upload`, {
    method: 'POST',
    body: form,
  });
  const body = await response.json();

  assert.equal(response.status, 200);
  assert.match(body.outputPath, /^\/uploads\/output\/netanyahuified_[0-9a-f-]{36}\.jpg$/);
  assert.equal(engine.requests[0].effect, 'netanyahu');
});

test('passes the vegeta777 effect through to the worker', async (t) => {
  const engine = new FakeEngine();
  const { baseUrl, config } = await startApp(t, { engine });

  const form = new FormData();
  form.append('image', new Blob([JPEG], { type: 'image/jpeg' }), 'photo.jpg');
  form.append('effect', 'vegeta777');

  const response = await fetch(`${baseUrl}/api/upload`, {
    method: 'POST',
    body: form,
  });
  const body = await response.json();

  assert.equal(response.status, 200);
  assert.match(body.outputPath, /^\/uploads\/output\/vegeta777ified_[0-9a-f-]{36}\.jpg$/);
  assert.equal(engine.requests.length, 1);
  assert.equal(engine.requests[0].effect, 'vegeta777');
  assert.deepEqual(await listFiles(config.tempDir), []);
});

test('accepts vegeta777 in mixed case', async (t) => {
  const engine = new FakeEngine();
  const { baseUrl } = await startApp(t, { engine });

  const form = new FormData();
  form.append('image', new Blob([JPEG], { type: 'image/jpeg' }), 'photo.jpg');
  form.append('effect', 'VEGETA777');

  const response = await fetch(`${baseUrl}/api/upload`, {
    method: 'POST',
    body: form,
  });
  const body = await response.json();

  assert.equal(response.status, 200);
  assert.match(body.outputPath, /^\/uploads\/output\/vegeta777ified_[0-9a-f-]{36}\.jpg$/);
  assert.equal(engine.requests[0].effect, 'vegeta777');
});

test('passes the vinicius effect through to the worker', async (t) => {
  const engine = new FakeEngine();
  const { baseUrl, config } = await startApp(t, { engine });

  const form = new FormData();
  form.append('image', new Blob([JPEG], { type: 'image/jpeg' }), 'photo.jpg');
  form.append('effect', 'vinicius');

  const response = await fetch(`${baseUrl}/api/upload`, {
    method: 'POST',
    body: form,
  });
  const body = await response.json();

  assert.equal(response.status, 200);
  assert.match(body.outputPath, /^\/uploads\/output\/viniciusified_[0-9a-f-]{36}\.jpg$/);
  assert.equal(engine.requests.length, 1);
  assert.equal(engine.requests[0].effect, 'vinicius');
  assert.deepEqual(await listFiles(config.tempDir), []);
});

test('accepts vinicius in mixed case', async (t) => {
  const engine = new FakeEngine();
  const { baseUrl } = await startApp(t, { engine });

  const form = new FormData();
  form.append('image', new Blob([JPEG], { type: 'image/jpeg' }), 'photo.jpg');
  form.append('effect', 'VINICIUS');

  const response = await fetch(`${baseUrl}/api/upload`, {
    method: 'POST',
    body: form,
  });
  const body = await response.json();

  assert.equal(response.status, 200);
  assert.match(body.outputPath, /^\/uploads\/output\/viniciusified_[0-9a-f-]{36}\.jpg$/);
  assert.equal(engine.requests[0].effect, 'vinicius');
});

test('passes the yamal, rosalia, elonmusk, rubius and listo effects through to the worker', async (t) => {
  const engine = new FakeEngine();
  const { baseUrl, config } = await startApp(t, { engine });
  const effects = [
    ['yamal', 'yamalified'],
    ['rosalia', 'rosaliaified'],
    ['elonmusk', 'elonmuskified'],
    ['rubius', 'rubiusified'],
    ['listo', 'listoified'],
  ];

  for (const [effect, prefix] of effects) {
    const form = new FormData();
    form.append('image', new Blob([JPEG], { type: 'image/jpeg' }), 'photo.jpg');
    form.append('effect', effect);

    const response = await fetch(`${baseUrl}/api/upload`, {
      method: 'POST',
      body: form,
    });
    const body = await response.json();

    assert.equal(response.status, 200);
    assert.match(body.outputPath, new RegExp(`^/uploads/output/${prefix}_[0-9a-f-]{36}\\.jpg$`));
  }

  assert.deepEqual(
    engine.requests.map((request) => request.effect),
    ['yamal', 'rosalia', 'elonmusk', 'rubius', 'listo']
  );
  assert.deepEqual(await listFiles(config.tempDir), []);
});

test('accepts the new effects in mixed case', async (t) => {
  const engine = new FakeEngine();
  const { baseUrl } = await startApp(t, { engine });
  const effects = [
    ['YAMAL', 'yamal', 'yamalified'],
    ['ROSALIA', 'rosalia', 'rosaliaified'],
    ['ELONMUSK', 'elonmusk', 'elonmuskified'],
    ['RUBIUS', 'rubius', 'rubiusified'],
    ['LISTO', 'listo', 'listoified'],
  ];

  for (const [input, effect, prefix] of effects) {
    const form = new FormData();
    form.append('image', new Blob([JPEG], { type: 'image/jpeg' }), 'photo.jpg');
    form.append('effect', input);

    const response = await fetch(`${baseUrl}/api/upload`, {
      method: 'POST',
      body: form,
    });
    const body = await response.json();

    assert.equal(response.status, 200);
    assert.match(body.outputPath, new RegExp(`^/uploads/output/${prefix}_[0-9a-f-]{36}\\.jpg$`));
    assert.equal(engine.requests.at(-1).effect, effect);
  }
});

test('serves static assets with the documented cache policy', async (t) => {
  const { baseUrl } = await startApp(t);
  const assets = [
    ['/', 'text/html', 'no-cache'],
    ['/script.js', 'javascript', 'no-cache'],
    ['/style.css', 'text/css', 'no-cache'],
    ['/bg-kirk.jpg', 'image/jpeg', 'public, max-age=3600'],
    ['/bg.mp3', 'audio/mpeg', 'public, max-age=3600'],
  ];

  for (const [url, contentType, cacheControl] of assets) {
    const response = await fetch(`${baseUrl}${url}`);

    assert.equal(response.status, 200, url);
    assert.match(response.headers.get('content-type'), new RegExp(contentType), url);
    assert.equal(response.headers.get('cache-control'), cacheControl, url);
  }
});

test('serves generated results with private immutable caching', async (t) => {
  const { baseUrl, config } = await startApp(t);
  await fsp.mkdir(config.outputDir, { recursive: true });
  await fsp.writeFile(path.join(config.outputDir, 'kirkified_test.jpg'), JPEG);

  const response = await fetch(`${baseUrl}/uploads/output/kirkified_test.jpg`);

  assert.equal(response.status, 200);
  assert.equal(
    response.headers.get('cache-control'),
    'private, max-age=3600, immutable'
  );
  assert.equal(response.headers.get('x-content-type-options'), 'nosniff');
});

test('does not leak filesystem paths for missing results', async (t) => {
  const { baseUrl, config } = await startApp(t);
  const response = await fetch(`${baseUrl}/uploads/output/does-not-exist.jpg`);
  const body = await response.json();

  assert.equal(response.status, 404);
  assert.deepEqual(body, { success: false, error: 'Not Found' });
  assert.equal(JSON.stringify(body).includes(config.outputDir), false);
  assert.equal(JSON.stringify(body).includes('ENOENT'), false);
});
