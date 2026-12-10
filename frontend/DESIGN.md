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
- Material: uncoated paper with a fine multiply grain; ink lines at 1.4px. Pages stay paper and ink.
- **The map has two views.** The default is the clean site plan, seen from above: zone outlines in ink on paper, names you can read at a glance, pins on their spots, hatching (not fills) for trouble areas.
- **Choosing a zone flies down to it, and shows only that zone.** A WebGL view (`src/features/now/Zone3D.tsx`, three.js, loaded lazily) takes over from the SVG on a frame that matches the plan exactly, then the camera descends and tilts to a low over-the-shoulder close-up (24° above the ground, turned 22°, as if standing at the zone's corner), as close as the zone's ground allows. Every other zone fades away; the chosen one rises as a floating island, like a diorama: turf, soil strata and a rocky underside, walkways and perimeter fencing, then its buildings popping up from the middle out, then the crowd at its measured occupancy, then incidents and places. Low-poly, flat-shaded, matte; the only texture is the banded soil on the island's sides. Models per kind: stage rig facing the middle of the zone (truss, roof, LED wall and side screens, line arrays, crowd barrier, delay towers, FOH tent), food trucks and market stalls, marquees, dome and ridge tents, cars, ribbed containers, gates with banner and turnstiles, umbrellas and loungers, trees; people are a body and a head. The zone's sheet opens at the same time. *Back to site plan* (top right of the map) or Esc plays it in reverse.
- **Both views can be moved.** Plan: wheel or +/− zooms at the pointer, drag pans (a drag never opens a zone), *Fit to screen* resets. Close-up, like a model viewer: drag orbits all the way round and tilts, right-drag or Shift-drag pans, wheel or pinch zooms at the pointer, two fingers also twist, double-click or *Reset view* returns to the framed shot. Keys: ← → turn, ↑ ↓ tilt, + − zoom, N north up, T tour, 0 reset, Esc back. All camera moves ease out with inertia.
- **Map tools.** Top right: *Back to site plan* and *Reset view* / *Fit to screen* (they drop below the stats line when there is no room beside it). Down the map's right edge, a rail of 36px pill icons: compass (its needle always points north; press to face north), turn left, turn right, tour (a slow 26-second turn around the island; pressed state is ink; any input stops it), then zoom in and out. The rail never sits under the decision card. The close-up is the one place with color. Everything is generated from data (`src/features/now/scenery.ts`), never from an image.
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

### Map palette (close-up view only)
Muted, mid-light tones so ink pins and the signal accent stay the loudest things on screen. **No orange, red or coral anywhere in the scenery**: that hue belongs to the signal. Crowd figures use the roof colors plus ink and ink-2.

| Surface | Hex |
|---|---|
| Zone: stage (audience lawn) | `#BCD79F` |
| Zone: food | `#EAD9AC` |
| Zone: commercial | `#DCD2EA` |
| Zone: camping | `#AFD392` |
| Zone: backstage | `#CBC8C0` |
| Zone: entrance | `#DED7C8` |
| Zone: parking | `#C3C6CB` |
| Zone: service (beach, utilities) | `#F1E3BA` |
| Stage buildings | `#343E57`, roof `#465170`, LED screen `#86D4E8` |
| Stall, tent, umbrella roofs and crowd | `#4FA3A5` `#8C7BC4` `#E1C35E` `#6FA8DC` `#7CC4A4` `#C58FB8` |

Island: 14 units of turf and soil above ground (sides banded: turf 0.82× the zone color, a dark line, two soils), then two tapering rock layers below; ink outline on the top edge (signal when the zone is in trouble). Light: a soft studio environment for bounce, a warm sun from the south-west with soft shadows, a cool rim light from behind; ACES tone mapping, exposure 1.12. The island casts a soft shadow on the paper far below it. Ink lines, screens, lamps and incident marks are not tone-mapped, so they keep their exact colors. The zone name sits above the slab's back edge in the display style (800, 34px) with a paper glow.

Contrast: ink on paper 12.9:1, ink-2 on paper 5.4:1, ink on signal 4.9:1 (button labels use ink, never white). Signal is never used for small text on paper.

**Severity is shape first, color second** (works in grayscale):
critical = signal disc + ring · high = ink disc · medium = ink ring · low = small ink dot · resolved = ink check.

**Map pins.** In the plan, the severity glyph sits flat on the reported spot. In the close-up it stands on an ink stem (critical 46, high/medium 34, low 24 units) above a footprint on the exact spot: a disc (ink at 20%, signal at 32% when critical) with an outline and a dot at the reported point. The critical ring pulses on the footprint. The glyph itself is HTML on top of the scene, so it stays crisp and clickable. Places are flat icons in the plan and posts with the icon in a paper disc in the close-up.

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
- **Camera flight** (plan → close-up 1600ms, back 1150ms). One progress value drives every element, each in its own window: SVG plan fades 0–26%, other zones fade 4–42%, slab rises 22–78% (ease-out), buildings pop 42–100% (ease-out-back, staggered from the middle out), crowd 68–96%, incidents, places and name 78–100%. Position and zoom ease in-out cubic; the tilt follows a beat later on the way in and leads on the way out. Back reverses from wherever the flight is. The clock starts after the first frame, which is pixel-matched to the plan, so the handover never jumps. The camera distance is solved so the whole zone, buildings included, fits the space beside or above the decision card.
- Sheets: 220ms `cubic-bezier(.2,.8,.2,1)` slide. State text swaps crossfade 120ms.
- Never animates: numbers in tables, text while reading, anything on a loop except the critical ring.
- Reduced motion: no rings, no line drawing, sheets appear instantly. The camera flight still plays: the viewer starts it, and it is how they keep their bearings between plan and close-up.

## 8. Do / Don't
- Do: lead with one decision; name buttons by outcome ("Merge into one incident"); say who is on it and for how long; show counts instead of lists for anything that does not need the reader.
- Don't (map): color in the plan view, other zones in the close-up, orange or red scenery, textures or gradients on materials, scenery that takes clicks (only zones, places and pins are interactive).
- Don't: KPI tiles, colored status pills, chips around every name, uppercase eyebrows, gradients, glass, emoji, mono, more than one accent, two buttons with the same outcome.

## 9. Prompt guide
- New page: paper column, H1 sign title, the one thing that needs a decision first, then a quiet list. Details open in the sheet.
- When unsure: make the decision bigger and the page quieter.
