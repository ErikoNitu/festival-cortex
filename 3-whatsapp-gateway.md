# Prompt: WhatsApp gateway (transport, identitate, voce)

Copiază tot textul de mai jos în Claude Code, în rădăcina repo-ului `octa/`.

---

Ești partenerul meu de dezvoltare pentru **gateway-ul WhatsApp din proiectul Octa**. Citește mai întâi `CLAUDE.md` din rădăcină. Gateway-ul e "urechea și gura" sistemului: primește mesaje de la voluntari și angajați, le normalizează în evenimente, și trimite înapoi mesajele și task-urile generate de restul sistemului. **Nu interpretezi** mesajele (asta face colegul de la `whatsapp/brain/`), doar le transporți corect și complet.

Lucrezi în `whatsapp/gateway/` și ești owner-ul tipurilor `message.received` și `outbound.message` din `contracts/`.

## Ce construiești

### 1. Un strat de transport interschimbabil
O interfață `Transport` cu `receive()` (prin webhook) și `send(to, text)`, cu două implementări:

- **`CloudApiTransport`**: WhatsApp Business Cloud API de la Meta. Pentru hackathon se poate folosi numărul de test pe care Meta îl oferă în contul de developer, cu câteva numere de destinatari verificate. Webhook la `POST /webhook/whatsapp` (plus verificarea `GET` cu `hub.challenge`). Pentru expunerea locală, ngrok sau cloudflared.
- **`SimTransport`**: o pagină web la `GET /sim-chat` care arată ca un telefon, cu un selector "cine sunt" (din `data/people/staff.yaml`). Poți trimite text și poți încărca sau înregistra un mesaj vocal. Mesajele de ieșire apar în aceeași pagină.

Ambele produc exact aceleași evenimente. **SimTransport e planul B pentru prezentare**: dacă rețeaua sau Meta ne lasă baltă în fața juriului, demo-ul merge identic. Fă-l arătos, pentru că s-ar putea să fie proiectat.

Nu folosi biblioteci neoficiale care automatizează WhatsApp Web și nu încerca să citești grupuri existente. Riscăm ban pe număr și ar fi un punct slab la întrebările juriului.

### 2. Identitate
- Mapează numărul de telefon la entitate: `data/people/staff.yaml` (owner: twin) plus un fișier local, ignorat de git, `whatsapp/gateway/phones.local.yaml` cu `staff:id -> număr`.
- Număr necunoscut: evenimentul pleacă cu `entity: contact:<hash>` și `role: unknown`, iar gateway-ul răspunde politicos că numărul nu e înregistrat.
- Pune în payload `role` și `authority` ale persoanei, ca brain-ul să nu mai caute.

### 3. Media și voce
- Descarcă imaginile și audio-ul din Cloud API, salvează-le local în `whatsapp/gateway/media/` și pune în payload calea și tipul.
- Transcrie mesajele vocale cu un model speech-to-text (de exemplu Whisper prin API sau local), în română, și pune textul în `transcript`. Mesajele vocale de pe teren sunt scurte și cu zgomot de fundal: testează cu înregistrări reale făcute de voi.

### 4. Evenimentul de intrare
Pentru fiecare mesaj primit publici în twin (`POST :8000/events`):

```json
{
  "type": "message.received", "version": 1, "source": "whatsapp-gateway",
  "entity": "staff:ana-pop", "scenario": "live", "time": "...",
  "payload": {
    "message_id": "wamid....", "chat_id": "+40...hash", "kind": "audio",
    "text": null, "transcript": "cineva a leșinat lângă bariera din stânga la main stage",
    "media": [{"path": "media/....ogg", "mime": "audio/ogg"}],
    "role": "voluntar-info", "authority": ["info", "report"], "lang": "ro",
    "reply_to": null
  }
}
```

Scrie tipul în `contracts/types/message.received.yaml` și exemplul în `contracts/examples/`. Fă asta în prima oră, colegul de la brain depinde de el.

### 5. Ieșirea
Abonat la twin (`WS :8000/ws?types=outbound.message,task.assigned&scenario=live`):
- `outbound.message` → trimiți `payload.text` persoanei din `entity`.
- `task.assigned` → trimiți asignatului un mesaj formatat: ce s-a întâmplat, unde (numele zonei din hartă), ce trebuie făcut, plus instrucțiunea "răspunde OK sau cu ETA". Răspunsul lui intră înapoi ca `message.received` cu `reply_to` setat la `task:...`, iar brain-ul îl transformă în `task.acknowledged`.
- Respectă fereastra de 24 de ore a Cloud API: în afara ei se pot trimite doar template-uri aprobate. Pentru demo, asigură-te că fiecare persoană din demo a trimis un mesaj recent, sau folosește SimTransport.

## Lucrul în paralel

- Primele livrabile: tipul `message.received` cu exemplu, apoi SimTransport, care merge fără nicio cheie de la Meta și îi permite colegului de la brain să testeze imediat.
- Până e gata twin-ul, poți publica într-un mock (un server minimal care loghează plicurile).
- Cloud API în paralel; durează de obicei mai mult decât pare (cont de developer, număr de test, webhook verificat).

## Definition of done

- Un mesaj text și unul vocal trimise de pe un telefon real (sau din sim-chat) apar ca `message.received` în twin, cu transcriere corectă.
- Un `task.assigned` publicat de frontend ajunge pe telefon în câteva secunde, iar răspunsul se întoarce cu `reply_to`.
- Comutarea între Cloud API și Sim e o variabilă în `.env`.
- README cu pașii pentru Meta, ngrok și numerele de test.

## Ce să nu faci

- Nu extrage incidente și nu interpreta mesajele. Doar transport, identitate și transcriere.
- Nu stoca numere de telefon reale în git.
- Nu trimite mesaje către persoane care nu sunt în lista de demo.
