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
- `GET /budget/{id}` → propunerea de buget pre-event pentru directorul general (și evenimentul `budget.proposal`).
- `POST /feedback/tasks`, `POST /feedback/pull`, `GET /feedback` → bucla tichete închise → model (mai jos).
- `POST /learning/post-event`, `GET /learning`, `POST /learning/simulate`, `GET /learning.png` → învățarea de după eveniment din tichetele de lipsă.
- `GET /scenarios` · `GET /backtest` (cifre) · `GET /backtest.png` (grafic) · `GET /health`.
- `POST /assistant/chat {"messages": [{"role": "user", "content": "..."}], "view": {...}}` → `{answer, sources[]}`:
  asistentul din `/octa` (`assistant.py`). Un LLM prin OpenRouter cu unelte peste prognoza de bază, scenarii,
  buget, world model (simulări contrafactuale) și starea live din twin (cu prognoza EnKF pe 2 ore).
  Are nevoie de `OPENROUTER_API_KEY`; opțional `ASSISTANT_MODEL` (implicit `anthropic/claude-opus-5.5`) și
  `ASSISTANT_MAX_PER_HOUR` (implicit 120 de întrebări pe oră pentru tot serverul).

## Lanțul unui scenariu

```
POST /scenarios/sales
  └─ SalesForecaster.forecast   (~0.1 s)  → sales.forecast, attendance.forecast
       twin: zone.forecast.occupancy   (sau ocuparea de rezervă după OCTA_OCC_TIMEOUT)
  └─ straturi derivate          (~0.3 s)  → zone.power, zone.food_demand, sponsor.traffic,
                                             zone.risk, zone.staffing, procurement.recommendation,
                                             budget.proposal
  └─ scenario.completed (rezumat: încasări, delta, vârf de putere, risc maxim, achiziții, personal,
                         buget, tichete din teren, sursa ocupării)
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
| `procurement.py` | `procurement.recommendation` | dimensionare din vârful p90 (1 m de gard la 43 de oameni peste 80% din capacitate, minus barierele deja în plan, 1 toaletă la 100 de oameni, generatoare din kW de vârf, pază, ambulanțe); newsvendor cu informație care se îmbunătățește (σ scade spre festival, prețul urcă, timp minim de livrare, preț de urgență în ultima săptămână) |
| `consumables.py` | (în procurement) | cabluri de alimentare, prelungitoare, fibră optică, cabluri de semnal, bride de plastic și metalice, dimensionate din planul hărții (generatoare și tablouri cu zonele pe care le alimentează, standuri, baruri, camere, ecrane, porți, POS) + pierderi zilnice în cele 5 zile |
| `consumables.py` → kituri | (în procurement) | `kit_by_zone` (kitul de pregătit pe fiecare zonă) și `by_type` pentru cabluri (63A pe scene, backstage și VIP; 32A pe celelalte alimentări; 16A pe tururile finale), adunate la cantitatea recomandată |
| `budget.py` | `budget.proposal` | liniile de buget pe departament pentru aprobarea directorului general: cost la timp, rezervă până la p90, „aprobă până pe”, cost dacă se aprobă târziu (defalcat) |
| `staffing.py`, `field_risk.py` | `zone.staffing`, `zone.risk` | personal pe zone și ore; risc ajustat din tichetele închise (vezi mai jos) |
| `occupancy_fallback.py` | (intrare) | ocupare pe zone din profilurile istorice, folosită doar până răspunde twin-ul |

### Cifre baseline (date până la 12 decembrie 2026)
- 262k bilete, încasări 22.6M EUR. Prezență 104k-155k oameni pe zi; sâmbătă vin 155k (harta reală Nibiru a twin-ului, 28 de zone).
- Main stage sâmbătă la 22:00: 116% din capacitate (golden circle 134%), risc 0.85 ("ocupare 116% din
  capacitate", "headliner pe scenă", "noapte târziu"). Vârf de putere: 6.7 MW.
- Garduri: **310 m până pe 30 aprilie** cu ocuparea simulată de twin (440 m pe ocuparea de rezervă), peste cei 1010 m de bariere deja în planul hărții:
  25.6k EUR la ultimul moment (preț de urgență, transport urgent, risc de stoc epuizat) față de
  ~14k EUR la timp.
- Consumabile tehnice: 19.4 km cabluri de alimentare, 745 prelungitoare, 12 km fibră, 13.5 km cabluri
  de semnal, 123.500 bride de plastic, 10.800 metalice. Comandate la timp economisesc ~208k EUR față de
  ultimele zile.
- Buget pre-event: 1.46M EUR aprobat la timp (+93k rezervă p90) față de 2.73M EUR dacă totul se
  decide în ultimul moment; personal pe ture: 36k ore-om, ~526k EUR mai puțin decât un personal fix
  la vârf.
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

## După eveniment: tichetele de lipsă învață modelul (`learning.py`)

Tichetele care semnalează echipament lipsă sunt **negative reinforcement** pentru modelul de
achiziții. Exemple: „s-au terminat prelungitoarele la food court 2, mai trebuie 30”, „nu ajung
gardurile la main stage, mai trebuie 60 m”, „lipsă bride metalice”. Fiecare tichet de acest fel
spune că modelul a comandat prea puțin din itemul respectiv. Inventarul de după demontare („au
rămas 300 m de cablu nefolosit”) spune invers.

1. **La ingestie** (tichete, twin, `POST /feedback/tasks`), textul trece prin `extract_signals`:
   itemul vine din cuvinte cheie, iar cantitatea e numărul de după „mai trebuie”, „lipsesc”, „au
   rămas”. Dacă textul nu are cifră, folosim un număr implicit de unități per tichet. Textul nu se
   păstrează; păstrăm doar `shortage` și `overstock` pe item.
2. **După festival**, `POST /learning/post-event` calculează nevoia implicită per item:
   cumpărat + lipsă − rămas. Factorul de corecție se mută spre nevoie implicită / nevoia p50
   prezisă de model (`m ← m·(implicit/prezis)^0.7`, limitat la [0.5, 3]). Rezultatul se salvează
   în `artifacts/sizing_corrections.json`, cu istoricul pe ediții.
3. **La ediția următoare**, `procurement.recommend` înmulțește nevoia cu factorul. Rationale-ul
   spune „Corectat x1.31 după tichetele de lipsă de la ediția trecută”, iar `GET /learning` arată
   factorii și dovezile.

Pentru că nevoia implicită se compară cu predicția p50, nu cu ce s-a cumpărat, marja de siguranță
a newsvendor-ului nu e „dezvățată” când rămâne marfă.

### Demonstrația pe o lume falsă (`learning.simulate`, `POST /learning/simulate`)
Într-o lume sintetică, regulile de bază subestimează realitatea: cabluri ×1.35, prelungitoare ×1.5,
bride ×1.6, garduri ×1.25 etc. Factorii sunt ascunși modelului. La fiecare ediție simulată se
comandă după model, apare nevoia reală, iar lipsurile și surplusul devin **tichete scrise ca
text**, care trec prin exact același pipeline ca tichetele reale. Rezultatul e în
`reports/learning_loop.{json,png}`:

| ediție | tichete „lipsă” | cheltuieli de urgență | eroare de dimensionare |
|---|---|---|---|
| 2027 | 48 | 105k EUR | 16.4% |
| 2028 | 38 | 78k EUR | 9.1% |
| 2029 | 9 | 5k EUR | 6.6% |
| 2030 | 1 | 1.3k EUR | 3.1% |

Factorii învățați ajung lângă cei ascunși (prelungitoare 1.51 față de 1.5, bride 1.56 față de 1.6,
cabluri 1.31 față de 1.35). Surplusul crește puțin, prin marja de siguranță, dar risipa totală
(urgență + surplus) scade de la 134k la 51k EUR.

### Demo în 30 de secunde (`make demo-learning`)
```bash
make -C models demo-learning                                              # local
make -C models demo-learning URL=https://mountainthankyou.alexmicu.site/models   # producție
```
Scriptul trimite 6 tichete închise, de exemplu „s-au terminat prelungitoarele la food court 2, mai
trebuie 120” sau „lipsesc 2500 m de cablu”. Apoi rulează învățarea de după eveniment și arată
recomandarea înainte și după: prelungitoarele trec de la 745 la 880 de bucăți (×1.18), iar motivul
spune de ce. La final șterge tichetele demo și restaurează corecțiile de dinainte
(`DELETE /feedback/demo`, `PUT /learning`).

### Tichetele din aplicația de tichete ajung singure
Aplicația de tichete (`app/octa.py`) publică deja fiecare tichet în twin ca `incident.reported`,
cu textul, și fiecare tichet închis ca `incident.updated{status: resolved}`. Models ascultă aceste
evenimente pe WS, deci nu are nevoie de cont în aplicația de tichete. Zona (care vine `unknown`)
se ghicește din text. Dacă models a fost oprit când s-a raportat un incident, raportul se recuperează
din `GET /state` al twin-ului. La pornire, incidentele rezolvate între timp se citesc din
`/state/batch` (backfill). Corecțiile învățate stau în volum (`OCTA_CORRECTIONS`), deci
supraviețuiesc deploy-urilor.

## Rulare în Docker

```bash
docker build -f models/Dockerfile -t octa-models .
docker run -p 8001:8001 -e TWIN_URL=http://twin:8000 -e PORT=8001 octa-models
```

Variabile noi: `PORT` (implicit 8001), `OCTA_CORS_ORIGINS` (implicit `*`; pe server:
`https://mountainthankyou.alexmicu.site,http://localhost:5173`), plus `TICKETS_*` de mai sus.

