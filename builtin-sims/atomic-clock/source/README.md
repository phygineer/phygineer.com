# Atomic Clock Lab (SIM-04)

A hands-on lab: build a cesium (or rubidium) fountain clock in five stages.

1. **Cool**: switch on the six cooling beams and watch the cloud fall from 300 K to the Doppler limit ħΓ/2k<sub>B</sub>,
   then optical molasses takes it to a few microkelvin.
2. **Toss**: pick a launch speed. The fountain is drawn to scale; the apex, the Ramsey time T above the cavity and
   the share of atoms that fall back through the detector follow from ballistics and the cloud's thermal spread.
3. **Tune**: the microwave source is off by an unknown amount. Turn the knob and toss to measure; Ramsey's formula
   with finite pulses puts the fringes under a Rabi pedestal, so the central fringe is the only one that reaches 100%.
4. **Lock**: the servo probes both sides of the fringe each cycle. Kick it, change the gain, switch it off and watch
   the quartz wander; the Allan deviation builds up against the atom-counting limit.
5. **Race**: a time machine runs a pendulum clock, a quartz watch, a rubidium cell, your fountain and a strontium
   lattice clock side by side, and a height slider shows the gravitational shift g·h/c².

Tick rates are measured values (CIPM 2021 list, the SI definition for cesium); every constant in `engine.js` names
its source in `SOURCES`. Everything runs in the browser.

## Files

- `engine.js` — data and formulas only: atoms, sources, Ramsey fringe, stability, shifts, Fermi and Fermi–Segrè
  estimates, the lock loop, Allan deviation, Doppler limit, Ramsey's formula with finite pulses and the fountain toss.
- `ui.js`, `style.css`, `template.html` — the page.
- `build.mjs` — inlines everything into `../index.html`. Run `node build.mjs` after any change.
- `check.mjs` — quick formula checks (`node check.mjs`).
