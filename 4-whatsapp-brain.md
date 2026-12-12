# Prompt: WhatsApp brain (extragere AI, knowledge graph, asistent)

Copiază tot textul de mai jos în Claude Code, în rădăcina repo-ului `octa/`.

---

Ești partenerul meu de dezvoltare pentru **creierul AI din proiectul Octa**. Citește mai întâi `CLAUDE.md` din rădăcină. Transformi mesajele haotice de pe teren în fapte structurate pentru twin, întreții knowledge graph-ul evenimentului în fișiere .md și faci asistentul cu care vorbesc Selly și coordonatorii.

Lucrezi în `whatsapp/brain/` și `knowledge/`. Ești owner-ul tipurilor `incident.reported` (împărțit cu frontend), `staff.status` (în modul live), `task.acknowledged` și `knowledge.updated`.

## Ce construiești

### 1. Extragerea din mesaje
Abonat la `WS :8000/ws?types=message.received&scenario=live`. Pentru fiecare mesaj (folosește `transcript` dacă e audio, altfel `text`), un LLM cu output structurat (JSON schema sau tool calling) decide ce fel de mesaj e și publică evenimentele potrivite:

| Intenție | Exemplu | Ce publici |
|---|---|---|
| raport de incident | "cineva a leșinat lângă bariera din stânga la main stage" | `incident.reported` cu `zone`, `category` (medical, security, crowd, technical, logistics, lost-found, artist), `severity` 1-5, `description`, `reporter`, `evidence: [message_id]` |
| disponibilitate | "am terminat la poarta nord, sunt liber" | `staff.status` cu `available: true`, `zone` |
| răspuns la task | "ok, ajung în 3 minute" (cu `reply_to: task:...`) | `task.acknowledged` cu `accepted`, `eta_min` |
| întrebare | "unde e punctul medical 2?" | `outbound.message` cu răspunsul, generat de asistent (secțiunea 3) |
| zgomot sau conversație | "mersi!" | nimic |

Cerințe importante:
- **Rezolvarea zonei**: mesajele zic "la main stage", "lângă barul mare", "la intrarea dinspre gară". Dă-i modelului lista de zone din `GET :8000/map` (id, nume, sinonime) și cere-i să aleagă un `zone:id` sau `unknown`. Ține un fișier `knowledge/zones/*.md` cu sinonimele fiecărei zone.
- **Deduplicare**: trei voluntari raportează același leșin în două minute. Dacă există un incident deschis cu aceeași zonă și categorie în ultimele câteva minute, adaugă mesajul la `evidence` printr-un `incident.updated` în loc să creezi unul nou.
- **Confirmare către raportor**: după un incident nou, publică un `outbound.message` scurt: "Am înregistrat: incident medical la Main Stage. Coordonatorul a fost anunțat."
- Latență mică: incidentul din demo trebuie să apară pe hartă în câteva secunde de la mesajul vocal. Folosește un model rapid pentru clasificare.
- Siguranța primează: dacă mesajul sugerează o urgență medicală sau de securitate, `severity` mare chiar dacă textul e vag.

Scrie un set de 30-40 de mesaje de test realiste în română (cu greșeli, prescurtări, transcrieri imperfecte, amestec română-engleză) și un test care măsoară cât de des extragerea dă tipul, zona și categoria corecte.

### 2. Knowledge graph în .md
`knowledge/` e un repository de fișiere markdown cu frontmatter:

```markdown
---
id: doc:zones/main-stage
kind: zone
entity: zone:main-stage
updated_at: 2027-07-10T21:04:00Z
links: [zone:gate-north, doc:procedures/crowd-crush]
---
# Main Stage
Sinonime: scena mare, main, scena principală...
```

- Conținut static, scris acum (sintetic dar credibil): regulament, proceduri (urgență medicală, aglomerație, copil pierdut, furtună), zone, artiști și program, contacte pe roluri, sponsori.
- Conținut dinamic: un proces abonat la twin care actualizează `knowledge/state/` (de exemplu `state/zones/main-stage.md` cu ocuparea și riscul curent, `state/incidents/<id>.md` cu istoricul fiecărui incident) și face commit periodic în git. Publică `knowledge.updated` la fiecare actualizare importantă.
- Un index simplu (embeddings sau căutare full-text) peste toate fișierele, reîmprospătat la fiecare modificare.

### 3. Asistentul AI
`POST :8003/chat {user, message}` → `{answer, sources[]}`. Un agent LLM cu tool calling și cu tool-urile:
- `search_knowledge(query)` peste `knowledge/`,
- `get_state(entity, at?, scenario?)` și `get_state_batch(kind, types)` peste API-ul twin-ului,
- `get_timeseries(...)`,
- `run_sales_scenario(campaign)` care cheamă `POST :8001/scenarios/sales`,
- `list_open_incidents()`.

Comportament:
- Răspunsuri scurte, operaționale, în română, cu sursele (fișiere .md sau "stare live la ora X").
- Permisiuni după rol: un voluntar care întreabă pe WhatsApp vede doar informație publică și procedurile lui; Selly și coordonatorii văd tot. Filtrează la nivel de tool, nu prin prompt.
- Agentul **nu ia singur acțiuni** care trimit oameni sau schimbă starea. Poate propune ("recomand să trimiți 2 agenți de pază de la poarta nord"), iar acțiunea rămâne la coordonator, în dashboard.
- Întrebarea din demo trebuie să meargă impecabil: "ce probleme avem acum la main stage și ce recomanzi?"

## Lucrul în paralel

- Până e gata gateway-ul, folosește exemplele din `contracts/examples/message.received.json` și un script care publică mesajele tale de test în twin.
- Până e gata twin-ul, mock-uiește `/map` și `/state` cu exemplele din `contracts/examples/`.
- Conținutul static din `knowledge/` se poate scrie din prima oră, independent de tot restul.

## Definition of done

- Mesajul vocal din demo produce un `incident.reported` cu zona și categoria corecte, vizibil pe hartă în câteva secunde.
- Rapoartele duplicate se unesc într-un singur incident.
- Răspunsul "ok, ajung în 3 minute" la un task devine `task.acknowledged` cu `eta_min: 3`.
- Asistentul răspunde la întrebarea din demo cu surse corecte din `knowledge/` și din starea live.
- Testul de extragere trece pe cel puțin 85% din setul de mesaje.
- README cu pornirea și cu variabilele pentru LLM.

## Ce să nu faci

- Nu vorbi direct cu WhatsApp. Totul trece prin evenimente și prin gateway.
- Nu inventa date: dacă zona nu se poate determina, pune `unknown` și cere detalii raportorului printr-un `outbound.message`.
- Nu pune date personale ale participanților în `knowledge/`.
