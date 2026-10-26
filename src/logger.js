'use strict';

const LEVELS = Object.freeze({
  debug: 10,
  info: 20,
  warn: 30,
  error: 40,
  silent: 100,
});

function normalizeLevel(level) {
  return Object.hasOwn(LEVELS, level) ? level : 'info';
}

function stringify(entry) {
  try {
    return JSON.stringify(entry);
  } catch {
    return JSON.stringify({
      time: entry.time,
      level: entry.level,
      msg: entry.msg,
      logError: 'could not serialize log metadata',
    });
  }
}

/**
 * Small dependency-free structured logger. One JSON object per line keeps
 * Docker/aggregator output parseable without pulling in a logging framework.
 */
function createLogger({
  level = 'info',
  stream = process.stdout,
  errorStream = process.stderr,
  base = {},
} = {}) {
  const threshold = LEVELS[normalizeLevel(level)];

  function write(levelName, msg, meta) {
    if (LEVELS[levelName] < threshold) return;

    const entry = {
      ...base,
      ...meta,
      time: new Date().toISOString(),
      level: levelName,
      msg: String(msg),
    };
    const target = levelName === 'error' || levelName === 'warn' ? errorStream : stream;
    target.write(`${stringify(entry)}\n`);
  }

  const logger = {
    debug: (msg, meta) => write('debug', msg, meta),
    info: (msg, meta) => write('info', msg, meta),
    log: (msg, meta) => write('info', msg, meta),
    warn: (msg, meta) => write('warn', msg, meta),
    error: (msg, meta) => write('error', msg, meta),
    child: (bindings = {}) =>
      createLogger({ level, stream, errorStream, base: { ...base, ...bindings } }),
  };

  return logger;
}

module.exports = { createLogger, LEVELS };
