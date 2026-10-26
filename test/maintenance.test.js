'use strict';

const assert = require('node:assert/strict');
const fsp = require('node:fs').promises;
const os = require('node:os');
const path = require('node:path');
const { test } = require('node:test');
const { setTimeout: delay } = require('node:timers/promises');

const { loadConfig } = require('../src/config');
const { cleanupUploads, removeStaleFiles, startCleanupJob } = require('../src/maintenance');
const { createLogger } = require('../src/logger');

const silentLogger = createLogger({ level: 'silent' });

async function writeAge(filePath, content, ageMs) {
  await fsp.writeFile(filePath, content);
  const stamp = new Date(Date.now() - ageMs);
  await fsp.utimes(filePath, stamp, stamp);
}

test('cleanup removes old files from temp and output and keeps fresh ones', async (t) => {
  const root = await fsp.mkdtemp(path.join(os.tmpdir(), 'kirkify-cleanup-'));
  t.after(() => fsp.rm(root, { recursive: true, force: true }));

  const config = loadConfig({}, { root });
  await fsp.mkdir(config.tempDir, { recursive: true });
  await fsp.mkdir(config.outputDir, { recursive: true });

  const oldAge = config.retentionMs + 60_000;
  await writeAge(path.join(config.tempDir, 'old.upload'), 'old', oldAge);
  await writeAge(path.join(config.outputDir, 'old.jpg'), 'old', oldAge);
  await writeAge(path.join(config.tempDir, 'fresh.upload'), 'fresh', 0);
  await writeAge(path.join(config.outputDir, 'fresh.jpg'), 'fresh', 0);

  const result = await cleanupUploads({ config, logger: silentLogger });

  assert.deepEqual(result, { tempRemoved: 1, outputRemoved: 1 });
  assert.deepEqual(await fsp.readdir(config.tempDir), ['fresh.upload']);
  assert.deepEqual(await fsp.readdir(config.outputDir), ['fresh.jpg']);
});

test('cleanup tolerates missing directories', async () => {
  const root = path.join(os.tmpdir(), `kirkify-missing-${Date.now()}`);
  const config = loadConfig({}, { root });

  assert.equal(await removeStaleFiles(config.tempDir, 1000, { logger: silentLogger }), 0);
});

async function fileExists(filePath) {
  try {
    await fsp.access(filePath);
    return true;
  } catch {
    return false;
  }
}

async function waitFor(predicate, timeoutMs = 1_000) {
  const deadline = Date.now() + timeoutMs;

  while (Date.now() < deadline) {
    if (await predicate()) return;
    await delay(5);
  }

  assert.fail('condition was not met before the timeout');
}

async function createJobFixture(t) {
  const root = await fsp.mkdtemp(path.join(os.tmpdir(), 'kirkify-job-'));
  let job;

  t.after(async () => {
    if (job) job.stop();
    await fsp.rm(root, { recursive: true, force: true });
  });

  // Real config requires a >= 1s cleanup interval; the job accepts any number.
  const config = { ...loadConfig({}, { root }), cleanupIntervalMs: 20 };
  await fsp.mkdir(config.tempDir, { recursive: true });
  await fsp.mkdir(config.outputDir, { recursive: true });

  return {
    config,
    start() {
      job = startCleanupJob({ config, logger: silentLogger });
      return job;
    },
  };
}

test('startCleanupJob removes stale files as soon as it starts', async (t) => {
  const fixture = await createJobFixture(t);
  const stale = path.join(fixture.config.tempDir, 'stale.upload');
  await writeAge(stale, 'stale', fixture.config.retentionMs + 60_000);

  fixture.start();

  await waitFor(async () => !(await fileExists(stale)));
  assert.equal(await fileExists(stale), false);
});

test('startCleanupJob stop cancels the periodic cleanup timer', async (t) => {
  const fixture = await createJobFixture(t);
  const job = fixture.start();

  job.stop();
  // Let any run that started before stop() settle.
  await delay(30);

  // This file would be deleted by the next tick if the interval were alive.
  const stale = path.join(fixture.config.tempDir, 'after-stop.upload');
  await writeAge(stale, 'stale', fixture.config.retentionMs + 60_000);
  await delay(120);

  assert.equal(await fileExists(stale), true);
});
