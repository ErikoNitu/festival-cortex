#!/bin/sh
# Build local + copiere în CT 102 (pve1) + npm ci + restart. Rulează din seiibot/: ./deploy/deploy.sh
set -eu
PVE=${PVE:-home-pve1}
CT=${CT:-102}
npm run build
tar c package.json package-lock.json prompt dist deploy/seiibot.service | ssh "$PVE" "pct exec $CT -- sh -c '
  set -e; cd /opt/seiibot && tar x --no-same-owner
  [ -f .env ] || printf \"BOT_NUMBER=\nOWNER_JID=\nPAIRING_MODE=qr\nTZ=Europe/Bucharest\nLOG_LEVEL=info\n\" > .env
  chmod 600 .env
  npm ci --omit=dev --no-audit --no-fund --loglevel=error
  mkdir -p auth data && chmod 700 auth && chown -R seiibot:seiibot auth data
  cp deploy/seiibot.service /etc/systemd/system/ && systemctl daemon-reload
  if [ -n \"\$(ls -A auth)\" ]; then systemctl enable --now seiibot && systemctl restart seiibot && echo restarted; else echo \"auth/ gol: fă pairing-ul (README)\"; fi
'"
