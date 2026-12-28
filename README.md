# Phygineer Web OS

A personal browser desktop with offline tools, games and MCP-enabled simulators.

[Phygineer Web OS](https://phygineer.com) ships with eighteen tools (PDF, Image, QR, Audio, Video and Code Studio, Notes, Sheets, Project Board, Archive Manager,
Browser, Wallpaper Studio, ScreenFlow, Recorder, Text Toolkit, Regex Tester, Date & Time and Music Composer), Docs,
14 games and three simulators.
This repository is the whole site: a small Node.js/Express server that serves the Web OS shell,
a catalog kept as JSON files in the repo, built-in simulations in sandboxed iframes, and a paired
MCP endpoint at `/mcp` that lets AI agents control an open desktop.

There is no database, no admin console and no server-side user storage: all user state, app saves,
settings and files live in IndexedDB in the user's browser. Every experiment ships in git, so what
the site serves is exactly what is in the repository.

- **Stack:** Node.js 24+ (26 LTS recommended), Express 5, plain ES modules in the browser with no build step
- **License:** [MIT](LICENSE) · **Contributing:** [CONTRIBUTING.md](CONTRIBUTING.md) · **Security:** [SECURITY.md](SECURITY.md)

## Local Development

```bash
npm install
npm run dev
```

The Web OS runs at http://localhost:3000. Run tests with `npm test`; check the catalog alone with
`npm run build`.

The tools use open-source libraries (pdf.js, pdf-lib, Mediabunny, CodeMirror, marked,
DOMPurify, ZXing, fflate, three.js, Rapier). `npm run vendor` bundles them with esbuild into each app's `vendor/`
(loaded with `<script>` tags) and `assets/` (fetched at runtime: workers and WebAssembly). The
output is committed, so the site itself still has no build step. Run it again after updating any
of those packages.

## Architecture & Routes

The shell lives under `public/os/` (`index.html`, `boot.js`, `theme.css`, `shell.css`, plus pure
state/geometry/fs/routing/tool modules). Pure logic is kept separate from thin DOM modules so
`node --test` can test it directly without a browser.

- `GET /` — serves the Phygineer Web OS shell (desktop, dock, app launcher, Store, Files, Settings, and phone layout)
- `GET /apps/:slug` — serves the shell with per-app `<title>` and `<meta name="description">`, opening that app directly
- `GET /?store=:slug` — opens the shell with the Store filtered to that category
- `GET /experiments/:slug` — redirects (`301`) to `/apps/:slug` (legacy links)
- `GET /categories/:slug` — redirects (`301`) to `/?store=:slug` (legacy links)
- `GET /experiments/:slug/sim/` and `GET /experiments/:slug/sim/*` — serves built-in simulations sandboxed
- `GET /extension.zip` — the browser extension, packed from `extension/`
- `GET /rest/*` — read-only JSON catalog API (`/health` redirects to `/rest/health`)
- `POST /mcp` — Streamable HTTP MCP endpoint; agents sign in with OAuth (with SSE bridge at `/mcp/bridge`)
- `POST /mcp/code` — the same endpoint for agents that can't sign in; they pair with a short code
- `POST /<category>/mcp` and `POST /<category>/<app>/mcp` — only the tools of those apps, such as `/tools/mcp` or `/tools/notes/mcp` (add `/code` to pair with a code)
- `/.well-known/oauth-*`, `/register`, `/authorize`, `/token` — OAuth 2.1 sign-in for agents (PKCE, no client secrets)

### Desktop, storage & PWA

- **Sandboxed apps:** Every experiment window renders an iframe with
  `sandbox="allow-scripts allow-forms allow-modals allow-popups allow-pointer-lock allow-downloads"`
  and never `allow-same-origin`.
- **Browser storage:** One IndexedDB database (`phygineer`) stores `kv` (`kv:<slug>:<key>`), `files`,
  `settings`, and `desktop`. Legacy `phy-sim:<slug>:*` entries from `localStorage` are copied once
  into `kv` on first run; old keys are left in place during the transition window so per-browser
  migration completes safely.
