# După jurizarea 1: ce schimbăm

Notițe din feedback-ul juriului (directorul de eveniment și discuțiile de la stand), transformate în
schimbări concrete. Pentru toată echipa: fiecare secțiune spune ce component atinge și cine o preia.

## Pe scurt

1. **Centralizarea informației și a comunicării între departamente** a fost, din perspectiva
   directorului de eveniment, cel mai interesant lucru. Devine axa principală a produsului și a
   pitch-ului, nu un detaliu.
2. **Directorul general aprobă un buget în partea de pre-event.** Recomandările de achiziții trebuie
   să ajungă la el ca **propunere de buget** de aprobat, nu ca o listă de cumpărături.
3. **Consumabilele de ultim moment nu sunt doar gardurile.** Cabluri de orice natură, prelungitoare,
   fibră optică și consumabile tehnice (bride de prindere din plastic și din metal) se cumpără
   aproape mereu în grabă.

---

## 1. Centralizare informațională și comunicare între departamente (prioritatea 1)

### Ce am auzit
Problema reală a directorului nu e lipsa datelor. Informația e împrăștiată între departamente
(tehnic, logistică, pază, medical, food, artist relations, sponsori, marketing), în grupuri de
WhatsApp, stații radio și foi de calcul. Nimeni nu vede tot și nimeni nu știe cine lucrează la ce.

### Ce schimbăm în produs
- **Un singur loc pentru tot.** Cortex devine sursa unică: hartă, incidente, tichete, achiziții,
  buget, program. Twin-ul are deja starea comună (straturi pe entități), deci trebuie doar să
  ajungă acolo și restul.
- **Departamentele devin entități.** Adăugăm `department` pe oameni (`data/people/staff.yaml`,
  owner twin) și pe tichete (cozile din aplicația de tichete = departamente). Fiecare departament
  are un owner, un canal (grup WhatsApp) și o vedere proprie în Cortex.
- **Predări între departamente.** Când logistica are nevoie de tehnic, nu mai sună: creează un
  tichet în coada departamentului țintă, cu dependență la task-ul lui. Vederea `plan/` din
  frontend desenează deja lanțuri de dependențe, deci le legăm de tichetele reale.
- **Rutare automată.** SeiiBot încadrează deja tichetele pe arie (`classifyArea`) și trimite
  alerta responsabilului. Extindem: aria = departamentul, iar tichetul intră direct în coada lui.
- **Briefing pe departament.** Dimineața și înainte de fiecare tură, fiecare departament primește
  pe WhatsApp un rezumat generat automat: ce e deschis, ce e blocat de alt departament, ce vine
  (prognoza de ocupare, personal, riscuri pe zonele lui).
- **Jurnal de decizii.** Fiecare decizie (aprobare de buget, mutare de personal, schimbare de
  program) rămâne în Cortex cu cine, când și de ce, vizibilă tuturor departamentelor afectate.
- **Escaladare.** Un tichet blocat mai mult de X minute, sau cu prioritate mare, urcă la
  coordonator și apoi la director.

### Tipuri și componente noi (propunere, de discutat cu owner-ii)
| Ce | Owner | Note |
|---|---|---|
| `department` în `staff.yaml` și pe tichete | twin + aplicația de tichete | legat de D4 din `handoff-integrare.md` (`staff_id`) |
| `task.handoff` (de la departament, către departament, blocat de) | frontend / aplicația de tichete | dependențe între cozi |
| `briefing.generated` (departament, tură, rezumat, surse) | brain sau models | rezumat zilnic |
| `decision.logged` (cine, ce, de ce, entități afectate) | frontend | jurnalul de decizii |
| Vedere „Departamente” în Cortex | frontend | ce face fiecare, ce așteaptă de la alții |

### Pitch
Deschidem cu centralizarea: „Toate departamentele văd aceeași realitate și vorbesc prin același
sistem”. Prognoza și achizițiile devin ce se întâmplă cu informația odată ce e centralizată.

---

## 2. Bugetul pre-event aprobat de directorul general

### Ce am auzit
Înainte de festival nu cumpără nimeni nimic fără un buget aprobat de directorul general.
Recomandările noastre trebuie să intre în fluxul ăsta.

### Ce schimbăm
- **Propunere de buget generată din prognoză.** Models agregă `procurement.recommendation` (și
  personalul din `zone.staffing`) în linii de buget pe departament: cost p50, rezervă p90, termen
  de comandă și cât costă dacă nu se aprobă la timp (`cost_late_eur`).
- **Flux de aprobare.** Fiecare linie trece prin stările `propus` → `aprobat` / `respins` /
  `modificat` → `comandat` → `livrat`. Directorul aprobă pe linie sau în bloc, cu un comentariu.
- **Bugetul aprobat devine referința.** Când prognoza se schimbă (o campanie nouă, un headliner
  nou), Cortex arată diferența față de bugetul aprobat și cere o suplimentare doar pentru delta.
- **Argumentul pentru director.** Pentru fiecare linie: „aprobat acum costă X, aprobat după data D
  costă Y”. Defalcăm diferența pe surse: preț de urgență, logistică de urgență, risc de stoc epuizat,
  amenzi și venit pierdut (vezi lista de pierderi din discuția anterioară; câmp opțional
  `loss_breakdown` pe `procurement.recommendation`).
