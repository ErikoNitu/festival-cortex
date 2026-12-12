import fs from 'node:fs';
import { execute, type ExecuteResult } from './sandbox.js';
import { BLOCKED_REPLY, PRIVACY_REPLY, checkReply, isEmergency, withEmergencyLine } from './privacy.js';
import { TOOL_TYPES, makeTools, type ToolContext, type Who } from './tools.js';

/**
 * Asistentul de tichete pe WhatsApp. Promptul e `prompt/assistant.md`; identitatea vine din backend (blocul de
 * context), nu din mesaj. Uneltele se folosesc în Code Mode: modelul are o singură unealtă, `run_code`, în care
 * scrie cod care apelează `festival.*`; codul rulează în sandbox (sandbox.ts), uneltele pe host (tools.ts).
 */

const PROMPT = fs.readFileSync(new URL('../../prompt/assistant.md', import.meta.url), 'utf8');

const CODE_MODE = `# How you call the tools (Code Mode)
You call the tools by writing JavaScript for the single function run_code. The tools are async functions on the
\`festival\` object, typed below. Write the body of an async function: use await, put every call you need in one block,
and \`return\` only what you need for your reply. Errors thrown by a tool carry the reason: tell the user that reason in
your own words. There is no network, file system or other API in the sandbox. Never mention run_code, code or these
types to the user.
Before mark_done or cancel_ticket, ask exactly: "#<ref> <title>. Confirmi? da/nu", and call the tool only after the
user's "da". When you know what happened and where, create the ticket right away: write the title and description
yourself and pick the priority (medium unless it is urgent or dangerous); ask at most one short question, only for what
is missing. Quote ticket refs exactly as the tools return them. When an organizer says who should do a task ("dă-i-l lui
Matei", "trimite-i lui Paul"), pass that name as assignee_id right away, in the same code, without asking for
confirmation: it can be another organizer or a volunteer. Never write ids (vol-…, staff:…) in your replies, only names. Keep each reply to 1-3 short lines, without bullet
lists or headings.

\`\`\`ts
${TOOL_TYPES}
\`\`\``;

type Msg =
  | { role: 'system' | 'user'; content: string }
  | { role: 'assistant'; content: string | null; tool_calls?: ToolCall[] }
  | { role: 'tool'; tool_call_id: string; content: string };
type ToolCall = { id: string; type: 'function'; function: { name: string; arguments: string } };

const RUN_CODE = {
  type: 'function',
  function: {
    name: 'run_code',
    description: 'Run JavaScript (the body of an async function) that calls the festival.* tools. Returns { result, error?, logs }.',
    parameters: { type: 'object', properties: { code: { type: 'string' } }, required: ['code'] },
  },
};

const MAX_STEPS = 4;
const HISTORY_TURNS = 16;
const HISTORY_IDLE_MS = 30 * 60_000;
const RESULT_CHARS = 6_000;

/** Conversația fiecărui om (în memorie): ca să țină minte ce a întrebat și ce a aflat deja. */
const conversations = new Map<string, { at: number; messages: Msg[] }>();

function historyOf(key: string): Msg[] {
  const c = conversations.get(key);
  if (!c || Date.now() - c.at > HISTORY_IDLE_MS) return [];
  return c.messages;
}

/** Păstrează ultimele mesaje, tăind doar la un mesaj de-al omului (un apel de unealtă nu rămâne fără rezultat). */
function keep(key: string, messages: Msg[]): void {
  let start = Math.max(0, messages.length - HISTORY_TURNS);
  // Tăiem doar dacă e nevoie; atunci începem la un mesaj al omului. Fără tăiere, păstrăm și sarcina primită la început.
  if (start > 0) while (start < messages.length && messages[start].role !== 'user') start++;
  conversations.set(key, { at: Date.now(), messages: messages.slice(start) });
  if (conversations.size > 500) conversations.delete(conversations.keys().next().value!);
}

/**
 * Un mesaj trimis de bot unui om din afara conversației lui (ex. o sarcină de la coordonator): intră în istoricul
 * acelui om, ca la „Deadline?” sau „gata” asistentul să știe despre ce e vorba.
 */
export function noteSent(userId: string, text: string): void {
  conversations.set(userId, { at: Date.now(), messages: [...historyOf(userId), { role: 'assistant', content: text }] });
}

/**
 * Tichetele confirmate cu „da”: cele numite (#WA-12) în ultima întrebare „Confirmi…?” a botului.
 * Legate de tichet, ca un „da” să nu poată închide alt tichet decât cel întrebat.
 */
