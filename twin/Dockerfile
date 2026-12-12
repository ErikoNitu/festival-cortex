# Twin-ul (digital twin), pe portul 8000. Contextul de build e rădăcina repo-ului (are nevoie de contracts/ și data/):
#   docker build -f twin/Dockerfile -t octa-twin .
#   docker run -d -p 8000:8000 -v twin-data:/var/lib/twin octa-twin
FROM python:3.12-slim AS base
WORKDIR /app
COPY contracts/py /app/contracts/py
COPY twin/pyproject.toml /app/twin/pyproject.toml
COPY twin/twin /app/twin/twin
RUN pip install --no-cache-dir --disable-pip-version-check /app/contracts/py /app/twin
COPY contracts /app/contracts
COPY data /app/data
ENV OCTA_ROOT=/app TWIN_DB_PATH=/var/lib/twin/twin.db
RUN mkdir -p /var/lib/twin

# Testele: docker build --target test (deploy-ul le rulează înainte să schimbe containerul).
FROM base AS test
RUN pip install --no-cache-dir --disable-pip-version-check pytest httpx
COPY twin/tests /app/twin/tests
RUN cd /app/twin && TWIN_DB_PATH=:memory: python -m pytest -q -p no:cacheprovider

FROM base
EXPOSE 8000
HEALTHCHECK --interval=30s --timeout=3s CMD python -c "import urllib.request; urllib.request.urlopen('http://127.0.0.1:8000/health', timeout=2)"
CMD ["uvicorn", "twin.main:app", "--host", "0.0.0.0", "--port", "8000", "--log-level", "warning"]
