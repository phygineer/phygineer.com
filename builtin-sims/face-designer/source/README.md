# Face Designer 3D: source

Designed and built by Claude (Anthropic) for phygineer.com. The served files one level up
(`index.html`, `sim.js`, `assets/`) are build output; this folder is what they are built from.

- `src/head.js`: MakeHuman morph engine (macro interpolation, shape modifiers, 34 expression units)
  and Catmull-Clark subdivision as a precomputed sparse matrix.
- `src/params.js`: the parameter schema (one source of truth for UI, agent API, randomization,
  descriptions and match scoring).
- `src/scene.js`: three.js scene: skin shader (wrapped subsurface diffuse, procedural pores, freckles,
  wrinkles, stubble, painted brows, clothing necklines), eyes, teeth, glasses, earrings, lighting and
  camera presets, expression easing, blinking and lip-sync.
- `src/hair.js`: strand hair (17 scalp styles, brows, beards, lashes) with Kajiya-Kay shading.
- `src/main.js`: episodes, tasks, the `window.sim` agent API, postMessage bridge and the page UI.
- `tools/build-assets.mjs`: packs MakeHuman CC0 data into `assets/head.bin` + `head.json`.

Build (needs `three` and `esbuild` from npm; neither is a dependency of the site):

    npm i --no-save three@0.187.0 esbuild
    node build.mjs            # writes dist/: copy dist/index.html, dist/sim.js over ../
