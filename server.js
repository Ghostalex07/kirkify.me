'use strict';

const { loadConfig } = require('./src/config');
const { createLogger } = require('./src/logger');
const { KirkEngine } = require('./src/engine');
const { createApp } = require('./src/app');
const { startCleanupJob } = require('./src/maintenance');

function main() {
  let config;

  try {
    config = loadConfig();
  } catch (error) {
    console.error(`[config] ${error.message}`);
    process.exit(1);
  }

  const logger = createLogger({ level: config.logLevel });
  const engine = new KirkEngine({
    command: config.python.command,
    args: config.python.args,
    cwd: config.python.cwd,
    env: config.python.env,
    requestTimeoutMs: config.requestTimeoutMs,
    logger,
  });
  const app = createApp({ config, engine, logger });

  let server = null;
  let cleanupJob = null;
  let shuttingDown = false;

  function shutdown(reason, exitCode = 0) {
    if (shuttingDown) return;
    shuttingDown = true;
    logger.info('shutting down', { reason, exitCode });

    if (cleanupJob) cleanupJob.stop();

    const forceExit = setTimeout(() => {
      logger.error('graceful shutdown timed out');
      process.exit(1);
    }, config.shutdownTimeoutMs);
    if (typeof forceExit.unref === 'function') forceExit.unref();

    const finish = async () => {
      await engine.stop({ forceKillMs: 5000 });
      clearTimeout(forceExit);
      process.exit(exitCode);
    };

    if (!server) {
      finish();
      return;
    }

    server.close(() => {
      finish();
    });
    if (typeof server.closeIdleConnections === 'function') server.closeIdleConnections();
  }

  server = app.listen(config.port, config.host, () => {
    logger.info('server listening', {
      url: `http://${config.host}:${config.port}`,
      env: config.nodeEnv,
    });

    cleanupJob = startCleanupJob({ config, logger });
    engine.start();
  });

  // Slowloris / stuck-body protection. Keep headersTimeout below requestTimeout.
  server.requestTimeout = 120_000;
  server.headersTimeout = 20_000;
  server.keepAliveTimeout = 5_000;

  server.on('error', (error) => {
    logger.error('http server error', { error: error.message });
    shutdown('server-error', 1);
  });

  engine.on('ready', () => logger.info('worker ready'));
  engine.on('exit', ({ code, signal, expected }) => {
    if (expected || shuttingDown) return;
    logger.error('worker exited unexpectedly', { code, signal });
    shutdown('worker-exit', 1);
  });

  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));
}

main();
