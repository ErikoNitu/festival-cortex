# Festival Cortex · main site

The main site, mountainthankyou.alexmicu.site. React 19 + TypeScript + Vite.

```
npm install
npm run dev        # http://localhost:5173
npm run build      # typecheck + production build
```

## What it serves

| Path | What |
|---|---|
| `/` | The start page: the animated Cortex brain and the ways in |
| `/octa` | The twin's dashboard: forecasts before the festival, the live map during it (its own bundle) |
| `/twin/`, `/models/` | Proxied by nginx (`nginx.conf`) to the twin (:8000) and models (:8001) containers |

The ticket board, with the team's WhatsApp messages, is its own app and site: `web/` + `app/` at hack.alexmicu.site.

## Structure

```
DESIGN.md              the design system (read it before changing UI)
explore/               design explorations (not served)
src/
  main.tsx             /octa → OctaApp, everything else → App (the start page)
  features/shell/      Start.tsx, the start page
  features/brain/      the brain (Three.js, loaded lazily)
  features/octa/       the twin's dashboard
```

In development, `vite.config.ts` proxies `/twin/` and `/models/` to a twin and models running locally.

## Publishing to GitHub Pages

```
npm run deploy:pages
```

Builds with base `/festival-cortex/` and force-pushes the result to the `gh-pages` branch. Pages must be set once by a repo admin: Settings → Pages → Build and deployment → Deploy from a branch → `gh-pages` / `(root)`.
