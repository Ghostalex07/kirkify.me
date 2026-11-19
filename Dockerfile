# ---------------------------------------------------------------------------
# Python dependencies. Built on the same Debian release as the runtime so the
# venv's interpreter symlinks (/usr/bin/python3.11) stay valid.
# ---------------------------------------------------------------------------
FROM node:24-bookworm-slim AS python-deps

ENV PIP_DISABLE_PIP_VERSION_CHECK=1 \
    PIP_NO_CACHE_DIR=1

RUN apt-get update && apt-get install -y --no-install-recommends \
      python3 \
      python3-dev \
      python3-venv \
      build-essential \
    && rm -rf /var/lib/apt/lists/*

RUN python3 -m venv /opt/venv
ENV PATH="/opt/venv/bin:$PATH"

# insightface ships only an sdist and builds a Cython extension. Install the
# build toolchain first and disable build isolation so the extension is built
# against the pinned numpy 1.26 headers instead of a fresh numpy 2.x.
COPY requirements.txt /tmp/requirements.txt
RUN --mount=type=cache,target=/root/.cache/pip \
    pip install --upgrade pip setuptools wheel \
    && pip install "numpy==1.26.4" "cython>=3,<4" \
    && pip install --no-build-isolation -r /tmp/requirements.txt

# ---------------------------------------------------------------------------
# Model artifacts. Downloaded once at build time, never at runtime.
# ---------------------------------------------------------------------------
FROM python-deps AS models

ENV INSIGHTFACE_HOME=/opt/insightface

RUN apt-get update && apt-get install -y --no-install-recommends \
      curl \
      ca-certificates \
    && rm -rf /var/lib/apt/lists/*

ARG INSWAPPER_URL=https://bk4vz20t6s.ufs.sh/f/5eVwDsd8R3jL5kumGF8R3jLVwUJfdOu8cQ4ymMqAFeW7zrEX

RUN mkdir -p /opt/insightface/models \
    && curl -fsSL --retry 3 --retry-delay 2 --proto '=https' \
         -o /opt/inswapper_128.onnx "$INSWAPPER_URL" \
    && test -s /opt/inswapper_128.onnx

# Pin the model bytes: a compromised download host must not be able to swap
# the ONNX graph silently.
RUN echo "e4a3f08c753cb72d04e10aa0f7dbe3deebbf39567d4ead6dce08e98aa49e16af  /opt/inswapper_128.onnx" \
    | sha256sum -c -

# FaceAnalysis triggers the buffalo_l download on construction.
RUN python3 - <<'PY'
from pathlib import Path
from insightface.app import FaceAnalysis

FaceAnalysis(name="buffalo_l", root="/opt/insightface")

model_dir = Path("/opt/insightface/models/buffalo_l")
assert model_dir.is_dir(), f"missing model directory: {model_dir}"
for name in ("det_10g.onnx", "w600k_r50.onnx"):
    assert (model_dir / name).is_file(), f"missing model file: {name}"
PY

# ---------------------------------------------------------------------------
# Node dependencies (production only).
# ---------------------------------------------------------------------------
FROM node:24-bookworm-slim AS node-deps

WORKDIR /app
COPY package.json package-lock.json ./
RUN --mount=type=cache,target=/root/.npm npm ci --omit=dev

# ---------------------------------------------------------------------------
# Runtime.
# ---------------------------------------------------------------------------
FROM node:24-bookworm-slim AS runtime

# libgomp1 is required by onnxruntime. opencv is the headless wheel, so no X11
# or GL libraries are needed.
RUN apt-get update && apt-get install -y --no-install-recommends \
      python3 \
      libgomp1 \
    && rm -rf /var/lib/apt/lists/* \
    && rm -rf /usr/local/lib/node_modules/npm \
              /usr/local/lib/node_modules/corepack \
              /usr/local/bin/npm \
              /usr/local/bin/npx \
              /usr/local/bin/corepack

ENV NODE_ENV=production \
    PORT=3000 \
    PYTHONUNBUFFERED=1 \
    PYTHONDONTWRITEBYTECODE=1 \
    MPLCONFIGDIR=/tmp/matplotlib \
    NO_ALBUMENTATIONS_UPDATE=1 \
    PATH="/opt/venv/bin:$PATH" \
    INSIGHTFACE_HOME=/opt/insightface \
    INSIGHTFACE_CTX_ID=-1

WORKDIR /app

COPY --from=node-deps /app/node_modules ./node_modules
COPY --from=python-deps /opt/venv /opt/venv
COPY --from=models /opt/insightface /opt/insightface
COPY --from=models /opt/inswapper_128.onnx ./inswapper_128.onnx

# The build context may live on a host with restrictive directory modes, so
# copy the application as the runtime user explicitly.
COPY --chown=node:node package.json server.js kirkifier.py ./
COPY --chown=node:node src ./src
COPY --chown=node:node public ./public
COPY --chown=node:node kirks ./kirks
COPY --chown=node:node beasts ./beasts
COPY --chown=node:node tamames ./tamames
COPY --chown=node:node speed ./speed
COPY --chown=node:node willyrex ./willyrex
COPY --chown=node:node netanyahu ./netanyahu
COPY --chown=node:node vegeta777 ./vegeta777
COPY --chown=node:node vinicius ./vinicius
COPY --chown=node:node yamal ./yamal
COPY --chown=node:node rosalia ./rosalia
COPY --chown=node:node elonmusk ./elonmusk
COPY --chown=node:node rubius ./rubius
COPY --chown=node:node listo ./listo
RUN test -f beasts/beast_0.jpg && test -f tamames/tamames_0.jpg && test -f speed/speed_0.jpg && test -f willyrex/willyrex_0.jpg && test -f netanyahu/netanyahu_0.jpg && test -f vegeta777/vegeta777_0.jpg && test -f vinicius/vinicius_0.jpg && test -f yamal/yamal_0.jpg && test -f rosalia/rosalia_0.jpg && test -f elonmusk/elonmusk_0.jpg && test -f rubius/rubius_0.jpg && test -f listo/listo_0.jpg

RUN mkdir -p /app/uploads/temp /app/uploads/output \
    && chown -R node:node /app/uploads

USER node
EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=5s --start-period=120s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||3000)+'/healthz').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

CMD ["node", "server.js"]
