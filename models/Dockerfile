# Octa models API (:8001). Build from the repo root:
#   docker build -f models/Dockerfile -t octa-models .
#   docker run -p 8001:8001 -e TWIN_URL=http://twin:8000 octa-models
FROM python:3.12-slim
RUN pip install --no-cache-dir uv
WORKDIR /repo
COPY models/pyproject.toml models/uv.lock models/
RUN cd models && uv sync --frozen --no-dev --no-install-project
COPY contracts contracts
COPY data/map data/map
COPY data/scenarios data/scenarios
COPY data/history data/history
COPY models models
# history is versioned; calibrate + train at build time so the container starts fast
RUN cd models && OCTA_PUBLISH=0 uv run --no-dev python -m octa_models.seed --no-publish
ENV PORT=8001 TWIN_URL=http://twin:8000
EXPOSE 8001
WORKDIR /repo/models
CMD ["sh", "-c", "uv run --no-dev uvicorn octa_models.api:app --host 0.0.0.0 --port ${PORT}"]
