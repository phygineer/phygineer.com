# Web OS shared contracts

The Web OS integration uses the contracts below. Keep this document in sync with shared interfaces.

Branches are named `webos-wNN-*` and `webos-integration`. The repository already has a branch
called `webos`, and Git cannot hold both `webos` and `webos/...`.

## System windows

The desktop is the first thing shown. Everything else is a window of the window manager (`wm.js`),
opened by `createShell()` in `shell-host.js` or by `boot.js`.

| Window id | Shows |
| --- | --- |
| `projects` | Recent projects and documents, capture inbox, create actions. |
| `project` | The open project: folder sidebar, document tabs, split view, agent drawer. |
| `agent-workbench` | Composer, model picker, context, review queue, run history. |
| `os-files` | Files across projects, Trash. |
| `library` | App Library: install, update, roll back, remove. |
| `jobs` | Job center. |

`workspaces.setShellPane('project-window')` is saved while the project window is open, so that it comes
back after a reload.

`/apps/<slug>` and `/?store=<category>` keep working and open in a window.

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
Services with a key (or, for Ollama, a connection) also have `setup()`, `checkKey`, `saveKey` and `removeKey`.
A model may name its own `kind` and `destination` when they differ from its service's.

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

The project window:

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
| Home Store Files  ... |   | Home Store Files  ... |
+-----------------------+   +-----------------------+
```
