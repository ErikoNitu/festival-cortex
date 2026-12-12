#!/usr/bin/env bash
# CD pe server (root): aduce `main`, rulează testele și pune în producție doar ce s-a schimbat.
# Fiecare server face doar ce găsește instalat la el:
#   SeiiBot          dacă există /opt/seiibot   (CT 102)
#   tichete          dacă există /opt/tickets   (CT 102)
#   aplicația Octa   dacă există docker         (CT 103), container pe portul 6767
#   twin             dacă există docker         (CT 103), container pe portul 8000 (SeiiBot îl folosește de pe CT 102)
#   models           dacă există docker         (CT 103), container pe portul 8001, lângă twin (TWIN_URL=http://twin:8000)
# Pornit de festival-update.timer la 2 minute; manual:
#   /opt/src/deploy/update.sh            # doar dacă main are commituri noi
#   /opt/src/deploy/update.sh --force    # redeploy la tot, și dacă nu s-a schimbat nimic
# Un commit picat la teste nu se reîncearcă până nu vine unul nou. Log: journalctl -u festival-update
set -euo pipefail

SRC=${SRC:-/opt/src}
BRANCH=${BRANCH:-main}
# Căile se pot schimba doar ca să testezi scriptul în afara serverului.
STATE=${STATE:-/var/lib/festival-update}
BOT_DIR=${BOT_DIR:-/opt/seiibot}
TICKETS_DIR=${TICKETS_DIR:-/opt/tickets}
UNIT_DIR=${UNIT_DIR:-/etc/systemd/system}
TICKETS_HEALTH=http://127.0.0.1:8000/login
WEB_PORT=${WEB_PORT:-6767}
TWIN_PORT=${TWIN_PORT:-8000}
MODELS_PORT=${MODELS_PORT:-8001}

# Tot scriptul e într-o funcție: bash o citește întreagă înainte să ruleze, așa că `git checkout`
# poate rescrie fișierul ăsta în timp ce rulează.
NEW=
main() {
  exec 9>"${LOCK:-/run/festival-update.lock}"
  flock -n 9 || { echo "alt update rulează deja"; exit 0; }
  mkdir -p "$STATE"
  cd "$SRC"
  git fetch -q origin "$BRANCH"
  local old force=${1:-}
  NEW=$(git rev-parse "origin/$BRANCH")
  new=$NEW
  old=$(cat "$STATE/deployed" 2>/dev/null || true)
  if [ "$force" != --force ]; then
    [ "$new" = "$old" ] && exit 0
    [ "$new" = "$(cat "$STATE/failed" 2>/dev/null || true)" ] && exit 0
  fi
  echo "update ${old:0:7} -> ${new:0:7}"
  # Orice eșec de aici încolo (teste sau deploy) marchează commitul, ca să nu repornim serviciile la 2 minute.
  trap '[ $? -eq 0 ] || { echo "EȘUAT la ${NEW:0:7}"; echo "$NEW" >"$STATE/failed"; }' EXIT
  git checkout -q --force --detach "$new"
  git clean -qfdx -e node_modules -e .venv-test

  local changed
  if [ -z "$old" ] || [ "$force" = --force ] || ! git cat-file -e "$old^{commit}" 2>/dev/null; then
    changed=all
  else
    changed=$(git diff --name-only "$old" "$new")
  fi
  touches() { [ "$changed" = all ] || grep -qE "$1" <<<"$changed"; }

  # Întâi toate testele, apoi deploy: dacă pică ceva, nu se schimbă nimic în producție.
  local bot=0 app=0 web=0 twin=0 models=0
  [ -d "$BOT_DIR" ] && touches '^seiibot/' && bot=1
  [ -d "$TICKETS_DIR" ] && touches '^(app/|requirements|tests/|seiibot/deploy/tickets\.service)' && app=1
  # Un container care lipsește se deployează chiar dacă fișierele lui nu s-au schimbat: la primul
  # deploy al unei componente noi rulează încă scriptul vechi (bash l-a citit înainte de checkout),
  # care nu o cunoaște, iar rulările următoare văd doar diff-ul de la ultimul deploy.
  missing() { ! docker container inspect "$1" >/dev/null 2>&1; }
  command -v docker >/dev/null && { touches '^frontend/' || missing octa-frontend; } && web=1
  command -v docker >/dev/null && { touches '^(twin/|contracts/|data/|\.dockerignore)' || missing twin; } && twin=1
  command -v docker >/dev/null && { touches '^(models/|contracts/|data/|\.dockerignore)' || missing models; } && models=1
  if [ $bot = 0 ] && [ $app = 0 ] && [ $web = 0 ] && [ $twin = 0 ] && [ $models = 0 ]; then echo "nimic de deploy-at pe serverul ăsta"; echo "$new" >"$STATE/deployed"; exit 0; fi

  [ $bot = 0 ] || test_bot || { echo "teste SeiiBot picate: nimic nu s-a schimbat în producție"; exit 1; }
  [ $app = 0 ] || test_app || { echo "teste tichete picate: nimic nu s-a schimbat în producție"; exit 1; }
  # Build-ul imaginii include typecheck-ul (tsc -b); dacă pică, containerul vechi rulează mai departe.
  [ $web = 0 ] || build_web || { echo "build aplicație picat: nimic nu s-a schimbat în producție"; exit 1; }
  [ $twin = 0 ] || build_twin || { echo "teste/build twin picate: nimic nu s-a schimbat în producție"; exit 1; }
  [ $models = 0 ] || build_models || { echo "teste/build models picate: nimic nu s-a schimbat în producție"; exit 1; }
  [ $app = 1 ] && deploy_app
  [ $bot = 1 ] && deploy_bot
  [ $twin = 1 ] && deploy_twin
  [ $models = 1 ] && deploy_models
  [ $web = 1 ] && deploy_web
  echo "$new" >"$STATE/deployed"
  rm -f "$STATE/failed"
  echo "gata: ${new:0:7} în producție (bot=$bot, tichete=$app, aplicație=$web, twin=$twin, models=$models)"
}

