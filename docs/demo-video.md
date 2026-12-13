# Video demo Festival Cortex: scenele

Țintă: **3:00 min**, 6 scene, câte una pentru fiecare funcție din pitch. O singură poveste: *Beach, Please! 2027, de la anunțul headlinerului până în seara de sâmbătă*. Fiecare scenă arată o problemă reală a organizatorilor, apoi cum o rezolvă Cortex. Fără slide-uri: totul se filmează din aplicația live.

Linkuri:
- Cortex: https://mountainthankyou.alexmicu.site/octa
- Tichete: https://hack.alexmicu.site
- Bot: grupul de WhatsApp „Voluntari BP” + un telefon de voluntar

## Pregătire, cu 30 de minute înainte

- **Tichete curate:** ștergem tichetele de test și resetăm numărătoarea, ca primul tichet din video să fie #WA-1.
- **Voluntari:** toți activi, cu zona de bază setată, ca să apară pe hartă.
- **Două telefoane:**
  - *coordonator*, cu WhatsApp Web pe ecran în dreapta;
  - *voluntar*, filmat cu telefonul în mână sau oglindit cu scrcpy.
- **Browser:** 1920×1080, zoom 100%, fără extensii vizibile, cu modul întunecat al aplicației. Închidem notificările sistemului.
- **Captură:** OBS la 60 fps; vocea se înregistrează separat, după montaj.
- **Repetiție:** rulăm o dată „Rulează simularea” cap-coadă, ca să știm la ce minut apare incidentul (19:10Z, adică 22:10 ora României).

## Cele 6 funcții, și unde le arătăm

| # | Funcția | Unde se vede | Scena |
|---|---|---|---|
| 1 | **Prognoză care se adaptează live**: rezolvi un tichet și riscul se recalculează | Board tichete → Cortex, strat *Risc* | 4 |
| 2 | **Achiziții care învață din lipsuri**: tichetele de lipsă corectează necesarul ediției următoare | *Achiziții* → „Învățat din teren” | 6 |
| 3 | **Simulări what-if**: schimbi o decizie și vezi consecințele | *Scenarii* (vânzări) + *Asistent* (mulțime: „dacă închidem poarta nord?”) | 2, 5 |
| 4 | **Optimizare financiară**: cost planificat vs. cumpărat de urgență | *Achiziții* + *Buget* | 3 |
| 5 | **Asistent care știe contextul**: întrebi, iar el consultă modelele și datele live | Butonul *Asistent* | 5 |
| 6 | **Prognoza resurselor**: electricitate, mâncare, personal, consumabile | *Energie*, straturile *Cerere mâncare* / *Personal*, *Achiziții* | 1 |

Ordinea din video urmează ziua organizatorului (*planific → anunț → cumpăr → festival → învăț*), nu lista.

## Scena 1: ce va fi nevoie (#6), 0:00–0:25

- **Pe ecran:** harta 2D în modul *Înainte*, sâmbătă. Cursorul de timp trece de la 14:00 la 23:00 și zonele se umplu.
- **Acțiune:** schimbăm stratul hărții (butonul *Ocupare* din colț), 2–3 secunde pe fiecare:
  1. *Ocupare*;
  2. *Energie* (kW pe zone, vârful serii);
  3. *Cerere mâncare* (food court-urile se aprind la 19–20);
  4. *Personal* (câți oameni pe tură în fiecare zonă).
- **Voce:** „Beach, Please! are 160 de mii de oameni. Cortex e un geamăn digital al festivalului: știe câți oameni vor fi în fiecare zonă, la fiecare oră, și de acolo câtă energie, câtă mâncare și câți oameni de staff trebuie.”

## Scena 2: what-if „anunțăm Travis Scott?” (#3), 0:25–0:50

- **Pe ecran:** tabul *Scenarii*.
- **Acțiune:**
  1. Apăsăm „🎤 Anunț Travis Scott (Headliner)”, cu „Poziția pe afiș: Headliner”.
  2. „Simulează” deschide *Vânzări*: curba de bilete cu anunț vs. fără, cu banda de incertitudine.
  3. Trecem pe *Zone*: Main Stage și Golden Circle trec de capacitate în scenariu.
- **Voce:** „Schimbi o decizie, vezi consecințele: un headliner aduce cumpărători noi, iar asta înseamnă că Main Stage nu mai încape. Modelul de vânzări e învățat pe edițiile 2023–2025.”
- **Atenție:** citim cifra de bilete din scenariu înainte de filmare și o spunem exact.

## Scena 3: cât costă să decizi târziu (#4), 0:50–1:15

- **Pe ecran:** *Achiziții*, apoi *Buget*.
- **Acțiune:**
  1. Deschidem *Toalete*: 1.360 buc, comandă până pe 8 mai, €131k acum vs. €255k dacă întârzii.
  2. Pe *Buget*: totalul pe departamente, cu termenul de aprobare.
- **Voce:** „Pentru fiecare achiziție, data recomandată e cea la care costul așteptat e minim: prețul crește spre festival, dar incertitudinea scade. Decis în ultima săptămână, același plan costă €1,9M în loc de €1,1M.”
- **Formulare:** nu spunem „economisim 800k” (vezi nota de la final).

