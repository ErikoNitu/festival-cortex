#!/bin/sh
# Deploy aplicația de tichete (din main) în CT 102, lângă SeiiBot. Rulează din seiibot/: ./deploy/deploy-tickets.sh [ref]
# Nu atinge serviciul seiibot. Tokenul nu se afișează niciodată.
set -eu
PVE=${PVE:-home-pve1}
CT=${CT:-102}
REF=${1:-origin/main}
git fetch -q origin main
echo "deploy $(git rev-parse --short "$REF")"
{ git -C "$(git rev-parse --show-toplevel)" archive --format=tar "$REF" app requirements.txt; tar c -C deploy --transform 's#^#deploy/#' tickets.service; } |
ssh "$PVE" "pct exec $CT -- sh -c '
  set -e
  command -v python3 >/dev/null && python3 -c \"import ensurepip, venv\" 2>/dev/null ||
    DEBIAN_FRONTEND=noninteractive apt-get install -y -qq python3-venv </dev/null >/dev/null 2>&1
  id tickets >/dev/null 2>&1 || useradd --system --home /opt/tickets --shell /usr/sbin/nologin tickets
  mkdir -p /opt/tickets && cd /opt/tickets
  rm -rf app && cat | tar x --no-same-owner --ignore-zeros
  mkdir -p data && chown tickets:tickets data && chmod 700 data
  if [ ! -f .env ]; then
    (umask 077; printf \"INTAKE_TOKEN=%s\nANTHROPIC_API_KEY=\nDB_PATH=/opt/tickets/data/tickets.db\n\" \"\$(python3 -c \"import secrets; print(secrets.token_urlsafe(32))\")\" > .env)
    echo \".env creat (token nou)\"
  fi
  grep -q \"^PUBLIC_URL=\" .env || echo \"PUBLIC_URL=https://hack.alexmicu.site\" >> .env
  chown tickets:tickets .env && chmod 600 .env
  [ -d .venv ] || python3 -m venv .venv
  chmod -R go+rX .venv app  # codul e al lui root, citibil de userul tickets
  .venv/bin/pip install -q --disable-pip-version-check -r requirements.txt
  # SeiiBot folosește același token (TICKETS_TOKEN = INTAKE_TOKEN); scris fără să-l afișăm.
  tok=\$(sed -n \"s/^INTAKE_TOKEN=//p\" .env)
  sed -i \"/^TICKETS_TOKEN=/d\" /opt/seiibot/.env && echo \"TICKETS_TOKEN=\$tok\" >> /opt/seiibot/.env
  sed -i \"/^TICKETS_URL=/d\" /opt/seiibot/.env && echo \"TICKETS_URL=http://127.0.0.1:8000\" >> /opt/seiibot/.env
  cp deploy/tickets.service /etc/systemd/system/ && systemctl daemon-reload
  systemctl enable -q tickets && systemctl restart tickets
  sleep 3
  systemctl is-active tickets
  python3 -c \"import urllib.request as u; print(\\\"GET /login ->\\\", u.urlopen(\\\"http://127.0.0.1:8000/login\\\", timeout=5).status)\"
'"
