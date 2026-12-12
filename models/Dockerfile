# Octa models API (:8001). Build context = repo root (needs contracts/ and data/):
#   docker build -f models/Dockerfile -t octa-models .
#   docker run -p 8001:8001 -e TWIN_URL=http://twin:8000 octa-models
# Tests: docker build --target test -f models/Dockerfile .  (the deploy runs them first)
FROM python:3.12-slim AS base
RUN pip install --no-cache-dir --disable-pip-version-check uv
WORKDIR /repo
COPY models/pyproject.toml models/uv.lock models/
RUN cd models && uv sync --frozen --no-dev --no-install-project
COPY contracts contracts
COPY data/map data/map
COPY data/scenarios data/scenarios
COPY data/history data/history
COPY models models
# history is versioned; calibrate + train at build time so the container starts in seconds
RUN cd models && OCTA_PUBLISH=0 uv run --frozen --no-dev python -m octa_models.seed --no-publish
ENV PORT=8001 TWIN_URL=http://twin:8000 OCTA_FIELD_LOG=/var/lib/models/field_log.jsonl \
    OCTA_CORRECTIONS=/var/lib/models/sizing_corrections.json
RUN mkdir -p /var/lib/models

FROM base AS test
RUN cd models && uv sync --frozen && OCTA_PUBLISH=0 OCTA_SUBSCRIBE=0 \
    OCTA_FIELD_LOG=/tmp/field_test.jsonl uv run --frozen pytest -q -p no:cacheprovider

FROM base
WORKDIR /repo/models
EXPOSE 8001
HEALTHCHECK --interval=30s --timeout=3s CMD python -c "import urllib.request; urllib.request.urlopen('http://127.0.0.1:8001/health', timeout=2)"
CMD ["sh", "-c", "exec .venv/bin/uvicorn octa_models.api:app --host 0.0.0.0 --port ${PORT} --log-level warning"]
