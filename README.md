# Phygineer

**Interactive, first-principles experiments in physics, chemistry, biology and mathematics.**

[phygineer.com](https://phygineer.com) is a solo research lab: each experiment is a small,
self-contained simulation you can perturb, pause and inspect in the browser. This repository
is the whole site: a small Node.js/Express server that serves a catalog kept as JSON files in
the repo, built-in simulations in sandboxed iframes, and live MCP sessions that turn an
experiment page into its own MCP server.

There is no database, no admin console and no upload: every experiment ships in git, so what
the site serves is exactly what is in the repository.

- **Stack:** Node.js 24+ (26 LTS recommended), Express 5, vanilla JS front end with no build step
- **License:** [MIT](LICENSE) · **Contributing:** [CONTRIBUTING.md](CONTRIBUTING.md) · **Security:** [SECURITY.md](SECURITY.md)

## Local Development

```bash
npm install
npm run dev
```

The site runs at http://localhost:3000. Run tests with `npm test`; check the catalog alone with
`npm run build`.

## Content

### Categories: `content/categories.json`

```json
{
  "format": "phygineer-categories@1",
  "categories": [
    {
      "slug": "physics",
      "name": "Physics",
      "title": "Mechanics, Waves & Fields",
      "description": "Classical mechanics, oscillations, optics, and dynamical simulations.",
      "icon": "atom",
      "accent": "#22c55e",
      "sort_order": 1,
      "enabled": true
    }
  ]
}
```

`slug`, `name` and `title` are required. `icon` is a name from `public/icons.js`.
`enabled: false` hides the category and every experiment in it.

### Experiments: `builtin-sims/<slug>/`

Each experiment is a folder named after its slug, holding the page and its catalog details:

- `index.html` plus any scripts, styles and assets, linked with relative paths
- `experiment.json`, the catalog details:

```json
{
  "format": "phygineer-experiment@1",
  "slug": "lotka-volterra-dynamics",
  "name": "BIO-01",
  "title": "Predator–Prey Population Cycles",
  "category": "biology",
  "summary": "…",
  "icon": "leaf",
  "status": "active",
  "difficulty": "foundational",
  "equation": "dx/dt = αx − βxy",
  "sort_order": 1,
  "enabled": true
}
```

- `mcp.json` (optional) makes the page a live MCP session; see below.

`category` must be a slug in `content/categories.json`, and `slug` (if given) must match the folder.
`status` is `active`, `draft` or `archived`; `difficulty` is `foundational`, `intermediate` or
`advanced`; `enabled: false` hides the experiment and stops its page being served.

The catalog is read once at startup. A folder with `index.html` but no valid `experiment.json`, or
an unknown category, fails `npm test` and `npm run build`, so a broken file stops a deploy rather
than the live site.

Pages are served from `/experiments/<slug>/sim/…` and shown in an iframe with
`sandbox="allow-scripts …"` and no `allow-same-origin`: they can load their own files and CDN
scripts, but cannot use cookies, `localStorage` or the site's API. `experiment.json` and `mcp.json`
are not served.

### The lab kit

Simulations can share the site's look with two files served at fixed paths (absolute URLs work
from the sandboxed iframe):

- `/kit/phy.js`: range-slider fill, tabs, and `[data-phy-fullscreen]` buttons (add `data-phy-icon`
  for the expand/shrink icon). Inside the experiment page a full-screen button asks the page for its
  focus mode (`postMessage({ phy: 'fullscreen', on })`), which hides the site chrome and uses the
  browser's full screen where it can; the page answers with `{ phy: 'fullscreen-state', on }`.
- `/kit/phy.css`: the dark lab kit (`.phy-bar`, `.phy-layout`, `.phy-panel`, `.phy-btn`, `.phy-tabs`,
  `.phy-stats`, `.phy-log`, …), used by Snakes & Ladders. `/kit/studio.css` is the shared layer of the
  3D agent simulators (Humanoid, Face Designer).

Every experiment page also has its own **Full screen** button, so simulations without the kit get the
same focus mode.

## API

Read-only JSON under `/rest` (the prefix the front end uses):

- `GET /rest/health`: status, catalog counts, Node version and uptime (`/health` redirects here)
- `GET /rest/categories?q=` and `GET /rest/categories/:slug`
- `GET /rest/experiments?category=&q=&status=&difficulty=&page=&limit=` (limit up to 50)
- `GET /rest/experiments/:slug`, with `builtin_sim`, `mcp_enabled` and `mcp_tools` (name, title,
  description, read_only)