## Costul cumpărării târzii (`loss_breakdown`)

`cost_late_eur` nu e doar prețul de urgență. E suma a patru componente, publicate în
`loss_breakdown`:
- `base_price_eur`: prețul normal al cantității;
- `rush_price_eur`: suplimentul de urgență (×1.7-2.6 după item, învățat din istoric);
- `rush_logistics_eur`: transport urgent, montaj de noapte, drumuri la Constanța;
- `stockout_risk_eur`: șansa ca furnizorul să nu mai aibă stoc în iulie × 25% din necesar ×
  costul unei unități lipsă (zonă închisă, scenă sau bar oprit, condiție de licență încălcată).

Același cost efectiv intră în newsvendor, deci cantitatea și data recomandată țin cont de el.
Parametrii sunt în `derived/procurement.py` (`LATE_COSTS`); sunt presupuneri documentate și se
înlocuiesc cu oferte reale de la furnizori.

## Deploy (CT 103)

La primul deploy al unei componente noi rulează încă `update.sh` de dinainte (bash îl citește
întreg înainte de checkout), iar acela nu cunoaște componenta. De aceea `update.sh` deployează și
orice container care lipsește (`models`, `twin`, `octa-frontend`), chiar dacă fișierele lui nu
s-au schimbat. Verificare pe server: `docker ps --filter name=models` și
`curl -s 127.0.0.1:8001/health`; din afară: `https://mountainthankyou.alexmicu.site/models/health`.

`deploy/update.sh` construiește imaginea (testele rulează în stage-ul `test`) și pornește containerul
`models` pe :8001 în rețeaua Docker `octa`, cu `TWIN_URL=http://twin:8000`. Site-ul îl expune sub
`/models/`, iar nginx limitează doar POST-urile. Opțional, `/etc/octa/models.env` conține
`TICKETS_URL`, `TICKETS_EMAIL` și `TICKETS_PASSWORD`, pentru bucla tichete → model, și
`OPENROUTER_API_KEY`, pentru asistent (fără ea, `/assistant/chat` răspunde 503).

## Verificat cu twin-ul real

Twin-ul și models au rulat local împreună (`TWIN_URL`):
- `attendance.forecast` → twin → `zone.forecast.occupancy` (cu `density`) → models;
- `zone.power`, `zone.risk` (cu motivul „densitate 2.6 pers/m² (limită 2.5)”), `zone.staffing`,
  `procurement.recommendation`, `budget.proposal` și `scenario.completed` apar în
  `GET /state` al twin-ului;
- baseline-ul și scenariul 1+1 pe joi au `occupancy_source: twin`.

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