test_bot() {
  echo "== SeiiBot: typecheck + teste + build"
  (cd "$SRC/seiibot" && npm ci --no-audit --no-fund --loglevel=error && npm run check && npm run build)
}

test_app() {
  echo "== tichete: pytest"
  { [ -d "$SRC/.venv-test" ] || python3 -m venv "$SRC/.venv-test"; } &&
    "$SRC/.venv-test/bin/pip" install -q --disable-pip-version-check -r "$SRC/requirements-dev.txt" &&
    (cd "$SRC" && .venv-test/bin/python -m pytest -q tests) # doar tichetele; twin are testele lui, în imaginea Docker
}

deploy_bot() {
  echo "== SeiiBot: deploy"
  local dst=$BOT_DIR
  rm -rf "$dst/dist" "$dst/prompt"
  cp -r "$SRC/seiibot/dist" "$SRC/seiibot/prompt" "$SRC/seiibot/package.json" "$SRC/seiibot/package-lock.json" "$dst/"
  (cd "$dst" && npm ci --omit=dev --no-audit --no-fund --loglevel=error)
  cp "$SRC/seiibot/deploy/seiibot.service" "$UNIT_DIR/"
  systemctl daemon-reload
  systemctl restart seiibot
  sleep 5
  systemctl is-active --quiet seiibot || { echo "seiibot nu a pornit după deploy"; return 1; }
}

deploy_app() {
  echo "== tichete: deploy"
  local dst=$TICKETS_DIR
  rm -rf "$dst/app"
  cp -r "$SRC/app" "$SRC/requirements.txt" "$dst/"
  chmod -R go+rX "$dst/app"
  "$dst/.venv/bin/pip" install -q --disable-pip-version-check -r "$dst/requirements.txt"
  cp "$SRC/seiibot/deploy/tickets.service" "$UNIT_DIR/"
  systemctl daemon-reload
  systemctl restart tickets
  healthy "$TICKETS_HEALTH" || { echo "aplicația de tichete nu răspunde după deploy"; return 1; }
}

build_web() {
  echo "== aplicația Octa: docker build"
  # --network=host: rețeaua serverului are MTU 1450, iar bridge-ul Docker blochează descărcările mari.
  docker build --network=host -q -t octa-frontend:latest "$SRC/frontend" >/dev/null
}

deploy_web() {
  echo "== aplicația Octa: container nou pe :$WEB_PORT"
  docker rm -f octa-frontend >/dev/null 2>&1 || true
  octa_network
  docker run -d --name octa-frontend --restart unless-stopped --network octa -p "$WEB_PORT:6767" octa-frontend:latest >/dev/null
  docker image prune -f >/dev/null
  healthy "http://127.0.0.1:$WEB_PORT/" || { echo "aplicația Octa nu răspunde după deploy"; return 1; }
}

