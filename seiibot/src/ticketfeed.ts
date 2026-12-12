import fs from 'node:fs';
import type { Ticket } from './alerts.js';
import { TicketsApi } from './ticketsapi.js';

/**
 * Află tichetele noi din aplicație, indiferent de unde au fost create (WhatsApp, placă, API).
 * Botul are propriul cont de manager; ultimul ID anunțat stă într-un fișier, ca după restart
 * să nu retrimită și să nu rateze nimic.
 */
export class TicketFeed {
  private readonly api: TicketsApi;

  constructor(url: string, email: string, password: string, private readonly stateFile: string) {
    this.api = new TicketsApi(url, email, password);
  }

  /** Ultimul ID anunțat; 0 dacă nu există încă (prima pornire anunță tot ce e deja). */
  lastSeen(): number {
    try {
      return Number(fs.readFileSync(this.stateFile, 'utf8')) || 0;
    } catch {
      return 0;
    }
  }

  markSeen(id: number): void {
    fs.writeFileSync(this.stateFile, String(id));
  }

  /** Tichetele cu ID mai mare decât ultimul anunțat, în ordine crescătoare. */
  async fresh(): Promise<Ticket[]> {
    const all = await this.api.request<Ticket[]>('GET', '/api/tickets');
    const last = this.lastSeen();
    return all.filter((t) => t.id > last).sort((a, b) => a.id - b.id);
  }
}
