import type { Line } from './ai.js';
import type { Ticket } from './alerts.js';

export const TICKET_USAGE = 'Folosire: /tichet <descrierea problemei>, sau răspunde cu /tichet la mesajul care descrie problema.';

/**
 * `/tichet <text>` → textul; `/tichet` ca reply → textul mesajului citat; altfel `usage`.
 * Întoarce null dacă mesajul nu e comanda /tichet.
 */
export function parseTicketCommand(text: string, quotedText?: string | null): { text: string } | { usage: true } | null {
  const m = /^\/tichet(?:\s+([\s\S]*))?$/i.exec(text.trim());
  if (!m) return null;
  const body = (m[1] ?? '').trim() || (quotedText ?? '').trim();
  return body ? { text: body } : { usage: true };
}

export type TicketRequest = { text: string; senderName: string; senderJid: string; context: Line[] };

/** POST /api/intake; întoarce tichetul și textul `reply` de postat în grup. Erorile nu conțin textul mesajului. */
export async function createTicket(
  url: string,
  token: string,
  req: TicketRequest,
  timeoutMs = 60_000,
): Promise<{ reply: string; ticket: Ticket }> {
  const res = await fetch(new URL('/api/intake', url), {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      text: req.text,
      sender_name: req.senderName,
      sender_jid: req.senderJid,
      context: req.context.map((l) => ({ from: l.bot ? 'SeiiBot' : l.name, text: l.text })),
    }),
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!res.ok) throw new Error(`tickets: HTTP ${res.status}`);
  const j = (await res.json()) as { reply?: unknown; ticket?: Ticket };
  if (typeof j.reply !== 'string' || !j.reply.trim() || typeof j.ticket?.id !== 'number') {
    throw new Error('tickets: răspuns fără reply/ticket');
  }
  return { reply: j.reply, ticket: j.ticket };
}
