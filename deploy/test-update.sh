#!/usr/bin/env bash
# Test pentru update.sh, fără server: repo „origin” fals + stub-uri pentru npm, systemctl și python3.
# Rulează: bash deploy/test-update.sh
set -euo pipefail
HERE=$(cd "$(dirname "$0")" && pwd)
T=$(mktemp -d); trap 'rm -rf "$T"' EXIT
mkdir -p "$T/bin" "$T/state" "$T/units" "$T/bot" "$T/tickets/.venv/bin"
LOG=$T/log
for c in npm systemctl docker; do
  printf '#!/bin/sh\necho "%s $*" >>%s\n[ "%s $1" = "npm run" ] && [ -n "${FAIL_TESTS:-}" ] && exit 1\n[ "%s $1" = "docker build" ] && [ -n "${FAIL_TESTS:-}" ] && exit 1\n[ "%s $1 $2" = "docker container inspect" ] && [ "$3" = "${MISSING:-}" ] && exit 1\nexit 0\n' "$c" "$LOG" "$c" "$c" "$c" >"$T/bin/$c"
done
# python3 -m venv DIR -> DIR/bin/{pip,python} care doar loghează; restul (health check) reușește.
cat >"$T/bin/python3" <<'STUB'
#!/bin/sh
echo "python3 $*" >>"$LOG"
if [ "$1 $2" = "-m venv" ]; then
  mkdir -p "$3/bin"
  for x in pip python; do printf '#!/bin/sh\necho "%s $*" >>"$LOG"\n' "$x" >"$3/bin/$x"; chmod +x "$3/bin/$x"; done
fi
exit 0
STUB
export LOG
printf '#!/bin/sh\necho "pip $*" >>%s\n' "$LOG" >"$T/tickets/.venv/bin/pip"
printf '#!/bin/sh\nprintf 200\n' >"$T/bin/curl"   # health check-urile răspund mereu
chmod +x "$T/bin/"* "$T/tickets/.venv/bin/pip"

git init -q --bare -b main "$T/origin.git"
git clone -q "$T/origin.git" "$T/work" 2>/dev/null
cd "$T/work"
git config user.email t@t; git config user.name t
mkdir -p seiibot/deploy seiibot/prompt seiibot/dist app frontend deploy
echo v1 >seiibot/dist/index.js; echo p >seiibot/prompt/x.md; echo '{}' >seiibot/package.json; echo '{}' >seiibot/package-lock.json
touch seiibot/deploy/seiibot.service seiibot/deploy/tickets.service requirements.txt requirements-dev.txt
echo a1 >app/main.py; echo f >frontend/x
cp "$HERE/update.sh" deploy/
commit() { git add -A && git commit -qm "$1" && git push -q origin HEAD:main 2>/dev/null; }
commit init
git clone -q "$T/origin.git" "$T/src" 2>/dev/null

run() { : >"$LOG"; PATH="$T/bin:$PATH" SRC=$T/src STATE=$T/state BOT_DIR=$T/bot TICKETS_DIR=$T/tickets UNIT_DIR=$T/units LOCK=$T/lock "$T/src/deploy/update.sh" "$@"; }
has() { grep -q "$1" "$LOG" || { echo "FAIL: lipsește '$1'"; cat "$LOG"; exit 1; }; }
hasnt() { ! grep -q "$1" "$LOG" || { echo "FAIL: nu trebuia '$1'"; cat "$LOG"; exit 1; }; }
ok() { echo "ok - $1"; }

run >/dev/null; has 'npm run check'; has 'python -m pytest'; has 'systemctl restart seiibot'; has 'systemctl restart tickets'; has 'docker run'
[ "$(cat "$T/state/deployed")" = "$(git rev-parse HEAD)" ]; [ -f "$T/bot/dist/index.js" ]; [ -f "$T/tickets/app/main.py" ]
ok "prima rulare: testează și deployează tot"

run >/dev/null; [ ! -s "$LOG" ] || { echo FAIL; cat "$LOG"; exit 1; }; ok "fără commituri noi: nu face nimic"

echo f2 >frontend/x; commit frontend; run >/dev/null; hasnt 'systemctl restart'; has 'docker build'; has 'docker run'
[ "$(cat "$T/state/deployed")" = "$(git rev-parse HEAD)" ]; ok "doar frontend: reconstruiește aplicația, nu atinge botul și tichetele"
: >"$LOG"; mkdir -p twin; echo t >twin/x; commit twin; run >/dev/null; has 'target test'; has 'name twin'; hasnt 'name octa-frontend'; hasnt 'systemctl restart'
ok "doar twin: teste + container twin nou, nu atinge aplicația și botul"

echo f3 >frontend/x; commit frontend-stricat
if FAIL_TESTS=1 run >/dev/null; then echo "FAIL: trebuia să iasă cu eroare"; exit 1; fi
hasnt 'docker run'; ok "build aplicație picat: containerul vechi rămâne"
echo f4 >frontend/x; commit frontend-reparat; run >/dev/null; has 'docker run'; ok "commit reparat: aplicația se deployează"

echo d >README.md; commit docs; run >/dev/null; hasnt 'systemctl restart'; hasnt 'docker build'; hasnt 'docker run'; ok "doar docs: nu face nimic"
echo d2 >README.md; commit docs-2; MISSING=models run >/dev/null; has 'name models'; hasnt 'name twin'; hasnt 'name octa-frontend'
ok "container lipsă (componentă nouă): se deployează chiar fără fișiere schimbate"

echo v2 >seiibot/dist/index.js; commit bot-stricat
if FAIL_TESTS=1 run >/dev/null; then echo "FAIL: trebuia să iasă cu eroare"; exit 1; fi
hasnt 'systemctl restart'; [ "$(cat "$T/bot/dist/index.js")" = v1 ]; [ "$(cat "$T/state/failed")" = "$(git rev-parse HEAD)" ]
ok "teste picate: producția rămâne neatinsă, commitul e marcat"

FAIL_TESTS=1 run >/dev/null; [ ! -s "$LOG" ]; ok "commitul picat nu se reîncearcă"

echo a2 >app/main.py; commit app; run >/dev/null; has 'systemctl restart tickets'; has 'systemctl restart seiibot'
[ "$(cat "$T/tickets/app/main.py")" = a2 ]; [ ! -f "$T/state/failed" ]
ok "commit nou după unul picat: deployează ce s-a schimbat de la ultimul deploy reușit"

echo a3 >app/main.py; commit app2; run >/dev/null; has 'systemctl restart tickets'; hasnt 'systemctl restart seiibot'; hasnt 'npm run check'
ok "doar app/: nu atinge botul"

run --force >/dev/null; has 'systemctl restart seiibot'; has 'systemctl restart tickets'; has 'docker run'; ok "--force: redeploy la tot"

rm -rf "$T/bot" "$T/tickets"; echo v9 >seiibot/dist/index.js; echo a9 >app/main.py; commit pe-ct103; run >/dev/null
hasnt 'systemctl'; hasnt 'npm'; ok "server doar cu docker (CT 103): ignoră botul și tichetele"
