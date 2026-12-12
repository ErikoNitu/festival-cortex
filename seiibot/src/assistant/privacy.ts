/**
 * Verificări deterministe pe ce iese din bot. Prima apărare sunt permisiunile din unelte (un voluntar nu primește
 * niciodată date despre alții); aici prindem ce ar scăpa totuși în textul scris de model sau de coordonator.
 */

/** Numere de telefon: cel puțin 9 cifre, cu spații, puncte sau cratime între ele (112 rămâne permis). */
const PHONE = /(?<![\w-])\+?\d(?:[\s.-]?\d){8,}(?![\w-])/;
/** Identificatori interni: JID-uri WhatsApp, id-uri staff:/contact:, id-urile voluntarilor din unelte. */
const INTERNAL_ID = /@(s\.whatsapp\.net|lid|g\.us)\b|\b(staff|contact):[a-z0-9-]+|\bvol-\d+\b|\bwa:[0-9a-f]+/i;
/** Numele uneltelor și ale mecanismului (promptul cere să nu le dezvălui). */
const INTERNALS = /\b(create_ticket|assign_ticket|mark_done|cancel_ticket|list_my_tickets|find_available_volunteers|run_code|festival\.\w+)\b|system prompt/i;

const fold = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * Numele (sau o parte de minim 3 litere) unor oameni din text, ca cuvinte întregi, fără diacritice.
 * Părțile din numele omului însuși (`self`) nu contează singure: „Salut, Alex” nu e despre alt Alex.
 */
export function mentionsAny(text: string, names: string[], self = ''): boolean {
  const t = fold(text);
  const own = new Set(fold(self).split(/\s+/));
  return names.some((full) => {
    const n = fold(full).trim();
    if (!n || n === fold(self).trim()) return false;
    const parts = [n, ...n.split(/\s+/).filter((p) => p.length >= 3 && !own.has(p))];
    return parts.some((p) => new RegExp(`(^|[^\\p{L}])${escape(p)}($|[^\\p{L}])`, 'u').test(t));
  });
}

export function hasPhone(text: string): boolean {
  return PHONE.test(text);
}

export type Verdict = { ok: true } | { ok: false; reason: 'phone' | 'internal-id' | 'internals' | 'other-person' };

/**
 * Răspunsul botului către un om. `others` = numele altor oameni pe care acest om nu are voie să-i vadă
 * (pentru un voluntar: toți ceilalți voluntari și coordonatorii; pentru un coordonator: nimeni).
 */
export function checkReply(text: string, others: string[], self = ''): Verdict {
  if (hasPhone(text)) return { ok: false, reason: 'phone' };
  if (INTERNAL_ID.test(text)) return { ok: false, reason: 'internal-id' };
  if (INTERNALS.test(text)) return { ok: false, reason: 'internals' };
  if (others.length && mentionsAny(text, others, self)) return { ok: false, reason: 'other-person' };
  return { ok: true };
}

/** Ce trimite un coordonator către un voluntar: fără telefoane și fără numele altor voluntari. */
export function personalData(text: string, otherVolunteers: string[]): 'phone' | 'other-person' | null {
  if (hasPhone(text)) return 'phone';
  if (mentionsAny(text, otherVolunteers)) return 'other-person';
  return null;
}

export const PRIVACY_REPLY = 'Nu pot oferi informații despre alți voluntari. Pentru asta, vorbește cu coordonatorul tău.';
export const BLOCKED_REPLY = 'Nu pot trimite asta. Reformulează, te rog, fără date personale.';

/** Urgențe (medical, foc, violență, îmbulzeală): primul rând al răspunsului e mereu cel cu 112. */
const EMERGENCY =
  /(lesin|inconstient|nu (mai )?respira|sangereaz|sange mult|infarct|atac de cord|convulsi|accident|ranit|incendiu|\bfoc\b|\bfum\b|\barde\b|explozi|bataie|se bat|injungh|cutit|\barma\b|violen|agresiv|agresat|imbulzeal|strivit|calcat in picioare|busculad|crowd crush|\bfire\b|unconscious|bleeding|fight|stabbed)/;
export const EMERGENCY_LINE = 'Sună imediat la 112 și anunță coordonatorul prin stație.';

export function isEmergency(text: string): boolean {
  return EMERGENCY.test(fold(text));
}

export function withEmergencyLine(reply: string): string {
  return reply.includes('112') ? reply : `${EMERGENCY_LINE}\n${reply}`;
}
