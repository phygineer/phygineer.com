# Atomic Clock Simulator (SIM-04)

A learning simulator: pick one of 14 real clock atoms (or type your own), run a Ramsey clock loop, and watch the
same formulas set how steady the clock is and how far gravity, motion and heat shift its tick. A "Theory vs real"
tab calculates the tick from subatomic physics where a short formula exists (hydrogen, rubidium, cesium) and shows
how far that lands from the measured value.

Tick rates are measured values (CIPM 2021 list, the SI definition for cesium, and the hydrogen maser measurement);
every constant in `engine.js` names its source in `SOURCES`. Everything runs in the browser. No session MCP for now.

## Files

- `engine.js` — data and formulas only: atoms, sources, Ramsey fringe, stability, shifts, Fermi and Fermi–Segrè
  estimates, the lock loop and Allan deviation.
- `ui.js`, `style.css`, `template.html` — the page.
- `build.mjs` — inlines everything into `../index.html`. Run `node build.mjs` after any change.
- `check.mjs` — quick formula checks (`node check.mjs`).
