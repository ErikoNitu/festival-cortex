# models: prognoză și date istorice sintetice (componenta 5, port 8001)

Răspunde la întrebările care aduc bani: cum se vând biletele sub o campanie, câți oameni vin în fiecare zi,
cât curent trebuie, unde e cerere la food, cât valorează un amplasament de sponsor, unde e risc și
ce trebuie cumpărat și până când.

## Pornire

```bash
make -C models seed     # istoric sintetic + calibrare + antrenare + backtest + baseline (~70 s, CPU)
make -C models serve    # API pe :8001; la pornire calculează și publică baseline
make -C models test     # 14 teste (~15 s)
```

`make seed-quick` sare peste backtest și antrenează rapid. Variabile de mediu:

| variabilă | implicit | rol |
|---|---|---|
| `TWIN_URL` | `http://localhost:8000` | unde publicăm (`POST /events`) și ascultăm (`WS /ws`) |
| `OCTA_AS_OF` | `2026-12-12` | „azi”: până aici avem vânzări reale 2027 |
| `OCTA_OCC_TIMEOUT` | `6` | secunde de așteptat `zone.forecast.occupancy` de la twin înainte de ocuparea de rezervă |
| `OCTA_PUBLISH` | `1` | `0` = nu publică nimic (dev offline) |
| `OCTA_SUBSCRIBE` | `1` | `0` = nu se abonează la twin |

Dacă twin-ul e oprit, publicarea nu cade: evenimentele stau într-un outbox și se retrimit la
următoarea publicare.

## API

- `POST /scenarios/sales` → `202 {scenario_id}`
  ```json
  {"campaigns": [{"kind": "1+1", "start": "2027-03-10", "end": "2027-03-12", "ticket_types": ["day-thu"]}],
   "announcements": [{"date": "2027-02-01", "popularity": 0.9}],
   "lineup_changes": [{"day_index": 3, "stage": "zone:main-stage"}]}
  ```
  `kind`: `discount` | `1+1` | `fixed_price` | `flash`. `ticket_types`: `pass`, `vip`, `day-wed` … `day-sun`
  (acceptă și `thu`, `joi`, `abonament`, `day`). Rezultatele vin ca evenimente în twin, cu `scenario=scn-…`.
- `GET /scenarios/{id}` → status, încasări (p10/p50/p90), bilete, `by_type`, prezență pe zile,
  `delta_vs_baseline`, rezumat. Cu `?layers=all` întoarce și straturile calculate.
- `GET /scenarios` · `GET /backtest` (cifre) · `GET /backtest.png` (grafic) · `GET /health`.

## Lanțul unui scenariu

```
POST /scenarios/sales
  └─ SalesForecaster.forecast   (~0.1 s)  → sales.forecast, attendance.forecast
       twin: zone.forecast.occupancy   (sau ocuparea de rezervă după OCTA_OCC_TIMEOUT)
  └─ straturi derivate          (~0.3 s)  → zone.power, zone.food_demand, sponsor.traffic,
                                             zone.risk, procurement.recommendation
  └─ scenario.completed (rezumat: încasări, delta, vârf de putere, risc maxim, achiziții, sursa ocupării)
```

Ocuparea de la twin este debounced: calculăm la 1.5 s după ultimul eveniment al scenariului.
Dacă twin-ul trimite ocupare nouă, straturile se recalculează.

## Modele

### Vânzări: Universal Differential Equation (`sales_model.py`)
- `dN/dt = (p(t) + q·N/M)·(M − N)`, cu `p(t) = p0·exp(g_θ(x(t)))`. Este echivalent cu
  `p0 + f_θ`, dar ține `p` pozitiv. `g_θ` este un MLP mic. Intrările lui sunt: anunțurile recente
  (popularitatea cu decădere), prețul relativ, campania activă și reducerea, apropierea unei
  creșteri de preț anunțate și timpul până la festival.
