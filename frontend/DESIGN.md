# DESIGN.md — Festival Cortex

> Read this before writing or changing any UI. Concrete values only. Direction A, "Site plan", chosen from three built prototypes (`explore/`).

## 1. Product and audience
- What it is: the command interface where festival managers see what is going wrong, where, and decide what happens next.
- Primary visitor: a department manager or organizer mid-shift, on a laptop or tablet, glancing between radio calls.
- The one action it must drive: **make the next decision** (assign, merge, confirm, answer). Everything else is handled by Cortex and the teams.
- Tone: plain, calm, specific. Never sounds like a SaaS dashboard ("Unlock insights", "AI-powered").

## 2. Direction
- **Compositional rule: the ground is the page.** Everything sits on one sheet of printed site-plan paper. On *Now* the map is the full viewport. Decisions arrive as one dark ink card laid on top of the paper (bottom-left). Details open as a lighter paper sheet sliding in from the right. Other pages are a single column of ink type on the same paper, nothing boxed unless it is a decision.
- **One thing at a time.** Each screen leads with the single thing that needs a human; the rest is a count ("2 more need you"), not a list.
- Material: uncoated paper with a fine multiply grain; ink lines at 1.4px; hatching (not fills) marks trouble areas.
- References (principles, not layouts): printed venue site plans and wayfinding signage (condensed uppercase labels), airport departure boards (lit row = attention), newspaper front pages (one lead story).

## 3. Color — two bases + one accent
| Role | Token | Hex | Allowed |
|---|---|---|---|
| Paper (light base, neutral) | `--paper` | `#ECE8DF` | page background (60%) |
| Paper raised | `--paper-2` | `#F5F2EA` | inspector sheet, inputs |
| Ink (dark base, colored, hue 220°) | `--ink` | `#1D2433` | text, lines, decision card, filled pins (30%) |
| Ink muted | `--ink-2` | `#565D6D` | secondary text (5.4:1 on paper) |
| Ink faint | `--ink-3` | `#8A8F99` | rules, disabled, map paths (never text under 16px) |
| **Signal (accent, hue 15°, 155° from ink)** | `--signal` | `#FF4F1A` | ONLY "needs a human now": critical pins, hatched zones, the one primary button, the needs-you count (10%) |
| On-ink text | `--on-ink` | `#ECE8DF` | text on the decision card |
| Done | `--done` | `#3E7A5A` | resolved/done glyphs only |

Contrast: ink on paper 12.9:1, ink-2 on paper 5.4:1, ink on signal 4.9:1 (button labels use ink, never white). Signal is never used for small text on paper.

**Severity is shape first, color second** (works in grayscale):
critical = signal disc + ring · high = ink disc · medium = ink ring · low = small ink dot · resolved = ink check.

**AI vs human:** anything Cortex proposes or guesses has a **1.5px dashed ink border** and the Cortex mark (two concentric circles) with "78% sure". Confirmed facts and human decisions are solid. Auto-applied AI decisions read "by Cortex" with an Override link. No sparkles, no "AI" badges.

## 4. Typography
| Level | Family | Weight | Size desktop/mobile | Line height | Tracking |
|---|---|---|---|---|---|
| Display (situation headline) | Big Shoulders Display | 800, uppercase | 52 / 40 | 0.95 | 0.01em |
| H1 (page / sheet title) | Big Shoulders Display | 800, uppercase | 36 / 30 | 1.0 | 0.01em |
| Sign (zone labels, big numbers) | Big Shoulders Display | 700 | 22 / 18 | 1 | 0.06em |
| H2 | Inter Tight | 650 | 19 / 18 | 26 | -0.005em |
| Body | Inter Tight | 400 | 15 / 16 | 22 | normal |
| Small | Inter Tight | 450 | 13 / 14 | 18 | normal |

- Codes (INC-2041) are Inter Tight tabular, not mono. No mono anywhere.
- No uppercase small labels / eyebrows. Section names are H2 in sentence case.
- `tabular-nums` on every time, count and code. `text-wrap: balance` on headings, `pretty` on paragraphs.

## 5. Space and shape
- Spacing 4-based: 4 8 12 16 24 32 48 64. Group by space; hairline rules (1px `--ink` at 12% opacity) between rows, never boxes around lists.
- Page column max 1080px, 48px side padding (20px mobile).
- Radius: decision card / sheets 20, buttons pill 999, inputs 12, nested = outer − padding.
- Elevation: only the decision card and the inspector sheet cast a shadow (`0 30px 60px -20px rgb(29 36 51 / .45)`).
- Icons: lucide, 18px, stroke 1.75. Used only where a word would be slower (close, back, send).

## 6. Components
- Primary button: pill, 44px, signal bg, ink label, 600. One per decision area. Loading keeps label + `aria-busy`.
- Secondary: pill, 44px, 1.5px ink outline (on ink card: paper outline).
- Text action: ink, underline on hover; used for "More", "History", "Show all".
- Rows: 56px min, severity glyph · title (H2) + one line of context · big tabular age on the right.
- Inputs: 44px, paper-2 bg, 1.5px ink-3 border, focus = ink border + 3px signal 30% ring; 16px on mobile.

## 7. Motion
- **Signature: a report lands.** New report → its pin stamps onto the map (ring expands twice), correlation lines draw themselves from report to cause (stroke-dashoffset, 600ms), and a new decision card slides up onto the stack while the previous one tucks behind (one visible edge).
- Sheets: 220ms `cubic-bezier(.2,.8,.2,1)` slide. State text swaps crossfade 120ms.
- Never animates: numbers in tables, text while reading, anything on a loop except the critical ring.
- Reduced motion: no rings, no line drawing, sheets appear instantly.

## 8. Do / Don't
- Do: lead with one decision; name buttons by outcome ("Merge into one incident"); say who is on it and for how long; show counts instead of lists for anything that does not need the reader.
- Don't: KPI tiles, colored status pills, chips around every name, uppercase eyebrows, gradients, glass, emoji, mono, more than one accent, two buttons with the same outcome.

## 9. Prompt guide
- New page: paper column, H1 sign title, the one thing that needs a decision first, then a quiet list. Details open in the sheet.
- When unsure: make the decision bigger and the page quieter.
