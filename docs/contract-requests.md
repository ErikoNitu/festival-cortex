# Cereri de contract

Note pentru ownerii tipurilor din `CLAUDE.md`. Nu modificăm tipurile altora; cerem aici.

## De la aplicația de tichete (`app/`, `web/`, port 6767)

Aplicația de tichete rămâne o componentă separată (bază de date și cozi proprii), dar vorbește contractul
Octa când `TWIN_URL` e setat (`app/octa.py`). Publică cu `source: "tickets"` și `scenario: "live"`:

| Ce se întâmplă în tichete | Eveniment | Entitate |
|---|---|---|
| tichet nou (din grupul de WhatsApp sau de pe board) | `incident.reported` | `incident:<ULID>` |
| un voluntar primește tichetul | `task.assigned` + `incident.updated` (`assigned`) | `task:<ULID>`, `incident:<ULID>` |
| tichetul rămâne fără om | `incident.updated` (`open`) | `incident:<ULID>` |
| tichet gata | `incident.updated` (`resolved`) | `incident:<ULID>` |

Ascultă `task.acknowledged` (`WS /ws?types=task.acknowledged&scenario=live`): acceptat → tichetul trece
în lucru și arată ETA-ul; refuzat → tichetul rămâne fără om.

### 1. `incident.reported` (owneri: brain, frontend): acceptați și `source: "tickets"`
Tichetele sunt incidente raportate de echipă din altă parte decât brain-ul. Cerem să fie primite ca atare.

### 2. `incident.reported`: categoria „other”
Lista de categorii e fixă (medical, security, crowd, technical, logistics, lost-found, artist). Tichetele au
categorii libere (ex. „design”, „marketing”); acum le punem pe cele care nu se potrivesc în `logistics`, ceea
ce e inexact. Propunere: adăugați `other` în listă. Maparea noastră e în `app/octa.py` (`CATEGORIES`).

### 3. `incident.reported`: zona `unknown`
Tichetele nu cunosc harta; trimitem `zone: "unknown"`, la fel cum face brain-ul când nu poate rezolva zona.
Confirmați că twin-ul și frontend-ul acceptă `unknown` (fără punct pe hartă).

### 4. Câmpuri opționale în payload
Adăugăm câmpuri opționale, pe care un „tolerant reader” le ignoră: `ticket_id` (numărul tichetului, ca să
se poată face un link spre board) și `reporter_name` în `incident.reported`; `ticket_id` în
`incident.updated` și `task.assigned`. Dacă le vreți în tipuri, le puteți adăuga voi; dacă nu, nu stricăm nimic.

### 5. `reporter` când nu e un `staff:*`
Pentru cine scrie din grup fără să fie în lista de voluntari trimitem `contact:<hash>` (ca gateway-ul);
pentru tichetele create de un manager pe board, `manager:<id>`. Spuneți dacă preferați altă formă.

### 6. Id-urile voluntarilor (`staff:*`, owner: twin)
Fiecare voluntar din aplicație are un `staff_id` = `staff:<slug din nume>` (ex. `staff:ana-pop`), afișat în
pagina Voluntari. Ca `task.assigned` să ajungă la omul potrivit, id-urile trebuie să fie aceleași ca în
`data/people/staff.yaml`. Propunere: când există `staff.yaml`, aplicația îl citește și potrivește oamenii
după numărul de WhatsApp.

### 7. Tabelul de componente din `CLAUDE.md`
Propunem un rând nou: „Tichete: board și cozi pentru manageri | `app/`, `web/` | 6767 | tichete”. Portul 8000
rămâne al twin-ului (aplicația de tichete l-a lăsat).
