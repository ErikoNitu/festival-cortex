# Video demo Festival Cortex: scenele

Țintă: **3:00 min**, 7 scene. O singură poveste: *Beach, Please! 2027, de la anunțul headlinerului până în seara de sâmbătă*. Fiecare scenă arată o problemă reală a organizatorilor, apoi cum o rezolvă Cortex. Fără slide-uri: totul se filmează din aplicația live.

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

## Scena 1: problema, 0:00–0:20

- **Pe ecran:** harta 2D în modul *Înainte*, sâmbătă, cursorul de timp trecând de la 14:00 la 21:00. Zonele se umplu și Main Stage devine roșu.
- **Voce:** „Beach, Please! are 160 de mii de oameni în cinci zile. Toate deciziile se iau azi, pe Excel și pe WhatsApp: câte toalete comanzi, câți oameni pui la poartă, cine aleargă când se rupe un gard. Cortex e un geamăn digital al festivalului: vede înainte și reacționează pe loc.”
- **Acțiune:** tragem cursorul de timp încet. Ne oprim pe Sâm 21:00 și facem zoom pe Main Stage la 100%.

## Scena 2: „Dacă anunțăm Travis Scott?”, 0:20–0:50

- **Pe ecran:** tabul *Scenarii*.
- **Acțiune:**
  1. Apăsăm „🎤 Anunț Travis Scott (Headliner)” și arătăm câmpurile: popularitate 98%, „Poziția pe afiș: Headliner”.
  2. Apăsăm „Simulează”. Se deschide *Vânzări*, cu curba de bilete cu și fără anunț și banda p10–p90.
  3. Trecem pe *Zone*: Main Stage și Golden Circle trec de capacitate în scenariu (hașurat roșu).
- **Voce:** „Modelul de vânzări e învățat pe istoricul real al festivalului, ediții 2023–2025. Un anunț de headliner aduce cumpărători noi, nu doar mută cumpărările mai devreme: plus atâtea mii de bilete, cu tot cu incertitudine. Și vedem imediat unde nu mai încap oamenii.”
- **Atenție:** ne uităm la cifra de bilete din scenariu înainte de filmare și o spunem exact.

## Scena 3: ce cumpărăm și până când, 0:50–1:20

- **Pe ecran:** tabul *Achiziții*, apoi *Buget*.
- **Acțiune:**
  1. Deschidem rândul *toalete*: cantitatea, data „comandă până pe…” și motivul în clar.
  2. Deschidem rândul *generatoare*.
  3. Trecem pe *Buget*: totalul pe departamente și termenul de aprobare.
- **Voce:** „Pentru fiecare achiziție, Cortex spune cât, până când și de ce. Prețurile cresc spre festival, dar și incertitudinea scade. Data recomandată e momentul în care costul așteptat e minim. Directorul aprobă un buget pe departamente, cu rezervă pentru scenariul pesimist.”
- **Nu spunem** „economisim 800 de mii” fără context: cifra compară cu *totul cumpărat de urgență în ultima săptămână* (vezi nota de la final). Spunem „cost evitat față de cumpărarea de urgență”.

## Scena 4: inventarul pe hartă, 1:20–1:35

- **Pe ecran:** tabul *Inventar*.
- **Acțiune:**
  1. Apăsăm chipul *Securitate*: pe hartă apar camerele, porțile și gardurile, iar celelalte categorii își păstrează numărul.
  2. Căutăm „generator”.
- **Voce:** „Tot ce e pe teren, de la camere CCTV la generatoare, e în geamănul digital, pe hartă.”

## Scena 5: seara de sâmbătă, live, 1:35–2:20

Este scena principală.

- **Pe ecran:** *Live* plus „Rulează simularea” (scenariul saturday-headliner). Ecranul e împărțit: Cortex în stânga, WhatsApp Web al coordonatorului în dreapta.
- **Acțiune:**
  1. Pornim simularea. Main Stage urcă la ~112%, Golden Circle se înroșește și apar oamenii pe hartă (stratul *Oameni*).
  2. **Pe telefonul voluntarului**, în grupul de WhatsApp: *„s-a rupt bariera din stânga la main stage, se împing oamenii”*.
  3. În câteva secunde:
     - pinul roșu cade pe hartă exact la Main Stage;
     - botul răspunde în grup: „📋 #WA-1 … trimis cui se ocupă”;
     - cel mai apropiat voluntar liber care poate căra primește în privat „Sarcină nouă… Răspunde «preiau»”.
  4. Voluntarul răspunde „preiau”. Tichetul trece în lucru pe board-ul de la hack.alexmicu.site (arătăm 2 secunde).
- **Voce:** „Nimeni nu instalează nimic: voluntarii rămân pe WhatsApp. Un model mic citește mesajul și înțelege că e o cerere, cât e de urgentă și unde. Pe cine trimite nu decide AI-ul, ci o regulă simplă: cine poate face treaba, cine e cel mai aproape, cine e liber. Dacă nu răspunde în 3 minute, taskul trece singur la următorul.”

## Scena 6: „e gata” și asistentul, 2:20–2:40

- **Acțiune:**
  1. Voluntarul scrie „e gata”: tichetul se închide pe board, iar coordonatorul primește „✅ #WA-1 marcat gata”.
  2. În Cortex, butonul *Asistent*: „Ce zone vor fi peste capacitate sâmbătă la 22 și ce fac?”. Răspunsul citează zonele și propune măsuri.
- **Voce:** „Coordonatorul poate întreba sistemul în limbaj natural; răspunsurile vin din datele geamănului, nu din imaginație.”

## Scena 7: învățăm pentru anul viitor, 2:40–3:00

- **Pe ecran:** harta 3D (butonul *3D*), cu o rotire lentă peste festival noaptea și felinarele aprinse. Apoi un cadru cu tabul *Achiziții*, unde un factor de corecție s-a schimbat după tichetele de lipsă (`make -C models demo-learning`, rulat înainte).
- **Voce:** „Fiecare tichet de lipsă din teren (nu mai e apă, nu mai sunt prelungitoare) se întoarce în model. Ediția următoare comandă corect din prima. Festival Cortex: festivalul, înainte să se întâmple.”
- **Final:** logo-ul Cortex pe negru, plus echipa.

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
