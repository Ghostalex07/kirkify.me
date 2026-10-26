'use strict';

// Minimal stand-in for kirkifier.py used by the engine tests. It speaks the
// same line-delimited JSON protocol but never touches the ML stack.

const readline = require('node:readline');

process.stdout.write(`${JSON.stringify({ status: 'ready' })}\n`);

const rl = readline.createInterface({ input: process.stdin });

function reply(requestId, payload, stream = process.stdout) {
  stream.write(`${JSON.stringify({ ...payload, request_id: requestId })}\n`);
}

rl.on('line', (line) => {
  const request = JSON.parse(line);
  const target = String(request.target_path);

  if (target.includes('crash')) {
    process.exit(3);
  }

  if (target.includes('no-faces')) {
    reply(request.request_id, { error: 'NO_FACES_DETECTED' });
    return;
  }

  if (target.includes('stderr-error')) {
    reply(request.request_id, { error: 'IMAGE_TOO_LARGE' }, process.stderr);
    return;
  }

  if (target.includes('slow')) {
    setTimeout(() => reply(request.request_id, { status: 'ok' }), 300);
    return;
  }

  if (target.includes('partial')) {
    const payload = JSON.stringify({ status: 'ok', request_id: request.request_id });
    process.stdout.write(payload.slice(0, 10));
    setTimeout(() => process.stdout.write(`${payload.slice(10)}\n`), 30);
    return;
  }

  const batch = target.match(/batch-(\d+)/);
  if (batch) {
    setTimeout(() => reply(request.request_id, { status: 'ok' }), Number(batch[1]));
    return;
  }

  reply(request.request_id, { status: 'ok' });
});
