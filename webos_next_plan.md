# Phygineer Web OS next release plan

## Product outcome

Make Phygineer a local-first web desktop for everyday research, documents, data, and creative work. Users can open a project, use multiple apps on its files, delegate a bounded task to an agent, review the result, and resume offline after reloading. An optional Chrome/Edge companion adds browser integrations. The existing MCP relay connects outside agents to an open desktop.

The plan starts from `e88044804fceb90b5afd40b9463c99716cca4d0f`. This document defines the next releases and assigns work to 15 implementation lanes plus an integration lead. One lead can run 10–12 lanes at a time by postponing the gated lanes.

## Implementation status

The first integration lands the A01–A10 modules and connects Projects, document
handles, local indexing, scoped MCP, package installation, extension clipping,
and browser backups to the desktop. The browser acceptance test covers a scoped
MCP resource, a reviewed PDF brief, and offline restoration. The built-in
Workbench uses a deterministic demo provider. A general model provider,
production job scheduler, spreadsheet, and full code editor remain future lanes.
The work packages below record the wider release goals, including any remaining
acceptance criteria.

### Release targets

| Release | User-visible outcome | Ship criteria |
| --- | --- | --- |
| R1 · Projects and documents | Open a local project, edit Markdown, preview PDFs and images, search files, recover unsaved work, and restore the desktop offline. | Research workspace survives offline reload, stale writes surface a conflict, and a current backup restores workspace and files into a fresh profile. |
| R2 · Agent workbench | Run a scoped agent task, review proposed changes, apply them, and inspect activity. An outside MCP agent can use the same project operations. | A deterministic agent fixture reads an allowed PDF excerpt and proposes a Markdown brief. No write occurs before approval. Revocation and out-of-scope access fail at execution. |
| R3 · App platform and browser companion | Install an offline app package with a file handler and typed commands. Clip from a browser tab into a workspace. | Package upgrade and rollback preserve document access and app data. Clipping is explicitly initiated and can run with the minimum supported grant. |
| R4 · General-purpose toolkit | Work on larger media, CSV data, code, and queued jobs. Use local inference where supported. | Large-file backup round trip succeeds, an interrupted job recovers safely, and a supported device completes a scoped local-model run offline after model installation. |

### Technical boundaries

- Keep the vanilla ES module desktop, Node 24+ and Express hosting, and existing catalog/build workflow. Use the repository’s asset vendoring approach when a new dependency is justified.
- Execute filesystem, indexing, app, and job operations in the browser. Keep user files, project state, job records, and permission grants on the device. The existing MCP relay may carry authorized request and result payloads in memory. A remote model or outbound MCP connector is a separate user-approved network destination.
- Keep extension privileges behind named desktop-to-extension methods. Keep package code inside opaque-origin app frames, preserving built-in app compatibility. Browser permissions, device access, and authenticated browsing remain separate capabilities.
- Treat reload, offline, quota failure, tab suspension, permission revocation, old data, and multiple open tabs as ordinary operating conditions. A web background job may pause when the desktop is unavailable. Imported projects, files, web pages, app output, and tool results are data; their contents grant zero authority.
- Native helpers, arbitrary shell execution, unrestricted browser automation, cloud storage, and multi-user sync are outside this release train.

## Repository map and integration risks

| Existing code | Build on it |
| --- | --- |
| [boot.js](public/os/boot.js), [wm.js](public/os/wm.js), [state.js](public/os/state.js) | The shell already has four desktops and owns app opens, file opens, and agent handlers. The integration lead owns composition wiring. |
| [fs.js](public/os/fs.js), [disk-fs.js](public/os/disk-fs.js), [storage.js](public/os/storage.js), [backup.js](public/os/backup.js) | Files already span browser storage and a user-selected disk folder. Browser files have a 16 MiB limit. Preserve path, Trash, and backup behavior across new storage. |
| [app-frame.js](public/os/app-frame.js), [phy.js](public/kit/phy.js), [user-apps.js](public/os/user-apps.js) | The iframe bridge already delivers file-open messages and app storage. User apps already support single HTML import and export. |
| [agent-tools.js](public/os/agent-tools.js), [agent.js](public/os/agent.js), [os-mcp.js](src/os-mcp.js), [os-oauth.js](src/os-oauth.js) | Keep access levels, pairing, confirmations, and `apps.tools`/`apps.call`. Add scoped permissions at the browser dispatch boundary. |
| [sw.js](public/os/sw.js), [cache.js](public/os/cache.js), [offline.js](src/offline.js) | New boot-time files and runtime assets need offline packaging. Existing service worker tests cover shell and app caching. |
| [extension](extension/README.md), [extension bridge](public/os/extension.js) | Extend the existing named-method companion. Its current Browser feature already requests broad host access. Scope new integrations independently. |

