'use strict';

const { spawn } = require('node:child_process');
const { EventEmitter } = require('node:events');
const readline = require('node:readline');

const DEFAULT_REQUEST_TIMEOUT_MS = 30_000;

class EngineError extends Error {
  constructor(message, code) {
    super(message);
    this.name = 'EngineError';
    this.code = code;
  }
}

/**
 * Owns the long-lived kirkifier.py process and the line-delimited JSON
 * protocol spoken over its stdin/stdout.
 *
 * Protocol (one JSON object per line):
 *   -> {"request_id": "<uuid>", "target_path": "...", "output_path": "..."}
 *   <- {"status": "ready"}
 *   <- {"status": "ok", "request_id": "..."}
 *   <- {"error": "NO_FACES_DETECTED", "request_id": "..."}
 *
 * stderr is treated as logs only, never as protocol.
 */
class KirkEngine extends EventEmitter {
  constructor(options = {}) {
    super();

    this.command = options.command || process.env.PYTHON_BIN || 'python3';
    this.args = options.args || ['kirkifier.py'];
    this.cwd = options.cwd || process.cwd();
    this.env = options.env || process.env;
    this.requestTimeoutMs = options.requestTimeoutMs ?? DEFAULT_REQUEST_TIMEOUT_MS;
    this.lateResponseGraceMs = options.lateResponseGraceMs ?? 30_000;
    this.logger = options.logger || console;

    this.child = null;
    this.ready = false;
    this.stopping = false;
    this.pending = new Map();
    this._closed = true;
    this._readers = [];
  }

  get pendingCount() {
    return this.pending.size;
  }

  start() {
    if (this.child) return this;
    if (this.stopping) return this;

    const child = spawn(this.command, this.args, {
      cwd: this.cwd,
      env: this.env,
      stdio: ['pipe', 'pipe', 'pipe'],
    });

    this.child = child;
    this.ready = false;
    this._closed = false;

    this._readers = [
      readline.createInterface({ input: child.stdout, crlfDelay: Infinity }),
      readline.createInterface({ input: child.stderr, crlfDelay: Infinity }),
    ];
    this._readers[0].on('line', (line) => this._handleLine(line, 'stdout'));
    this._readers[1].on('line', (line) => this._handleLine(line, 'stderr'));

    // A broken pipe must never surface as an uncaught event.
    child.stdin.on('error', (error) => {
      this.logger.error(`[engine] stdin error: ${error.message}`);
      this.ready = false;
      this._rejectAll(new EngineError('Lost connection to kirkifier', 'ENGINE_STDIN_ERROR'));
    });

    for (const [streamName, stream] of [
      ['stdout', child.stdout],
      ['stderr', child.stderr],
    ]) {
      stream.on('error', (error) => {
        this.logger.error(`[engine] ${streamName} error: ${error.message}`);
        this.ready = false;
        this._rejectAll(
          new EngineError('Lost connection to kirkifier', 'ENGINE_STDIO_ERROR')
        );
        try {
          child.kill('SIGKILL');
        } catch {
          // The close handler will finish the shutdown.
        }
      });
    }

    const finish = (code, signal, spawnError) => {
      if (this._closed) return;
      this._closed = true;
      this.ready = false;
      this.child = null;
      this._closeReaders();

      const exited = new EngineError(
        spawnError ? `Failed to start kirkifier: ${spawnError.message}` : 'Kirkifier process exited',
        spawnError ? 'ENGINE_SPAWN_ERROR' : 'ENGINE_EXITED'
      );
      this._rejectAll(exited);
      this.emit('exit', { code, signal, expected: this.stopping, error: spawnError || null });
    };

    child.once('error', (error) => {
      this.logger.error(`[engine] ${error.message}`);
      finish(null, null, error);
    });
    child.once('close', (code, signal) => finish(code, signal, null));

    return this;
  }

