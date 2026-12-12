# Phygineer

**Interactive, first-principles experiments in physics, chemistry, biology and mathematics.**

[phygineer.com](https://phygineer.com) is a solo research lab: each experiment is a small,
self-contained simulation you can perturb, pause and inspect in the browser. This repository
is the whole site: a Node.js/Express server with a MySQL catalog of topics and experiments,
an admin console with PocketBase sign-in, sandboxed simulation uploads, zip import/export,
and an MCP endpoint for managing the catalog from Claude.

- **Stack:** Node.js 24+ (26 LTS recommended), Express 5, MySQL, PocketBase (admin auth and upload backups), vanilla JS front end with no build step
- **License:** [MIT](LICENSE) · **Contributing:** [CONTRIBUTING.md](CONTRIBUTING.md) · **Security:** [SECURITY.md](SECURITY.md)

## Local Development

```bash
npm install
cp .env.example .env   # set DB_* for a local MySQL; leave POCKETBASE_URL empty to skip admin auth locally
npm run migrate
npm run dev
```

Run tests:

```bash
npm test
```

## API, PocketBase Auth & SQL Migrations

- **Non-clashing API prefix:** Express routes are mounted under `/rest` so they do not collide with PocketBase (`/api/` and `/_/`).
- **Health:** `GET /rest/health` (with `/health` redirecting to `/rest/health`)
- **PocketBase Admin Auth:** `/admin` signs in against `${POCKETBASE_URL}/api/collections/_superusers/auth-with-password` (proxied via `POST /rest/auth/login`) and validates bearer tokens on `POST`, `PUT`, `PATCH`, and `DELETE` requests to `/rest/*`. Set `POCKETBASE_URL=` empty to disable PocketBase write auth locally, or set `ADMIN_API_KEY` for script access.
- **Migrations:** Put numbered `.sql` files in `migrations/` and run `npm run migrate` (pending migrations also run on `npm run build` and server startup unless `AUTO_MIGRATE=false`).
- **Categories CRUD:** `GET /rest/categories`, `GET /rest/categories/:slugOrId`, `POST /rest/categories`, `PATCH|PUT /rest/categories/:id`, `DELETE /rest/categories/:id`
- **Experiments CRUD:** `GET /rest/experiments?category=&q=&status=&difficulty=&page=&limit=`, `GET /rest/experiments/:slugOrId`, `POST /rest/experiments`, `PATCH|PUT /rest/experiments/:id`, `DELETE /rest/experiments/:id`. Leave out `name` on create to get the category's next code (e.g. `BIO-02`).
- **Visibility:** categories and experiments have `enabled`. Public reads hide disabled ones, and every experiment of a disabled category. Admins add `?include_hidden=1` (and `&visibility=visible|hidden` on the experiment list).
- **Simulation uploads:** `PUT /rest/experiments/:id/bundle` (raw `.html`, or `.zip` with `index.html`, up to 20 MB), `DELETE /rest/experiments/:id/bundle`. Files are served sandboxed from `/experiments/:slug/sim/…` and shown in an iframe on the experiment page.
- **Import / export:** `POST /rest/experiments/import[?category=idOrSlug]` takes a zip with an `experiment.json`; `GET /rest/experiments/:id/export` returns the same format.

## Experiment Zips

An importable zip holds the simulation files plus `experiment.json` (a wrapping folder is fine):

```json
{
  "format": "phygineer-experiment@1",
  "slug": "lotka-volterra-dynamics",
  "title": "Predator–Prey Population Cycles",
  "category": "biology",
  "summary": "…",
  "icon": "dna",
  "status": "active",
  "difficulty": "foundational",
  "equation": "dx/dt = αx − βxy",
  "sort_order": 1,
  "enabled": true
}
```

`title` and `category` (an existing category slug) are required. Leave out `name` and the experiment gets the category's next code. A zip whose `slug` already exists updates that experiment. Paths in the zip are relative to `index.html`. Uploaded pages run in a sandbox: they can load their own files and CDN scripts, but cannot use cookies, `localStorage` or the site's API.

### Built-in simulations

A simulation can also ship with the site: put it in `builtin-sims/<slug>/index.html` (plus any assets), where `<slug>` is the experiment's slug. It is served from `/experiments/<slug>/sim/…` with the same sandbox headers as an upload, only while the experiment is visible, and the API marks the experiment with `builtin_sim: true`. An uploaded simulation for the same experiment takes precedence, so a built-in one can be overridden from the admin console without a deploy.

Sample experiments are kept locally in `sample-experiments/` (git-ignored). Run `npm run samples:pack` to build them into `sample-experiments/dist/*.zip`.

## MCP (manage the catalog from Claude)

`/mcp` is a [Model Context Protocol](https://modelcontextprotocol.io) endpoint (Streamable HTTP) with tools to list, create, update and delete categories and experiments, bulk show/hide/delete, upload or remove simulations (HTML or base64 zip), and import/export experiment zips.

Set on the server:

- `MCP_API_KEY`: the key clients send as `Authorization: Bearer <key>`. The endpoint returns 503 until it is set.
- `POCKETBASE_ADMIN_EMAIL` / `POCKETBASE_ADMIN_PASSWORD`: the PocketBase superuser the endpoint signs in as. The token is cached and renewed before it expires. Without these it falls back to `ADMIN_API_KEY`, which works for edits but cannot store simulation backups in PocketBase.

Connect Claude Code:

```bash
claude mcp add --transport http phygineer-site https://phygineer.com/mcp \
  --header "Authorization: Bearer $MCP_API_KEY"
```

## Hostinger Node.js Deployment

- **Entry file:** `server.js`
- **Start command:** `npm start`
- **Build command:** `npm run build`
- **Port:** Listens on `process.env.PORT` (defaults to `3000` locally), bound to `0.0.0.0` (override with `HOST`). The HTTP server starts before migrations, which run in the background, so a slow or unreachable database cannot cause a 503; check the logs for `Database migration failed`.
- **Static files:** Served from `public/`
- **Uploaded simulations:** The original upload of each experiment is stored in the PocketBase collection `experiment_bundles`, which the app creates on the first upload using the admin's PocketBase session. The unpacked copy visitors are served from lives in `experiments/` (git-ignored, or `EXPERIMENTS_DIR`). If a redeploy wipes that folder, each simulation is restored from PocketBase on its first request. Records are not listable; the app keeps each record id in MySQL. Uploads must come from a PocketBase admin session (an `ADMIN_API_KEY` request cannot upload), and with `POCKETBASE_URL` empty, files are kept on disk only.
- **Database:** MySQL pool in `src/db.js` (`DB_HOST`, `DB_PORT`, `DB_USER`, `DB_PASSWORD`, `DB_NAME`, optional `DB_SSL=true`, optional `DB_CONNECT_TIMEOUT_MS`, default 10000). Set `AUTO_MIGRATE=false` to skip startup migrations.
- **Environment variables:** Copy `DB_HOST` exactly as hPanel's MySQL Databases page shows it (use `localhost` only if that is what it shows), and set `POCKETBASE_URL=https://phygineer.com` in Hostinger hPanel; for local dev against the same DB, copy `.env.example` to `.env`, enable Remote MySQL in hPanel for your IP, and use Hostinger's remote hostname as `DB_HOST`.
