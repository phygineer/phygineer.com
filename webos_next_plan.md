# Phygineer Web OS product and delivery plan

**Implementation baseline** · `28ca6bc` on `main`. This is the dispatch plan for the next release.

## The release people should see

Opening Phygineer lands on **Home**. The dock has a visible project switcher and Agent button. Home shows recent projects, recent documents, the capture inbox, and actions to create a document, workbook, or code project. A new user can start with a sample research project in one click. The existing desktop remains available as a first-class view with its windows, widgets, and favorite apps.

Selecting a project opens a workspace with a persistent folder sidebar, tabs for open documents, and a detail pane for previews or agent runs. A user can keep a PDF and editable document side by side, inspect a spreadsheet, drag an asset into a code project, or return to the windowed desktop with the same files and project. The active project and open work restore offline.

The Agent panel has a model picker, explicit context chips, live progress, a review queue, and run history. A person can ask a supported model to build a workbook from several CSVs, inspect the changes, and apply them. A paired MCP client can work with the same project and permissions. Installed apps can contribute file handlers and typed commands to the OS.

The release must feel complete through visible navigation. The default dock and Home must surface Projects, Files, Apps, and Agent. Use coherent layout, keyboard navigation, and app chrome across the desktop. A previously used project is two actions or fewer from Home. A small-screen layout gives the project and the current document full-width views, with the agent available in a drawer.

## Product surfaces

| Surface | Full release scope | First shippable cut |
| --- | --- | --- |
| **Home and project shell** | Project switcher, recent and pinned items, templates, quick create, inbox, familiar windowed desktop, responsive project sidebar and document tabs. | Home, switcher, seeded Research and Data templates, responsive project view, saved tabs, keyboard and dock entry points. |
| **Files and search** | Tree and list views, multi-select, rename/move, drag and drop, breadcrumbs, quick preview, open with, file history, project and global search, filters and result snippets. | Reliable document open, breadcrumbs, preview, multi-select and Trash. Search Markdown, text, PDF, code and CSV in the active project. |
| **Documents** | Evolve Notes into a document workspace with outline, split Markdown preview, internal links, autosave, version recovery, print/PDF and Markdown export. | Edit a project document with autosave and conflict recovery. Export Markdown and print a clean copy. |
| **Sheets** | Editable workbook with sheets, sort/filter, formulas, charts, CSV/TSV import and export, and a browser-persisted workbook format. | Grid edit, multiple sheets, bounded formulas such as SUM/AVERAGE/IF, sort/filter, line and bar charts, clipboard and import/export. |
| **Code Studio** | Project tree, editor tabs, search, syntax highlighting, local HTML/CSS/JS preview, console, package authoring and export. | Create and open a static web project, edit and preview it inside a sandbox, see console output, export a ZIP or app package. |
| **Research** | PDF and document split view, PDF text and citations, source inbox, clip provenance, image and media inspection. | Open PDF Studio beside a document, search extracted text, pin a passage to agent context, and open the source page from a citation. |
| **Agent** | Real local and explicitly configured remote models, context picker, results as a plan and change proposals, multi-file diff, cancel/retry, history, review and undo. | One real remote provider and one supported local model path. An actual model completes a task from UI, with review before writes and a clear unsupported-device state. |
| **Automation** | Local jobs, workflow steps, templates, progress, queue, cancellation, resumability and run history. | A visible job center with PDF indexing, batch asset export, and a user-started import/transform workflow. |
| **Apps and extensions** | App Library, app install/update/uninstall/rollback, capability manager, typed commands, optional browser clipping and workspace tab sets. | Package lifecycle from visible UI, file associations, a working package command, and companion clipping into an explicitly selected project. |
| **Additional apps** | Project Board with tasks linked to documents, Archive Manager with ZIP preview/extract/create, and a local SQLite data viewer. | Board and Archive Manager ship after the core demo flows are green. SQLite viewer follows the same package and file contracts. |

### Four demos that define release acceptance