- **Save to disk:** In Chrome and Edge on a computer, Settings > Storage (or a studio's library pane)
  can keep the studios' and Notes' files in a folder the user picks, one subfolder per app.
  `public/os/disk-fs.js` layers that folder under `/apps/<slug>`, so Files, apps and agents use it
  unchanged. Deleted files go to `.phygineer-trash` there. Backups do not include the folder.
- **Files, backup & Settings:** The first-party Files app supports folders, search, trash/restore,
  and drag-and-drop. Settings manages light, charcoal and system themes, built-in and
  uploaded wallpapers (JPEG, PNG or WebP up to 20 MB, stored locally and included in backups),
  storage persistence, full export/import backups (plus Chrome directory backup via File System Access
  API), intro replay, agent pairing, and safety confirmation toggles.
- **Phone layout & PWA:** Narrow viewports switch to a phone home grid, full-screen app view, and
  recent-apps switcher sharing the same state. `public/os/manifest.webmanifest` and `public/os/sw.js`
  support standalone installation. On the first secure visit, keep the page open until Settings →
  Storage says **Ready offline**. The service worker saves the shell, catalog and every built-in app,
  including local scripts, lessons and data. Reloading the same origin works during an outage while
  browser storage is retained. Clearing site data removes the offline copy and local saves. Export
  a backup before clearing it. MCP pairing and external services require a connection.

When shipping shell, catalog or app changes, bump `CACHE_VERSION` in `public/os/cache.js` so the
service worker installs a fresh snapshot. Check new runtime dependencies in `src/offline.js` because
sandboxed frames cannot rely on the parent service worker to load their subresources.

### Search, shortcuts, desktops and notifications

- **Search** (⌘K, Ctrl+K, or the dock) finds apps, files (names and the words inside text files), settings
  and actions. Files are looked up in this browser only.
- **Shortcuts** are Ctrl+Alt (⌃⌥ on a Mac) and one key: arrows snap, maximize and restore a window, ` switches
  windows, W closes, D shows the desktop, B opens notifications and / lists them all.
  1 to 4 go to a desktop; with Shift they move the window there. The table is
  `public/os/shortcuts.js`. Key presses inside a sandboxed app never reach the desktop, so `/kit/appearance.js`
  recognizes the same keys and sends the shortcut's name; a test keeps the two in step.
- **Desktops**: four, each with its own windows, from the numbers in the dock. Opening something that is already
  open goes to its desktop. They live in `wm.js` and are not saved, like the open windows themselves. Phones have none.
- **Notifications** keep the last 100 messages in this browser (not in backups), show running jobs with
  progress, and hold quick settings: theme, Do not disturb, and alerts outside the tab (off until you turn
  them on). The studios report through `Studio.progress`, `Studio.output` and `Studio.notify`; other apps use
  `Phy.notify(title, { body })`. An app in front stays quiet, and one app can send at most 10 a minute.

### Personalization and widgets

Apps open maximized within the desktop work area by default. Restore returns to the last
floating position, or a centered window on first launch. **Settings → Personalization** controls
this behavior, theme and accent colors, fonts, text and icon sizes, window styling, motion,
wallpaper and dock placement. Theme JSON includes the appearance settings and mode. A full backup
also includes the wallpaper, widgets, and notes. Inter and Geist are bundled for offline use
with their licenses in `public/os/fonts/`.

Choose **Widgets** in the dock or right-click empty desktop space. On phones, switch between
**Widgets** and **Apps** in the home header. Drag a title to move a card, drag its bottom-right
corner to resize it, or use its **•••** menu. **Manage widgets** can reach obscured cards.
The clock, calendar, calculator, storage estimate, notes and built-in app widgets work locally.
Weather asks before sending a city to [Open-Meteo](https://open-meteo.com/) and refreshes every
15 minutes while open. It does not request your device location.

For **Web clipping**, enter a public HTTPS URL, choose **Load preview**, scroll the preview,
and drag a rectangle. On touchscreens use **Pan** to scroll and **Select region** to draw.
Choose **Full page** to clear the crop. The sandbox permits scripts but does not grant same-origin
access. Interaction is off by default. A clip uses fixed pixel coordinates on a 1280 × 4800
viewport, so page redesigns can shift the content. Sites that block embedding cannot be clipped.
Remote content requires connectivity. Reloading in another browser session asks before loading
a saved website again. Agent-created external widgets require explicit approval.

### App Studio: apps made by your agent

Ask a paired agent with **Full control** for an app ("make me a habit tracker"). It writes one
HTML page and calls `apps.create`; you confirm, and the app opens, is pinned to the dock and
appears in the Store under **Made by you**. The agent gets back any startup errors and can fix
them with `apps.update`. `apps.read_source`, `apps.errors` and `apps.delete` complete the set.
Installing and deleting ask first (Settings → Agents). Updates to an app you installed don't.

Made apps are kept in this browser and included in backups. In the Store, **Export** saves one as
a file (without your saved data) and **Import app** installs such a file.

Their code is untrusted, so they run more tightly than built-in apps (`public/os/user-apps.js`):

- No network, popups, downloads, nested frames, camera or microphone. A policy on an outer frame
  also stops the app from navigating itself to another site with data in the URL.
- An app reaches only its own saves (`Phy.store`), its folder in Files (`Phy.fs`), and files you
  open in it. It cannot call OS or agent tools.
- **Known limit:** browsers offer no way to block `<link rel="preconnect">`, so a hostile app
  could still signal a server by opening a bare connection. The WebRTC block relies on Trusted
  Types, which older browsers lack. Install only apps you trust with the files you open in them.

`npm test` skips the browser tests unless it finds Chrome: CI uses the installed one, and locally
you can set `CHROME_PATH`. They attack the sandbox and run the whole flow over MCP.

### Browser: a web browser your agent can use

Open **Browser** and ask a paired agent (**Use apps** or **Full control**) to look something up. Its tools open
pages, read an outline with a ref for every link and field, click, type, scroll, manage tabs, run JavaScript,
take screenshots, read the console and the page's requests, and work inside embedded pages. You see each step in the window, and **Pause agent** stops it. You can browse there yourself too.

Both of you can **mark up a page**. The agent draws boxes, arrows, highlights and numbered notes with `annotate`; you
press the pencil, drag a box or click something, and add a note. The agent reads your marks with `annotations`. Marks
stay on their element as the page moves, show in screenshots, and go when the page is left.

It needs the **[Phygineer extension](extension/)** for Chrome or Edge on a computer, which Settings and the app offer as a download. Browsers do not let one site read
another, so the extension loads each page on the visitor's own computer. **This server never loads web pages for anyone.**
The app shows the page's HTML in a sandboxed frame with a small script of its own inside
(`builtin-sims/browser/assets/page.js`). That has consequences:

- **Pages load without your sign-ins.** The extension never uses your browser's cookies; the app keeps its own in memory until it closes.
- **Signing in is not supported.** Forms with a password field are not sent.
- **A paired agent sees what it opens.** What its tools read, including screenshots, goes to the agent through this server like every tool call.
- **Some sites do not work**: those that answer with a robot check (Cloudflare's, for example), and web apps that depend on
  storage that lasts. Scripts read the page's address through a stand-in, so most others do. Embedded pages get no
  cookies. A page that its scripts wipe is shown again without them.
- **Words typed in the address bar** go to Marginalia, a small independent search engine, because the large ones refuse
  this app. Its results are thinner. Change `SEARCH` in `builtin-sims/browser/core.js` to use another.
- Screenshots are redrawn from the page, so gradients, video and web fonts can differ.
- To use the extension with your own copy of this site, change `matches` in `extension/manifest.json`.

### Exporting a Humanoid Simulator video

Press the red button (or Enter in Play), perform, and press it again. The take opens in a timeline
where you can move, add and remove moves, choose cameras, trim and change the speed. **Make video**
saves an MP4 under `/apps/humanoid-simulator/` in this browser, and the message that follows can
open it in Video Studio. Agents do the same with the `takes` tool. The file limit is 16 MiB.

## Docs

The **Docs** app holds the guide to the desktop and a reference of every MCP tool, with parameters and an example. People
and agents can search it, and add pages of their own (Markdown files in `/apps/docs`). The guide is in `content/docs/`.
The tool reference comes from the definitions the server uses. After changing a tool, an app or a guide page, run
`npm run docs`; a test fails when `builtin-sims/docs/content.js` is out of date.

## Content

### Categories: `content/categories.json`

```json
{
  "format": "phygineer-categories@1",
  "categories": [
    {
      "slug": "games",
      "name": "Games",
      "title": "Games",
      "description": null,
      "icon": "gamepad",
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
  "slug": "ludo",
  "name": "GAM-09",
  "title": "Ludo",
  "category": "games",
  "summary": "…",
  "icon": "gamepad",
  "status": "active",
  "difficulty": "foundational",
  "equation": null,
  "sort_order": 1,
  "enabled": true
}
```

- `mcp.json` (optional) exposes app-specific tools when the app's window is open; see below.

`category` must be a slug in `content/categories.json`, and `slug` (if given) must match the folder.
`status` is `active`, `draft` or `archived`; `difficulty` is `foundational`, `intermediate` or
`advanced`; `enabled: false` hides the experiment and stops its page being served.

The catalog is read once at startup. A folder with `index.html` but no valid `experiment.json`, or
an unknown category, fails `npm test` and `npm run build`, so a broken file stops a deploy rather
than the live site.

Pages are served from `/experiments/<slug>/sim/…` with a `sandbox` CSP header and no
`allow-same-origin`: they can load their own files and CDN scripts, but cannot use cookies,
`localStorage` or the site's API directly. `experiment.json` and `mcp.json` are not served.

### The lab kit

Every Store app sets `data-app` to its slug and `data-group` to its category on the root HTML element.
Load `/kit/app.css` after app styles and defer `/kit/appearance.js` for live Web OS font and accent changes.
Tools load `/kit/studio-ui.css` and `/kit/studio-ui.js` (see below) before their own files.
The offline packager embeds these resources and their fonts. Keep scene and board styling local.
Additional shared components include the following files.

- `/kit/phy.js`: range-slider fill, tabs, `[data-phy-fullscreen]` buttons (which maximize the
  window), optional `onPause`/`onResume` hooks for unfocused windows, `store-get`/`store-set`
  messages backed by the app's isolated IndexedDB namespace, and `fs.read`/`fs.write`/`fs.list`/
  `fs.delete` messages scoped to the app's own folder (unless a file is opened into it from Files).
- `/kit/phy.css`: the dark lab kit (`.phy-bar`, `.phy-layout`, `.phy-panel`, `.phy-btn`, `.phy-tabs`,
  `.phy-stats`, `.phy-log`, …). `/kit/studio.css` is the shared layer of the 3D agent simulators
  (Humanoid, Face Designer, 3D Simulator).
- `/kit/project.js` (`Studio.useProject`): editable project files (`.videoproject`, `.audioproject`) that keep
  the steps and the original files together, plus the `Autosave` copy. Browser storage holds files up to
  16 MiB; larger projects are downloaded, or saved normally when a folder on disk is connected.
- `/kit/studio-ui.css` and `/kit/studio-ui.js` (`window.Studio`): the layout and helpers shared by
  the tools: top bar, side panel, empty and drop states, buttons, toasts and progress; file pick,
  whole-window drop and download; `host` for Files (`read`, `write`, `list`, `remove`, and
  `onOpen` for files opened with "Open with…"); `saveToFiles`; `workerFromAsset` (sandboxed
  apps can only start classic workers from blob URLs); and `tools(api)`, which answers the
  `mcp.json` tool calls.

All `postMessage` replies in `public/os/app-frame.js` verify `event.source` against the expected
window's iframe and reply with `'*'` because the sandboxed frame origin is opaque.

## REST API

Read-only JSON under `/rest`:

- `GET /rest/health`: status, catalog counts, Node version and uptime (`/health` redirects here)
- `GET /rest/categories?q=` and `GET /rest/categories/:slug`
- `GET /rest/experiments?category=&q=&status=&difficulty=&page=&limit=` (limit up to 50)
- `GET /rest/experiments/:slug`, with `builtin_sim`, `mcp_enabled` and `mcp_tools` (name, title,
  description, read_only)

Hidden categories and experiments are never returned.

## Projects, apps, and workspace agents

Open the desktop search and choose **Projects** to create or reopen a project folder.
The desktop remembers its app windows and open documents across reloads. Files can
open a document in an installed app with **Open with…**. Use the search palette to
find filenames and indexed text in the active workspace.

Choose **Pair workspace agent** in Projects for code pairing, or keep the workspace
limit selected on the OAuth consent screen. A scoped client gets workspace
resources and tools for listing, searching, reading, and proposing direct file
writes. The desktop asks before executing a scoped MCP write. **Workbench demo**
runs a deterministic local research workflow with reviewable file changes.

Open **Library** in the dock to find, open and favorite apps, and to install, update,
roll back or uninstall a `phygineer-package@1` ZIP. Its permissions can be turned off there
at any time. Packages run in the same sandbox as user-created apps. To write one, see
[App packages](docs/webos/app-packages.md).
The optional browser companion saves pages, links, files and tab sets into the project
you choose. **Library → Browser companion** shows its state and works without it, by hand.
Settings can download or restore a `.phybackup` file that includes large browser
files. Existing JSON backups remain importable.

See [the release report](docs/webos/release-report.md) for what was tested, and for known gaps.

## Agent Control over MCP (`/mcp`)

Phygineer Web OS exposes a Streamable HTTP MCP endpoint at `/mcp`. Add `https://phygineer.com/mcp`
as a connector in your agent (Claude, Claude Code, Cursor, …) and sign in:

1. Each open desktop keeps an SSE bridge open at `/mcp/bridge` using a random desktop id stored in
   IndexedDB. Tool calls are pushed down the stream, executed in the browser, and POSTed back.
2. **Signing in (durable).** The agent's sign-in opens the Web OS in your browser, which asks you to
   connect it and pick an access level (`view`, `use_apps`, or `full`). The approval creates a
   random grant that this browser's desktop keeps in IndexedDB (never in backups) and announces
   when it connects. The agent's token works only while the desktop it names announces that grant,
   so the connection survives reconnects and server restarts, and **Remove** in **Settings → Agents**
   cuts the agent off at once. Tokens, codes and client ids are sealed with AES-256-GCM under
   `OAUTH_SECRET` (see `src/os-oauth.js`); the server stores nothing.
3. **Pairing with a code.** Agents that can't sign in use `/mcp/code`: an unpaired session can only
   call `pair`, which returns a short code to enter in **Settings → Agents** (or the pairing dialog).
   That pairing lasts as long as the agent's session.
4. OS tool groups (`desktop`, `widgets`, `dock`, `windows`, `store`, `apps`, `files`, `settings`, `backup`,
   `notifications`)
   are enforced by access level and confirmation toggles (permanent deletes, overwriting imports,
   data leaving the device, unsubscribing apps — all on by default).
5. While an MCP-enabled app window is open, its `mcp.json` tools appear dynamically as
   `apps.<slug>.<tool>` and run via the existing `sim_call`/`sim_result` `postMessage` protocol.
   Many MCP clients read the tool list only once per conversation, so two tools are always listed
   (with `use_apps` or `full`): `apps.tools` lists the tools of open apps and `apps.call` runs one.
   An agent can open an app and use it without reconnecting.
   Nothing inside a sandboxed app or file can invoke OS tools.

6. **Smaller addresses.** `/<category>/mcp` and `/<category>/<app>/mcp` serve only `status` and the tools of
   those apps (`src/mcp-scopes.js`). They come from the catalog and each app's `mcp.json`, so a new app with
   tools gets its address by itself; apps without tools answer 404. The tools are listed while the app is
   closed, and a call opens it. A sign-in works only at the address it was made for, and the desktop checks
   the limit again before it runs a tool.

Desktop connections and calls in flight are held in memory for a single Node process; no user data
or pairing state is stored on the server. The legacy `/mcp/sessions` endpoint and `/experiments/:slug/s/:guid` session URLs were
retired at the Web OS cut-over.

### Enabling an experiment: `builtin-sims/<slug>/mcp.json`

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

`args` lists the method's positional arguments: an input property name, or `"$"` for the whole input
object. `inputSchema` is JSON Schema (default: no input). The simulation must answer `{sim_call}`
messages from its parent frame (see `builtin-sims/face-designer`).

## Hostinger Node.js Deployment

- **Entry file:** `server.js`
- **Start command:** `npm start`
- **Build command:** `npm run build` (validates the catalog)
- **Port:** Listens on `process.env.PORT` (defaults to `3000` locally), bound to `0.0.0.0` (override with `HOST`). A named pipe or socket path in `PORT` is used as-is.
- **Static files:** Served from `public/`
- **Environment variables:** none are required.
  - `OAUTH_SECRET` (recommended): a random string of at least 16 characters that seals agent sign-ins.
    Generate one with `node -e "console.log(require('crypto').randomBytes(32).toString('base64url'))"`.
    Without it the server creates one in `~/.phygineer/oauth-secret` on first start. Changing it
    signs every agent out.
  - `PUBLIC_URL`: the site's public address, used in OAuth metadata (default `https://phygineer.com`;
    set it when you host your own copy, or to `http://localhost:3000` for local development).
- **Version numbers:** raise the version in `package.json` (`npm version minor --no-git-tag-version`) and `OS_VERSION` in
  `public/os/version.js` together. Settings shows it, and once it is on `main` GitHub makes a release with that number.
- **Publishing a change:** commit it and push to `main`; the next deploy serves it.