## Dispatch and merge sequence

The lead owns the integration branch, cross-lane contracts, shared wiring, and release checks. Each agent uses its own branch and worktree from the same approved integration commit. Agents on separate subscriptions need distinct folders or clones. For remote agents, provide the same committed baseline and share commits or PRs through an authorized remote. Never copy an entire worktree over another agent’s changes.

1. **G0 · Contracts.** Lead lands API and fixtures for document handles, filesystem change events, workspace records, authorization, and package manifests. Assign owners before touching shared modules. Contract-only branches can stub adapters and verify behavior using fixtures.
2. **Wave A · Start 10 lanes.** Dispatch A01–A10. A01–A05 build the R1 interfaces and workflow. A06–A10 build policy, protocol, UI fixtures, package parsing, and the extension contract on isolated modules. Consumers may use fixture adapters while waiting for implementations.
3. **G1 · R1 integration.** Merge A01–A05 in this order for live wiring: storage, documents, workspaces, search, Notes/PDF. Lead demonstrates the offline workflow and restores a legacy backup before enabling the release.
4. **Wave B · Start gated lanes.** Dispatch A11–A15 as their dependencies land. A11 may start once provider and dispatch contracts freeze. A12–A14 may start on package fixtures. A15 can start acceptance infrastructure after G0.
5. **G2 · R2 integration.** Merge authorization before enabling agent calls, then MCP and the workbench. Pair against the real endpoint. Exercise approval, revocation, cancellation, stale revisions, and local persistence in the same browser workflow.
6. **G3 · R3 integration.** Land the package registry and app permissions, then the extension workflow. Verify offline install, update, rollback, and compatibility with older extension versions.
7. **G4 · R4 integration.** Land jobs, local inference, and productivity apps. The lead runs the full release matrix on a clean profile and an upgraded profile.

Shared-file ownership during parallel work:

| Files | Writer |
| --- | --- |
| `public/os/boot.js`, shared settings/navigation surfaces, `package.json`, `package-lock.json`, `public/os/sw.js`, `public/os/cache.js`, `src/offline.js` | Lead. Other lanes deliver a wiring recipe with imports, configuration, and cache assets. |
| `fs.js`, `disk-fs.js`, `storage.js`, `backup.js`, `keys.js` | A01 |
| `files.js`, `app-frame.js`, `public/kit/phy.js` | A02. A09 submits package integration through A02 or the lead. |
| `wm.js`, `state.js`, `desktop.js` | A03 |
| `search.js`, `desktop-tools.js` | A04 |
| `agent.js`, `agent-tools.js` | A06 |
| `src/os-mcp.js`, `src/os-oauth.js` | A07 |
| `user-apps.js` | A09 |
| `extension/`, `public/os/extension.js` | A10 |
| New app and feature modules | Respective lane. Lead owns catalog and shared asset changes requested by lanes. |

## G0 interface decisions

These are proposed shapes for the lead to freeze in the integration branch. They are new APIs; the existing APIs stay available during migration.

- **Files and revisions.** File metadata carries a canonical path, MIME type, byte length, and opaque revision. Reads can return a stream or bounded range. On an overwrite, a caller can require an expected revision and receive a conflict with current metadata. For mounted disk files, explicitly document the strength of external-change detection. File change events emit after commit, identify create/write/move/trash/restore operations, and let the index rebuild if events were missed. Large binary payloads use staged OPFS objects whose metadata becomes visible only after commit. Startup can clean orphaned objects and recover interrupted migrations.
- **Document handles.** Host-owned opaque handles identify an authorized file or new document and contain a mode and revision. Bind handles to the app instance. The iframe can request open/save/Save As through the host. Raw paths supplied by app code confer no access. Keep legacy file-open messages and per-app storage alongside the new SDK.
- **Workspaces.** Stable IDs scope roots, recent documents, pins, and restorable window state. Store layout schema version and app-specific document references. A missing app, moved file, or detached disk folder gets an actionable placeholder. Define the relationship between project workspaces and the existing virtual desktops before implementing UI.
- **Action dispatch.** One browser-side entry point accepts a tool name, validated arguments, caller context, and cancellation signal. Caller context is derived from the trusted session and includes workspace scope, grants, and identity. Apply authorization after path normalization and before side effects; recheck when executing staged actions. Use stable error codes and consistent structured results. Return conflict and partial progress information explicitly.
- **Agent changes.** A proposal contains an ID, scoped operations, base revisions, and reviewable summaries. On apply, preflight revisions, surface per-operation outcomes, and persist enough history for recovery. Retries use stable run/action IDs. Limit the first release to operations with defined rollback or clear partial-apply semantics.
- **Packages.** A versioned manifest declares stable ID, version, entry point, assets, file handlers, commands, and requested permissions. Define archive size and expansion limits, relative-path rules, and installation state. Stage and validate updates before activation; define how app-data migrations affect rollback.
- **Job and provider interfaces.** Jobs have typed handlers, durable IDs, progress, cancellation, and explicit recovery semantics. The provider interface streams text and tool-call requests. The desktop authorizes each request through the same action dispatcher. A provider never receives permission to execute tools directly.