  /**
   * Queue one job. Resolves with the engine response or rejects with an
   * EngineError whose `code` is either ENGINE_* or the Python error code.
   */
  request({ requestId, targetPath, outputPath, effect = 'kirk' }) {
    if (!this.child || this.child.stdin.destroyed || this.child.stdin.writableEnded || this._closed) {
      return Promise.reject(new EngineError('Kirkifier is not running', 'ENGINE_EXITED'));
    }
    if (!this.ready) {
      return Promise.reject(new EngineError('Kirkifier is still starting', 'ENGINE_NOT_READY'));
    }
    if (this.pending.has(requestId)) {
      return Promise.reject(new EngineError('Duplicate request id', 'DUPLICATE_REQUEST'));
    }

    const payload = JSON.stringify({
      request_id: requestId,
      target_path: targetPath,
      output_path: outputPath,
      effect,
    });

    return new Promise((resolve, reject) => {
      const entry = {
        resolve,
        reject,
        timeout: null,
        graceTimer: null,
        timedOut: false,
      };

      this.pending.set(requestId, entry);

      entry.timeout = setTimeout(() => {
        entry.timedOut = true;
        entry.timeout = null;
        // Keep the worker slot occupied until the late response arrives. If the
        // child never answers, kill it so the supervisor can start a clean one
        // instead of leaving the only worker permanently busy.
        entry.graceTimer = setTimeout(() => {
          if (this.pending.get(requestId) !== entry) return;
          this.pending.delete(requestId);
          this.logger.error('[engine] worker did not answer after hard timeout; killing it', {
            requestId,
          });
          if (!this.child) return;
          this.ready = false;
          this._rejectAll(
            new EngineError('Kirkifier became unresponsive', 'ENGINE_STUCK')
          );
          try {
            this.child.kill('SIGKILL');
          } catch {
            // The close handler will finish the shutdown.
          }
        }, this.lateResponseGraceMs);
        if (typeof entry.graceTimer.unref === 'function') entry.graceTimer.unref();
        reject(new EngineError('Kirkifier request timed out', 'ENGINE_TIMEOUT'));
      }, this.requestTimeoutMs);
      if (typeof entry.timeout.unref === 'function') entry.timeout.unref();

      const failWrite = (error) => {
        const pending = this.pending.get(requestId);
        if (!pending) return;
        this.pending.delete(requestId);
        clearTimeout(pending.timeout);
        if (pending.graceTimer) clearTimeout(pending.graceTimer);
        if (!pending.timedOut) {
          reject(new EngineError(`Failed to send job: ${error.message}`, 'ENGINE_WRITE_FAILED'));
        }
      };

      try {
        this.child.stdin.write(`${payload}\n`, (error) => {
          if (error) failWrite(error);
        });
      } catch (error) {
        failWrite(error);
      }
    });
  }

  /**
   * Ask the child to exit and resolve once it is gone (or after forceKillMs).
   */
  stop({ forceKillMs = 3000 } = {}) {
    if (!this.child) {
      this.stopping = false;
      return Promise.resolve();
    }

    this.stopping = true;
    this.ready = false;
    const child = this.child;

    this._rejectAll(new EngineError('Kirkifier is shutting down', 'ENGINE_STOPPED'));

    return new Promise((resolve) => {
      let settled = false;
      const finish = () => {
        if (settled) return;
        settled = true;
        this.stopping = false;
        clearTimeout(timer);
        resolve();
      };

      const timer = setTimeout(() => {
        child.kill('SIGKILL');
        finish();
      }, forceKillMs);
      if (typeof timer.unref === 'function') timer.unref();

      child.once('close', finish);
      if (!child.stdin.destroyed && !child.stdin.writableEnded) child.stdin.end();
    });
  }

  _handleLine(line, stream) {
    const text = line.trim();
    if (!text) return;

    let message;
    try {
      message = JSON.parse(text);
    } catch {
      // Python logs (warnings, tracebacks) are allowed on stderr; anything
      // unexpected is informative but must not break the protocol.
      const level = stream === 'stderr' ? 'error' : 'log';
      this.logger[level](`[engine:${stream}] ${text.slice(0, 500)}`);
      return;
    }

    if (message && message.status === 'ready' && !message.request_id) {
      if (!this.ready) {
        this.ready = true;
        this.emit('ready');
      }
      return;
    }

    const requestId = message && message.request_id;
    if (typeof requestId !== 'string' || !this.pending.has(requestId)) {
      this.logger.log(`[engine:${stream}] ${text.slice(0, 500)}`);
      return;
    }

    const entry = this.pending.get(requestId);
    if (!entry) {
      this.logger.log(`[engine:${stream}] ${text.slice(0, 500)}`);
      return;
    }

    this.pending.delete(requestId);
    clearTimeout(entry.timeout);
    if (entry.graceTimer) clearTimeout(entry.graceTimer);

    if (entry.timedOut) {
      this.logger.warn('[engine] late response after timeout', { requestId, stream });
      return;
    }

    if (message.error) {
      entry.reject(new EngineError(String(message.error), String(message.error)));
    } else {
      entry.resolve(message);
    }
  }

  _rejectAll(error) {
    for (const entry of this.pending.values()) {
      clearTimeout(entry.timeout);
      if (entry.graceTimer) clearTimeout(entry.graceTimer);
      if (!entry.timedOut) entry.reject(error);
    }
    this.pending.clear();
  }

  _closeReaders() {
    for (const reader of this._readers) reader.close();
    this._readers = [];
  }
}

module.exports = { KirkEngine, EngineError };
