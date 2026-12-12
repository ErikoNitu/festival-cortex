import type { AnyMessageContent, MiscMessageGenerationOptions, WAMessage, proto } from '@whiskeysockets/baileys';
import type { Logger } from 'pino';

export type SendFn = (
  jid: string,
  content: AnyMessageContent,
  options?: MiscMessageGenerationOptions,
) => Promise<WAMessage | undefined>;

const MIN_INTERVAL_MS = 1100;
const RECENT_LIMIT = 500;
const CHUNK_LIMIT = 3500;

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

/**
 * Coadă globală de trimitere (~1 mesaj/s). Ține minte ID-urile mesajelor trimise de bot
 * (ca să nu reacționăm la propriile ecouri) și conținutul lor recent, pentru `getMessage`.
 */
export class Sender {
  private chain: Promise<unknown> = Promise.resolve();
  private lastSentAt = 0;
  private fn?: SendFn;
  private readonly recent = new Map<string, proto.IMessage>();

  constructor(private readonly log: Logger) {}

  attach(fn: SendFn): void {
    this.fn = fn;
  }

  hasSent(id: string | null | undefined): boolean {
    return !!id && this.recent.has(id);
  }

  getSent(id: string): proto.IMessage | undefined {
    return this.recent.get(id);
  }

  send(jid: string, content: AnyMessageContent, options?: MiscMessageGenerationOptions): Promise<WAMessage | undefined> {
    const job = async (): Promise<WAMessage | undefined> => {
      const wait = this.lastSentAt + MIN_INTERVAL_MS - Date.now();
      if (wait > 0) await sleep(wait);
      const fn = this.fn;
      if (!fn) throw new Error('socket indisponibil');
      try {
        const sent = await fn(jid, content, options);
        if (sent?.key.id && sent.message) this.remember(sent.key.id, sent.message);
        return sent;
      } finally {
        this.lastSentAt = Date.now();
      }
    };
    const result = this.chain.then(job);
    this.chain = result.catch((err) => this.log.warn({ err, jid }, 'trimitere eșuată'));
    return result;
  }

  /** Trimite text lung, împărțit pe linii în bucăți de maximum ~3500 de caractere. */
  async sendText(jid: string, text: string): Promise<void> {
    for (const chunk of splitText(text)) await this.send(jid, { text: chunk });
  }

  private remember(id: string, message: proto.IMessage): void {
    this.recent.set(id, message);
    if (this.recent.size > RECENT_LIMIT) {
      const oldest = this.recent.keys().next().value;
      if (oldest !== undefined) this.recent.delete(oldest);
    }
  }
}

export function splitText(text: string, limit = CHUNK_LIMIT): string[] {
  if (text.length <= limit) return [text];
  const chunks: string[] = [];
  let current = '';
  for (const line of text.split('\n')) {
    if (current && current.length + line.length + 1 > limit) {
      chunks.push(current);
      current = '';
    }
    current = current ? `${current}\n${line}` : line;
  }
  if (current) chunks.push(current);
  return chunks;
}