1. **Research.** Start from Home. Create a Research project, clip a page, import a PDF, place PDF Studio and Documents side by side, and ask a real model to draft a brief with file and page citations. Review and apply the change, close the tab, reopen offline, and recover both documents and their layout.
2. **Data.** Drop two CSVs into a Data project, open them in Sheets, clean the data, add a formula and chart, and export the result. Ask the agent to propose a second sheet. An intervening manual edit produces a conflict during approval and preserves both versions for review.
3. **Build.** Open a Code project, edit three local files, run the preview, inspect console messages, and package the result as an installable offline app with a declared file handler and command. Install it from App Library, open a file through the handler, update it, and roll it back.
4. **Daily work.** Recover a deleted file, move a group of files between project folders, queue a batch export, cancel one job, and reopen another after a reload. Read run history, undo a reviewed write, and export and restore the workspace in a fresh browser profile.

Each demo must start from the normal desktop URL and use visible controls. Fixture providers and seeded databases can support automated tests. A release demo must also run against the real integrated path.

## Architecture and rules for agents

- Extend [boot.js](public/os/boot.js), [wm.js](public/os/wm.js), and [workspaces.js](public/os/workspaces.js) through explicit integration hooks. Keep the desktop, phone layouts, built-in games, and deep links functional. Give workspace tabs a stable document identity independent of transient iframe handles.
- Reuse [documents.js](public/os/documents.js), [doc-store.js](public/os/doc-store.js), [search-index.js](public/os/search-index.js), [packages.js](public/os/packages.js), [dispatch.js](public/os/dispatch.js), and the [Phy SDK](public/kit/phy.js). First-party apps use those same contracts where practical. Route file drops, Open With, Search, and agent artifact links through one host document opener.
- Keep files, projects, approvals, model settings, and job records in browser storage. Use OPFS for large payloads and IndexedDB for metadata. Support import/export without the browser companion. Retain compatibility with existing backups and app formats.
- Keep the app iframe sandbox. Code preview runs in its own opaque-origin frame with network access disabled by default. App commands operate on capabilities and explicit document handles. The companion adds named, separately permissioned browser operations and remains optional.
- Keep the existing MCP relay for external clients. The desktop authorizes every operation against the live grant. MCP resources return bounded data; tools return stable document/revision references and typed failures. The local agent uses the same dispatcher. Provider requests and connected MCP tools may transmit user-selected context only after the destination is visible and authorized.
- Start local model inference in a worker. Require an explicit download, show estimated size and storage use, support cancellation and cleanup, and surface availability before the first run. Remote providers are optional and use direct browser connections where supported. Keep credentials out of backups, logs, packages, and project files.
- Require revision checks on writes and persist approved changes so a tab crash can be reconciled with file state. A job paused by tab suspension recovers when the browser resumes. Package rollback and workspace restore must surface any missing files or capabilities.
- Use existing ES modules, Node and Express, vendored offline assets, and focused tests. Route new runtime dependencies through the integration lead. Introduce backend storage, native helpers, unattended closed-browser execution, or collaboration only under a new plan.

### Gate 0 decisions and shared fixtures

The integration lead commits these before dispatching implementation. Give all agents the same commit SHA and shared fixtures.

| Contract | Freeze at Gate 0 |
| --- | --- |
| **Shell navigation** | Default Home, project and desktop modes, dock placement, mode switching, responsive behavior, IDs for agent/files/library panes, and deep links. Approve a desktop and mobile layout sketch using real labels and one complete project. |
| **Document session** | Workspace ID, normalized path, opaque handle, current revision, dirty state, close confirmation, recent items, split/tab placement and a shared command to open a document. Decide how moved files and desk layouts migrate. |
| **App registry** | Package manifest capabilities, launch route, document associations, commands, staged upgrade and rollback, plus contract examples for Documents, Sheets and Code Studio. |
| **Agent provider and tools** | Unified streaming request/events, cancellation, model capabilities, budgets, selected context and artifact references. Registry identifies the allowed tools and schema. Approvals bind to exact operations and base revisions. |
| **Jobs and recovery** | Durable job record, checkpoint and cancellation behavior, worker ownership across tabs, retry identity, outcome persistence, and review of results that change files. |
| **Fixtures** | Seed projects with a synthetic PDF, two CSVs, a static code bundle, an app package, a previous-release backup, and deterministic tool/provider responses. Supply a way to reset demo project data from the UI. |

## Parallel work assignments

Assign one owner to each lane. **Start P01–P12 after Gate 0.** Start P13–P18 on the noted dependencies or fixture contracts. Use a dedicated branch and worktree per agent. The lead owns app registration, shared HTML/CSS and navigation integration, `boot.js`, dependency manifests, service worker cache lists, and releases. Each agent supplies a wiring recipe and keeps the branch runnable with its fixtures.

