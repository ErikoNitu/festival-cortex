/** Alerte în privat către ALERT_NUMBER: tichete noi, aplicația de tichete picată, SeiiBot revenit după o pană. */

export type Ticket = {
  id: number;
  title: string;
  description?: string;
  priority: string;
  category?: string;
  assignee_name?: string | null;
  reporter_name?: string;
  queue_id?: number | null;
  queue_name?: string | null;
};

const PRIORITY_RO: Record<string, string> = { low: 'scăzută', medium: 'medie', high: 'mare', urgent: 'urgentă' };

export function ticketAlert(t: Ticket, publicUrl?: string, area?: string): string {
  const loud = t.priority === 'urgent' || t.priority === 'high';
  return [
    `${loud ? '🚨' : '🆕'} Tichet *#${t.id}*: ${t.title}`,
    ...(area ? [`Pentru tine: *${area}*`] : []),
    `Prioritate: *${PRIORITY_RO[t.priority] ?? t.priority}*${t.category ? ` · ${t.category}` : ''}`,
    `${t.assignee_name ? `Asignat: *${t.assignee_name}*` : `De triat${t.queue_name ? ` în coada *${t.queue_name}*` : ''}`} · de la ${t.reporter_name || '?'}`,
    // Placa are link doar spre coadă (#q=<id>), nu spre tichet.
    ...(publicUrl ? [`${publicUrl.replace(/\/$/, '')}/${t.queue_id ? `#q=${t.queue_id}` : ''}`] : []),
  ].join('\n');
}

const fmtTime = (ms: number): string =>
  new Date(ms).toLocaleString('ro-RO', { timeZone: 'Europe/Bucharest', hour: '2-digit', minute: '2-digit', day: '2-digit', month: '2-digit' });

export function fmtDuration(ms: number): string {
  const min = Math.round(ms / 60_000);
  return min < 60 ? `${min} min` : `${Math.floor(min / 60)}h ${String(min % 60).padStart(2, '0')}min`;
}

/** Mesaj la reconectare dacă ultimul heartbeat e mai vechi de `thresholdMs`; altfel null (restart scurt/deploy). */
export function outageAlert(lastBeatMs: number | undefined, nowMs: number, thresholdMs = 3 * 60_000): string | null {
  if (!lastBeatMs || nowMs - lastBeatMs < thresholdMs) return null;
  return `⚠️ SeiiBot a fost offline ~${fmtDuration(nowMs - lastBeatMs)} (de la ${fmtTime(lastBeatMs)}). Acum e din nou conectat.`;
}

/**
 * Stare pentru verificarea periodică a unui serviciu. Alertează după `failuresToAlert` eșecuri la rând
 * (un restart de deploy de câteva secunde nu declanșează nimic) și o dată la revenire.
 */
export class HealthWatch {
  private failures = 0;
  private down = false;
  private downSince = 0;

  constructor(
    private readonly name: string,
    private readonly failuresToAlert = 2,
  ) {}

  /** Întoarce textul alertei dacă starea s-a schimbat, altfel null. */
  record(ok: boolean, nowMs: number): string | null {
    if (ok) {
      this.failures = 0;
      if (!this.down) return null;
      this.down = false;
      return `✅ ${this.name} funcționează din nou (a fost picată ~${fmtDuration(nowMs - this.downSince)}).`;
    }
    if (++this.failures === 1) this.downSince = nowMs;
    if (this.down || this.failures < this.failuresToAlert) return null;
    this.down = true;
    return `🔴 ${this.name} nu răspunde de la ${fmtTime(this.downSince)}. /tichet nu merge până revine.`;
  }
}
