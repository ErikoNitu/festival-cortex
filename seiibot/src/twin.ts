import fs from 'node:fs';
import { createHash, randomBytes } from 'node:crypto';
import WebSocket from 'ws';
import { parseJidInput } from './jid.js';

/** Plicul de eveniment din contract (CLAUDE.md, „Plicul de eveniment”). */
export type Envelope = {
  id: string;
  type: string;
  version: number;
  source: string;
  entity: string;
  time: string;
  emitted_at: string;
  scenario: string;
  payload: Record<string, unknown>;
};

const B32 = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';

/** ULID: 48 de biți de timp (ms) + 80 de biți aleatori, în Crockford base32 (26 de caractere). */
export function ulid(now = Date.now()): string {
  let n = (BigInt(now) << 80n) | BigInt('0x' + randomBytes(10).toString('hex'));
  let out = '';
  for (let i = 0; i < 26; i++) {
    out = B32[Number(n & 31n)] + out;
    n >>= 5n;
  }
  return out;
}

export function envelope(type: string, entity: string, payload: Record<string, unknown>, now = new Date()): Envelope {
  const t = now.toISOString();
  return { id: ulid(now.getTime()), type, version: 1, source: 'gateway', entity, time: t, emitted_at: t, scenario: 'live', payload };
}

/**
 * Harta locală staff:id → telefon (`phones.local.yaml`, în afara git-ului), câte o linie, cu numele opțional:
 *   staff:ana-pop: 0748 000 000  # Ana Pop
 * Liniile goale și cele care încep cu # se ignoră.
 */
export class Phones {
  readonly byJid = new Map<string, string>();
  readonly byStaff = new Map<string, string>();
  /** staff:id -> numele omului, din comentariul de pe linie (`staff:ana-pop: 07…  # Ana Pop`). */
  readonly names = new Map<string, string>();
  /** contact:<hash> -> jid, pentru cei care ne-au scris (doar în memorie), ca dispeceratul să le poată răspunde. */
  readonly contacts = new Map<string, string>();

  /** Un fișier care lipsește sau nu se poate citi dă o hartă goală (`error`), nu oprește botul. */
  static load(file: string): Phones & { error?: string } {
    const p: Phones & { error?: string } = new Phones();
    if (!file || !fs.existsSync(file)) return p;
    let text: string;
    try {
      text = fs.readFileSync(file, 'utf8');
    } catch (err) {
      p.error = (err as Error).message;
      return p;
    }
    for (const raw of text.split('\n')) {
      const name = /#\s*(.+?)\s*$/.exec(raw)?.[1];
      const line = raw.replace(/#.*/, '').trim();
      const m = /^(staff:[^:\s]+)\s*:\s*["']?([^"']+?)["']?$/.exec(line);
      const jid = m && parseJidInput(m[2]);
      if (m && jid) {
        p.byJid.set(jid, m[1]);
        p.byStaff.set(m[1], jid);
        if (name) p.names.set(m[1], name);
      }
    }
    return p;
  }

  /** Entitatea celui care scrie: staff:* dacă e în hartă, altfel contact:<hash> (numărul nu iese din bot). */
  entityFor(ids: string[]): { entity: string; known: boolean } {
    for (const id of ids) {
      const s = this.byJid.get(id);
      if (s) return { entity: s, known: true };
    }
    const key = ids.find((i) => i.endsWith('@s.whatsapp.net')) ?? ids[0] ?? 'necunoscut';
    const entity = `contact:${createHash('sha256').update(key).digest('hex').slice(0, 12)}`;
    if (ids[0]) this.contacts.set(entity, key);
    return { entity, known: false };
  }
}

/** Răspunsul la un task: „ok”, „ajung în 3 minute”, „nu pot”. null = nu pare răspuns la task. */
export function parseAck(text: string): { accepted: boolean; eta_min?: number } | null {
  const t = text.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').trim();
  // Doar mesaje scurte: un raport („Nu merge casa la bar 3”) nu e răspuns la task.
  if (!t || t.length > 60) return null;
  if (/^(refuz|imposibil)\b/.test(t) || /\bnu (pot|ajung)\b/.test(t)) return { accepted: false };
  const eta = /(\d+)\s*(?:de\s*)?(?:min|minute|minut|m\b)/.exec(t);
  if (eta) return { accepted: true, eta_min: Number(eta[1]) };
  // Fără ETA: doar confirmări scurte („ok”, „vin acum”), nu propoziții care încep cu „vin”.
  if (t.length <= 25 && /^(ok|okay|da|bine|am inteles|preiau|merg|vin|ajung|pe drum|confirm|sigur|in drum)\b/.test(t)) return { accepted: true };
  return null;
}

/** Mesajul de WhatsApp pentru un task.assigned. */
export function taskMessage(p: { text?: unknown; due?: unknown }, where?: { zone?: string; description?: string }): string {
  return [
    `📋 *Task nou*: ${String(p.text ?? '').trim() || '(fără text)'}`,
    ...(where?.description ? [`Ce s-a întâmplat: ${where.description}`] : []),
    ...(where?.zone ? [`Unde: *${where.zone}*`] : []),
    ...(typeof p.due === 'string' ? [`Până la: ${new Date(p.due).toLocaleTimeString('ro-RO', { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Bucharest' })}`] : []),
    '',
    'Răspunde la mesajul ăsta cu *OK* sau cu ETA (ex. „ajung în 3 minute”), ori „nu pot”.',
  ].join('\n');
}

type Staff = { id: string; name?: string; role?: string; authority?: string[] };

/** Client pentru twin: publicare de evenimente, citiri mici și abonare pe WebSocket cu reconectare. */
export class TwinClient {
  private staffCache: { at: number; byId: Map<string, Staff> } = { at: 0, byId: new Map() };
  private zoneCache: { at: number; byId: Map<string, string> } = { at: 0, byId: new Map() };

