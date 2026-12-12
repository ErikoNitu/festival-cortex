# Deploy automat (CI/CD)

**CI** (GitHub Actions, `.github/workflows/ci.yml`), la fiecare push și PR:
testele SeiiBot (`npm run check`), testele aplicației de tichete (`pytest`), build-ul frontend-ului și testul scriptului de deploy.

**CD** (`deploy/update.sh`, pe servere): un timer verifică `main` la 2 minute. Când apar commituri noi, fiecare server face doar partea lui:

| Server | Ce rulează | Se actualizează când se schimbă |
|---|---|---|
| CT 102 `seiibot` (pve1, 10.10.0.12) | SeiiBot (`/opt/seiibot`) și aplicația de tichete (`/opt/tickets`, :8000, hack.alexmicu.site) | `seiibot/`; `app/`, `tests/`, `requirements*` |
| CT 103 `octa` (pve1, 10.10.0.13) | aplicația Octa: `frontend/` în Docker, pe **:6767**; twin-ul (`twin/`) în Docker, pe **:8000**, și sub `/twin/` pe același domeniu | `frontend/`; `twin/`, `contracts/`, `data/` |

Pentru fiecare: întâi testele (la aplicație, build-ul imaginii, care include typecheck-ul), apoi înlocuiește codul și repornește **doar** serviciul schimbat.
Dacă ceva pică, producția rămâne cum era și commitul nu se reîncearcă până nu vine altul. Un commit doar cu docs nu repornește nimic.

Serverele **trag** codul din GitHub cu o cheie de deploy doar pentru citire. GitHub nu are acces la servere și nu ține nicio cheie de-a lor.
`.env`-urile, sesiunea WhatsApp (`/opt/seiibot/auth`) și baza de date (`/opt/tickets/data`) nu sunt atinse.

## Instalare (o singură dată, ca root pe fiecare server)

1. **Cheia de deploy**: `ssh-keygen -t ed25519 -N '' -C festival-deploy -f /root/.ssh/festival_deploy`.
   Owner-ul repo-ului o adaugă în GitHub: **Settings → Deploy keys → Add deploy key**, *fără* „Allow write access”.
   Aceeași cheie poate fi copiată pe mai multe servere (GitHub acceptă o cheie de deploy o singură dată per repo).
2. **Clona**:
   ```sh
   git init -b main /opt/src && cd /opt/src
   git remote add origin git@github.com:ErikoNitu/festival-cortex.git
   git config core.sshCommand 'ssh -i /root/.ssh/festival_deploy -o IdentitiesOnly=yes -o StrictHostKeyChecking=accept-new'
   mkdir -p deploy && cp <acest repo>/deploy/update.sh deploy/   # prima dată; apoi se actualizează singur
   ```
3. **Timerul**:
   ```sh
   cp deploy/festival-update.{service,timer} /etc/systemd/system/
   systemctl daemon-reload && systemctl enable --now festival-update.timer
   ```
   Fără fișierul `/var/lib/festival-update/deployed`, prima rulare testează și deployează tot ce are serverul instalat.

Pentru serverul aplicației Octa: un LXC cu `features: nesting=1,keyctl=1` și `apt install docker.io docker-buildx git curl`.
Rețeaua `lan10` are MTU 1450, deci în `/etc/docker/daemon.json`: `{"mtu": 1450}`.

## Folosire

| Ce | Comandă |
|---|---|
| Ce s-a întâmplat la ultimele update-uri | `journalctl -u festival-update -n 50` |
| Update acum, fără să aștepți timerul | `systemctl start festival-update` |
| Redeploy la tot, chiar fără commituri noi | `/opt/src/deploy/update.sh --force` |
| Oprește deploy-ul automat | `systemctl disable --now festival-update.timer` |
| Commitul aflat acum în producție | `cat /var/lib/festival-update/deployed` |
| Aplicația Octa: starea containerului | `docker ps`, `docker logs octa-frontend` |
| Twin: starea și evenimentele | `docker logs twin`, `curl localhost:8000/health`; datele sunt în volumul `twin-data` |
| SeiiBot ↔ twin | `/opt/seiibot/.env`: `TWIN_URL=http://10.10.0.13:8000`; telefoanele în `/opt/seiibot/data/phones.local.yaml` (`staff:id: 07…`, în afara git-ului, se reîncarcă singur) |

Deploy-ul manual de pe laptop (`seiibot/deploy/deploy.sh`) merge în continuare, dar următorul commit din `main` îl suprascrie.