| Lane | Agent brief and primary ownership | Required evidence |
| --- | --- | --- |
| **P01 · Desktop and Home** | Own Home, dock and project switcher. Add recent/pinned projects, action tiles, inbox count, first-run demo entry, and an explicit route to the windowed desktop. Coordinate visual tokens with lead. | Fresh desktop screenshot, populated desktop screenshot, keyboard-only project launch and handheld screenshots. |
| **P02 · Workspace UI** | Own project sidebar, tab and split view, recent files, selected document state, and session restore wiring to the window manager. Consume P03 opener and frozen state contract. | Restore two different projects with distinct files/layouts. A missing file renders a recoverable placeholder. |
| **P03 · Files and document services** | Own Files UI, file routes, host opener and document handle integration. Add real Open With, tree/list, preview, multi-select, bulk move and conflict handling. | Files, Search and an app use the same open contract. Reject stale writes, restore Trash, and preserve iframe handle isolation. |
| **P04 · Search and context indexing** | Own search UI, worker index, file metadata and content filters. Coordinate PDF extracts with P08. | Search synthetic 1,000-file project, update index after moves and trash, scope agent reads and restore search offline. |
| **P05 · Documents app** | Own Notes/Documents editing, outline, preview, local links, autosave, draft recovery, and export. Consume P03. | Open a shared Markdown file, edit and export it, recover a draft and surface a conflicting edit. Existing Notes files remain editable. |
| **P06 · Sheets app** | Own grid, workbook model, CSV, formula evaluator, charts and export. Publish document and agent commands through contracts. | Open quoted/multiline CSV, add a formula/chart, revise a sheet and round-trip a workbook after reload. |
| **P07 · Code Studio** | Own file tree/editor, preview and console, local bundle packaging and starter template. | Create a three-file site, inspect console output, export and reinstall it, demonstrate preview isolation and no default outbound network. |
| **P08 · Research and PDF** | Own PDF Studio integration, source collection and citation navigation. Implement page-range context and visible provenance. | Open a cited PDF page from a document and add a selected excerpt to the agent panel. |
| **P09 · Agent UI** | Own visible Agent pane, task composer, provider picker, context chips, live activity, approvals, diffs, history and undo. Work with fixture provider first. | Complete a multi-file proposal, decline one change, apply one, and see cancellation and conflicts in the panel. |
| **P10 · Model providers** | Own provider adapters, model asset downloads, compatibility UI state and local worker execution. Implement one remote provider for the supported browser flow and one local runtime/model configuration. | Record actual tool-calling runs from both paths on named hardware. Run the installed local model offline. Verify credentials are omitted from backed-up state. |
| **P11 · Agent execution and grants** | Own dispatch, approval semantics, revision preflight, cancellation, provider context filtering, and persisted outcome reconciliation. | Prove denied scope, grant revocation during review, simultaneous edits, duplicate approval and crash recovery against real file writes. |
| **P12 · MCP interoperability** | Own inbound resources and workspace actions, OAuth/code pairing UI hooks, structured results, capability discovery and revoke propagation. Test at least two client modes. | Complete the same scoped read and proposal workflow via MCP. Record supported client behavior when dynamic discovery is unavailable. |
| **P13 · App Library and SDK** | Own visible package lifecycle UX, manifest validation, handler and command registration, capability management and developer documentation. Starts on Gate 0 registry fixtures. | Install, open, invoke, upgrade, roll back and uninstall the same example app offline. Verify permissions disappear on removal. |
| **P14 · Companion** | Own extension popup, workspace destination selection, clip/download capture and optional tab-set save/restore. Starts on workspace and package contracts. | Two tabs with different projects route clips correctly. Verify Chromium with the extension installed, an old extension, and no extension. |
| **P15 · Jobs and workflows** | Own job center, worker coordination and workflow templates. Starts once jobs schema freezes. Build PDF indexing and batch export. | Show progress and cancellation. Resume an interrupted job after a reload without duplicating files or exports. |
| **P16 · Storage, backup and reliability** | Own backup formats, revision history, large-file handling, mount recovery and profiling. Starts on document/session contract. | Recover prior-release data, exercise a 100 MiB round trip, recover a staged write, and demonstrate detached-folder behavior. |
| **P17 · Board and Archive apps** | Own task board and archive manager after file and app registry fixtures land. These must use normal host entry points. | Link board cards to project artifacts. Preview and extract a ZIP to a selected folder and create an archive from selected files. |
| **P18 · Integration verification** | Own full-release scenarios, deterministic fixtures, upgrade/offline profile matrix, accessibility and screenshot comparisons. Starts when the lead posts the layout and contracts. | Run all four demos from Home, record browser/device/model, and attach screenshots or short captures for each acceptance flow. |