Hidden categories and experiments are never returned.

## Live MCP sessions (an experiment page as its own MCP server)

A built-in simulation can turn its page into an MCP server for one anonymous session:

```
https://phygineer.com/experiments/<slug>/s/<guid>
```

is the page in a browser and, for an MCP client, a Streamable HTTP MCP endpoint (no authentication).
On an MCP-enabled experiment the page docks an **Agent console** beside the simulation (a bottom sheet on
phones). Its **Connect an AI** button makes a random v4 GUID, moves the address bar to the session URL and
shows it with a copy button; opening a session URL connects straight away. The console shows the session's
status dot (grey off, amber connecting, green live, pulsing while a tool runs), call counts and timing, and
a live log of every tool call: the tool, the model's input, the duration, and the result, with returned
images as thumbnails and errors in red. Its Tools tab lists what the model can call. The log lives only in
that browser tab.

How it works: the page keeps a server-sent events stream open at `…/s/<guid>/bridge`. Each MCP tool call is
pushed down that stream, run by the page against the simulation in its iframe with the existing
`postMessage` protocol (`{sim_call, method, args}` → `{sim_result, result | error}`), and posted back to
`…/bridge`. Image data URLs in a result (a bare `png()` result, or a field such as `observation.image`)
reach the model as MCP image content.

- **Nothing is stored.** The server holds, in memory only, which GUID has an open page and the calls
  waiting for it. No database rows or files. A GUID nobody has open is offline: its tools are still
  listed, and calls explain how to open the page. Closing the tab or **End session** ends it.
- **Anonymous.** The GUID is the only key: anyone with the link can drive that page while it is open.
  Session pages send `Referrer-Policy: no-referrer`, `Cache-Control: no-store` and `X-Robots-Tag: noindex`.
  A page reopened in another tab takes the session over, and the old tab is told.
- **Phones.** iOS freezes a background tab and drops its connection as soon as you switch apps. Each page
  load sends a tab id with its stream: when the same tab reconnects, calls that were waiting are sent to it
  again (a call that already ran is answered from the page's kept result, never run twice), and when its
  stream closes the session is held for 45 s, queueing new calls, in case it comes back. The page reopens
  its stream as soon as it is back in front.
- **Limits** per session: 4 calls at once, 120 a minute, 60 s per call; results up to 24 MB.
- **One process.** The session map lives in the Node process, so run a single instance (as on Hostinger)
  or route each GUID to the same one. Hosting access logs record session URLs; mask
  `/experiments/*/s/*` there if you want no trace at all.

### Enabling an experiment: `builtin-sims/<slug>/mcp.json`

`GET /rest/experiments/:slug` reports `mcp_enabled`. The manifest declares the tools and how each
maps to a method the simulation answers over `postMessage`:

```json
{
  "format": "phygineer-session-mcp@1",
  "enabled": true,
  "instructions": "How a model should use this simulator.",
  "tools": [
    { "name": "observe", "description": "Read the state.", "method": "observe", "args": ["$"], "readOnly": true,
      "inputSchema": { "type": "object", "properties": { "compact": { "type": "boolean" } } } },
    { "name": "reset", "description": "New episode.", "method": "reset", "args": ["seed", "task"],
      "inputSchema": { "type": "object", "properties": { "seed": { "type": "integer" }, "task": { "type": "string" } } } }
  ]
}
```

`args` lists the method's positional arguments: an input property name, or `"$"` for the whole input object.
`inputSchema` is JSON Schema (default: no input). `session_status` is added to every session. The
simulation must answer `{sim_call}` messages from its parent frame (see `builtin-sims/face-designer`);
an unknown method must still reply with an error, which the page uses to tell when the simulation is ready.

### Session helper MCP: `/mcp/sessions`

One fixed URL to add once (Streamable HTTP, no authentication), with `list_experiments`,
`create_session(experiment)` (returns a new session URL; it comes alive when someone opens it) and
`session_status(session)`.

## Hostinger Node.js Deployment

- **Entry file:** `server.js`
- **Start command:** `npm start`
- **Build command:** `npm run build` (validates the catalog)
- **Port:** Listens on `process.env.PORT` (defaults to `3000` locally), bound to `0.0.0.0` (override with `HOST`). A named pipe or socket path in `PORT` is used as-is.
- **Static files:** Served from `public/`
- **Environment variables:** none are required.
- **Publishing a change:** commit it and push to `main`; the next deploy serves it.
