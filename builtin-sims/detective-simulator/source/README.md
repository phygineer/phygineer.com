# Detective Simulator (SIM-03)

A card-table mystery for testing how well a model reasons. A case is a deck of cards (people, places, physical
traces, records and witness statements) and one hidden true story: who did it, why, and three steps (took the
item, used it at the scene, hid it). Several separate chains of evidence each prove the same story, so a case
can be solved many ways, and the person watching sees the model's route on a level-map.

Everything runs in the browser. Nothing is stored on the server: cases and runs are files you export and import.

## Files

- `engine.js` — pure module, no page code: case generator, level versions, the solver (`checkCase`), the
  investigation state machine (`newGame`, `act`), scoring, the path map (`pathMap`, `mapState`) and run files.
- `ui.js`, `style.css`, `template.html` — the page: card table with drag and drop, timeline, theory banner,
  event deck, path map, reveal, replay, “You play”, Case Studio, Compare and phone tabs. It also defines
  `window.sim`, which answers the session bridge's `{sim_call}` messages.
- `build.mjs` — inlines everything into `../index.html` (one self-contained page).
- `make-mcp.mjs` — writes `../mcp.json` (the session MCP tools).
- `make-cases.mjs` — writes the sample library in `../cases/`.
- `scripts/draw-cards.mjs` — optional: paints portraits with your own ComfyUI and embeds them in a case file.

After changing anything here, run `node build.mjs` (and `node make-mcp.mjs` if the tools changed).

## How a case works

- Time runs in 15-minute slots; the crime happens in one slot of the window. A “story” is a suspect × slot × item.
  Card facts rule stories out: `slot`, `item`, `at {p,s,room}` (someone was elsewhere at that time), `nomeans {p}`.
- Each chain (physical, records, testimony) must narrow the stories to the true one on its own. Events can only
  remove cards, and `checkCase` makes sure at least one chain survives the worst case.
- Levels: 1 Rookie (3 suspects), 2 Detective (4, one innocent liar, late witness), 3 Inspector (5, two liars,
  a key holder, red herring, tidy-up, someone leaves), 4 Sherlock (6, planted letter, false confession, lost clue).
- Scoring out of 100: culprit 30, path 30, motive 10, evidence 20 (share of other stories the cited cards rule
  out, −5 for each card never found, made up or planted), efficiency 10 (par is the cheapest single chain).

## Formats

- Case: `phygineer-detective-case@1` (portraits from `scripts/draw-cards.mjs` go in `art` as data URLs).
- Run: `phygineer-detective-run@1` (actions, theories, accusation, score and the case itself, for Compare).
- Quick codes: `D{level}-{seed}` deals a generated case, e.g. `D3-4821`.
