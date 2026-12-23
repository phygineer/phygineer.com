# Phygineer Web OS: implementation plan

Step-by-step plan for turning phygineer.com into Phygineer Web OS. The design and every decision behind it
are in the design review: https://claude.ai/artifact/CPJjEivyF1husYKk2AgLw5. This file is the build order.
When the two disagree, update the design review first, then this plan.

## Ground rules

- **Stack stays the same.** Node 24+, Express 5, plain ES modules in the browser, no build step, no new
  runtime dependencies unless a step says so.
- **`builtin-sims/` is not touched.** Every experiment runs unchanged as an app. Anything an app needs from
  the Web OS goes through `public/kit/phy.js` and postMessage.
- **Apps stay sandboxed.** Every window is an iframe with
  `sandbox="allow-scripts allow-forms allow-modals allow-popups allow-pointer-lock allow-downloads"`
  and never `allow-same-origin`.
- **The server stores nothing.** All user data lives in IndexedDB in the user's browser. The server only
  holds, in memory, which desktops are online and the agent calls in flight.
- **Built on a `webos` branch.** `main` keeps serving the current site until the branch is merged at the
  cut-over (step 15). There is no `/os` route at any point.
- **Each step ends green.** `npm test` and `npm run build` pass at the end of every step, and each step is its
  own commit.
- **Pure logic in plain modules.** Window geometry, storage keys, store state, the access-level checks and
  the MCP tool table are pure functions that `node --test` can test without a browser. DOM code stays thin.

## Target layout

```
public/
  os/
    index.html          the one page the server returns for / and /apps/<slug>
    boot.js             startup: open storage, migrate, load catalog, draw the shell, route
    theme.css           design tokens: blue and white light theme, dark blue dark theme
    shell.css           desktop, dock, drawer, store, windows, phone layout
    state.js            one in-memory state object + change events (pure)
    storage.js          IndexedDB wrapper: kv, files, settings, desktop (thin)
    keys.js             storage namespaces and key rules (pure)
    migrate.js          one-time copy of phy-sim:<slug>:* from localStorage
    catalog.js          reads /rest/categories and /rest/experiments, builds the app list (pure)
    desktop.js          icons, free placement, folders
    dock.js             pinned apps, Apps and Store icons
    drawer.js           alphabetical app drawer, search, user folders
    store.js            browse by category, subscribe, unsubscribe
    wm.js               window manager: open, focus, drag, resize, snap, minimize, maximize, close
    geometry.js         window maths: snapping zones, clamping, cascade positions (pure)
    app-frame.js        creates the sandboxed iframe and answers the kit's messages
    files.js            Files app (first-party, not sandboxed)
    fs.js               file system on IndexedDB: paths, list, read, write, move, trash (pure core)
    backup.js           export, import, folder backup (File System Access API on Chrome)
    settings.js         Settings app, including agent confirmations
    agent.js            pairing dialog, agent badge, activity log, bridge to the server
    agent-tools.js      the OS tool table: group, name, schema, access level, needs-confirmation (pure)
    phone.js            phone layout: home grid, one app at a time, recent apps, gestures
    intro.js            first-run whiteboard animation
    sw.js               service worker
    manifest.webmanifest
src/
  os-mcp.js             the /mcp endpoint: pairing, tool groups, routing calls to a desktop
```

## Phase 1: foundations

### Step 1. Serve the shell

- Add `public/os/index.html`, `boot.js`, `theme.css` and `shell.css` with an empty desktop in the chosen
  look: minimalist, blue and white in light mode, dark blue in dark mode, following `prefers-color-scheme`
  with an override in settings later.
- In `src/app.js`, serve `public/os/index.html` at `/` and `/apps/:slug`. Keep `/experiments/:slug/sim/*`
  (apps are loaded from there) and `/rest/*` exactly as they are. The old page routes stay until step 15.
- Tests: `/` and `/apps/<slug>` return the shell's HTML; an unknown slug still returns the shell (which shows
  "app not found"); `/experiments/<slug>/sim/` and `/rest` are unchanged.
- Done when `/` shows an empty desktop and a bottom dock with Apps and Store icons.

### Step 2. Storage layer

- `keys.js`: namespaces `kv:<slug>:<key>` for app saves, `fs:` for files, `settings:`, `desktop:`. Reuse the
  existing key rule (`/^[\w.:-]{1,80}$/`) and the 512 KB value limit from `public/experiment.js` for app
  kv values; files get their own, larger limit.
- `storage.js`: one IndexedDB database, `phygineer`, with object stores `kv`, `files`, `settings`, `desktop`.
  Ask for `navigator.storage.persist()` on first run and show the answer in Settings.
