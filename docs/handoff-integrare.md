# Handoff: cum legăm totul

Starea la 12 decembrie 2026, după ce toate branch-urile au fost unite în `main`. Pentru toată echipa. Fiecare secțiune spune cine o face.

## Unde suntem

Toate piesele sunt pe `main`, dar încă nu vorbesc între ele.

| Piesă | Folder | Rulează azi | Legată de |
|---|---|---|---|
| Site-ul principal (Cortex) | `frontend/` | CT 103, :6767, mountainthankyou.alexmicu.site | **nimic**: rulează pe date demo în browser (`VITE_API_MODE=mock`) |
| Twin | `twin/` | **nicăieri** | nimic |
| Models | `models/` | **nicăieri** | twin, prin evenimente, dar twin-ul nu e pornit |
| Aplicația de tichete | `app/` + `web/` | CT 102, :8000, hack.alexmicu.site | SeiiBot |
| SeiiBot (WhatsApp) | `seiibot/` | CT 102 | aplicația de tichete (`POST /api/intake`) |
| Brain (asistent AI, knowledge graph) | `whatsapp/brain/` | **nu există** | — |

Ce merge cap-coadă azi: un mesaj pe WhatsApp devine tichet în hack.alexmicu.site. Restul demo-ului din `CLAUDE.md` (slider de campanie, hartă cu ocupare, incident pe hartă, dispecerat, asistent) merge doar pe datele demo din browser.

## Problemele care ne blochează

1. **Frontend-ul și twin-ul nu vorbesc aceeași limbă.** În modul `http`, frontend-ul cere aproximativ 30 de endpoint-uri (`/auth/session`, `/incidents/{id}/assign`, `/copilot/ask`, `/app/*` …, vezi `frontend/src/api/http.ts` și `HANDOFF.md`). Twin-ul are doar `/events`, `/ws`, `/state`, `/map`, `/registry`, `/timeseries`, `/dispatch/candidates`, `/sim/*`. Niciunul nu se potrivește.
2. **Models e calibrat pe harta provizorie.** Pe harta reală a twin-ului (main stage are 64 202 locuri, nu 25 000), 4 teste pică: main stage nu mai iese peste capacitate și recomandarea de garduri iese 0. Detalii în `docs/contract-requests.md`.
3. **Conflict de port.** Twin-ul și aplicația de tichete folosesc amândouă :8000.
4. **WhatsApp merge doar spre tichete.** SeiiBot nu publică `message.received` în twin și nu ascultă `task.assigned` / `outbound.message`, așa că un incident raportat pe WhatsApp nu ajunge pe hartă și un task nu ajunge la om.
5. **Nu există brain.** Nimeni nu transformă mesajele în `incident.reported` / `staff.status` și nu există `/chat`.
6. **Două liste de oameni.** Twin-ul are `data/people/staff.yaml`, aplicația de tichete are voluntarii ei în SQLite. Același om are id-uri diferite.

## Decizii de luat (toată echipa, 15 minute)

**D1. Cum legăm frontend-ul de twin.** Recomandare: **mod hibrid**.
- Frontend-ul rămâne pe datele demo pentru tot ce twin-ul nu are (oameni, mesaje, festival app, copilot), dar ia de la twin, live, harta, ocuparea pe zone, incidentele, candidații pentru dispecerat și straturile de prognoză.
- Alternativa e ca twin-ul (sau un strat nou `api/`) să implementeze toate cele ~30 de endpoint-uri din `HANDOFF.md`. E mult mai mult de lucru și nu e gata pentru demo.

**D2. Unde rulează twin-ul și models.** Recomandare: pe **CT 103**, lângă frontend.
- Twin pe :8000 și models pe :8001, adăugate în același `docker compose` / timer de deploy.
- Pe CT 103 nu se ciocnesc cu tichetele (CT 102, :8000), iar frontend-ul le găsește pe aceeași mașină.
- Twin-ul trebuie expus public (de exemplu `twin.alexmicu.site`) sau pus în spatele aceluiași domeniu, sub `/twin`.

**D3. Brain-ul: îl construim sau îl înlocuim.** Recomandare: **nu construim un serviciu nou acum**.
- Aplicația de tichete face deja extragerea AI din mesajele de pe WhatsApp (titlu, descriere, prioritate).
- Când creează un tichet din WhatsApp, poate publica și un `incident.reported` în twin.
- Asistentul (`/chat`) rămâne pe copilot-ul demo din frontend până după primul demo integrat.

