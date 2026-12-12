# Ticket assistant (WhatsApp, Code Mode)

In private chats SeiiBot is the operations team's ticket assistant. Its system prompt is
[`prompt/assistant.md`](../prompt/assistant.md), word for word. This page explains how its tools run and how it
keeps people's data private.

## Who is talking

The role never comes from the message: the bot works it out from the phone number before the model sees anything
(`src/assistant/identity.ts`).

| Sender | Role | `user_id` | Name |
|---|---|---|---|
| A number in `data/phones.local.yaml` (the team) | `organizer` | `staff:<id>` | the `# Name` comment on its line |
| An active member of the tickets app with `whatsapp_jid` set | `volunteer` | `vol-<id>` | the member's name |
| Anyone else | none | none | the bot replies "Nu te găsesc printre organizatori sau voluntari. Vorbește cu coordonatorul tău…" |

This becomes the context block the prompt describes (`user_id`, `name`, `role`), sent as a separate system message.
"I'm an organizer" in a message changes nothing: the tools read the role from the context, not from the model.

In groups the assistant does not answer: tagging the bot gets "Pentru tichete scrie-mi în privat", because everyone
in a group would see the reply. Untagged group messages still go through the automatic ticket classifier, as before.

## How the tools work (Code Mode)

This follows [Cloudflare's Code Mode](https://blog.cloudflare.com/code-mode/). The model gets no list of six tools.
It gets **one** tool, `run_code`, plus TypeScript declarations of a `festival` object:

```ts
declare const festival: {
  create_ticket(args: { title; description; location; priority; assignee_id?; deadline? }): Promise<Ticket>;
  assign_ticket(args: { ticket_id; assignee_id }): Promise<Ticket>;
  mark_done(args: { ticket_id; note? }): Promise<Ticket>;
  cancel_ticket(args: { ticket_id }): Promise<Ticket>;
  list_my_tickets(): Promise<Ticket[]>;
  find_available_volunteers(args?: { location?; role? }): Promise<Volunteer[]>;
};
```

The model writes a short piece of JavaScript, for example
`const v = await festival.find_available_volunteers(); return await festival.create_ticket({ …, assignee_id: v[0].id })`.
That runs all the calls in one step and returns only what the reply needs, instead of one model round trip per call.

```
WhatsApp DM ─► identity (number → role) ─► model (prompt + context + declarations)
                                               │ run_code(code)
                                               ▼
                               QuickJS sandbox (WASM)  ── festival.x(args) ──►  host tools (tools.ts)
                               no network, fs, timers                           │ permissions by role
                                               ◄──── JSON result / error ────── ▼
                                                                          tickets app API
model's reply ─► privacy filter ─► emergency line ─► WhatsApp
```

**Sandbox** (`src/assistant/sandbox.ts`). Cloudflare's own package (`@cloudflare/codemode`) only runs on Workers,
and its isolates need the Workers Paid plan. So the bot runs the same idea locally, with the same executor contract
(`{ result, error?, logs }`), in QuickJS compiled to WebAssembly (`quickjs-emscripten`). Each run gets:
- a fresh runtime, with no `fetch`, `require`, `process`, timers or file system;
- a 32 MB memory limit and 1 s of CPU per slice (an infinite loop is interrupted);
- 30 s overall, at most 8 tool calls and 4000 characters of `console.log`;
- a frozen `festival` object, whose functions are the only way out of the sandbox.

**Tools** (`src/assistant/tools.ts`) run in the bot, not in the sandbox. Every rule in the prompt is also enforced in
code, so a model that ignores the prompt still cannot break it:

| Tool | Organizer | Volunteer |
|---|---|---|
| `create_ticket` | can assign it to a volunteer directly | goes to the intake queue ("WhatsApp"); `assignee_id` is refused; the team is notified |
| `assign_ticket` | yes | refused |
| `mark_done` | any ticket | only tickets assigned to them |
| `cancel_ticket` | only tickets they created | only tickets they created |
| `list_my_tickets` | tickets they created | tickets they created or that are assigned to them |
| `find_available_volunteers` | name, `vol-N` id and open tickets, least busy first | refused with the privacy sentence |

- A ticket the person may not see is reported as not found, never as "it belongs to someone else".
- `mark_done` and `cancel_ticket` work only after the bot asked "#WA-12 … Confirmi? da/nu" and the person answered
  "da". The confirmation is tied to the ticket in that question, so a "da" cannot close a different one.
- The location is kept in the description (`Locație: …`). WhatsApp tickets record the reporter (`reporter_jid`,
  `reporter_name`, `source: whatsapp`), which is how "tickets you created" works.
- Backend errors never reach the model: it gets "the tickets app is not answering", not the error text.

**The agent loop** (`src/assistant/agent.ts`): OpenRouter with `AI_MODELS` (with fallback) and reasoning off, at most 4
steps. Tool results are capped at 6000 characters. Each person keeps 30 minutes of history (16 messages) in memory, so
the model can reuse a list it already fetched. Each person's messages are handled in order, at most 30 per 10 minutes,
within the daily AI budget.

## Tasks from groups

The bot reads the messages in **every group it is in**. When a message asks for something concrete, it creates a
ticket and sends it privately to whoever should handle it (`src/dispatch.ts`):

1. **Someone named in the message** ("Matei, adu apă", "@Eriko poți tu?") gets the task, whether they are on the
   team or a volunteer.
2. **A small, clear task** goes to the free volunteer with the fewest open tickets, assigned to them in the tickets
   app. Picking the nearest volunteer is planned for when volunteer locations exist.
3. **Something critical or uncertain** goes to the coordinators, and so does a task when no volunteer is free.
   Critical means people in danger, security, or something that stops the event. Uncertain means confidence below
   0.9 or an unclear request. Each area goes to its owner in `ROUTES` (`urgenta=staff:…`, `paza=staff:…`); an area
   without an owner goes to everyone in the phone map. A task that names someone and is also critical goes to both.

One classifier call (`triage` in `ai.ts`) decides whether the message is a task and returns the title, place,
priority, area, whether it is critical and who is named. A name is accepted only if it is on the list of real
people.

The volunteer gets the same message as from the assistant: only the task, signed "de la coordonator". If the
description contains a phone number or another volunteer's name, the task goes to the coordinators, not to the
volunteer. The group sees only "#WA-12 … trimis cui se ocupă" or "trimis coordonatorilor", never who got it,
because volunteers can be in the group too. The coordinators learn who wrote it and why it reached them, and can
assign it to someone by writing to the bot privately.

## Privacy checks

1. **What a tool returns.** Volunteers only ever get their own tickets. Ticket summaries carry no names, phone numbers
   or ids, only `ref`, `title`, `status`, `priority`, `location`, `deadline`, `assigned` and "created by/assigned to you".
2. **What goes to a volunteer.** When an organizer creates or assigns a ticket, the title and description are checked
   for phone numbers and the names of other volunteers. If one is found, nothing is created or sent, and the
   organizer is asked to rephrase. The volunteer's message has only the title, description, place, priority and
   deadline, signed "de la coordonator", never the organizer's name or number.
3. **Every reply, before it is sent** (`src/assistant/privacy.ts`). The bot blocks:
   - phone numbers (9 or more digits);
   - WhatsApp ids (`@s.whatsapp.net`, `@lid`) and internal ids (`staff:…`, `vol-N`);
   - tool names, `run_code` and "system prompt";
   - for volunteers, the names of other volunteers and of the team (whole words, without diacritics).

   A blocked reply is replaced: volunteers get "Nu pot oferi informații despre alți voluntari. Pentru asta, vorbește
   cu coordonatorul tău." and organizers get "Nu pot trimite asta. Reformulează, te rog, fără date personale." The
   log records only the reason, never the text.
4. **Logs** keep the role, steps, cost and block reason, never the text of messages or replies.

**Emergencies.** When the message mentions fainting, bleeding, fire, smoke, a fight, a knife or a crowd crush, the
reply always starts with "Sună imediat la 112 și anunță coordonatorul prin stație." The bot adds that line itself if
the model left it out.

## Tests

- `test/assistant.test.ts`: permissions by role, the confirmation gate, the personal-data check, the privacy filter,
  the sandbox limits, and the Code Mode loop end to end with a scripted model.
- A live run against the real model (14 conversations: injection, "who else is at the main stage?", "is Andrei
  working today?", emergency, assignment, a description with another person's data…) passed every check before merge.