# Răspunde (orice cod sub 500) în maxim 20 de secunde.
# Rețeaua comună twin + aplicație, cu MTU-ul bridge-ului implicit (din /etc/docker/daemon.json: 1450 pe lan10).
# Cu MTU 1500, răspunsurile mari (ex. /entities, 2,5 MB) se blochează între servere.
octa_network() {
  docker network inspect octa >/dev/null 2>&1 && return 0
  local mtu
  mtu=$(docker network inspect bridge --format '{{index .Options "com.docker.network.driver.mtu"}}' 2>/dev/null || true)
  docker network create ${mtu:+--opt com.docker.network.driver.mtu=$mtu} octa >/dev/null
}

build_twin() {
  echo "== twin: teste + docker build"
  # Imaginea care rulează acum rămâne ca rezervă, dacă cea nouă nu pornește.
  docker image inspect octa-twin:latest >/dev/null 2>&1 && docker tag octa-twin:latest octa-twin:previous
  docker build --network=host -q --target test -f "$SRC/twin/Dockerfile" "$SRC" >/dev/null &&
    docker build --network=host -q -t octa-twin:latest -f "$SRC/twin/Dockerfile" "$SRC" >/dev/null
}

deploy_twin() {
  echo "== twin: container nou pe :$TWIN_PORT"
  octa_network
  docker rm -f twin >/dev/null 2>&1 || true
  # Volumul twin-data ține evenimentele între deploy-uri.
  run_twin() { docker run -d --name twin --restart unless-stopped --network octa -p "$TWIN_PORT:8000" -v twin-data:/var/lib/twin "$1" >/dev/null; }
  run_twin octa-twin:latest
  if ! healthy "http://127.0.0.1:$TWIN_PORT/health"; then
    echo "twin-ul nu răspunde după deploy: pornesc versiunea dinainte"
    docker rm -f twin >/dev/null 2>&1 || true
    docker image inspect octa-twin:previous >/dev/null 2>&1 && run_twin octa-twin:previous
    return 1
  fi
  docker image prune -f >/dev/null
}

build_models() {
  echo "== models: teste + docker build"
  docker image inspect octa-models:latest >/dev/null 2>&1 && docker tag octa-models:latest octa-models:previous
  docker build --network=host -q --target test -f "$SRC/models/Dockerfile" "$SRC" >/dev/null &&
    docker build --network=host -q -t octa-models:latest -f "$SRC/models/Dockerfile" "$SRC" >/dev/null
}

deploy_models() {
  echo "== models: container nou pe :$MODELS_PORT"
  octa_network
  docker rm -f models >/dev/null 2>&1 || true
  # /etc/octa/models.env (opțional, nu e în git): TICKETS_URL, TICKETS_EMAIL, TICKETS_PASSWORD
  # pentru bucla tichete închise -> model. Volumul models-field ține jurnalul de teren.
  local envf=(); [ -f /etc/octa/models.env ] && envf=(--env-file /etc/octa/models.env)
  run_models() { docker run -d --name models --restart unless-stopped --network octa -p "$MODELS_PORT:8001" \
    -e TWIN_URL=http://twin:8000 -e OCTA_FIELD_LOG=/var/lib/models/field_log.jsonl "${envf[@]}" \
    -v models-field:/var/lib/models "$1" >/dev/null; }
  run_models octa-models:latest
  if ! healthy "http://127.0.0.1:$MODELS_PORT/health"; then
    echo "models nu răspunde după deploy: pornesc versiunea dinainte"
    docker rm -f models >/dev/null 2>&1 || true
    docker image inspect octa-models:previous >/dev/null 2>&1 && run_models octa-models:previous
    return 1
  fi
  docker image prune -f >/dev/null
}

healthy() {
  local i code
  for i in 1 2 3 4 5 6 7 8 9 10; do
    sleep 2
    code=$(curl -s -o /dev/null -w '%{http_code}' --max-time 5 "$1" || true)
    [ "${code:-0}" -ge 200 ] && [ "$code" -lt 500 ] && return 0
  done
  return 1
}

main "$@"
