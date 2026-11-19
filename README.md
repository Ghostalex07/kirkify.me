# Facemix

Upload a photo and every face in it gets swapped with the effect you pick
(Kirk or MrBeast). It is a joke site, but the plumbing (queue, worker,
cleanup, container) is production-shaped.

> **Original project:** [Kirkify.me](https://github.com/dylanoonk/kirkify.me)
> was created by **Dylan Oonk** and is MIT licensed. This repository is a
> modified version; it is not the original project and is not maintained by
> Dylan.

## How it works

```
Browser (public/)
   │ POST /api/upload, multipart field "image"
   ▼
Express app (src/app.js, port 3000)
   │ JSON line over stdin          ▲ JSON line over stdout
   ▼                               │
Python worker (kirkifier.py)  ──────┘
   │ InsightFace detector + inswapper_128.onnx
   ▼
uploads/output/kirkified_<uuid>.jpg  →  GET /uploads/output/...
```

- `server.js` is the composition root: configuration, worker, server, cleanup
  timer and graceful shutdown.
- `src/app.js` wires Express (static files, security headers, health, upload
  route, 404 and error handling) and is importable by tests.
- `src/engine.js` owns the long-lived Python child process: line-delimited JSON,
  request timeouts, crash handling and back-pressure. Models are loaded once at
  startup, not per request.
- `src/routes/upload.js` validates the upload, enforces the worker gate and
  always deletes the temporary file in a `finally` block. Supported effects
  are `kirk`, `beast`, `tamames`, `speed`, `willyrex`, `netanyahu`, `vegeta777`,
  `vinicius`, `yamal`, `rosalia`, `elonmusk`, `rubius` and `listo`.
- `kirkifier.py` detects faces with `buffalo_l`, preloads every effect's source
  faces once, and swaps every detected face. It only accepts paths inside
  `uploads/temp` and `uploads/output`.

Uploads are validated by MIME type **and magic bytes**, queued for the single
Python worker (at most 4 jobs), rate-limited to 10 requests/minute per IP, and
deleted after one hour. Only `uploads/output` is served statically;
`uploads/temp` is never public. Faces are limited to **10** per photo (`MAX_FACES`).

## Quick start (Docker)

```bash
docker compose up -d --build
# http://localhost:3000
curl -fsS http://localhost:3000/healthz
```

The first build downloads ~850 MB of models (`inswapper_128.onnx` + `buffalo_l`)
and compiles the InsightFace Cython extension. The image runs as the non-root
`node` user, is read-only apart from the `uploads` volume and `/tmp`, and has an
HTTP healthcheck. Set `INSWAPPER_URL` as a build arg to use a mirror.

## Local development

Requirements: Node.js >= 20, Python 3.11, `libgomp1`.

```bash
python3 -m venv .venv && . .venv/bin/activate
pip install -r requirements.txt

npm ci
curl -fsSL -o inswapper_128.onnx https://bk4vz20t6s.ufs.sh/f/5eVwDsd8R3jL5kumGF8R3jLVwUJfdOu8cQ4ymMqAFeW7zrEX
python kirkifier.py init   # downloads buffalo_l into ~/.insightface
npm start
```

`python kirkifier.py init` only downloads and initializes the models, then exits.

## Tests and checks

```bash
npm test                    # node:test: engine protocol, HTTP routes, config, cleanup, signatures, frontend hooks
npm run lint                # ESLint (flat config, Node + browser globals)
npm run test:coverage       # node:test built-in coverage
python3 -m py_compile kirkifier.py

# Against a running instance (after docker compose up -d):
./scripts/smoke.sh http://localhost:3000
```

The test suite uses a fake Python engine, so it runs without the ML stack or
downloaded models. `scripts/smoke.sh` performs a real upload with
`kirks/kirk_1.jpg` and checks health, static serving, result download and the
`uploads/temp` isolation.

CI runs lint, tests and the Python compile check on every push and pull
request. On `main` it also builds the full container image with Buildx cache.
Dependabot is configured for npm, Docker and GitHub Actions.

## Configuration

| Variable | Default | Purpose |
| --- | --- | --- |
| `PORT` | `3000` | HTTP port |
| `HOST` | `0.0.0.0` | Bind address |
| `NODE_ENV` | `development` | `production` enables info logging |
| `LOG_LEVEL` | `debug` (`info` in production) | `debug`, `info`, `warn`, `error`, `silent` |
| `TRUST_PROXY` | `false` | Express `trust proxy` value (hops or subnet) |
| `MAX_FILE_SIZE_BYTES` | `10485760` | Upload limit (10 MB) |
| `MAX_PENDING_REQUESTS` | `4` | Jobs queued in the Python worker |
| `MAX_CONCURRENT_UPLOADS` | `8` | In-flight upload bodies / temp files |
| `MAX_CONCURRENT_UPLOADS_PER_IP` | `2` | Concurrent uploads per client |
| `RATE_LIMIT_WINDOW_MS` | `60000` | Rate-limit window |
| `RATE_LIMIT_MAX_REQUESTS` | `10` | Uploads per client per window |
| `REQUEST_TIMEOUT_MS` | `30000` | Per-job worker timeout |
| `UPLOAD_RETENTION_MS` | `3600000` | Age at which temp/output files are removed |
| `CLEANUP_INTERVAL_MS` | `600000` | Cleanup timer interval (never above retention) |
| `SHUTDOWN_TIMEOUT_MS` | `12000` | Graceful shutdown deadline |
| `PYTHON_BIN` | `python3` | Interpreter used to spawn the worker |
| `INSIGHTFACE_HOME` | `~/.insightface` | Model cache (`buffalo_l`) |
| `INSWAPPER_MODEL` | `./inswapper_128.onnx` | Face-swap model path |
| `INSIGHTFACE_CTX_ID` | `-1` | `-1` = CPU, `>= 0` = GPU id |
| `MAX_IMAGE_PIXELS` | `30000000` | Decode limit (decompression-bomb guard) |
| `MAX_OUTPUT_SIDE` | `3000` | Downscale target to this longest side |
| `MAX_FACES` | `10` | Maximum faces swapped per image |
| `TIMEOUT_OUTPUT_GRACE_MS` | `60000` | Delay before deleting a timed-out result |
| `GENERIC_ERROR_MESSAGE` | see `src/config.js` | Message for unexpected failures |
| `NO_FACES_DETECTED_ERROR_MESSAGE` | see `src/config.js` | Message when no face is found |
| `FILE_TOO_LARGE_MESSAGE` | see `src/config.js` | Override the 413 message |

Numeric variables are validated at startup: an invalid value aborts the process
instead of silently disabling a limit.

## API

`POST /api/upload` — multipart/form-data, fields `image` (JPEG, PNG or WebP,
max 10 MB) and optional `effect` (`kirk`, `beast`, `tamames`, `speed`,
`willyrex`, `netanyahu`, `vegeta777`, `vinicius`, `yamal`, `rosalia`,
`elonmusk`, `rubius` or `listo`).

```json
{ "success": true, "outputPath": "/uploads/output/kirkified_<uuid>.jpg", "originalName": "me.jpg" }  (or mrbeastified_<uuid>.jpg)
```

Errors return `{ "success": false, "error": "..." }` with `400` (missing or
unexpected field), `413` (too large), `415` (not a real image), `422` (no faces),
`429` (rate limited), `503` (worker warming up / busy) or `504` (processing
timeout).

`GET /healthz` — `200` when the worker is ready, `503` otherwise. The body
includes `status`, `version`, `pendingRequests`, `activeUploads` and
`uptimeSeconds`.

Every response includes `X-Request-Id`; pass a valid `X-Request-Id` request
header to correlate it with your own traces.

## Security notes

- Magic-byte validation happens after the upload is written, before the worker
  sees the file. The original filename is never used on disk.
- The temp directory is not mounted as static content, and result files use
  random UUID names.
- CSP, `nosniff`, `DENY` framing, COOP/CORP, `Permissions-Policy` and
  `X-Permitted-Cross-Domain-Policies` are set globally.
- HSTS is emitted when the request arrives over HTTPS (directly or behind a
  trusted proxy).
- The container runs as non-root with a read-only root filesystem in Compose.
- Rate limiting is in memory and per process; configure `TRUST_PROXY` when
  running behind a reverse proxy.
- `/privacy.html` explains temporary retention, result-link exposure and the
  lack of analytics/tracking cookies.

## Project layout

| Path | Role |
| --- | --- |
| `server.js` | Composition root: config, worker, HTTP server, cleanup, shutdown |
| `src/config.js` | Environment parsing and validation |
| `src/app.js` | Express app factory (importable by tests) |
| `src/engine.js` | Python worker protocol and lifecycle |
| `src/routes/` | Health and upload endpoints |
| `src/middleware/` | Rate limit, upload parsing, request context, security headers |
| `src/maintenance.js` | Temp/output retention job |
| `src/lib/` | Image signature and filename helpers |
| `test/` | `node:test` suite + fake engine fixture |
| `public/` | Static frontend (no build step) |
| `kirks/` | Source faces |
| `Dockerfile` | Multi-stage build (Python deps, models, Node deps, runtime) |
| `docker-compose.yml` | Hardened runtime with persistent uploads volume |

## Known limitations

- One Python worker processes jobs sequentially; the HTTP queue caps in-flight
  work at four and rejects the rest with `503`.
- `inswapper_128.onnx` is downloaded at build time from a public file host. The
  Dockerfile pins its SHA-256, and `INSWAPPER_URL` can point at a mirror.
- A job that exceeds the timeout keeps running in the worker until the hard
  grace period expires, then the worker is restarted. Its output is removed
  shortly afterwards; the HTTP response has already failed.
- The in-memory rate limiter is per container. Behind a reverse proxy, set
  `TRUST_PROXY` or all clients share one bucket.
- There is no authentication: results are protected only by unguessable UUID
  filenames and the one-hour retention window.
- The frontend offers four 48 kbps mono MP3 tracks (Nightcore, Phonk, Persona 3
  and the original Spalexma song). Only the selected track is fetched, and audio
  loads only when the browser allows playback; mobile data/save-data is
  respected. The meme tracks are included for the joke site; rights remain with
  their creators. The `beasts/*.jpg` images are from Wikimedia Commons (CC BY-SA)
  and require attribution if redistributed. Audio is YouTube-sourced and is
  **not recommended for a public repo**.
