# Progres: modele de prognoză (componenta 5)

Branch: `models/forecasting`. Owner: modele. Specificația: `5-forecasting-models.md`.

## Gata

- **Contracte** (`contracts/types/*.yaml` + `contracts/examples/*.json`) pentru toate tipurile noastre:
  `attendance.forecast`, `sales.forecast`, `zone.power`, `zone.food_demand`, `sponsor.traffic`,
  `zone.risk`, `procurement.recommendation`, `scenario.completed`, cu `display` completat pentru frontend.
- **Baza comună** în `models/octa_models/`:
  - `config.py`: edițiile 2023-2027 (festival miercuri-duminică, 7-11 iulie 2027), tipuri de bilete
    (`pass`, `vip`, `day-wed`..`day-sun`), ora locală versus UTC, iteme de achiziții.
  - `mapdata.py`: citește `data/map/festival.geojson` (al twin-ului) când există; până atunci, o hartă de
    rezervă cu 15 zone, 4 sponsori și graf de adiacență. Lineup sintetic determinist pe ediție.
  - `bus.py`: plicul de eveniment (folosește `octa_contracts` dacă există, altfel un shim identic cu
    `CLAUDE.md`), ULID, publicare în batch la `POST /events` cu outbox la eroare, abonare WS cu reconectare.
- **Partea on-site** (date istorice și straturi derivate):
  - `synth_onsite.py`: generează pe ore ocuparea pe zone, temperatura, puterea, food-ul, incidentele
    și achizițiile (inclusiv cumpărăturile de urgență din ultima săptămână).
  - `calibrate.py`: învață din istoric profilurile de ocupare, puterea pe tip de zonă (bază, per om
    și concert), rata la food (cu efectul temperaturii), regresia Poisson pentru incidente și prețurile.
  - `derived/`: funcții pure, câte una per strat: `occupancy_fallback`, `power`, `food`, `sponsor`,
    `risk` (motive lizibile), `weather`, `procurement` (newsvendor cu informație care se
    îmbunătățește în timp).
  - Teste: `models/tests/test_derived.py` (6 teste).
  - Cifre demo pe date provizorii: sâmbătă, main stage ajunge la 126% din capacitate, cu risc 0.91. Garduri:
    310 m, comandate până pe 30 aprilie: 9.2k EUR față de 15.7k EUR la ultimul moment.
- `.gitignore` reparat: `data/history`, `data/map`, `data/people` și `data/scenarios` sunt versionate,
  `data/*.db` nu; `models/artifacts/` (greutățile antrenate) se regenerează.

## În lucru

- **Modelul de vânzări** (`synth_sales.py`, `sales_model.py`, `backtest.py`): istoricul de vânzări,
  Bass UDE (`p(t) = p0 + MLP(features)`), RK4 în PyTorch, ansamblu, EKF peste (M, p0, q) actualizat cu
  vânzările reale din 2027, împărțirea pe tipuri de bilete și zile, backtest pe 2026 cu date până în martie.
- **API-ul de scenarii** (FastAPI :8001): `POST /scenarios/sales`, `GET /scenarios/{id}`, baseline la
  pornire, abonare la `zone.forecast.occupancy` (cu ocupare de rezervă dacă twin-ul nu răspunde),
  publicarea tuturor straturilor și a `scenario.completed`.
- `make seed`, README pentru `models/`, test end-to-end pe exemplele din `contracts/examples/`.

## Dependențe de alte componente

- **Twin**: `data/map/festival.geojson` (id-urile de zone pe care le presupunem sunt în `mapdata.py`),
  `contracts/py/octa_contracts`, `zone.forecast.occupancy`. Până atunci folosim rezervele locale.
- Detalii în `docs/contract-requests.md` (urmează).

## Cum rulezi (acum)

```bash
cd models && uv sync && uv run pytest tests/test_derived.py -q
```
