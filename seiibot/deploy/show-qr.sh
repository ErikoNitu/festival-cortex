#!/bin/sh
# Afișează QR-ul de login al botului din CT 102 (pve1) ca imagine care se actualizează singură. Rulează local.
# Trage QR-ul curent din CT 102 și îl randează ca PNG; se oprește când botul se conectează.
S=${TMPDIR:-/tmp}; last=""; ( sleep 3; xdg-open "$S/seiibot-qr.png" >/dev/null 2>&1 ) &
while :; do
  st=$(ssh -o BatchMode=yes home-pve1 'pct exec 102 -- sh -c "cat /opt/seiibot/data/qr.txt; echo; ls -A /opt/seiibot/data | grep -c heartbeat"' 2>/dev/null)
  qr=$(echo "$st" | head -1); hb=$(echo "$st" | tail -1)
  [ "$hb" = "1" ] && { echo CONNECTED; exit 0; }
  if [ -n "$qr" ] && [ "$qr" != "$last" ]; then
    python3 -I -c 'import qrcode,sys; qrcode.make(sys.argv[1], box_size=12, border=4).save(sys.argv[2])' "$qr" "$S/qr.tmp.png" && mv "$S/qr.tmp.png" "$S/seiibot-qr.png"
    last=$qr; echo "QR updated $(date +%T)"
  fi
  sleep 2
done
