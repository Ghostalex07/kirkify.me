'use strict';

const assert = require('node:assert/strict');
const { once } = require('node:events');
const path = require('node:path');
const { test } = require('node:test');
const crypto = require('node:crypto');

const { KirkEngine } = require('../src/engine');

const FAKE_ENGINE = path.join(__dirname, 'fixtures', 'fake-engine.js');
const silentLogger = { log() {}, warn() {}, error() {} };

function newRequestId() {
  return crypto.randomUUID();
}

async function startedEngine(t, options = {}) {
  const engine = new KirkEngine({
    command: process.execPath,
    args: [FAKE_ENGINE],
    cwd: __dirname,
    logger: silentLogger,
    requestTimeoutMs: 1000,
    ...options,
  });

  t.after(async () => {
    await engine.stop({ forceKillMs: 200 });
  });

  const ready = once(engine, 'ready');
  engine.start();
  await ready;
  return engine;
}

function send(engine, targetPath, outputPath = '/tmp/out.jpg') {
  return engine.request({ requestId: newRequestId(), targetPath, outputPath });
}

test('starts, reports readiness and resolves a request', async (t) => {
  const engine = await startedEngine(t);
  assert.equal(engine.ready, true);

  const response = await send(engine, 'ok.jpg');

  assert.equal(response.status, 'ok');
  assert.equal(engine.pendingCount, 0);
});

test('rejects with the Python error code', async (t) => {
  const engine = await startedEngine(t);

  await assert.rejects(send(engine, 'no-faces.jpg'), (error) => {
    assert.equal(error.code, 'NO_FACES_DETECTED');
    return true;
  });
});

test('understands errors emitted on stderr', async (t) => {
  const engine = await startedEngine(t);

  await assert.rejects(send(engine, 'stderr-error.jpg'), (error) => {
    assert.equal(error.code, 'IMAGE_TOO_LARGE');
    return true;
  });
});

test('times out a request but keeps the worker slot until the late response', async (t) => {
  const engine = await startedEngine(t, {
    requestTimeoutMs: 50,
    lateResponseGraceMs: 1000,
  });

  await assert.rejects(send(engine, 'slow.jpg'), (error) => {
    assert.equal(error.code, 'ENGINE_TIMEOUT');
    return true;
  });
  assert.equal(engine.pendingCount, 1);

  await new Promise((resolve) => setTimeout(resolve, 350));
  assert.equal(engine.pendingCount, 0);
});

test('frees a timed-out slot when the grace period expires', async (t) => {
  const engine = await startedEngine(t, {
    requestTimeoutMs: 50,
    lateResponseGraceMs: 50,
  });

  await assert.rejects(send(engine, 'slow.jpg'), (error) => {
    assert.equal(error.code, 'ENGINE_TIMEOUT');
    return true;
  });
  assert.equal(engine.pendingCount, 1);

  await new Promise((resolve) => setTimeout(resolve, 150));
  assert.equal(engine.pendingCount, 0);
});

test('reassembles a JSON line split across chunks', async (t) => {
  const engine = await startedEngine(t);

  const response = await send(engine, 'partial.jpg');

  assert.equal(response.status, 'ok');
});

test('matches out-of-order responses to their requests', async (t) => {
  const engine = await startedEngine(t);

  const delays = [60, 20, 40, 5];
  const responses = await Promise.all(
    delays.map((delay) => send(engine, `batch-${delay}.jpg`))
  );

  const ids = new Set(responses.map((response) => response.request_id));
  assert.equal(ids.size, delays.length);
});

test('rejects pending work and emits exit when the engine dies', async (t) => {
  const engine = await startedEngine(t);

  const exit = once(engine, 'exit');
  await assert.rejects(send(engine, 'crash.jpg'), (error) => {
    assert.equal(error.code, 'ENGINE_EXITED');
    return true;
  });

  const [info] = await exit;
  assert.equal(info.code, 3);
  assert.equal(info.expected, false);
  assert.equal(engine.ready, false);
});

test('refuses requests before the engine is started', async () => {
  const engine = new KirkEngine({ logger: silentLogger });

  await assert.rejects(engine.request({ requestId: newRequestId(), targetPath: 'a', outputPath: 'b' }), (error) => {
    assert.equal(error.code, 'ENGINE_EXITED');
    return true;
  });
});

test('rejects a duplicate request id while the first one is pending', async (t) => {
  const engine = await startedEngine(t);
  const requestId = newRequestId();
  const request = { requestId, targetPath: 'slow.jpg', outputPath: '/tmp/out.jpg' };

  const first = engine.request(request);
  await assert.rejects(engine.request(request), (error) => {
    assert.equal(error.code, 'DUPLICATE_REQUEST');
    return true;
  });

  const response = await first;
  assert.equal(response.status, 'ok');
});

test('can be restarted after stop', async (t) => {
  const engine = await startedEngine(t);

  await engine.stop({ forceKillMs: 200 });
  assert.equal(engine.ready, false);

  const ready = once(engine, 'ready');
  engine.start();
  await ready;

  assert.equal(engine.ready, true);
  const response = await send(engine, 'ok.jpg');
  assert.equal(response.status, 'ok');
});

test('rejects pending work when stopped', async (t) => {
  const engine = await startedEngine(t);
  const pending = send(engine, 'slow.jpg');
  const rejected = assert.rejects(pending, (error) => {
    assert.equal(error.code, 'ENGINE_STOPPED');
    return true;
  });

  await engine.stop({ forceKillMs: 200 });
  await rejected;
  assert.equal(engine.ready, false);
});