- `migrate.js`: on first run, copy every `phy-sim:<slug>:<key>` localStorage entry into `kv`, mark the
  migration done, and leave the old keys in place until step 15.
- Tests: `keys.js` validation; migration logic against a fake localStorage and an in-memory store.
- Done when Learning Reels progress saved on the old site shows up in IndexedDB after opening the Web OS.

### Step 3. Catalog and app model

- `catalog.js`: fetch `/rest/categories` and `/rest/experiments`, return one list of apps with slug, title,
  icon, category, summary and whether it has its own MCP tools.
- `state.js`: subscribed apps, pinned apps, desktop icon positions, folders, open windows, settings. Every
  change goes through one `update()` that saves to IndexedDB and emits a change event.
- Reuse `public/icons.js` for app icons until the new icon set is ready.
- Tests: catalog mapping from fixture JSON; state updates and their saved form.

## Phase 2: the shell

### Step 4. Window manager

- `geometry.js` (pure): cascade position for a new window, clamp to the screen, snap zones (left and right
  half, four quarters, maximize at the top edge), restore size after unsnapping.
- `wm.js`: open, focus (z-order), drag by the title bar, resize from edges and corners, snap on drop,
  minimize to the dock, maximize, close. Positions are saved per app and reused next time.
- Title bar: app icon and name, a share button that copies `phygineer.com/apps/<slug>`, an agent badge slot
  (filled in step 11), and minimize, maximize and close.
- Motion: fluid, water-like transitions with CSS transforms only, never layout properties, and
  `prefers-reduced-motion` respected.
- Windows that aren't focused get `inert` and a `phy: 'pause'` message; the kit gains an optional
  `onPause`/`onResume` hook. Apps that ignore it keep running, so nothing breaks.
- Tests: all of `geometry.js`; snap-zone hit tests at several screen sizes.

### Step 5. Apps in windows

- `app-frame.js`: builds the sandboxed iframe for `/experiments/<slug>/sim/` and answers the kit's existing
  messages: `hello`, `store-get`/`store-set` (now from IndexedDB, same namespace per app), and `fullscreen`,
  which becomes maximize.
- Keep the message checks from `public/experiment.js`: accept a message only when `event.source` is that
  window's iframe, and reply with `'*'` because the frame's origin is opaque.
- Tests: the message handler as a pure function, given a fake window and store; a test that one app can't
  read another app's keys.
- Done when every one of the 57 apps opens in a window and Learning Reels resumes where it left off.

### Step 6. Store, desktop, dock and app drawer

- `store.js`: browse apps by the categories from `content/categories.json`, open an app's details, subscribe
  and unsubscribe. Unsubscribing asks first by default and removes the app's saved data only after that
  confirmation.
- `desktop.js`: starts empty; each subscribed app gets an icon placed freely; dropping an icon on another
  makes a folder; folders open in place.
- `dock.js`: along the bottom, always holding Apps and Store; users pin, unpin and reorder apps.
- `drawer.js`: every subscribed app in alphabetical order, a search bar at the top, and folders users make.
- Search covers app titles, summaries and categories.
- Tests: subscribe and unsubscribe state changes, folder create, merge and split, drawer sort and search.

### Step 7. Routing and links

- The shell reads `location.pathname`: `/apps/<slug>` opens that app's window, subscribing to it for this
  visit if needed and offering to keep it.
- Use the History API so opening, focusing and closing windows updates the address without reloads.
- The server returns the shell for `/apps/:slug` with the app's title and summary in `<title>` and
  `<meta name="description">`, so links shared in chats and search results still describe the app.
- Tests: route parsing; the server's per-app title and description.

### Step 8. First run

- `intro.js`: on the first visit, the whiteboard-style animation, as if someone is writing and sketching,
  with app widgets appearing one by one; it ends by inviting the user to the store.
- It plays once, can be skipped, and is replayable from Settings. Respects `prefers-reduced-motion`.

## Phase 3: files, backup and settings

### Step 9. File system and Files app

- `fs.js` (pure core over a store interface): paths, folders, list, read, write, move, rename, search, and a
  trash that deleting moves to. Emptying the trash is the only permanent delete.
- `files.js`: the Files app, a first-party window (not sandboxed), with drag and drop to and from the
  computer.
- Extend the kit and `app-frame.js` with `fs.read`, `fs.write`, `fs.list` and `fs.delete` messages. Each app
  sees only its own folder unless the user opens a file into it from Files.
- Tests: all of `fs.js`, including trash, restore and path rules; app isolation for `fs.*` messages.

### Step 10. Backup, restore and settings

- `backup.js`: export the whole desktop (state, settings, kv and files) to one file; import it back, which
  asks first because it overwrites; on Chrome, back up to a folder chosen with `showDirectoryPicker`, keeping
  the folder handle in IndexedDB.
