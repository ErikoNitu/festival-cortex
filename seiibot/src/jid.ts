/** Elimină sufixul de device/agent: `123:5@s.whatsapp.net` -> `123@s.whatsapp.net`. */
export function normJid(jid: string | null | undefined): string {
  if (!jid) return '';
  const at = jid.indexOf('@');
  if (at < 0) return jid;
  const user = jid.slice(0, at).split(':')[0].split('_')[0];
  const server = jid.slice(at + 1);
  return `${user}@${server === 'c.us' ? 's.whatsapp.net' : server}`;
}

export const isLid = (jid: string): boolean => jid.endsWith('@lid');
export const isPn = (jid: string): boolean => jid.endsWith('@s.whatsapp.net');
export const isGroupJid = (jid: string): boolean => jid.endsWith('@g.us');
export const jidUser = (jid: string): string => jid.split('@')[0].split(':')[0].split('_')[0];

/**
 * Acceptă un JID complet (`...@s.whatsapp.net` / `...@lid`) sau un număr de telefon
 * în orice format uzual (`+40 751 682 108`, `0040751682108`, `40751682108`).
 */
export function parseJidInput(input: string): string | null {
  const text = input.trim();
  if (!text) return null;
  if (text.includes('@')) {
    const jid = normJid(text);
    return isPn(jid) || isLid(jid) ? jid : null;
  }
  const digits = text.replace(/[\s\-().+]/g, '');
  if (!/^\d{7,15}$/.test(digits)) return null;
  // Format național românesc (07xxxxxxxx) -> prefix de țară 40.
  const intl = /^0\d{9}$/.test(digits) ? `40${digits.slice(1)}` : digits.replace(/^00/, '');
  return `${intl}@s.whatsapp.net`;
}
