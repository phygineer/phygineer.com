# Contributing

Thanks for your interest in Phygineer. Bug reports, fixes and new experiments
are all welcome.

## Getting started

```bash
npm install
cp .env.example .env   # set DB_* for a local MySQL; leave POCKETBASE_URL empty to skip admin auth locally
npm run migrate
npm run dev
```

The site runs at http://localhost:3000 and the admin console at `/admin`.

## Making a change

1. Open an issue first for anything larger than a small fix, so we can agree on the approach.
2. Keep changes focused, and match the existing style: plain ES modules, no build step,
   no front-end framework.
3. Add or update tests in `test/` and make sure `npm test` passes.
4. Open a pull request against `main` describing what changed and why.

## Contributing an experiment

Experiments are zips with an `experiment.json` manifest plus an `index.html`
and its assets; see **Experiment Zips** in the README for the format. Uploaded
simulations run in a sandboxed iframe, so they cannot use cookies, storage or
the site's API.

## Reporting security issues

Please don't file public issues for vulnerabilities; see [SECURITY.md](SECURITY.md).
