import { isPn } from '../jid.js';
import { parseJidInput } from '../jid.js';
import type { TicketsApi } from '../ticketsapi.js';
import type { Phones } from '../twin.js';
import type { Backend, Member, Ticket, Who } from './tools.js';

/**
 * Cine scrie, după număr (blocul de context al asistentului vine de aici, nu din mesaj):
 * - organizer: echipa din harta de telefoane (`phones.local.yaml`);
 * - volunteer: voluntarii activi din aplicația de tichete care au numărul de WhatsApp completat;
 * - altcineva: null (nu e înregistrat).
 */
export class Directory {
  private cache = { at: 0, members: [] as Member[] };

  constructor(
    private readonly api: TicketsApi | undefined,
    private readonly phones: () => Phones,
  ) {}

  backend(): Backend {
    const api = this.need();
    return {
      tickets: () => api.request<Ticket[]>('GET', '/api/tickets'),
      members: () => this.members(true),
      queues: () => api.request('GET', '/api/queues'),
      create: (body) => api.request<Ticket>('POST', '/api/tickets', body),
      update: (id, patch) => api.request<Ticket>('PATCH', `/api/tickets/${id}`, patch),
    };
  }

  /** Voluntarii (cache 60 s pentru identificare; `fresh` pentru unelte, unde contează încărcarea la zi). */
  async members(fresh = false): Promise<Member[]> {
    if (!fresh && Date.now() - this.cache.at < 60_000) return this.cache.members;
    const members = await this.need().request<Member[]>('GET', '/api/volunteers');
    this.cache = { at: Date.now(), members };
    return members;
  }

  /** Echipa: staff:id, numele din comentariu, JID-ul. */
  team(): { id: string; name: string; jid: string }[] {
    const phones = this.phones();
    return [...phones.byStaff].map(([id, jid]) => ({ id, name: phones.names.get(id) ?? id, jid }));
  }

  organizerJids(): Set<string> {
    return new Set(this.phones().byJid.keys());
  }

  async identify(ids: string[]): Promise<Who | null> {
    const jid = ids.find(isPn) ?? ids[0] ?? '';
    const phones = this.phones();
    for (const id of ids) {
      const staff = phones.byJid.get(id);
      if (!staff) continue;
      // un coordonator poate fi și voluntar (același număr): atunci poate și prelua/refuza taskurile lui
      const vol = this.api ? (await this.members().catch(() => [])).find((x) => Boolean(x.active) && x.whatsapp_jid && ids.includes(parseJidInput(x.whatsapp_jid) ?? '')) : undefined;
      return { user_id: staff, name: phones.names.get(staff) ?? 'Coordonator', role: 'organizer', jid: id, ...(vol ? { memberId: vol.id } : {}) };
    }
    if (!this.api) return null;
    const m = (await this.members()).find((x) => Boolean(x.active) && x.whatsapp_jid && ids.includes(parseJidInput(x.whatsapp_jid) ?? ''));
    return m ? { user_id: `vol-${m.id}`, name: m.name, role: 'volunteer', jid, memberId: m.id } : null;
  }

  /** Numele pe care omul nu are voie să le vadă: la voluntari, toți ceilalți voluntari și coordonatorii. */
  async hiddenFrom(who: Who): Promise<string[]> {
    if (who.role === 'organizer') return [];
    const volunteers = (await this.members()).filter((m) => m.id !== who.memberId).map((m) => m.name);
    return [...volunteers, ...this.phones().names.values()];
  }

  private need(): TicketsApi {
    if (!this.api) throw new Error('aplicația de tichete nu e configurată (TICKETS_BOT_EMAIL/PASSWORD)');
    return this.api;
  }
}
