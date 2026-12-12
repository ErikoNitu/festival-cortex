import 'dotenv/config';
import path from 'node:path';
import { parseJidInput } from './jid.js';

const root = process.cwd();

export const config = {
  botNumber: (process.env.BOT_NUMBER ?? '').replace(/\D/g, ''),
  /** Singurul grup în care botul citește și scrie (`...@g.us`). */
  groupJid: (process.env.GROUP_JID ?? '').trim(),
  /** `qr` (implicit; pairing code-ul e respins de WhatsApp cu Baileys 7.2.1). `code`: pairing code, QR ca rezervă. */
  pairingMode: (process.env.PAIRING_MODE ?? 'qr').toLowerCase() === 'code' ? 'code' : 'qr',
  dataDir: path.resolve(root, 'data'),
  authDir: path.resolve(root, 'auth'),
  openrouterKey: (process.env.OPENROUTER_API_KEY ?? '').trim(),
  /** Primul model e cel principal; următoarele sunt rezerve (OpenRouter trece singur la ele dacă pică). */
  aiModels: (process.env.AI_MODELS ?? 'deepseek/deepseek-v4-flash,anthropic/claude-haiku-5.5').split(',').map((s) => s.trim()).filter(Boolean),
  aiDailyUsd: Number(process.env.AI_DAILY_USD ?? 1),
  /** Tichete automate din mesajele care par cereri/probleme (clasificare AI). `0` = doar cu /tichet. */
  autoTickets: (process.env.AUTO_TICKETS ?? '1') !== '0',
  /** Aplicația de tichete (FastAPI), doar local în CT; TICKETS_TOKEN = INTAKE_TOKEN-ul ei. */
  ticketsUrl: (process.env.TICKETS_URL ?? 'http://127.0.0.1:8000').trim(),
  ticketsToken: (process.env.TICKETS_TOKEN ?? '').trim(),
  /** Link-ul public al plăcii, pentru alerte (același ca PUBLIC_URL al aplicației). */
  ticketsPublicUrl: (process.env.TICKETS_PUBLIC_URL ?? '').trim(),
  /** Contul de manager al botului în aplicația de tichete, ca să vadă tichetele noi de oriunde. */
  ticketsBotEmail: (process.env.TICKETS_BOT_EMAIL ?? '').trim(),
  ticketsBotPassword: process.env.TICKETS_BOT_PASSWORD ?? '',
  /** Număr care primește alertele în privat (tichete noi, pene); gol = fără alerte. */
  alertJid: parseJidInput(process.env.ALERT_NUMBER ?? '') ?? '',
  /** Numere care pot folosi botul în privat și fără să fie în grup (`07..,07..`). */
  /** Twin-ul (digital twin). Gol = botul nu publică și nu ascultă nimic de acolo. Ex. http://10.10.0.13:8000 */
  twinUrl: (process.env.TWIN_URL ?? '').trim(),
  /** Serviciul de modele (world model / simulări flux). Implicit lângă twin, pe :8001. */
  modelsUrl:
    (process.env.MODELS_URL ?? '').trim() ||
    ((process.env.TWIN_URL ?? '').trim() ? (process.env.TWIN_URL ?? '').trim().replace(/:8000\/?$/, ':8001') : ''),
  /** Harta staff:id → telefon (în afara git-ului). Doar oamenii de aici primesc task-uri. */
  phonesFile: process.env.PHONES_FILE || path.resolve(root, 'data', 'phones.local.yaml'),
  /** Modele pentru mesajele vocale (primul = cel bun pe română). */
  transcribeModels: (process.env.TRANSCRIBE_MODELS || 'mistralai/voxtral-small-24b-2507,google/gemini-2.5-flash-lite')
    .split(',').map((m) => m.trim()).filter(Boolean),
  allowedJids: (process.env.ALLOWED_NUMBERS ?? '').split(',').map((n) => parseJidInput(n)).filter((j): j is string => !!j),
  /**
   * Cui merge alerta unui tichet, după arie: `urgenta=07..,transport=07..,artisti=07..,pr=07..`.
   * Aria fără număr (și „altele”) merge la ALERT_NUMBER.
   */
  /** Arie -> responsabil: număr de telefon sau `staff:<id>` din harta de telefoane (ex. `urgenta=staff:ana-pop`). */
  routes: Object.fromEntries(
    (process.env.ROUTES ?? '')
      .split(',')
      .map((pair) => pair.split('=').map((s) => s.trim()))
      .flatMap(([area, to]) => (area && to && (to.startsWith('staff:') || parseJidInput(to)) ? [[area, to]] : [])),
  ) as Record<string, string>,
  logLevel: process.env.LOG_LEVEL ?? 'info',
};
