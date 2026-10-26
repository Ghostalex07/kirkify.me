'use strict';

const fsp = require('node:fs').promises;
const path = require('node:path');

async function removeStaleFiles(directory, maxAgeMs, { logger, now = Date.now() } = {}) {
  let entries;

  try {
    entries = await fsp.readdir(directory, { withFileTypes: true });
  } catch (error) {
    if (error.code !== 'ENOENT' && logger) {
      logger.error('cleanup directory read failed', { directory, error: error.message });
    }
    return 0;
  }

  let removed = 0;
  for (const entry of entries) {
    if (!entry.isFile()) continue;

    const filePath = path.join(directory, entry.name);
    try {
      const stats = await fsp.stat(filePath);
      if (now - stats.mtime.getTime() > maxAgeMs) {
        await fsp.unlink(filePath);
        removed += 1;
        if (logger) logger.debug('stale upload removed', { file: entry.name });
      }
    } catch (error) {
      if (error.code !== 'ENOENT' && logger) {
        logger.error('cleanup file failed', { file: entry.name, error: error.message });
      }
    }
  }

  return removed;
}

async function cleanupUploads({ config, logger, now = Date.now() }) {
  const [tempRemoved, outputRemoved] = await Promise.all([
    removeStaleFiles(config.tempDir, config.retentionMs, { logger, now }),
    removeStaleFiles(config.outputDir, config.retentionMs, { logger, now }),
  ]);

  return { tempRemoved, outputRemoved };
}

/**
 * Runs immediately and then on a timer. `unref()` keeps the timer from holding
 * the process open during graceful shutdown or tests.
 */
function startCleanupJob({ config, logger }) {
  let running = false;

  const run = async () => {
    if (running) return;
    running = true;
    try {
      await cleanupUploads({ config, logger });
    } catch (error) {
      logger.error('cleanup job failed', { error: error.message });
    } finally {
      running = false;
    }
  };

  run();
  const timer = setInterval(run, config.cleanupIntervalMs);
  if (typeof timer.unref === 'function') timer.unref();

  return {
    run,
    stop: () => clearInterval(timer),
  };
}

module.exports = { cleanupUploads, removeStaleFiles, startCleanupJob };