  constructor(readonly url: string) {}

  async publish(envs: Envelope | Envelope[]): Promise<void> {
    const res = await fetch(new URL('/events', this.url), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(envs),
      signal: AbortSignal.timeout(5000),
    });
    if (res.status !== 202) throw new Error(`twin: HTTP ${res.status} ${(await res.text()).slice(0, 300)}`);
  }

  private async get<T>(path: string): Promise<T> {
    const res = await fetch(new URL(path, this.url), { signal: AbortSignal.timeout(5000) });
    if (!res.ok) throw new Error(`twin: ${path} HTTP ${res.status}`);
    return (await res.json()) as T;
  }

  async staff(id: string): Promise<Staff | undefined> {
    if (Date.now() - this.staffCache.at > 5 * 60_000) {
      const list = await this.get<Staff[]>('/entities?kind=staff');
      this.staffCache = { at: Date.now(), byId: new Map(list.map((s) => [s.id, s])) };
    }
    return this.staffCache.byId.get(id);
  }

  async zoneName(id: string): Promise<string | undefined> {
    return (await this.zones()).find((z) => z.id === id)?.name ?? id;
  }

  /** Zonele hărții (id + nume), cu cache de 5 minute. */
  async zones(): Promise<{ id: string; name: string }[]> {
    if (Date.now() - this.zoneCache.at > 5 * 60_000) {
      const list = await this.get<{ id: string; name?: string }[]>('/entities?kind=zone');
      this.zoneCache = { at: Date.now(), byId: new Map(list.map((z) => [z.id, z.name ?? z.id])) };
    }
    return [...this.zoneCache.byId].map(([id, name]) => ({ id, name }));
  }

  /** Minute de mers din fiecare zonă până la `to`, cu viteza mulțimii de acum (twin: GET /walk). */
  async walk(to: string): Promise<Record<string, number>> {
    return (await this.get<{ eta_min: Record<string, number> }>(`/walk?to=${encodeURIComponent(to)}`)).eta_min;
  }

  /** Zona și descrierea incidentului (din ultimul incident.reported), pentru mesajul de task. */
  async incident(id: string): Promise<{ zone?: string; description?: string }> {
    const s = await this.get<{ layers?: Record<string, { payload?: Record<string, unknown> }> }>(
      `/state?entity=${encodeURIComponent(id)}&scenario=live`,
    );
    const p = s.layers?.['incident.reported']?.payload ?? {};
    const zone = typeof p.zone === 'string' ? await this.zoneName(p.zone).catch(() => p.zone as string) : undefined;
    return { zone, description: typeof p.description === 'string' ? p.description : undefined };
  }

  /** Abonare la tipuri (scenario live); se reconectează singur, cu pauze crescătoare. Întoarce funcția de oprire. */
  subscribe(types: string[], onEnvelope: (e: Envelope) => void, onState?: (up: boolean, err?: string) => void): () => void {
    let stopped = false;
    let delay = 1000;
    let sock: WebSocket | undefined;
    const ws = new URL(`/ws?types=${types.join(',')}&scenario=live`, this.url);
    ws.protocol = ws.protocol === 'https:' ? 'wss:' : 'ws:';
    const open = () => {
      if (stopped) return;
      sock = new WebSocket(ws);
      sock.on('open', () => {
        delay = 1000;
        onState?.(true);
      });
      sock.on('message', (data) => {
        try {
          onEnvelope(JSON.parse(String(data)) as Envelope);
        } catch {
          /* tolerant reader: ignorăm ce nu e JSON */
        }
      });
      sock.on('error', () => undefined); // urmează 'close'
      sock.on('close', (_code, reason) => {
        onState?.(false, String(reason || ''));
        if (!stopped) setTimeout(open, delay);
        delay = Math.min(delay * 2, 30_000);
      });
    };
    open();
    return () => {
      stopped = true;
      sock?.close();
    };
  }
}
