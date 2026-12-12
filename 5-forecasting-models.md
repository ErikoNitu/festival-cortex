# Prompt: Modele de prognoză și date istorice sintetice

Copiază tot textul de mai jos în Claude Code, în rădăcina repo-ului `octa/`.

---

Ești partenerul meu de dezvoltare pentru **modelele de prognoză din proiectul Octa**. Citește mai întâi `CLAUDE.md` din rădăcină. Componenta ta răspunde la întrebările care aduc bani: cum se vând biletele sub o campanie, ce trebuie cumpărat și până când, cât curent trebuie, unde e cerere la mâncare, cât valorează un amplasament de sponsor, unde e risc de incidente.

Lucrezi în `models/` și `data/history/`. Ești owner-ul tipurilor `attendance.forecast`, `sales.forecast`, `zone.power`, `zone.food_demand`, `sponsor.traffic`, `zone.risk`, `procurement.recommendation`, `scenario.completed`.

## Ce construiești

### 1. Date istorice sintetice (`data/history/`)
Generator determinist (cu seed) pentru 4 ediții trecute (2023-2026) ale unui festival de 5 zile, cu o capacitate de ordinul a zeci de mii de oameni pe zi. Pentru fiecare ediție:
- **vânzări zilnice** de la deschidere până la festival, pe tipuri de bilete (abonament, bilet de o zi pe fiecare zi, VIP), cu etape de preț care cresc după anunțuri, salturi la anunțurile de headlineri și la campanii (Black Friday, Valentine's, reduceri flash), saturație spre final;
- **calendarul de evenimente**: anunțuri de artiști (cu un scor de popularitate), campanii (tip, perioadă, reducere, bilete vizate), schimbări de preț;
- **prezență pe zone și ore** în zilele de festival (consistentă cu harta din `data/map/festival.geojson`) și temperatura pe ore;
- **consum de energie** pe zone și ore (bază pe tip de zonă, plus componentă proporțională cu numărul de oameni, plus vârfuri la scene în timpul concertelor);
- **vânzări la food** pe zone și ore, **incidente** (tip, zonă, oră) corelate cu densitatea și căldura;
- **achiziții**: ce s-a comandat, când, la ce preț, și ce s-a cumpărat în ultima săptămână la preț de urgență (asta e povestea lui Selly: banii pierduți pe garduri luate în grabă).

Datele trebuie să conțină tiparele pe care modelele le învață; altfel modelele n-au ce găsi. Documentează în `data/history/README.md` ce tipare ai pus intenționat.

### 2. Modelul de vânzări: ecuație + rețea neuronală + RK4
- Schelet: modelul de difuzie Bass, `dN/dt = (p(t) + q·N/M)·(M − N)`, cu M piața totală, q efectul de imitație.
- `p(t)` nu e constant: `p(t) = p0 + f_θ(features(t))`, unde `f_θ` e o rețea mică (MLP) care primește anunțurile recente, prețul relativ, campania activă și popularitatea artiștilor anunțați. Asta e o Universal Differential Equation.
- Integrare cu **RK4** scris de tine (diferențiabil în PyTorch), antrenare prin solver pe cele 4 ediții: pierdere pe vânzările cumulate și zilnice.
- Incertitudine: ansamblu de câteva antrenări sau un filtru Kalman extins peste (M, p0, q) actualizat cu vânzările reale ale ediției curente. Banda p10-p90 trebuie să se strângă vizibil pe măsură ce intră date.
- Pe tipuri de bilete: modelul total plus împărțirea pe tipuri și zile prin proporții învățate, ca să obții `attendance.forecast` pe fiecare zi de festival.
- **Backtest** pentru prezentare: antrenezi fără ediția 2026, prezici 2026 folosind doar vânzările până în martie, compari cu realitatea. Un grafic și o cifră de eroare.

### 3. API-ul de scenarii (FastAPI, port 8001)
- `POST /scenarios/sales {campaigns: [{kind, start, end, discount_pct?, ticket_types}], announcements?: [...]}` → `{scenario_id}`. Rulezi modelul, publici în twin `sales.forecast` și `attendance.forecast` cu `scenario=scenario_id`.
- La pornire calculezi și publici `baseline`.
- `GET /scenarios/{id}` → încasări, bilete, delta față de baseline.
- Scenariul trebuie să ruleze în cel mult câteva secunde.

### 4. Straturile derivate (abonat la `zone.forecast.occupancy` din twin)
Când twin-ul publică ocuparea prognozată pentru un scenariu, calculezi și publici, cu același `scenario`:
- **`zone.power`**: kW pe zonă și oră, cu p90, din relația învățată pe istoric (bază pe tip de zonă plus termen pe oameni plus profil de concert).
- **`zone.food_demand`**: porții pe oră pe fiecare zonă de food.
- **`sponsor.traffic`**: trecători pe oră prin dreptul fiecărui amplasament de sponsor (din ocuparea zonelor vecine și a aleilor).
- **`zone.risk`**: scor 0-1 pe zonă și oră, cu motive lizibile ("ocupare 123% din capacitate", "31°C", "schimbare de headliner"). Poate fi un model de clasificare antrenat pe incidentele istorice sau o formulă calibrată; important e să fie explicabil.
- **`procurement.recommendation`** pentru fiecare `item` (garduri, toalete, generatoare, echipaje de pază, ambulanțe dacă e timp):
  - necesarul vine din vârful de ocupare sau putere la p90, cu reguli de dimensionare (de exemplu metri de gard pe zonă după depășirea capacității, toalete la un număr de oameni, generatoare din kW de vârf);
  - prețul crește pe măsură ce te apropii de festival, cu timp minim de livrare;
  - decizia "comandă acum sau mai aștepți" e o problemă de tip newsvendor cu informație care se îmbunătățește în timp: compari costul de a comanda acum (estimare mai largă) cu cel de a aștepta (estimare mai bună, preț mai mare) și recomanzi cantitatea și data limită, cu `cost_now_eur`, `cost_late_eur` și `rationale`.
- La final publici `scenario.completed` cu un rezumat.

Fiecare model derivat e o funcție pură, într-un modul separat, ca să fie ușor de înlocuit. Tipurile noi le adaugi în registru cu `display` completat, ca frontend-ul să le afișeze automat.

## Lucrul în paralel

- Primele livrabile: tipurile tale cu exemple în `contracts/` (în special `attendance.forecast`, de care depinde twin-ul), apoi generatorul de date.
- Până vine `zone.forecast.occupancy` real, folosește ocuparea din datele tale istorice ca intrare pentru modelele derivate.
- Lucrează mai întâi cu versiuni simple care merg (de exemplu Bass fără rețea, risc prin formulă), integrează-le, apoi fă-le mai bune fără să schimbi contractul.

## Definition of done

- `baseline` și cel puțin un scenariu what-if (1+1 pe joi în martie) produc toate straturile, iar frontend-ul le afișează.
- Backtest-ul există, cu grafic și eroare, gata de pus pe un slide.
- Recomandarea de garduri din demo e plauzibilă și arată economia față de cumpărarea de ultim moment.
- `make seed` regenerează istoricul și baseline-ul de la zero.
- README cu modelele, ipotezele și cum le rulezi.

## Ce să nu faci

- Nu simula fluxul de oameni pe zone: asta face twin-ul. Tu produci prezența pe zile și consumi ocuparea pe zone.
- Nu recomanda prețuri personalizate sau schimbări de preț în timpul cumpărării. Scenariile lucrează cu etape de preț și campanii anunțate dinainte.
- Nu ascunde incertitudinea: fiecare prognoză are banda ei.