- **Rezerva de contingență** e explicită: banda p50-p90 devine o linie de rezervă aprobată
  separat, nu bani plătiți integral „just in case”.

### Tipuri și componente noi
| Ce | Owner | Note |
|---|---|---|
| `budget.proposal` (linii: item, departament, cost p50/p90, order_by, cost_late) | models | generat la fiecare scenariu |
| `budget.decision` (linie, stare, de către, comentariu, sumă aprobată) | frontend (ecranul directorului) | |
| `loss_breakdown` opțional în `procurement.recommendation` | models | adăugare compatibilă |
| Ecran „Buget” pentru directorul general | frontend | total, pe departament, economii față de ultimul moment, butoane de aprobare |

---

## 3. Consumabile de ultim moment, dincolo de garduri

### Ce am auzit
Gardurile sunt exemplul vizibil, dar banii se pierd des pe lucruri mici și multe, cumpărate în
ultimele zile din magazine locale, la preț mare și cu deplasări: cabluri de orice natură,
prelungitoare, fibră optică, consumabile tehnice (bride de prindere din plastic și din metal).

### Ce schimbăm în models
- **Iteme noi** în `procurement.recommendation`:
  - `item:power-cables`: cabluri de alimentare pe tipuri (trifazic 63A/32A, monofazic 16A), în metri;
  - `item:extension-leads`: prelungitoare și distribuitoare (bucăți);
  - `item:fiber-optic`: fibră optică (metri), plus patch-uri și conectori;
  - `item:signal-cables`: cabluri de semnal (XLR, DMX, ethernet);
  - `item:cable-ties-plastic`, `item:cable-ties-metal`: bride (bucăți, la sută sau la mie);
  - opțional: bandă (gaffer), protecții de cablu pe alei (cable ramps), conectori.
- **Dimensionare din hartă, nu din experiență:**
  - **Cabluri de alimentare:** distanța de la generatoare și tablouri la zone. Folosim graful de
    alei (`walk_graph`) și asset-urile din hartă: `asset:generator-*` cu `feeds`, scene cu `pa_kw`,
    baruri și food cu POS.
  - **Fibră și semnal:** de la nodul de rețea la fiecare scenă, ecran, poartă cu scanere, bar cu
    POS și cameră.
  - **Prelungitoare:** după numărul de puncte de consum pe zonă (standuri, baruri, sponsori).
  - **Bride:** pe metru de cablu și pe metru de gard instalat, plus rata de pierdere.
- **Uzură și pierdere pe zi.** Consumabilele se rup, se pierd, se taie la demontare. Rata zilnică
  de pierdere pe item intră din istoric și, după prima ediție, din tichetele închise de tip „lipsă
  cablu” sau „nu merge curentul” (bucla de feedback există deja în `feedback.py`).
- **Stoc tampon față de cumpărare de urgență.** Același newsvendor ca la garduri, dar cu prețul de
  urgență al magazinului local (mic, dar cu deplasare și timp de om pierdut) și cu costul opririi
  (o scenă fără curent sau un bar fără POS = venit pierdut pe oră).
- **Kit pe zonă.** Recomandarea iese ca „kit pe zonă” (de exemplu „kit main stage: 1.200 m cablu
  trifazic, 40 prelungitoare, 2.000 bride”), ca logistica să-l pregătească dinainte.
- **Date sintetice.** Adăugăm în `data/history/procurement.csv` cumpărăturile de ultim moment
  pentru aceste categorii (multe comenzi mici, în ultimele 5 zile), ca modelul să aibă ce învăța.

### Cereri către alți owneri
- **Twin:** în `festival.geojson`, asset-uri de rețea (nod principal, switch-uri) și
  `feeds`/`distance_m` pe generatoare și tablouri electrice. Notă în `docs/contract-requests.md`.

---

## Prioritizare

| # | Ce | Componente | Efort |
|---|---|---|---|
| 1 | Departamente pe oameni și tichete, rutare pe departament, vedere „Departamente” | aplicația de tichete, SeiiBot, frontend, twin | mediu |
| 2 | `budget.proposal` + ecranul de aprobare al directorului | models, frontend | mediu |
| 3 | Consumabile tehnice (cabluri, prelungitoare, fibră, bride) în procurement | models (+ asset-uri de la twin) | mic-mediu |
| 4 | `loss_breakdown` pe recomandări | models | mic |
| 5 | Briefing automat pe departament | brain/models + SeiiBot | mediu |
| 6 | Jurnal de decizii și escaladare | frontend, aplicația de tichete | mic |

## Schimbări în pitch
- Începem cu **centralizarea**: un singur sistem pentru toate departamentele, de la planificare
  până la teren.
- Arătăm **fluxul de buget**: prognoza devine propunere de buget, directorul aprobă cu cifrele
  „acum față de ultimul moment”, iar bugetul aprobat devine referința.
- Exemplul de economii nu mai e doar gardurile: **„cablurile, prelungitoarele și bridele cumpărate
  în ultimele 3 zile”** sunt o durere pe care orice organizator o recunoaște.
