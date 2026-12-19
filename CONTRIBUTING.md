# Contributing

Thanks for your interest in Phygineer. Bug reports, fixes and new experiments
are all welcome.

## Getting started

```bash
npm install
npm run dev
```

The Web OS runs at http://localhost:3000. Nothing else is needed: there is no
database.

## Making a change

1. Open an issue first for anything larger than a small fix, so we can agree on
   the approach.
2. Keep changes focused and match the existing style: Node 24+ and Express 5 on
   the server, plain ES modules in the browser, no build step, no front-end
   framework.
3. For Web OS changes under `public/os/`, keep pure logic (geometry, routing,
   storage keys, file system rules, tool permissions) in pure modules with no
   DOM or IndexedDB access at import time, and keep DOM modules thin.
4. Keep apps sandboxed (`allow-scripts allow-forms allow-modals allow-popups
   allow-pointer-lock allow-downloads`, never `allow-same-origin`), verify
   `event.source` on `postMessage`, and use DOM APIs / `textContent` instead of
   inserting untrusted strings via `innerHTML`.
5. Add or update `node:test` tests in `test/` (use `test/os-*.test.js` for Web
   OS modules) and make sure both `npm test` and `npm run build` pass.
6. Open a pull request against `main` describing what changed and why.

## Contributing an experiment

Each experiment is a folder in `builtin-sims/<slug>/` with an `index.html`, its
assets and an `experiment.json` (plus an optional `mcp.json` for agent tools);
see **Content** in [README.md](README.md) for the format. Simulations run in a
sandboxed iframe inside a Web OS window and cannot access cookies, parent
storage, or the site's API directly — anything an app needs from the OS goes
through `/kit/phy.js` and `postMessage`. Open a pull request with the new
folder.

## Reporting security issues

Please don't file public issues for vulnerabilities; see [SECURITY.md](SECURITY.md).
