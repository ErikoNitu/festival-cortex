# DESIGN.md: Tichete (Festival Cortex)

> Read this before writing or changing any UI in `web/`. Concrete values only. Same family as the Festival Cortex console (`frontend/DESIGN.md` on `frontend-portals`): same palette, same type, same rule for urgent.

## 1. Product and audience
- **What it is:** the festival team's ticket board. **Managers** log in (accounts by invitation only) and run queues (WhatsApp, General, Tehnic…). **Volunteers** have no account: they write to the bot in the WhatsApp group, the message becomes a ticket and lands, unassigned, in the **WhatsApp** queue; a manager triages it (the right queue, a volunteer). *Automat* gives a ticket to the active volunteer with the fewest open tickets.
- **Primary visitor:** a manager (coordinator) at the production desk or on a phone between stages.
- **The one action it must drive:** triage what came from the group, then keep tickets moving. Second: see at a glance what is waiting for triage, what nobody has and what is urgent.
- **Tone of voice:** short, direct, colleague-to-colleague, in Romanian. Never corporate ("Vă rugăm să…"), never cute. Buttons say what happens: *Încep*, *Gata*, *Dă-l lui…*.
- **Language:** the interface is in Romanian (the team, the bot and the existing app are Romanian); code and this file stay in English.

## 2. Direction
- **Compositional rule: the departure board.** One list, full width, a ticket per row read left to right like a flight: **Nr · Ce · Cine · Stare · De când**. Rows are grouped under big status words (*De făcut*, *În lucru*, *Gata*) that stay pinned while you scroll. The lit numbers at the top (open, mine, nobody, urgent) are the board's filters. Everything else (a ticket's details, a new ticket, the team) slides over the board from the right and never replaces it.
- **Material:** the festival's night wall: black `#050505` with a faint light grain (5%, `mix-blend-mode: screen`); white lines at 1.5px. No gradients, no glass.
- **References (principles, not layouts):** departure boards (one lit row = attention), production call sheets (who, what, when, in one line), the Cortex console (one thing at a time; urgent is white that moves).

## 3. Color: black, white, one green
| Role | Token | Value | Where it is allowed |
|---|---|---|---|
| Wall (base) | `--wall` | `#050505` | page background (70%) |
| Surface | `--surface` | `#0C0D0C` | the ticket sheet, inputs |
| Raised | `--raised` | `#161816` | cards, dialogs, menus |
| Raised 2 | `--raised-2` | `#232523` | inputs on a raised surface, hover |
| Ink | `--ink` | `#FFFFFF` | text, lines, filled markers, inverted controls (20%) |
| Ink 66% | `--ink-2` | `rgb(255 255 255 / 0.66)` | secondary text (8.9:1) |
| Ink 48% | `--ink-3` | `rgb(255 255 255 / 0.48)` | faint labels, done tickets (4.9:1; never under 13px) |
| Hairline | `--rule` | `rgb(255 255 255 / 0.09)` | dividers, outlines |
| **Green (accent)** | `--accent` | `#00FF00` | the one primary button per area, the ticket just created or just opened from a link, focus of a drop target, the one highlighted word. Black text on it (15:1). **Never** for status, priority or "done". |
| On white / green | `--on-ink` | `#050505` | text on white and green fills |

- **Urgent has no colour.** Priority *urgentă* and *nobody has it* are white, inverted (white fill, black type), with a pulse (a ring fading out over 1.6s; under reduced motion a still second ring). An urgent card also wears a hazard-striped edge (black and white, 45°). Nothing else pulses or wears stripes.
- **Priority is shape first** (works in grayscale): urgentă = inverted chip + pulse · mare = white filled disc · medie = white ring · scăzută = small faint dot.
- Contrast: white on black 20:1, white 66% 8.9:1, white 48% 4.9:1, black on green 15:1.

## 4. Typography
Fonts: **Big Shoulders Display** (variable, 800–900) and **Inter Tight** (variable, 450–700), self-hosted via `@fontsource-variable`.

