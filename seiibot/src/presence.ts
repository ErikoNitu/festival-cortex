import fs from 'node:fs';
import path from 'node:path';

/**
 * Unde e și dacă e liber fiecare om (după JID), din ce spune botului („sunt la Food Court 2”, „iau pauză”)
 * sau din `staff.status` publicat de alții în twin. Se păstrează pe disc, ca un restart să nu-i „mute” pe toți.
 */
export type Status = { available: boolean; zone?: string; at: number };

/** Ce spune omul despre locul lui după atâta timp nu mai e de crezut pentru alegerea celui mai apropiat. */
export const ZONE_FRESH_MS = 45 * 60_000;

export class Presence {
  private byJid = new Map<string, Status>();

  constructor(private readonly file?: string) {
    if (!file || !fs.existsSync(file)) return;
    try {
      const raw = JSON.parse(fs.readFileSync(file, 'utf8')) as Record<string, Status>;
      for (const [jid, s] of Object.entries(raw)) if (typeof s?.available === 'boolean') this.byJid.set(jid, s);
    } catch {
      // fișier stricat: pornim fără prezență (toți disponibili, locație necunoscută)
    }
  }

  get(jid: string): Status | undefined {
    return this.byJid.get(jid);
  }

  set(jid: string, patch: { available?: boolean; zone?: string }, now = Date.now()): Status {
    const prev = this.byJid.get(jid);
    const next: Status = { available: patch.available ?? prev?.available ?? true, zone: patch.zone ?? prev?.zone, at: now };
    this.byJid.set(jid, next);
    if (this.file) {
      fs.mkdirSync(path.dirname(this.file), { recursive: true });
      fs.writeFileSync(this.file, JSON.stringify(Object.fromEntries(this.byJid)));
    }
    return next;
  }

  /** Zona, dacă e proaspătă. */
  zone(jid: string, now = Date.now()): string | undefined {
    const s = this.byJid.get(jid);
    return s?.zone && now - s.at < ZONE_FRESH_MS ? s.zone : undefined;
  }

  away(jid: string): boolean {
    return this.byJid.get(jid)?.available === false;
  }
}

const fold = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

/** Cum le spun oamenii zonelor (română), pe lângă numele din hartă. */
export const ALIASES: Record<string, string[]> = {
  'zone:main-stage': ['scena principala', 'scena mare', 'main'],
  'zone:golden-circle': ['golden'],
  'zone:vip-main': ['vip'],
  'zone:gate-north': ['poarta nord', 'intrarea nord', 'intrarea principala', 'poarta parcare'],
  'zone:gate-beach': ['poarta plaja', 'poarta faleza', 'intrarea de pe faleza'],
  'zone:gate-camping': ['poarta camping', 'intrarea camping'],
  'zone:parking': ['parcare', 'parcarea'],
  'zone:beach': ['plaja'],
  'zone:path-beach': ['faleza'],
  'zone:path-central': ['promenada centrala', 'aleea centrala'],
  'zone:path-west': ['promenada vest', 'aleea vest'],
  'zone:plaza-central': ['piata centrala', 'piateta'],
  'zone:bar-main': ['bar principal', 'barul mare', 'barul principal'],
  'zone:sports-court': ['terenuri de sport', 'terenul de sport'],
  'zone:bus-terminal': ['autogara', 'statia de autobuz', 'autobuze'],
  'zone:medical-1': ['punct medical', 'cort medical', 'medical 1'],
  'zone:medical-2': ['spital mobil', 'medical 2'],
  'zone:food-court-1': ['food court 1', 'zona de mancare 1', 'market'],
  'zone:food-court-2': ['food court 2', 'zona de mancare 2'],
  'zone:food-court-3': ['food court 3', 'zona de mancare 3'],
};

/** Zona din hartă la care se referă un text liber („lângă scena mare”), sau undefined. Cea mai lungă potrivire câștigă. */
export function zoneFor(text: string, zones: { id: string; name?: string }[]): string | undefined {
  const t = ` ${fold(text).replace(/[^a-z0-9]+/g, ' ')} `;
  let best: { id: string; len: number } | undefined;
  for (const z of zones) {
    const keys = [
      z.name ?? '',
      (z.name ?? '').replace(/\(.*\)/, ''),
      z.id.replace(/^zone:/, '').replace(/-/g, ' '),
      ...(ALIASES[z.id] ?? []),
    ];
    for (const k of keys) {
      const key = fold(k).replace(/[^a-z0-9]+/g, ' ').trim();
      if (key.length >= 3 && t.includes(` ${key} `) && key.length > (best?.len ?? 0)) best = { id: z.id, len: key.length };
    }
  }
  return best?.id;
}
