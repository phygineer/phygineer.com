---
name: create-experiment
description: >-
  Use this skill when the user asks to create, design or update an interactive
  experiment for any phygineer.com category. Experiments ship in the repo as
  built-in simulations in builtin-sims/<slug>/.
---

# Create Phygineer Experiment

Build self-contained, animated, step-visible interactive experiments in
`builtin-sims/<slug>/`. There is no upload or import: an experiment goes live
when its folder is committed and the site is deployed.

## 1. Directory & File Layout

Create `builtin-sims/<slug>/` (the folder name is the slug) with:

1. `experiment.json`: catalog details (`phygineer-experiment@1`)
2. `index.html`: the page, loaded in a sandboxed iframe
3. Any scripts, styles and assets it needs, linked with relative paths
4. Optional `mcp.json`: tools that let an AI model drive the page as a live MCP session

## 2. Catalog Rules (`experiment.json`)

```json
{
  "format": "phygineer-experiment@1",
  "slug": "example-slug",
  "name": "TEC-05",
  "title": "Human Readable Title",
  "category": "technology",
  "summary": "Concise 1-2 sentence description.",
  "icon": "cpu",
  "status": "active",
  "difficulty": "intermediate",
  "equation": "optional equation",
  "sort_order": 5,
  "enabled": true
}
```

- **`category`** must be a slug from `content/categories.json`.
- **`name`** is the experiment code: the category's prefix and the next free number (check the other `builtin-sims/*/experiment.json` files in that category).
- **Icons:** any name from `public/icons.js`.
- **Valid `status`:** `active`, `draft`, `archived`
- **Valid `difficulty`:** `foundational`, `intermediate`, `advanced`
- `enabled: false` hides the experiment (and stops its page being served).

## 3. Sandbox & Runtime Constraints

Simulations run in an iframe with `sandbox="allow-scripts allow-forms allow-modals allow-popups allow-pointer-lock allow-downloads"` (**no `allow-same-origin`**), giving them an opaque origin:

- **No storage or cookies:** Never use `localStorage`, `sessionStorage`, or `document.cookie`.
- **No site API calls:** Never call `/rest/*` from inside an experiment.
- **No `crypto.subtle` dependency:** Opaque origins may not qualify as Secure Contexts. Use `crypto.getRandomValues` + pure-JS `BigInt`/hash logic for cryptography labs.
- **Self-contained offline assets:** Use local relative paths (`style.css`, `lab.js`, `app.js`) rather than external CDN scripts/fonts.
- **XSS hygiene:** Always escape user-supplied text before writing to `innerHTML`.

## 4. Visual, Interactivity & Theory Standards

- Reuse the shared lab kit where it fits: copy `style.css` (layout classes `.bar`, `.kicker`, `.actions`, `.layout`, `.stage`, `.controls`, `.readout`, `.note`) and `lab.js` (`Lab.canvas`, `Lab.slider`, `Lab.loop`, `Lab.playButton`, `Lab.color`) from an existing experiment folder that uses them. Each folder is served on its own, so it needs its own copy.
- Provide **60fps HiDPI canvas animations** (`Lab.canvas`), direct canvas manipulation where natural (click/drag/paint), **step-by-step state visibility** (step pills, trace cards, or live variable readouts), and a clear **Theory & Math** explanation (tab or structured notes).
- Keep responsive `@media` breakpoints working on narrow/mobile viewports.

## 5. Validation

After creating files, always run:

1. **Syntax check:** `node --check` on each script, and verify every `getElementById` ID used exists in `index.html`.
2. **Catalog check:** `npm test`. It loads the whole catalog and fails on a bad `experiment.json` or an unknown category.
3. **Look at it:** `npm run dev` and open `/experiments/<slug>`.