| Level | Family | Weight | Size (desktop / mobile) | Line height | Tracking |
|---|---|---|---|---|---|
| Display (page title, ticket number) | Big Shoulders Display | 900 | 72 / 48px | 0.85 | 0, uppercase |
| H1 (ticket title in the sheet) | Big Shoulders Display | 800 | 40 / 32px | 0.95 | 0, uppercase |
| H2 (column, section) | Big Shoulders Display | 800 | 22px | 1 | 0.04em, uppercase |
| Card title | Inter Tight | 650 | 16 / 15.5px | 1.3 | normal |
| Body | Inter Tight | 450 | 15px | 1.45 | normal |
| Small / UI | Inter Tight | 550 | 13px | 1.35 | normal |

- Numbers (`GEN-12`, counts, ages): `tabular-nums`. Ticket codes are part of the identity: the queue key small and faint, the number big, in the display face (`GEN` + `12`). Links still use the id (`#t12`).
- Headlines: `text-wrap: balance`; paragraphs `pretty`. Romanian diacritics (ă â î ș ț) checked in both fonts.

## 5. Space and shape
- Spacing scale: 4, 8, 12, 16, 24, 32, 48, 72px. Grouping comes from spacing, not boxes.
- Page padding `clamp(16px, 4vw, 56px)`; pinned to the viewport (the body never scrolls; columns and the sheet scroll inside).
- Radius: 18 (cards, dialogs), 12 (inputs), 999 (buttons, chips). Nested: inner = outer − padding.
- Elevation: on black, depth is a 1px white hairline at 9–12% plus `0 30px 60px -20px rgb(0 0 0 / 0.8)`; no glows.
- Icons: lucide, 1.75 stroke, 16/20px.

## 6. Components
- **Primary button** (one per area; *Iau eu* on rows is white and turns green only on hover, or a long list would be all green): green `#00FF00`, black 700 14px text, height 40, radius 999, padding 0 18px. Hover `#5CFF5C`; active scale 0.98; `:focus-visible` 2px white outline offset 3px; disabled 40% ink; loading keeps the label and adds a spinner. One per area.
- **Secondary:** transparent, 1.5px white border, white text. **Text link:** white, underline 1px offset 3px.
- **Ticket card:** raised `#161816`, radius 18, padding 14 16, 1px hairline. Content in reading order: priority marker + `#id`, title (2 lines max), one meta line (who has it · category · age · WhatsApp mark if it came from the group). Urgent: hazard edge + pulse. Done: title at 48%.
- **Inputs:** surface fill, 1.5px hairline at 24%, radius 12, 16px text, white border on focus.
- **Avatars:** initials in a 28px circle, white ring; no photos, no colours.

## 7. Motion
- **Signature interaction:** a status changes letter by letter, like split-flap letters on a departure board (45ms between letters, 220ms per flip), whether you changed it or someone else did and the board picked it up. Under reduced motion the word just changes.
- Durations: 160ms (hover, press), 280ms (card moves), 420ms (sheet). Easing `cubic-bezier(0.2, 0.8, 0.2, 1)`.
- Never animates: text while reading, counts, anything on a loop except the urgent pulse.
- Reduced motion: no pulse (still ring instead), cards jump instead of travelling, the sheet appears without sliding.

