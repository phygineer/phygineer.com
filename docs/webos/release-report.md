# Web OS release report

**All four demos pass, with the gaps below.** Every automated check passes and the Research demo passes with a real on-device
model. Claude, a second browser, the installed app and a real phone were not tested. Checked on 26 and 27 December 2026.

- Branch `webos-integration`, based on `28ca6bc`. The first check was made at `03fa844`; the fixes after it are listed under Review.
- Apple M4 Pro, 12 cores, 24 GB, macOS (Darwin 27.2), Node 26.15.1, Chrome 159.0.8154.113 (headless, temporary profiles).

## Merged lanes

Every lane was `STATUS: READY`. None is missing.

| Lane | Commit | Merge |
| --- | --- | --- |
| w01 Home, dock, projects | `130d8b2` | `30db1e7` |
| w02 Files, opener, search | `645cb51` | `1f6b1e9` |
| w03 Documents, PDF, citations | `7edeeb1` | `102a6bb` |
| w07 Execution, proposals, MCP | `8701b85` | `f1d0e17` |
| w04 Sheets | `af526af` | `9b9a539` |
| w05 Code Studio, Board, Archive | `bf6a517` | `c94ed95` |
| w08 App Library, companion | `f3bafa6` | `8122ddf` |
| w09 Jobs, storage | `e32f5bb` | `1b83767` |
| w06 Agent, providers | `1dc4bca` | `a8d6afc` |

w06 was merged last rather than after w07, because it was ready last.

## Release demos

"Scripted model" means the real Claude provider, dispatcher and review, with the answers of the API played back by the test.

| Demo | Scripted model | Real model |
| --- | --- | --- |
| 1 Research | **Pass** | **Pass** with the on-device model, after the review fixes. **Not run** with Claude |
| 2 Data | **Pass** | Second sheet proposed by a model: **not run** |
| 3 Build | **Pass** (uses no model) | Not needed |
| 4 Daily work | **Pass** (uses no model) | Not needed |

1. **Research** (`demo-research.test.js`): clip a page with the extension, import a PDF, open it beside the document, draft a brief that cites both, review,
   apply, open both citations, restart offline with both tabs.
2. **Data** (`demo-data.test.js`): two CSVs, repeated rows removed, formula, chart, workbook, CSV export. A proposed second sheet meets an edit made
   in the meantime: conflict, and both versions are kept.
3. **Build** (`demo-build.test.js`): three files edited, preview, console, package, install, open a file through the handler. Then, with the
   server shut down: run the command, update, roll back.
4. **Daily work** (`demo-daily.test.js`): Trash and restore, move a group, earlier versions, cancel one job and finish another after a reload,
   batch export, undo a reviewed change, restore everything in a new profile.

The tests start at the desktop's address and press visible controls with a real pointer. Inside apps, some steps use a script instead: selecting
cells, choosing a PDF passage, filling in the package form, and writing a file "from another tab".

### Real model runs

Before the review fixes, the on-device model (Qwen3.5 2B) was run twice, with the network off after the download:

| | Run 1 | Run 2 |
| --- | --- | --- |
| Download (1.4 GB) | 47 s | 52 s |
| Task, with loading the model | 40 s | 31 s |
| Read the PDF, proposed a file, nothing written before the review | Yes | Yes |
| Right well and depth | Yes | Yes |
| Citation | Plain text, and the **wrong page** (1, should be 2) | **None**, though asked for |
| File and tabs back after an offline restart | Yes | Yes |

The model was given one citation link for several pages. Now each page has its own, and a draft that cites a page the
model has not read is sent back. After that change the same task passed both times on the final code: right depth, a
link to page 2, 3 steps and 31 s each. This is one short task on one document, not proof for every document.

**To verify Claude**, with your own key (this uses its credit):

```sh
CHROME_PATH="/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" ANTHROPIC_API_KEY=<key> node scripts/live-agent-check.mjs claude
```

It passes if it prints the right depth, a citation link and the right page. Then ask for a second sheet in the Data demo by hand.
The script with `on-device` instead repeats the runs above.

## Gates

