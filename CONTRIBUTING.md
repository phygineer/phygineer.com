# Contributing

Thanks for your interest in Phygineer. Bug reports, fixes and new experiments
are all welcome.

## Getting started

```bash
npm install
npm run dev
```

The site runs at http://localhost:3000. Nothing else is needed: there is no database.

## Making a change

1. Open an issue first for anything larger than a small fix, so we can agree on the approach.
2. Keep changes focused, and match the existing style: plain ES modules, no build step,
   no front-end framework.
3. Add or update tests in `test/` and make sure `npm test` passes.
4. Open a pull request against `main` describing what changed and why.

## Contributing an experiment

Each experiment is a folder in `builtin-sims/<slug>/` with an `index.html`, its
assets and an `experiment.json`; see **Content** in the README for the format.
Simulations run in a sandboxed iframe, so they cannot use cookies, storage or
the site's API. Open a pull request with the new folder.

## Reporting security issues

Please don't file public issues for vulnerabilities; see [SECURITY.md](SECURITY.md).