## 7b. Ease of use (the brief: "UX maxxing")
The team can be hundreds of people. Nothing may depend on seeing everyone at once.
- **Find, don't scroll:** one search box (`/`) matches title, `#number`, person, category and the reporter; people are chosen from a searchable list sorted by load, never from a long dropdown or by dragging.
- **Triage in one step:** a ticket from the group opens with one box on top: the queue (General by default) and *și dă-l lui X* (the least loaded volunteer, ticked), then one green button, *Mută în General*. On the board, a row with nobody on it offers *→ Ioana*: one click gives it to the least loaded volunteer, with undo.
- **Queues are where you are, not a filter:** a row of queues under the lit numbers (Toate · General · Logistică · …), each with its open count, kept in the URL (`?coada=3`); *Șterge filtrele* keeps the queue. The lit numbers are *deschise · de triat · fără om · urgente*; *de triat* **is** the WhatsApp intake queue, so it is not repeated in the queue row (one route per destination). *De triat* is outlined and still (waiting); only *fără om* and *urgente* invert and pulse.
- **Managers:** invite by email; without a mail server the link is shown once, with *Copiază*, to send on WhatsApp. You can't switch off your own account.
- **One click to move on:** the status word on a row advances it (De făcut → În lucru → Gata); every change says what happened and offers *Anulează* (undo) for 6s. In the sheet, one green button is the next step (*Încep*, *Gata*, *Redeschid*) and *Înapoi la De făcut* is a quiet text button: one control per outcome.
- **The link is the state:** filters and search live in the URL (`?q=…&cine=…`), a ticket in the hash (`#t12`), so the bot's link, back/forward and refresh land where you were.
- **Order that answers "what next":** inside each status, urgent first, then by priority, then the one waiting longest.
- **Live without reloading:** the board refreshes every 8s while visible; new tickets from the group arrive with a green edge for 8s and a short notice. If the server can't be reached it says so and keeps retrying.
- **Keyboard:** `/` search, `N` new ticket, `J`/`K` or ↑ ↓ move, `Enter` open, `S` next status, `A` give it to the least loaded volunteer, `Esc` close, `?` all shortcuts.
- **Phone:** rows become two lines (number and status on top, title, then who and when); filters sit behind one *Filtre* button; the sheet is full screen.
- **Empty, loading and error states** are written, not blank: what is going on and the one thing to do.

## 7c. Linear-style extras (December 2026)
- **Views:** *Active* (De făcut, În lucru, Gata folded) · *Backlog* · *Toate* (adds Anulat, folded), a segmented control under the queues, kept in the URL (`?v=backlog`).
- **Projects** group tickets across queues; a panel (`#proiecte`) shows each with a white progress bar, status and target date. **Labels** are outlined words, never coloured (`#etichete`); many per ticket, picked from a searchable list that can create one.
- **Due dates:** past due is loud in type (white, bold, underlined: *întârziat de 3 zile*), never a colour and never a pulse.

## 8. Do / Don't
- Do: mark *de triat* with an outline, never inverted (inverted is for urgent and nobody); say who has it and since when on every ticket; show "nimeni" (nobody) loudly; keep one primary action per ticket; let `/#t12` open straight onto that ticket.
- Don't: colour for status or priority, any colour besides black, white and green, pulses or stripes for anything that can wait, KPI tiles, filler badges, eyebrow labels, nested cards, mono for non-code text, two controls with the same outcome.

## 9. Prompt guide for the agent
- New view: start from the compositional rule in §2, reuse tokens from §3–§5, add at most one motion idea.
- When unsure: make *what needs a person* bigger and the page quieter.

## 10. Exploration
**The average we steered away from:** a Jira/Trello clone: sidebar, top bar with search and avatar, three status columns of cards with coloured priority pills and round avatars, "+ New" and a modal. Dark mode as grey-on-grey.

Axes pushed: composition, interaction model, reference domain. Prototypes in `web/explore/` (open `/explore/` on the dev server), all on live data from the local API.

| | Direction | Reference domain | Composition | Signature interaction | Salvageable |
|---|---|---|---|---|---|
| A | **Tabela** | airport departure board | one full-width list, a ticket per row read like a flight: number, what, who, status, since when | the status flips letter by letter (split-flap) | the flip on any status change; rows on the phone |
| B | **Oamenii** | a production call sheet | one column per *person*, not per status; "Nimeni" first; each head shows the load (count + bar) and who gets the next ticket, in green | drag a ticket onto a person to hand it over | load per person, "next goes to", nobody first |
| C | **Firul** | the WhatsApp group itself | left: the thread of messages, each with its ticket stamped on it (`#11 → Andrei`); right: one ticket, huge, with the next step | ↑ ↓ walk the thread; the stamp turns green on the open one | the big single-ticket view for `/#t12` links |

**Chosen: A, Tabela** (December 2026). B does not scale: with hundreds of volunteers you cannot drag a ticket onto one of 300 columns. C read as cluttered. A is the most organised and works the same on a phone. From C we keep the big single-ticket view (the sheet, opened by `/#t12` links); from B, "the next ticket goes to…" and *Nimeni* shown loudly.