| Gate | What a person can now do | Pictures in `release/` |
| --- | --- | --- |
| G1 | Land on Home, start a sample project in one click, work in tabs and split view, return to the windowed desktop | `g1-*` |
| G2 | Give the agent a task, review, apply, undo, resolve conflicts; do the same from an outside MCP client | `g2-*` |
| G3 | Clean data and chart it; build, install, update and roll back an app | `g3-*` |
| G4 | Run jobs that survive a reload, go back to earlier versions, move to a new profile, use a phone | `g4-*` |

The real model of G2 is the on-device one. Claude has only been played back by the tests.

## Matrix

| Check | Result |
| --- | --- |
| Fresh profile | Pass |
| Profile upgraded from `28ca6bc` (old code, then new, on one address) | Pass, online and offline |
| Backups from `28ca6bc` | Pass |
| Offline restart | Pass |
| Installed app | **Not run.** Chrome reports no installability errors, but it was not installed and opened as an app |
| Desktop 1440×900 and 1280×720 | Pass |
| Handheld, 390×844 emulated | Pass. **Not run** on a real phone |
| Companion 1.2.0, 1.1.0, none | Pass. **Not run:** Chrome's own permission prompts, and the popup opened from the toolbar |
| Second browser | **Not run.** Safari refuses automation until it is allowed in its settings; no other browser was found |
| Keyboard only | Pass: Home, Library, Agent, search, Jobs |
| Names of controls, nothing out of reach | Pass on the main views. **Not run** with a screen reader |
| Built-in games offline, deep links | Pass: Chess, Ludo, Jigsaw Studio, `/apps/…`, `/?store=…` |
| Outside MCP client, by code and by sign-in, then revoked | Pass, with the MCP SDK's client. **Not run** with a third-party product |

## Tests

`npm run build` and `git diff --check` pass. With `CHROME_PATH` set, **1,038 tests, 0 skipped**, run as four separate parts:

- On `1eabc06`: 1,037 passed, 1 failed. The Daily work test looked for the text in the wrong one of two open Notes tabs; the picture showed the desktop was right.
- After correcting that test: it passed 5 of 5 times under load, and its part passed 39 of 39. The other parts were not run again, as no other file changed.
- In one single `npm test` before that, two tests failed. `shell-home` asked a page that was being reloaded; it now waits for the new page.
  `sixty robots run faster than real time` measures speed and fails on a busy computer; it is unchanged and passes alone.
- Without `CHROME_PATH` the browser tests are skipped, and a green result says little.

After the review fixes, one single `npm test` with `CHROME_PATH` set: **1,046 passed, 0 failed, 0 skipped**, in 52 s.

### Review

Found by a review of `df7e01f`, and fixed:

- After an interrupted move, two files over 64 MiB counted as equal when their sizes were. Contents are now always compared.
- Approved moves and deletes checked the revision before they started, not while they held the lock. Now they do, also in
  folders connected from the computer's disk. There, another program can still save in the instant between the last check and the change.
- Citations by a small model, as described above. A small model that keeps rewriting a finished file is also stopped.

### Defects found and fixed during this check

- A citation of a clip or a note opened PDF Studio, which refused the file.
- On Home, "Open windowed desktop" and the demo reset stayed under the dock once there was a project. A new test tries to reach every control.

## Measurements

| | Median | Range |
| --- | --- | --- |
| First paint, first visit | 48 ms | 44–68 |
| Launch to Home | 31 ms | 31–58 |
| Restore a project with two apps side by side | 182 ms | 180–183 |
| The same with 1,000 files | 184 ms | 182–188 |
| Search the contents of 1,000 files, from typing to result | 160 ms | 157–494 |

A 100 MiB file, one run: write 73 ms, export 365 ms, check 243 ms, restore 105 ms. The server was on the same computer, so no
network time is included. Repeat with `node scripts/measure-release.mjs`; the numbers are in `release/measurements.json`.

## Known gaps

- The desktop does not start if one of its modules fails to load. Seen once in over 1,000 reloads (w09); not fixed.
- Proposals on folders connected from the computer's disk were tested only with a stand-in for the disk. Such folders are not in backups.
- A model's change to a workbook is reviewed as JSON, which is hard to read.
- Opus 5.6 needs 30-day data retention, and the key is readable by scripts on the desktop's own address (w06).

## Follow-on work

A readable review for workbooks, one automatic reload when a module fails, and the plan's own list:
outbound MCP connectors, the SQLite viewer, richer sheet formats, collaboration and sync.
