# syntax=docker/dockerfile:1
# The ticket app in one image: the board is built from web/ (Node, first stage), the server is
# FastAPI (Python, second stage). Listens on 6767. Data in /data (mount a volume there).
#
#   docker compose up -d --build        (see docker-compose.yml and README.md, "Deploy cu Docker")

# ---------- 1. the board: web/ → app/static ----------
FROM node:22-alpine AS web
WORKDIR /build/web
COPY web/package.json web/package-lock.json ./
# The npm cache survives between builds on the same host, so rebuilds after a git pull are quick.
RUN --mount=type=cache,target=/root/.npm npm ci --no-audit --no-fund
COPY web/ ./
# vite.config.ts writes the build to ../app/static
RUN npm run build

# ---------- 2. the server ----------
FROM python:3.13-slim

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PIP_DISABLE_PIP_VERSION_CHECK=1 \
    DB_PATH=/data/tickets.db \
    PORT=6767

WORKDIR /srv
COPY requirements.txt ./
# Downloads are cached on the build host (not in the image), so rebuilds don't fetch everything again.
RUN --mount=type=cache,target=/root/.cache/pip pip install -r requirements.txt

COPY app/ ./app/
# The freshly built pages replace whatever build is committed in app/static.
COPY --from=web /build/app/static/ ./app/static/

# Not root. The data folder belongs to the app user, so a named volume mounted there is writable.
RUN useradd --system --uid 10001 --home-dir /srv --shell /usr/sbin/nologin tickets \
    && mkdir -p /data && chown tickets:tickets /data
USER tickets
VOLUME ["/data"]

EXPOSE 6767

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
    CMD python -c "import os, urllib.request; urllib.request.urlopen('http://127.0.0.1:' + os.environ.get('PORT', '6767') + '/health', timeout=4)" || exit 1

# --proxy-headers: behind a reverse proxy (nginx, Caddy, Traefik) set FORWARDED_ALLOW_IPS to the
# proxy's address so the app sees https and the real client; by default only 127.0.0.1 is trusted.
CMD ["sh", "-c", "exec uvicorn app.main:app --host 0.0.0.0 --port \"$PORT\" --proxy-headers"]