- `settings.js`: theme, storage status, backup, replay the intro, and an Agents page (filled in step 11)
  with the confirmation toggles: permanent deletes, overwriting imports, data leaving the device,
  unsubscribing apps. All are on by default.
- Tests: export and import round trip; the import confirmation; the toggle defaults.

## Phase 4: agent control over MCP

### Step 11. The `/mcp` endpoint and pairing

- `src/os-mcp.js`, built from `src/session-mcp.js`: one Streamable HTTP endpoint at `/mcp`. Reuse its bridge
  pattern: the desktop holds an SSE stream open to the server, the server pushes tool calls down it, and the
  desktop POSTs results back. The in-memory map and the single-process constraint carry over.
- Each open desktop has a random id kept in IndexedDB and announced when its bridge connects.
- Pairing:
    1. An unpaired MCP connection can only call `pair`, which returns a short code and tells the model to
       ask the user to enter it.
    2. The user enters the code in Settings, Agents (or in the dialog the shell shows when an agent asks),
       picks an access level, and approves.
    3. The server binds that MCP session to the desktop. Revoking in Settings drops the binding at once.
- Pairing lasts as long as the MCP session. Durable pairing across reconnects (for example through the MCP
  authorization flow) is a follow-up; record the decision in the design review before building it.
- Tests: unpaired calls are refused; a wrong or expired code fails; revoke stops calls in flight; one
  desktop's agent can't reach another desktop.

### Step 12. Tool groups, access levels and safety

- `agent-tools.js` (pure): the table of OS tools by group: `desktop`, `dock`, `windows`, `store`, `apps`,
  `files`, `settings`, `backup`. Each entry has a schema, the minimum access level (view only, use apps,
  full control) and whether it needs a confirmation.
- App tools: while an app's window is open, its `mcp.json` tools appear as `apps.<slug>.<tool>` and are run
  through `app-frame.js` with the existing `sim_call`/`sim_result` messages. The server sends
  `tools/list_changed` when windows open and close.
- Confirmations: permanent deletes, overwriting imports, data leaving the device and unsubscribing apps ask
  in the Web OS unless the user switched that confirmation off.
- Activity log: every agent call with time, tool, arguments summary and result, viewable and clearable in
  Settings.
- Agent badge in the title bar of any window an agent is driving, and a desktop-wide indicator with a
  disconnect button.
- Prompt injection: tools are only ever called by the paired MCP client. Nothing inside an app or a file can
  call an OS tool, and app messages never reach `agent-tools.js`.
- Retire `/mcp/sessions` and the per-experiment session URLs at the cut-over; `list_experiments` and
  `create_session` are replaced by the `apps` and `windows` groups.
- Tests: every tool's access level; refused calls below the level; each confirmation on and off; the tool
  list changing as windows open; an app's message can't trigger an OS tool.

## Phase 5: phone, PWA and cut-over

### Step 13. Phone layout

- `phone.js`, chosen by screen width: a home grid of subscribed apps, one full-screen app at a time, a
  recent-apps switcher, smooth gestures and transitions, and a layout that adapts to any screen size.
- Same state as the desktop, so subscriptions, folders and files are shared between layouts.

### Step 14. PWA

- `manifest.webmanifest` with name, icons, theme colours and `display: standalone`.
- `sw.js`: cache the shell and opened apps for offline use; network first for `/rest`; versioned caches
  cleared on update.
- Installing also protects storage from Safari's 7-day eviction; Settings says so.

### Step 15. Cut-over

- Merge the `webos` branch into `main`.
- Redirect the old page route `/experiments/:slug` (only that exact path, not `/sim/` under it) to `/apps/:slug` and `/categories/:slug` to `/` with the store open on that
  category, so old links keep working.
- Delete `public/index.html`, `category.html`, `experiment.html`, `about.html`, `support.html`, their scripts
  and `public/styles.css`; move anything the shell still needs first.
- Rework `test/app.test.js` and `test/ui.test.js` for the new routes; remove the old localStorage keys once
  migration has run (after a few weeks live, since migration runs per browser).
- Update `README.md` and `CONTRIBUTING.md` for the Web OS.

## After the first version

- Companion browser extension (saving to a disk folder is built in, see `disk-fs.js`): automatic backups to disk, `unlimitedStorage`, "send to Phygineer", global
  hotkeys, native messaging if full disk access is ever needed. The Web OS must keep working without it.
- Wordmark and boot screen.
- Store entries that link to outside sites: open in a window when the site allows framing, otherwise in a
  new tab.
- ~~Durable agent pairing~~ (done: OAuth sign-in with desktop-held grants, `src/os-oauth.js`), and optional sync.
- More apps that read and write the shared file system.