**D4. Lista de oameni.** Recomandare: `data/people/staff.yaml` e sursa de adevăr.
- Aplicația de tichete leagă voluntarul de un `staff:*` (câmp nou `staff_id`).
- SeiiBot are o hartă locală, neversionată, `staff:id → telefon`.

## Ce face fiecare

Ordinea contează: pașii 1–3 deblochează restul.

### 1. Twin (Octavian)
- [ ] Port configurabil (`PORT`, implicit 8000) și `Dockerfile`.
- [ ] CORS pentru `https://mountainthankyou.alexmicu.site` și `http://localhost:5173`.
- [ ] Rulat pe CT 103 (vezi D2) și adăugat în `deploy/README.md`.
- [ ] `make demo` (`POST /sim/play saturday-headliner`) merge pe server.

### 2. Models (Matei)
- [ ] Recalibrat pe `data/map/festival.geojson` real; cele 4 teste trec din nou.
- [ ] Verificat că demo-ul „înainte” iese: main stage sâmbătă seara peste capacitate, „~300 m garduri până pe 1 mai”.
- [ ] Job `models` în `.github/workflows/ci.yml`.
- [ ] Rulat pe CT 103 lângă twin, cu `TWIN_URL=http://twin:8000`.

### 3. Frontend
- [ ] `VITE_API_MODE=hybrid`: implementarea demo rămâne baza, iar peste ea se suprapun, din twin:
  - `GET /map` → harta;
  - `WS /ws?types=zone.occupancy,incident.*,zone.risk&scenario=live` → ocupare și incidente live;
  - `GET /dispatch/candidates?incident=…` → lista „cine e aproape”;
  - `GET /state/batch` → straturile de prognoză (`zone.risk`, `zone.power` …) pe scenariu;
  - „Trimite” → `POST /events` cu `task.assigned` și `incident.updated`.
- [ ] Slider-ul de campanie → `POST models:8001/scenarios/sales`, apoi așteaptă `scenario.completed` și citește straturile din twin.
- [ ] `VITE_API_URL` / `VITE_WS_URL` setate la build pe CT 103.

### 4. WhatsApp (SeiiBot)
- [ ] Pentru fiecare mesaj primit: pe lângă `POST /api/intake`, publică un `message.received` în twin (`TWIN_URL`), cu `entity: staff:*` din harta locală de telefoane.
- [ ] Ascultă `WS /ws?types=task.assigned,outbound.message` și trimite textul pe WhatsApp omului respectiv.
- [ ] Când omul răspunde la un task („ajung în 3 minute”), publică `task.acknowledged` cu `eta_min`.
- [ ] Mesajele vocale: transcriere în `transcript` (cerută de demo).

### 5. Aplicația de tichete
- [ ] La un tichet creat din WhatsApp: publică `incident.reported` în twin (zonă ghicită din text de AI, `severity` din prioritate). Dacă twin-ul e oprit, tichetul se creează oricum.
- [ ] Câmp `staff_id` pe voluntari (D4).
- [ ] Opțional: tichetele care au incident în twin arată link spre harta din Cortex.

## Fluxul de demo, după integrare

1. **Înainte.** Selly mută slider-ul în Cortex. Frontend-ul trimite `POST /scenarios/sales` la models, care publică prognozele în twin. Twin-ul simulează fluxul de oameni pe zone, iar models calculează riscul și achizițiile. Frontend-ul citește straturile și arată harta roșie și lista de achiziții.
2. **Live.** Rulează `POST /sim/play`: ocuparea crește pe hartă.
   - Un voluntar trimite un mesaj vocal. SeiiBot îl transcrie și publică `message.received`, iar aplicația de tichete creează tichetul și publică `incident.reported`.
   - Incidentul apare pe hartă.
   - Coordonatorul vede candidații și apasă „Trimite”. Twin-ul primește `task.assigned`, SeiiBot trimite mesajul pe WhatsApp, medicul răspunde și ajunge `task.acknowledged` în twin.
3. **Asistent.** Rămâne pe copilot-ul demo (D3) până avem brain.

## Primul checkpoint de integrare

Gata când, pe server:
- [ ] `curl https://<twin>/health` răspunde.
- [ ] `make demo` face să crească ocuparea pe harta din mountainthankyou.alexmicu.site.
- [ ] Un mesaj pe WhatsApp apare ca incident pe hartă în sub 10 secunde.
- [ ] „Trimite” din Cortex ajunge ca mesaj pe WhatsApp.
