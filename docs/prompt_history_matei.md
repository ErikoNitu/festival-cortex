# Istoricul prompturilor (Matei, componenta 5: modele de prognoză)

Proiect: **Festival Cortex / Octa**, digital twin pentru Beach, Please! 2027.
Perioadă: 12–13 decembrie 2026, o singură sesiune Claude Code. Owner: Matei (`models/`).

**Ce conține:** prompturile importante, copiate exact cum au fost scrise (cu greșelile de tastare), în ordine cronologică. Sub fiecare, un rând despre ce s-a făcut și PR-ul în care a intrat.

**Ce am omis, ca să rămână esența:**
- întrebările de status: „is the background task hanging?”, „what are you waiting for?”, „e totul pe main?”;
- notificările automate de CI de pe PR-uri;
- textul lung al pitch-ului, lipit în conversație (am păstrat doar cererea de sub el).

Nimic din ce apare aici nu e reformulat.

---

## 1. Pornirea componentei de modele

> pull from the main branch all docs, we work on the model forcasting number 5, read the md and start working

Citite `CLAUDE.md` și `5-forecasting-models.md`. Plan: date istorice sintetice, modelul de vânzări, straturile derivate (energie, food, sponsori, risc, achiziții), API-ul pe portul 8001.

> what can you run in parralel ? make sure to fork 2 subagents to implement what does not depend on each other and join them before merger

Două subagente în paralel: unul pe istoricul de vânzări și modelul Bass UDE (RK4 în PyTorch, ansamblu, EKF, backtest), celălalt pe istoricul de pe teren și straturile derivate. Rezultatele au fost unite înainte de merge.

> make sure to have a good .gitignore and mkae a different branch for our work, pull before assuming current project structure, 5 others are working simultaneousely

Branch `models/forecasting`. `.gitignore` reparat: `data/history`, `data/map` etc. sunt versionate, bazele de date și `models/artifacts/` nu.

> pusheaza progresul actual + progress.md pt ce avem pana acum

> push progress to github

`models/progress.md` cu ce e gata și ce e în lucru, urcat pe GitHub.

> on what branch is everything we worked on? make pr as soon as we have something that works, does not have to be good, just needs to work so others can build upon our work

PR #5: contractele celor 8 tipuri, modelul de vânzări, scenariile what-if (`POST /scenarios/sales`), `make seed`.

> sum up what we did and what we have left to do, simple as possible

> fetch all, what is left to do on our side?

## 2. Costul achizițiilor târzii

> think of more variables that we can take into account and figure out multiple sources of monetary loss due to late purchase of said resource, search the web if needed

Costul unei comenzi târzii, despărțit pe surse în `loss_breakdown`: prețul de urgență, transportul de urgență și riscul de a rămâne fără. Recomandarea de achiziție devine un newsvendor în care informația se îmbunătățește în timp.

> branch in care rezolvi problemele noastre + asta
>
> Port configurabil, Dockerfile și CORS pentru site-ul principal.
> Pornește twin-ul pe serverul CT 103 și verifică pe server că merge make demo.
> Matei (models)

(Întrerupt.) Sarcinile au intrat în lucrul de mai jos: Dockerfile pentru models și deploy pe CT 103.

## 3. Pitch-ul pentru prima jurizare

> *[textul pitch-ului: CONTEXT / PROBLEMA / DE UNDE SALVĂM BANI / SOLUȚIA / CE AVEM ȘI CE URMEAZĂ / ÎNTREBAREA DESPRE DATELE SINTETICE / DEMO]*
>
> match-uieste partea asta de pitch cu ceea ce exista real pe repo acum, ai permisiunea sa il modifici dar pastreaza tonul si structura overall, trebuie sa fiu gata sa dau pitch in 3 ore pt primul demo care triaza jumatate din participanti

Pitch-ul rescris cu cifrele reale din cod, cu același ton și aceeași structură.

> we will make the closed task feeding the model true, as well as staffing forecast

Tichetele închise intră în model (actualizare Poisson-Gamma a riscului pe zone). Prognoză de personal pe zone, cu tipul `zone.staffing`.

## 4. După jurizarea 1

