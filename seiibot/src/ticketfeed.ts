import fs from 'node:fs';
import type { Ticket } from './alerts.js';

/**
 * Află tichetele noi din aplicație, indiferent de unde au fost create (WhatsApp, placă, API).
 * Botul are propriul cont de manager; ultimul ID anunțat stă într-un fișier, ca după restart
 * să nu retrimită și să nu rateze nimic.
 */
export class TicketFeed {
  private cookie = '';

  constructor(
    private readonly url: string,
    private readonly email: string,
    private readonly password: string,
    private readonly stateFile: string,
  ) {}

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
    let res = await this.list();
    if (res.status === 401) {
      await this.login();
      res = await this.list();
    }
    if (!res.ok) throw new Error(`ticketfeed: HTTP ${res.status}`);
    const all = (await res.json()) as Ticket[];
    const last = this.lastSeen();
    return all.filter((t) => t.id > last).sort((a, b) => a.id - b.id);
  }

  private list(): Promise<Response> {
    return fetch(new URL('/api/tickets', this.url), {
      headers: this.cookie ? { Cookie: this.cookie } : {},
      signal: AbortSignal.timeout(15_000),
    });
  }

  private async login(): Promise<void> {
    const res = await fetch(new URL('/api/auth/login', this.url), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: this.email, password: this.password }),
      signal: AbortSignal.timeout(15_000),
    });
    if (!res.ok) throw new Error(`ticketfeed: login HTTP ${res.status}`);
    // Doar perechea nume=valoare din Set-Cookie (fără Path/HttpOnly/...).
    this.cookie = res.headers.getSetCookie().map((c) => c.split(';')[0]).join('; ');
    if (!this.cookie) throw new Error('ticketfeed: login fără cookie');
  }
}