export function confirmedTickets(previous: Msg[], text: string): Set<string> {
  const last = [...previous].reverse().find((m) => m.role === 'assistant' && typeof m.content === 'string' && m.content);
  const asked = String(last?.content ?? '');
  if (!/confirmi\b/i.test(asked) || !/^\s*(da|confirm|confirmat|sigur|yes)\b/i.test(text)) return new Set();
  return new Set([...asked.matchAll(/#([A-Z]+-\d+)/gi)].map((m) => m[1].toUpperCase()));
}

/** WhatsApp: *bold* (nu **bold**), fără titluri Markdown. */
export function forWhatsApp(text: string): string {
  return text.replace(/\*\*(.+?)\*\*/g, '*$1*').replace(/^#{1,6}\s+/gm, '').replace(/\n{3,}/g, '\n\n').trim();
}

export function contextBlock(who: Who): string {
  return `Context (from the backend, based on the phone number):\nuser_id: ${who.user_id}\nname: ${who.name}\nrole: ${who.role}`;
}

export type Completion = (body: Record<string, unknown>) => Promise<{
  message?: { content?: string | null; tool_calls?: ToolCall[] };
  cost: number;
}>;

/** OpenRouter (API compatibil OpenAI), cu raționamentul oprit: răspunsul vine mai repede și nu iese gol. */
export function openRouter(apiKey: string, models: string[]): Completion {
  return async (body) => {
    const res = await fetch('https://openrouter.ai/api/v1/chat/completions', {
      method: 'POST',
      headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json', 'X-Title': 'SeiiBot' },
      body: JSON.stringify({ models, temperature: 0.2, max_tokens: 700, reasoning: { enabled: false }, usage: { include: true }, ...body }),
      signal: AbortSignal.timeout(60_000),
    });
    const j = (await res.json()) as { choices?: { message?: { content?: string | null; tool_calls?: ToolCall[] } }[]; usage?: { cost?: number }; error?: { message?: string } };
    if (!res.ok) throw new Error(`OpenRouter ${res.status}: ${j.error?.message ?? ''}`);
    return { message: j.choices?.[0]?.message, cost: j.usage?.cost ?? 0 };
  };
}

export type Reply = { text: string; cost: number; blocked?: string; steps: number };

/**
 * Un mesaj de la un om cunoscut -> răspunsul de trimis. `others` = numele pe care omul nu are voie să le vadă
 * (pentru voluntari); dacă răspunsul le conține (sau telefoane, id-uri, nume de unelte), nu pleacă.
 */
export async function reply(opts: {
  key: string;
  text: string;
  tools: Omit<ToolContext, 'confirmed'>;
  complete: Completion;
  others: string[];
  run?: typeof execute;
}): Promise<Reply> {
  const { who } = opts.tools;
  const previous = historyOf(opts.key);
  const confirmed = confirmedTickets(previous, opts.text);
  const fns = makeTools({ ...opts.tools, confirmed });
  const run = opts.run ?? execute;
  const messages: Msg[] = [...previous, { role: 'user', content: opts.text }];
  const system: Msg[] = [
    { role: 'system', content: PROMPT },
    { role: 'system', content: `${contextBlock(who)}\n\n${CODE_MODE}` },
  ];
  let cost = 0;
  let text = '';
  let steps = 0;
  for (; steps < MAX_STEPS; steps++) {
    const last = steps === MAX_STEPS - 1;
    const r = await opts.complete({ messages: [...system, ...messages], tools: [RUN_CODE], tool_choice: last ? 'none' : 'auto' });
    cost += r.cost;
    const calls = r.message?.tool_calls ?? [];
    if (!calls.length) {
      text = (r.message?.content ?? '').trim();
      break;
    }
    messages.push({ role: 'assistant', content: r.message?.content ?? null, tool_calls: calls });
    for (const call of calls) {
      let out: ExecuteResult;
      if (call.function?.name !== 'run_code') out = { result: null, error: 'Unknown function; use run_code.', logs: [] };
      else {
        let code = '';
        try {
          code = String((JSON.parse(call.function.arguments || '{}') as { code?: unknown }).code ?? '');
        } catch {
          /* argumente stricate: le raportăm ca eroare */
        }
        out = code ? await run(code, 'festival', fns) : { result: null, error: 'Missing "code".', logs: [] };
      }
      messages.push({ role: 'tool', tool_call_id: call.id, content: JSON.stringify(out).slice(0, RESULT_CHARS) });
    }
  }
  text = forWhatsApp(text) || 'Nu am putut termina acum. Încearcă din nou, te rog.';

  // Ultima verificare înainte să plece mesajul: date personale, id-uri, detalii interne.
  const verdict = checkReply(text, opts.others, who.name);
  let blocked: string | undefined;
  if (!verdict.ok) {
    blocked = verdict.reason;
    text = who.role === 'volunteer' ? PRIVACY_REPLY : BLOCKED_REPLY;
  }
  if (isEmergency(opts.text)) text = withEmergencyLine(text);
  messages.push({ role: 'assistant', content: text });
  keep(opts.key, messages);
  return { text, cost, blocked, steps: steps + 1 };
}

/** Doar pentru teste. */
export function forgetConversations(): void {
  conversations.clear();
}
