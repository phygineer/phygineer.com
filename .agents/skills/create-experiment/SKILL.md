---
name: create-experiment
description: >-
  Use this skill when the user asks to create, design, update, or pack a new
  interactive experiment (or zip bundle) in sample-experiments/ for any
  phygineer.com category.
---

# Create Phygineer Experiment

Build self-contained, animated, step-visible interactive experiments in
`sample-experiments/<slug>/` and pack them into importable `.zip` bundles.

## 1. Directory & File Layout

Create `sample-experiments/<slug>/` with **three files**:

1. `experiment.json` — metadata manifest (`phygineer-experiment@1`)
2. `index.html` — layout linking `style.css`, `lab.js`, and `app.js`
3. `app.js` — simulation, animation, and UI logic

> [!IMPORTANT]
> Do **not** copy `lab.js` or `style.css` into `sample-experiments/<slug>/`.
> `scripts/pack-samples.js` automatically merges `sample-experiments/_shared/`
> into every zip (and experiment-local files override shared ones only if
> intentionally customized).

## 2. Manifest Rules (`experiment.json`)

```json
{
  "format": "phygineer-experiment@1",
  "slug": "example-slug",
  "title": "Human Readable Title",
  "category": "technology",
  "summary": "Concise 1-2 sentence description.",
  "icon": "cpu",
  "status": "active",
  "difficulty": "intermediate",
  "equation": "optional equation <= 255 chars",
  "sort_order": 1,
  "enabled": true
}
```

- **Categories:** `physics`, `chemistry`, `biology`, `mathematics`, `technology`, `philosophy`
- **Built-in icons:** `atom`, `flask`, `dna`, `sigma`, `wave`, `orbit`, `cpu`, `phi`, `compass`
- **Valid `status`:** `active`, `draft`, `archived`
- **Valid `difficulty`:** `foundational`, `intermediate`, `advanced`
- **DB limits:** `slug <= 100`, `title <= 200`, `equation <= 255`
- Omit `name` unless a fixed code is requested; `POST /rest/experiments/import`
  assigns the category's next code automatically (e.g. `EXP-03`, `BIO-02`).

## 3. Sandbox & Runtime Constraints

Uploaded simulations run in an iframe with `sandbox="allow-scripts allow-forms allow-modals allow-popups allow-pointer-lock allow-downloads"` (**no `allow-same-origin`**), giving them an opaque origin:

- **No storage or cookies:** Never use `localStorage`, `sessionStorage`, or `document.cookie`.
- **No site API calls:** Never call `/rest/*` from inside an experiment.
- **No `crypto.subtle` dependency:** Opaque origins may not qualify as Secure Contexts. Use `crypto.getRandomValues` + pure-JS `BigInt`/hash logic for cryptography labs.
- **Self-contained offline assets:** Use local relative paths (`style.css`, `lab.js`, `app.js`) rather than external CDN scripts/fonts.
- **XSS hygiene:** Always escape user-supplied text before writing to `innerHTML`.

## 4. Visual, Interactivity & Theory Standards

- Reuse `sample-experiments/_shared/style.css` layout classes (`.bar`, `.kicker`, `.actions`, `.layout`, `.stage`, `.controls`, `.readout`, `.note`) and `sample-experiments/_shared/lab.js` (`Lab.canvas`, `Lab.slider`, `Lab.loop`, `Lab.playButton`, `Lab.color`).
- Provide **60fps HiDPI canvas animations** (`Lab.canvas`), direct canvas manipulation where natural (click/drag/paint), **step-by-step state visibility** (step pills, trace cards, or live variable readouts), and a clear **Theory & Math** explanation (tab or structured notes).
- Keep responsive `@media` breakpoints working on narrow/mobile viewports.

## 5. Validation & Packing Workflow

After creating files, always run:

1. **Syntax & manifest check:** `node --check sample-experiments/<slug>/app.js` and verify every `getElementById` / `Lab.slider` ID in `app.js` exists in `index.html`.
2. **Pack zips:** `npm run samples:pack` (outputs `sample-experiments/dist/<slug>.zip`; must stay under 20 MB compressed / 100 MB unpacked / 2,000 files).
3. **Import test:** `node --test --test-name-pattern="imports every sample experiment zip" test/app.test.js` (verifies `experiment.json` + `index.html` + `lab.js` + `style.css` import cleanly).