## Agent work packages

Use each row as the task-specific part of the dispatch prompt below. Paths in this section identify ownership or integration points; the lead may approve a different path after reviewing the contracts.

| Lane | Deliverable and dependencies | Acceptance evidence |
| --- | --- | --- |
| **A01 · Storage and recovery** | Own filesystem, disk adapter, storage, and backups. Add revision checks and change events, then an OPFS binary backend and streaming backup format. Sequence R1 metadata before R4 large files. Depends on G0. | v1 backup and existing saves load, stale revisions reject, interrupted writes keep a readable revision, mount loss is explicit, and a representative 100 MiB file restores byte-for-byte where quota permits. |
| **A02 · Document services** | Own Files, the frame bridge, and SDK. Implement handler selection, Open With, host-issued handles, Save As, recent documents, and dirty-state hooks. Work against A01 fixtures first. | Two apps can open the same file, the second stale save reports a conflict, a separate iframe cannot reuse a handle, and legacy file-open flows still work. |
| **A03 · Workspaces and session restore** | Own workspace model plus window/state changes. Restore window layouts, document references, pins, and the active project. Coordinate document identifiers with A02. | Two project roots remain separate, layout and focus recover after reload, and disconnected mounts and missing apps resolve safely. Test phone layout with the same data. |
| **A04 · Local search** | Build incremental filename/content indexing with worker adapters, snippets, and palette integration. Start with text and Markdown; use A05 PDF extraction. Depends on A01 change events and A03 roots for live integration. | Search works offline after restart. Moves, trash, restore, missed events, and rebuilding are covered. Agent queries apply the same root scope. |
| **A05 · Notes and PDF workflow** | Reuse Notes and PDF Studio. Add shared document open/save to Notes and a bounded PDF text extraction adapter with progress and cancellation. Coordinate with A02 and A04. | Open a real fixture through Files, extract a selected range, create a Markdown brief, edit and save it through Notes, then reopen the original and brief offline. |
| **A06 · Authorization and action dispatch** | Own the browser action boundary. Preserve legacy tools and implement per-root read/write grants, expiry, revocation, output limits, and audit redaction. Write synthetic authorized and denied fixtures for A07–A08. | Table-driven tests cover paths after canonicalization, expired grants, reauthorization at apply, mounted roots, access-level compatibility, and audit records without raw document text. |
| **A07 · MCP resources and actions** | Add workspace resources and stable workspace tools through the current transport. Preserve OAuth/code pairing and app-tool discovery. Add typed results, pagination and compatibility for clients that use tools only. Depends on A06 to enable execution. | Pair two agents with distinct scopes; verify resource reads and tool calls cannot cross scopes. Cover an agent client that ignores dynamic tool list updates and a desktop disconnect mid-call. |
| **A08 · Agent workbench** | Build task input, selected context, streaming run activity, cancel, staged changes, diff review, apply/decline, and history. Start with a deterministic provider fixture and integrate A06. | Cancel leaves unapplied proposals inert. Approved changes appear in Files. An intervening edit yields a visible conflict. Run history restores after reload without duplicating writes. |
| **A09 · App package platform** | Own package parser, install registry, update/rollback, file handler and command registration. Keep `phygineer-app@1` import. Start on fixtures, then wire A02 and A06. | Install offline, reject unsafe paths and oversized expansion, update and roll back a package, preserve old single-file apps, and verify requested capabilities against current grants. |
| **A10 · Companion clipping** | Add a user-triggered clip action for URL, title, selected text and, where feasible, a selected image. Desktop routes the clip into a chosen project inbox. Use named bridge methods and versioned messages. | Test missing and older extensions, permission denied, two open desktops, duplicate delivery, and offline inbox import. Clip stays local until the user explicitly sends it elsewhere. |
| **A11 · Local model and provider adapter** | Implement worker-based inference with explicit model download, storage status, device capability detection, cancellation, and removal. Gate on A08 provider contract and A06 dispatch. | Fixture covers unsupported devices. On a supported device an installed model completes a bounded run offline. Model failure presents recovery without switching to a network provider. |
| **A12 · Job runner and automation** | Add durable foreground jobs, progress, cancellation, checkpoints, single-job ownership across tabs, and user-triggered workflows. Implement PDF indexing and one batch export from existing apps. Depends on A01/A06. | Simulate reload, cancellation, and competing tabs. Recover without double commits. Show whether each interrupted job can resume or must restart. |
| **A13 · Spreadsheet and data viewer** | Ship a local CSV/TSV viewer-editor with type preview, sort/filter, formulas within a documented subset, and CSV export. Register handlers and typed commands through A02/A09. | Quoted and multiline CSV fields round-trip. Large previews remain bounded, and document edits obey revisions. Render imported cell text as data and define safe export behavior for formula-like values. |
| **A14 · Code editor and app developer tools** | Add text/code editing, local project search integration, sandbox preview, logs, package validation and export. Reuse CodeMirror where appropriate. Depends on A02/A09. | Create and preview a package offline, edit project files with conflict detection, and export a package that reinstalls with the same app ID and declared handlers. |
| **A15 · End-to-end acceptance and performance** | Own release scenarios, fixtures, upgrade/offline profiles, accessibility and device matrix, and regression triage. May start after G0; do not duplicate unit coverage written by feature owners. | Record per-release results on the same checked-out commit. Publish reproducible commands, device/browser, fixture names, elapsed timings, and blockers. Track per-release behavior on keyboard, handheld layout, and no-extension paths. |