## Merge gates and release order

| Gate | Merge order | Release checkpoint |
| --- | --- | --- |
| **G0 · Contracts** | Lead commits component/API contracts and demo fixtures. All branches reference the same SHA. | Both desktop and mobile shell sketches show the new entry points. Ownership is assigned before editing shared files. |
| **G1 · Visible shell** | P01–P03, then P04. Land P05 and P08 once shared document opening works. | Home, Projects, Files, Documents and Research can be used from first boot. No key feature requires Search to discover it. |
| **G2 · Real agent** | P11 before live actions. Connect P09 and P10, then P12. Pair against the real endpoint. | Research demo completes with a real model and an external MCP client in separate runs. Review, cancel, conflict and revoke all work. |
| **G3 · Daily apps and SDK** | P06, P07 and P13, then the companion P14. | Data and Build demos complete through visible app entry points. Library upgrades and extension changes preserve existing app behavior. |
| **G4 · Reliability and final release** | P15 and P16 before enabling durable automation. P17 after core flows. P18 runs the full matrix on the release commit. | All four demos pass, including offline reload, cold restore, and handheld flows. Core experience ships before expanding the deferred backlog. |

Use a shared integration branch and merge through reviewed pull requests. Notify agent owners when a contract changes. Test and integrate work as each gate lands. At the end of each gate, record what a user can now see or do on the real desktop with a screenshot or short capture. A component demo or module test alone does not close a lane.

### Shared-file ownership

- Lead writes `boot.js`, `index.html`, shared shell CSS, catalog wiring, dependency files, and service worker/offline asset manifests.
- P01 owns Home and dock modules. P02 owns project views, workspace state, and `wm.js` changes. P03 owns Files, document services, frame bridge and SDK. P04 owns Search and indexing.
- P11 owns dispatcher and grants. P12 owns MCP server and OAuth sources. P09 owns Workbench UI. P10 owns provider adapters. P15 owns jobs modules. P16 owns storage, backups and blob adapters.
- App and extension agents own their feature modules. P13 owns package registry and Library. P14 owns `extension/` and its named bridge methods. P18 owns cross-lane browser acceptance tests. Feature owners keep their focused tests.

### Copy-paste agent prompt

> Implement lane **Pxx** from `webos_next_plan.md`, starting at **<gate-0-sha>**. Use a separate worktree and branch. Read the contract and shared-file ownership sections. Build the lane’s actual user flow and use fixtures for dependencies that have yet to land. Keep old document and app formats working. Deliver reviewable commits, a patch or exact wiring instructions for lead-owned entry points, and the tests and screenshot or capture listed in your lane. Run `npm run build`, affected unit and Chrome tests, and `git diff --check`. Report the commit SHA, dependency status, reproduction steps, test results, and any capabilities that still require a fixture. Open a PR to the integration branch when asked. Leave activation and release to the lead.

```sh
git worktree add -b webos/p06-sheets ../phygineer-p06 <gate-0-sha>
cd ../phygineer-p06
npm ci
npm run build
```

### Release verification

Test a fresh browser profile, an upgraded `28ca6bc` profile, the installed PWA offline, desktop and handheld layouts, Chrome with and without the companion, and a second supported browser with the browser-only fallback. Confirm restore from the previous JSON and binary backup formats where applicable. Exercise keyboard-only navigation and accessible names for all release entry points. Measure launch, search, workspace restore, model setup, and large-file operations on named hardware, and record failure states for offline, quota, revoked permissions and unsupported devices.

Use `npm run build`, `npm test`, and `git diff --check` on the integration commit. Set `CHROME_PATH` if the harness cannot find Chrome and verify that browser tests executed. Run the four live demos and record the actual model/provider configuration. Record gaps in the release notes if a supported environment is excluded.

### Follow-on work

Add explicitly configured outbound MCP connectors after the inbound and model flows are stable. Add SQLite browsing, richer sheet formats, offline collaboration and optional synchronization as separate launches with their own compatibility decisions. The core release depends on the four demos above.
