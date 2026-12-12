# Progres: modele de prognoză (componenta 5)

Branch: `models/forecasting`. Specificația: `5-forecasting-models.md`. Documentația: `models/README.md`.

## Gata (Definition of Done)

- [x] **Contracte** (`contracts/types/*.yaml` + `contracts/examples/*.json`) pentru toate cele 8 tipuri
      ale noastre, cu `display` completat (heatmap pentru power, food și risk; points pentru sponsori;
      timeseries pentru vânzări și prezență; table pentru achiziții).
- [x] **Date istorice sintetice** (`data/history/`, deterministe, seed 2027): vânzări zilnice pe tipuri
      de bilete, anunțuri, campanii, etape de preț, prezență pe zile, ocupare pe zone și ore,
      temperatură, putere, food, incidente și achiziții (inclusiv gardurile cumpărate în grabă).
      Tiparele sunt descrise în `data/history/README.md`.
- [x] **Modelul de vânzări (UDE):** Bass + MLP pentru `p(t)`, RK4 propriu în PyTorch, ansamblu de 5
      antrenări, EKF peste (M, p0, q) actualizat cu vânzările reale din 2027, împărțire pe tipuri și zile.
- [x] **Backtest** `models/reports/backtest_2026.png`, gata de slide: eroare finală −1.4%, MAPE 0.8%,
      87% din zile în banda p10-p90.
- [x] **API de scenarii** (:8001): `POST /scenarios/sales`, `GET /scenarios/{id}` cu delta față de
      baseline, baseline la pornire, abonare la `zone.forecast.occupancy` cu ocupare de rezervă,
      publicare în twin cu outbox.
- [x] **Straturi derivate** ca funcții pure: `zone.power`, `zone.food_demand`, `sponsor.traffic`,
      `zone.risk` (cu motive lizibile), `procurement.recommendation` (newsvendor), `scenario.completed`.
- [x] **`make -C models seed`** regenerează totul de la zero în ~70 s.
- [x] **Teste:** 14, printre care unul end-to-end care trimite exemplele din contracte prin componentă.

## Cifre pentru demo (baseline, date până la 12 decembrie 2026)

| | |
|---|---|
| Bilete 2027 | 104.8k (p10-p90: 98.7k-110.7k), 9.30M EUR |
| Sâmbătă | 61.7k oameni; main stage 132% din capacitate la 23:00, risc 0.94 |
| Garduri | 320 m până pe 30 aprilie, cu 8.5k EUR mai ieftin decât la ultimul moment |
| 1+1 pe biletele de joi, 10-12 martie | +669 bilete, +27k EUR, +508 oameni joi; rulează în ~0.4 s |

## Ce urmează / depinde de alții

- **Twin:** când apar `data/map/festival.geojson`, `data/scenarios/lineup.yaml` și `octa_contracts`,
  le preluăm automat. Ce am presupus e scris în `docs/contract-requests.md`.
- **Integrare:** verificat cu twin-ul real ca `zone.forecast.occupancy` → straturi → `scenario.completed`.
  Acum e testat cu evenimente în format twin, simulate.
- **Root `Makefile`:** ținta `seed` trebuie să apeleze `make -C models seed`.
- **De luat în calcul:** efectul net al unei campanii e mic într-un model Bass (aduce vânzările mai
  devreme). Dacă vrem un efect mai vizibil în demo, putem folosi o campanie mai lungă sau o reducere
  mai mare.

## Actualizare 12 decembrie (seara): pregătire pentru primul demo

- **Recalibrat pe harta reală a twin-ului:** 28 de zone, lineup-ul real, 104k-155k oameni pe zi.
  Main stage sâmbătă la 116%, risc 0.85.
- **Garduri:** 300 m până pe 30 aprilie.
- **Consumabile tehnice** (din feedback-ul juriului): cabluri, prelungitoare, fibră optică,
  cabluri de semnal, bride de plastic și metalice, dimensionate din planul hărții.
- **Costul cumpărării târzii defalcat** (`loss_breakdown`): preț de urgență, transport urgent,
  risc de stoc epuizat.
- **Propunere de buget pentru directorul general** (`budget.proposal`, `GET /budget/{id}`):
  1.46M EUR aprobat la timp față de 2.73M EUR în ultimul moment.
- **Tichetele închise alimentează modelul**, iar personalul se prognozează pe zone și ore
  (`zone.staffing`).
- **Deploy pe CT 103:** container `models` pe :8001 lângă twin, expus pe site sub `/models/`;
  testele rulează în build-ul imaginii.
- **Învățare după eveniment** (`learning.py`): tichetele de lipsă sunt negative reinforcement
  pentru dimensionarea achizițiilor la ediția următoare. Pe o lume falsă, cheltuielile de urgență
  scad de la 105k la 1.3k EUR în 4 ediții (`reports/learning_loop.png`).
- **Pentru demo:** `make demo-learning` (și din rădăcină). Tichetele închise vin singure prin twin
  (aplicația de tichete publică deja incidentele), cu backfill la pornire. Corecțiile învățate stau
  în volum. Consumabilele au kit pe zone și tipuri de cablu. Frontend-ul are tab-ul „Buget”, cu
  propunerea pentru director și graficul de învățare.
