# Web OS shared contracts

Frozen for the lanes that start from `28ca6bc`. A lane that needs a change records it in its
`docs/webos/lanes/wNN.md`; the integration lead updates this file.

Branches are named `webos-wNN-*` and `webos-integration`. The repository already has a branch
called `webos`, and Git cannot hold both `webos` and `webos/...`.

## Shell navigation

`createShellNav()` returns `registerPane({ id, title, icon, mount(el, ctx) })` and
`navigate(paneId, params)`.

| Pane | Shows |
| --- | --- |
| `home` | Recent projects and documents, capture inbox, create actions. The default view. |
| `project` | Folder sidebar, document tabs, split view, detail pane. |
| `files` | Files across projects, Trash. |
| `library` | App Library: install, update, roll back, remove. |
| `agent` | Composer, model picker, context, review queue, run history. |
| `jobs` | Job center. |
| `desktop` | The windowed desktop with widgets and favorite apps. |

`/apps/<slug>` and `/?store=<category>` keep working and open in `desktop`.

## Opening documents

`openDocument({ workspaceId, path, appId?, page?, line?, mode, placement })` resolves to
`{ sessionId, appId, revision }`. `placement` is `tab`, `split` or `window`. Files, Search, Open With,
citations and agent results all go through it.

## Writes and conflicts

Writes carry the revision they were based on. A stale write fails with
`{ code: 'conflict', path, expected, actual }` and changes nothing. `expectedRev: null` means the file
must not exist.

## Search

`searchContent({ query, workspaceId, types?, limit? })`. Results never leave the workspace's roots.

## Agent providers

`stream({ messages, tools, signal, model, maxTokens })` is an async iterable of events with `type`
`text`, `tool_call`, `usage`, `error` or `done`. Providers ask for tools; they never run them.

## Proposals

`createProposalStore(deps)`: `create`, `list`, `get`, `approve`, `decline`, `undo`, `reconcile`,
`subscribe`. An approval covers the exact operations and base revisions that were shown.

## Jobs

`createJobs(deps)`: `register`, `enqueue`, `pause`, `resume`, `cancel`, `retry`, `list`, `subscribe`.

## Commands

`{ id, title, params, effect }`, with `listCommands` and `invokeCommand`.

## Citations and secrets

- A citation is a Markdown link: `[label](phy-doc:<url-encoded path>#page=N)`.
- Storage keys that hold credentials start with `secret:`. Backups, logs, packages and project files
  never contain them.

## Layout sketches

Desktop, Home:

```text
+------+--------------------------------------------------------------+
| Home |  Home                                   [ Research       v ] |
| Proj |  [New document] [New workbook] [New code project]            |
| Files|                                                              |
| Apps |  Recent projects          Recent documents                   |
| Agent|  Research   Data          field-notes.md   survey.pdf        |
| Jobs |                                                              |
| Desk |  Capture inbox (2)        [Start with a sample project]      |
+------+--------------------------------------------------------------+
```

Desktop, project:

```text
+------+-----------+-----------------------------+--------------------+
| dock | Research  | survey.pdf | field-notes.md |  Agent             |
|      | > Inbox   +--------------+--------------+  Model [        v] |
|      | > Sources |  PDF page 2  |  # Notes     |  Context: survey   |
|      |   notes   |              |  ...         |  Review queue (1)  |
+------+-----------+--------------+--------------+--------------------+
```

Handheld: one full-width view at a time, with the agent in a drawer.

```text
+-----------------------+   +-----------------------+
| Research          v   |   | < field-notes.md  [A] |
| Inbox (2)             |   |                       |
| survey.pdf            |   |  # Notes              |
| field-notes.md        |   |  ...                  |
+-----------------------+   +-----------------------+
| Home Projects Files A |   | Home Projects Files A |
+-----------------------+   +-----------------------+
```