## Scena 4: seara de sâmbătă, live (#1), 1:15–2:00

Este scena principală. Ecranul e împărțit: Cortex *Live* în stânga, WhatsApp Web al coordonatorului în dreapta.

- **Acțiune:**
  1. „Rulează simularea” (saturday-headliner). Main Stage urcă la ~112% și oamenii apar pe hartă.
  2. **Pe telefonul voluntarului**, în grup: *„s-a rupt bariera din stânga la main stage, se împing oamenii”*.
  3. Pinul roșu cade pe Main Stage. Botul răspunde în grup cu #WA-1, iar cel mai apropiat voluntar potrivit primește taskul în privat.
  4. Voluntarul: „preiau”, apoi „e gata”. Tichetul se închide.
  5. **Funcția #1:** trecem pe stratul *Risc*. Main Stage are acum motivul „N tichete închise aici (risc ×1,x față de istoric)”: prognoza de risc s-a recalculat din ce s-a întâmplat pe teren.
- **Voce:** „Voluntarii rămân pe WhatsApp. Un model mic înțelege cererea; pe cine trimite decide o regulă clară: cine poate, cine e aproape, cine e liber. Și fiecare tichet închis se întoarce în model: zonele unde terenul raportează mai mult decât istoricul devin mai riscante în prognoză, live.”
- **Repetiție obligatorie:** factorul apare în motiv doar de la ×1,15 în sus. Închidem 2–3 tichete pe Main Stage înainte de filmare și verificăm că apare.

## Scena 5: întrebi asistentul (#5 + #3), 2:00–2:30

- **Acțiune:** butonul *Asistent*, cu întrebarea „Ce se întâmplă sâmbătă dacă închidem poarta nord la 20:00?”.
- **Ce răspunde** (testat pe server): rulează simularea de mulțime și spune că problema se mută, nu dispare:
  - în fața porții nord ajung ~11.800 de oameni (231%);
  - poarta camping urcă la 242%;
  - la 21:00 sunt încă ~47.000 de oameni afară.
  
  Recomandarea lui: nu închide.
- **Voce:** „Asistentul nu ghicește: consultă modelele (vânzări, achiziții, simularea de mulțime antrenată pe harta oficială) și starea live, și spune de unde are cifrele.”
- **Atenție:** răspunsul durează 20–40 de secunde. În montaj tăiem așteptarea.

## Scena 6: învățăm pentru anul viitor (#2), 2:30–3:00

- **Pe ecran:** *Achiziții* → secțiunea „Învățat din teren”.
- **Acțiune:**
  1. Înainte de filmare rulăm `make -C models demo-learning URL=https://mountainthankyou.alexmicu.site/models --keep`. Comanda trimite tichete de tipul „s-au terminat prelungitoarele la food court 2, mai trebuie 120”.
  2. În video arătăm lista: *Prelungitoare +x%*, *Cabluri de alimentare +y%*, cu „N tichete de lipsă”.
  3. Arătăm graficul de sub listă: cheltuielile de urgență scad de la ~€108k la 0 în 4 ediții.
  4. **După filmare** restaurăm corecțiile: rulăm scriptul fără `--keep` sau facem `PUT /learning` cu snapshotul salvat.
- **Voce:** „Fiecare «s-a terminat X» din teren corectează necesarul ediției următoare. După câteva ediții, festivalul nu mai cumpără nimic de urgență. Festival Cortex: festivalul, înainte să se întâmple.”
- **Final:** harta 3D, cu o rotire lentă noaptea, apoi logo-ul și echipa.

## Note pentru montaj

- **Subtitrări în română** arse în video: juriul poate privi fără sunet.
- **Cursor mărit** (OBS → highlight cursor); zoom de montaj pe zona unde se întâmplă acțiunea.
- **Ritm:** nicio scenă statică peste 4 secunde.
- **Fără date personale:** fără numere de telefon în cadru (WhatsApp Web arată numele, nu numărul, la contactele salvate) și fără cheia OpenRouter.

## De ce nu spunem „800k economii” pe nume

Pe tabul *Buget*, economia (~€811k) e diferența dintre:

- **costul recomandat** (~€1,09M), adică fiecare achiziție comandată la data optimă, plus personal pe ture după prognoză;
- **costul în cazul cel mai rău** (~€1,90M), adică *totul* cumpărat în ultima săptămână, la preț de urgență (×1,7–×2,6), cu transport urgent și riscul să nu mai găsești stoc, plus personal plin toată ziua.

Componente principale:

| Componentă | Economie | Ce o produce |
|---|---|---|
| Personal pe ture | €263k | Personal la vârf toată ziua, comparat cu personal după curba de oameni |
| Toalete | €126k | |
| Cabluri de alimentare | €121k | |
| Generatoare | €93k | |
| Pază | €79k | |
| Restul | €129k | |

E un *cost evitat față de cel mai rău caz*, nu o economie față de ce face organizatorul azi: nimeni nu cumpără tot în ultima săptămână. În pitch spunem „cât te costă să decizi în ultimul moment”. Altfel, compunem economia față de o practică realistă (de exemplu, comanda la o dată fixă cu +20% marjă), după ce o confirmăm cu organizatorii.