## Copy-paste dispatch prompt

> Implement lane **Axx** in `webos_next_plan.md` from integration commit **<sha>**. Read its deliverable, G0 contracts, and file ownership table. Use a dedicated branch and worktree. Preserve existing data and entry points. Use fixtures for dependencies that have not landed. If a shared contract needs to change, send the lead the exact proposed shape and keep working on independent pieces. Keep edits within your lane. For lead-owned wiring, deliver the import paths, initialization order, feature entry points, offline assets, and required migration behavior. Add focused regression coverage for the lane’s acceptance criteria. Run the affected tests, `npm run build`, and `git diff --check`. Report the commit, changed paths, exact test results, skipped checks, dependency status, and a reproducible demo. Leave merging and deployment to the lead.

Example local setup after the lead creates and commits G0:

```sh
git worktree add -b webos/a02-documents ../phygineer-webos-a02 <g0-sha>
cd ../phygineer-webos-a02
npm ci
npm run build
```

Pin the start SHA in each agent brief. Use short reviewable commits. Integrate dependencies in order, then have consumers rebase or merge from the integration branch and replace fixture adapters with the real interface. Keep activation behind capability checks until end-to-end verification passes.

## Release verification

Run `npm run build`, `npm test`, and `git diff --check` on the integration commit. The browser harness may skip when Chrome is unavailable; set `CHROME_PATH` when needed and confirm the relevant tests executed. Report tested browsers by release and track any fallback path separately.

| Scenario | Required proof |
| --- | --- |
| Fresh and offline profiles | Install PWA, confirm offline readiness, create/reopen a workspace with network disabled, and exercise core apps after a reload. |
| Upgrade and restore | Open a pre-upgrade profile and import an old backup into a clean profile. Check files, app data, settings, Trash, and offline readiness after the service worker updates. |
| Multi-tab and recovery | Concurrent edits produce conflict or serialization as specified. Interrupt a migration, a job, and a package install using fixtures. Verify each recovers in its documented state. |
| Auth and scope | Exercise direct UI, paired MCP, and the local workbench. Denied calls leave storage unchanged. Audit shows caller, action, target summary, and outcome. |
| Browser companion | Verify no-extension, supported, and older versions. Check that a clip requires the intended user interaction and lands in the selected inbox. |
| Accessibility and handheld | Complete open, edit, save, search, agent review, and cancellation with keyboard and with a handheld viewport. Confirm focus recovery, status feedback, and reduced-motion behavior. |
| Performance | Record launch, project restore, search, write, and backup timings on named hardware. Use a synthetic 1,000-file workspace and a 100 MiB binary fixture to expose scaling regressions. Record baseline before selecting tighter budgets. |

### Deferred backlog

- **Outbound MCP connectors.** Add read-only, explicitly configured remote Streamable HTTP connectors after R2 stabilizes. Scope destinations and credentials, honor browser CORS, and let the user review data transfers. In-browser stdio connector support would require a separate native process and is outside this plan.
- **Browser extras.** Add capture of explicitly selected downloads and a tab bundle that can reopen a research session after clipping is stable. Each needs an independent UI and permission review.
- **More daily apps.** Add an archive manager, offline project board, calendar with local import/export, and a SQLite data viewer after the file and package APIs have two production consumers.
- **Advanced storage and automation.** Add project snapshots and scheduled jobs after recovery semantics are proven. Define schedule behavior while the desktop is closed before promising unattended runs.