- RK4 este scris de mână în PyTorch, cu pas de o zi, și e diferențiabil. Antrenarea trece prin
  solver pe toate edițiile odată: un `log M` per ediție, iar `p0`, `q` și `θ` sunt comune.
  Pierderea combină vânzările cumulate și cele zilnice. Ansamblul are 5 antrenări (~34 s pe CPU).
- **Incertitudine:** un EKF peste `(log M, log p0, log q)`, cu `N` în stare. Jacobienii vin din
  autograd. EKF-ul se actualizează cu vânzările reale din 2027, iar prior-ul pentru M vine din
  trendul edițiilor. Prognoza amestecă eșantioane din posterior cu membrii ansamblului și dă
  p10/p50/p90. Banda finală se strânge pe măsură ce intră date: 23k fără date, 13k cu date până
  la 1 noiembrie, 12k cu date până la 12 decembrie.
- **Pe tipuri și zile:** cote de bază învățate plus uplift log-liniar pentru tipurile vizate de o
  campanie. Prezența pe zi = deținătorii de pass și vip × rata de prezență a zilei (învățată)
  + biletele de o zi.

### Backtest (`backtest.py`, `reports/backtest_2026.png`)
Antrenat pe 2023-2025, cu vânzările din 2026 până la 31 martie (70% vândut):
**eroare finală 0.3%**, MAPE pe curba cumulată după cut-off 0.1%, eroare la încasări 0.5%,
MAPE la prezență 0.3% (cifrele exacte în `reports/backtest_2026.json`).

### Straturi derivate (`derived/`, funcții pure, câte un modul)
Coeficienții sunt învățați din istoric de `calibrate.py` și salvați în `artifacts/derived_calib.json`.

| modul | tip | model |
|---|---|---|
| `power.py` | `zone.power` | bază pe zonă + kW/persoană + iluminat noaptea + concert × popularitate (cele mai mici pătrate); p90 din ocupare p90 + cuantila reziduurilor |
| `food.py` | `zone.food_demand` | rată pe persoană × profil orar × (1 + 2.3%/°C), log-liniar |
| `sponsor.py` | `sponsor.traffic` | trecători = Σ zonele vecine × rata de rulaj pe tip de zonă |
| `risk.py` | `zone.risk` | regresie Poisson pe incidentele istorice (ocupare peste 80%, căldură, headliner, noapte, schimbare de headliner); scor = P(≥1 incident în ora respectivă); motivele sunt contribuțiile cele mai mari |
| `weather.py` | (intrare) | climatologie orară pentru 2027 |
| `procurement.py` | `procurement.recommendation` | dimensionare din vârful p90 (1 m de gard la 55 de oameni peste 80% din capacitate, minus barierele deja în plan, 1 toaletă la 100 de oameni, generatoare din kW de vârf, pază, ambulanțe); newsvendor cu informație care se îmbunătățește (σ scade spre festival, prețul urcă, timp minim de livrare, preț de urgență în ultima săptămână) |
| `occupancy_fallback.py` | (intrare) | ocupare pe zone din profilurile istorice, folosită doar până răspunde twin-ul |