> fa un after judging 1 md file in care sa introduci schimbari necesare in aplicatie, idei care trebuie prelucrate in features etc:
> pe langa garduri trebuie luat in calcul drept "consumabile de ultim moment" calburi de orice natura prelungitoare fibra optica consumabile tehnice gen bride de prindere de plastic si metalice
> Trebuie sa gandim ca directorul general da aprove la un buget in partea de pre event
> Cel mai interesant lucu din pov-ul directorului de eveniment era centralizarea informationala si a comunicarii intre toate departamentele, push dupa

`docs/after-judging-1.md` (PR #13): consumabile tehnice, aprobarea bugetului de către directorul general, centralizarea comunicării între departamente.

> recalibreaza modelul pe harta reala si introdu parametrii de mai sus in calcul, inainte de munca da pull la tot sa fim up to date si vezi daca avem task-uri noi. finalizeaza munca pe care trebuie sa o facem in vederea merge-ului pt primul demo

Modelul recalibrat pe harta reală Nibiru. Consumabile noi: cabluri de curent și semnal, prelungitoare, fibră optică, bride din plastic și din metal. Tip nou `budget.proposal`. Gardurile ies 310 m până pe 30 aprilie. PR #10.

> paste the content of after judging 1 md

> e totul legat, vezi daca implementarea noastra e pe main si daca se poate interfata cu modelul dezvoltat

## 5. Învățarea din tichete după eveniment

> make it so that there is a fake, baseline model and show how we can use tickets as negative reinforcement for the model, so that after the event ends, we learn from the tickets signaling lack of logistical equipment as understocking and predicts better ion the next event, after this deploy on main with all the required fixes

Model de bază intenționat slab. Tichetele care semnalează lipsuri (understock) și surplusurile corectează necesarul pentru ediția următoare: `necesar real = cumpărat + lipsă − surplus`, comparat cu prognoza. Pe 4 ediții simulate, cheltuielile de urgență scad de la 105k la 1,3k EUR (`make demo-learning`).

> give me a prompt explaining what you are waiting for so that i can send it to eriko

> incearca iar sa rezolvi, gaseste sursa si fix

Cauza erorii 502 după merge: scriptul de deploy nu știa să pornească un container care lipsea. Repararea a intrat în PR #21, plus `!models/` în `.dockerignore`-ul de la rădăcină.

## 6. Ce mai rămăsese

> what else is there for us to do?

> do all

Învățarea se păstrează între reporniri, tichetele vin prin twin, kituri pe zone și tab-ul **Buget** în consolă (PR #26).

> da un prompt pt claude browser ca sa lucrez cu el ca sa imi fac pitch-ul, da toate informatiile in promptul respectiv ca sa pot sa prelucrez alaturi de el modul de informatie, spune clar ce exista acum in cod si ce idei am avut de la inceput, ce feeback am primit etc

Un prompt complet pentru pitch: ce există în cod, ideile de la început și feedback-ul de la jurizare.

> da pull la tot sa fim up to date

> da deploy la cod si spune cum accesez frontend-ul

## 7. Harta live în aplicația de tichete

> vreau ca partea de harta din live sa existe si in partea de tickete ca harta in dreapta jos, si sa pot sa maximizez astfel incat sa am perspectiva asupra contextului din jurul tichetelor, ce detalii ai nevoie pentru implementarea acestui lucru?

Răspunsurile la întrebări au fost:
- harta din consolă, inclusă în aplicația de tichete;
- zona se ghicește din text și poate fi aleasă manual;
- straturi: ocuparea live, tichetele deschise pe zone, oamenii din apropiere;
- o hartă mică, care se poate deschide pe tot ecranul.

S-au făcut următoarele (PR #37):
- tichetele au acum o zonă (`zone`);
- există un filtru după zonă;
- harta e inclusă cu un `iframe` care comunică prin `postMessage`.

> redeploy on local so i can see the map

> deploy and give link

> fa harta putin mai mare si fa astfel incat cand la tikete dau click pe un tiket sa nu scada luminozitatea la restul features-urilor

Harta e mai mare, iar panoul unui tichet deschis nu mai întunecă tabla (PR #42).

> merge