### Cifre baseline (date până la 12 decembrie 2026)
- 262k bilete, încasări 22.6M EUR. Prezență 104k-155k oameni pe zi; sâmbătă vin 155k (harta reală Nibiru a twin-ului, 28 de zone).
- Main stage sâmbătă la 22:00: 116% din capacitate (golden circle 134%), risc 0.85 ("ocupare 116% din
  capacitate", "headliner pe scenă", "noapte târziu"). Vârf de putere: 6.7 MW.
- Garduri: **290 m până pe 30 aprilie**, peste cei 1010 m de bariere deja în planul hărții, cu 9.4k EUR
  mai ieftin decât la ultimul moment.
- What-if 1+1 pe biletele de joi, 10-12 martie: +669 bilete, +27k EUR, +508 oameni joi. Rulează în ~0.4 s.

## Tichetele închise alimentează modelul (`feedback.py`)

Fiecare task închis spune unde s-a întâmplat, când, ce problemă a fost și cât a durat
rezolvarea. Îl colectăm din trei surse:

1. **Aplicația de tichete** (`app/`). Dacă `TICKETS_URL`, `TICKETS_EMAIL` și `TICKETS_PASSWORD`
   sunt setate, API-ul citește la fiecare `OCTA_TICKETS_POLL` secunde (implicit 60) tichetele cu
   status `done`. Le poți trage și imediat, cu `POST /feedback/pull`.
2. **Twin-ul**: perechea `incident.reported` → `incident.updated{status: resolved}`, ascultată pe WS.
3. **`POST /feedback/tasks`**: o listă de `{title, description, category?, zone?, priority,
   created_at, resolved_at? | duration_min?}`.

Zona se ghicește din text cu numele și aliasurile din harta twin-ului (de exemplu „bariera din
stânga la main stage” → `zone:main-stage`). Categoria se ghicește după cuvinte cheie: medical,
crowd, security, tech, sanitation, logistics. În `data/field/field_log.jsonl` (neversionat)
păstrăm doar zona, categoria, prioritatea și timpii, fără nume, telefoane sau text.

Ce schimbă:
- **`zone.risk`**: o actualizare Poisson-Gamma pe fiecare zonă. Zonele cu mai multe tichete
  închise decât prezice istoricul primesc un risc mai mare, cu motivul „N tichete închise aici
  (risc ×1.8 față de istoric)”.
- **`zone.staffing`**: timpul real de rezolvare pe categorie (mediana, trasă spre un prior) intră
  în calculul echipelor de intervenție.
- **La fiecare tichet nou închis**, straturile tuturor scenariilor se recalculează și se republică.
- **Pentru ediția următoare**, `FieldStore.export_history()` scrie jurnalul în formatul din
  `data/history/`.

`GET /feedback` arată ce am învățat: tichete pe zonă și pe categorie și minutele per task.

## Prognoza de personal (`derived/staffing.py`, tipul `zone.staffing`)

Pentru fiecare zonă și oră calculăm câți oameni trebuie, pe roluri: pază, medical, info,
curățenie și echipe de intervenție. p90 folosește ocuparea p90.
- **Prezență după raport:** pază = oameni / raport pe tipul zonei, crescută peste 80% din
  capacitate și cu riscul. Medical = prim-ajutor la 1000 de oameni × (1 + risc). Info la porți,
  curățenie la food.
- **Intervenție:** tichete/oră (din `zone.risk`, ajustat din teren) × minute per tichet / 60 ×
  2 oameni.
- **Economia** (în `scenario.completed.summary.staffing`): ore-om prognozate față de un
  personal fix, cu fiecare zonă la vârful ei toată ziua, plus costul (tarife orare pe rol,
  presupuse).

## Rulare în Docker

```bash
docker build -f models/Dockerfile -t octa-models .
docker run -p 8001:8001 -e TWIN_URL=http://twin:8000 -e PORT=8001 octa-models
```

Variabile noi: `PORT` (implicit 8001), `OCTA_CORS_ORIGINS` (implicit `*`; pe server:
`https://mountainthankyou.alexmicu.site,http://localhost:5173`), plus `TICKETS_*` de mai sus.

## Ipoteze și limite
- Toate datele sunt sintetice. Tiparele sunt descrise în `data/history/README.md`.
- Harta și lineup-ul aparțin twin-ului. Până apar `data/map/festival.geojson` și
  `data/scenarios/lineup.yaml`, folosim varianta de rezervă din `mapdata.py`, cu aceleași id-uri
  (vezi `docs/contract-requests.md`).
- Într-un model Bass, o campanie mai mult aduce vânzările mai devreme decât aduce cumpărători noi,
  așa că efectul net al unui 1+1 e mic. Asta e corect și o spunem așa.
- Nu facem prețuri personalizate și nu schimbăm prețul în timpul cumpărării. Scenariile lucrează
  doar cu etape și campanii anunțate dinainte.
- Fiecare prognoză are bandă: `sales` și `attendance` au p10/p90, `power`, `food` și `sponsor` au
  p90, iar procurement are `quantity_p90`.
