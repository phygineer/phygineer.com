# App packages

An app package is a ZIP that people install from **App Library → Install from file…**. It runs offline,
in a sandbox, and gets a person's documents only after they allow it.

The working example is [`test/fixtures/packages/checklist-1.0.0`](../../test/fixtures/packages/checklist-1.0.0/) and its
update, [`checklist-2.0.0`](../../test/fixtures/packages/checklist-2.0.0/). To make a ZIP, which also checks it:

```sh
node scripts/pack-app.mjs my-app/ my-app-1.0.0.zip
```

## The manifest

`manifest.json` sits at the top of the ZIP. An invalid manifest is refused with a list of every problem.

```json
{
  "format": "phygineer-package@1",
  "id": "org.example.checklist",
  "version": "1.0.0",
  "title": "Checklist",
  "summary": "Shows .todo files as a list you can tick.",
  "icon": "note",
  "entry": "index.html",
  "assets": ["app.js", "style.css"],
  "permissions": ["documents.read", "documents.write"],
  "fileHandlers": [{ "mime": "text/x-todo", "extensions": [".todo"] }],
  "commands": [{
    "id": "tidy",
    "title": "Move finished items to the end",
    "effect": "write",
    "params": {
      "type": "object",
      "properties": { "path": { "type": "string", "title": "Checklist file" } },
      "required": ["path"]
    }
  }],
  "dataVersion": 1
}
```

| Field | Rules |
|---|---|
| `format` | Always `phygineer-package@1` |
| `id` | Lowercase letters, digits, dashes and dots, at most 72 characters. It never changes: it decides where the app's data lives |
| `version` | Semantic version. An update must have a higher one |
| `title`, `summary` | At most 60 and 300 characters. The title is required |
| `icon` | An icon name from `public/os/catalog.js`. Unknown names get a default |
| `entry` | An HTML file, at most 512 KB |
| `assets` | Every other file the app uses |
| `permissions` | See [Permissions](#permissions) |
| `fileHandlers` | File types the app opens. A handler implies `documents.read`. `command` is optional |
| `commands` | See [Commands](#commands) |
| `dataVersion` | Whole number, 1 by default. Raise it when older versions cannot read the data you now save |

A ZIP may be 10 MB, 25 MB unpacked, with 200 files. Only `format`, `id`, `version`, `title` and `entry` are required, and
packages made before `effect`, `title` and `params` existed still install: `name` and `inputSchema` mean `id` and `params`.
Without `effect`, a command counts as writing when the app requests a permission to write.

## The page

The desktop puts the app's own scripts, stylesheets and pictures into the page, because the sandbox cannot load files.
So refer to them in the HTML or CSS with relative paths. Files fetched from a script, `import` between files, and
anything on the internet do not load.

`window.Phy` is always there. For the desktop's fonts, colors and dark mode, put `data-app` on the page: `<html data-app="checklist">`.
The app has no cookies, `localStorage` or access to the desktop's page. It uses these instead:

| Call | What it does |
|---|---|
| `Phy.store.get(key)`, `.set(key, text)` | Small saved data, as text. `get` returns a promise |
| `Phy.fs` | Files in the app's own folder |
| `Phy.documents.onOpen(fn)` | Someone opened a file with the app: `{ handle, name, mime, size, rev, mode }` |
| `Phy.documents.read(handle)`, `.save(handle, data)` | Read or save that file. `mode` is `readwrite` when saving is allowed |
| `Phy.documents.open()`, `.saveAs(options)` | Let the person choose a file |
| `Phy.commands.register(id, fn)` | Answer a command |
| `Phy.notify(title, { body })` | Leave a notification |

`public/kit/phy.js` describes the rest. A handle works for one file in one window. A path is only a name: knowing it opens nothing.

## Permissions

| Permission | Lets the app |
|---|---|
| `documents.read` | Read files opened with it, and files in the project that a command names |
| `documents.write` | Save files opened with it, and propose changes to files in the project |

The person sees these before installing and may leave any of them off. **App Library → Permissions** turns each one on or off
later, at once: running commands stop, and an open app restarts without its documents. Expect a call to fail with
`error.code === 'denied'`, and keep the rest of the app working. An app that uses a permission its manifest forgot is
asked about once, at first use. Other permission names are shown as unsupported and give nothing.

## Opening files

The desktop offers an app for the extensions and MIME types in `fileHandlers`. When several apps open a type, the person picks
the default in **App Library → Default apps**. Handlers disappear with the app.

## Commands

A command does one thing with the files of a project. People run it in App Library, and other parts of the desktop find it
with `listCommands({ workspaceId })` and run it with `invokeCommand({ appId, commandId, params, workspaceId, signal })`.

`params` is a JSON Schema with `"type": "object"`. The desktop checks `type`, `enum`, `const`, `required`, `properties`,
`additionalProperties`, `items`, and length and range limits. Name files `path` or `paths`, or give a parameter
`"format": "path"`: the desktop checks that they are inside the project and opens them for the app.

```js
Phy.commands.register('tidy', async ({ path }, { document }) => {
  const { bytes } = await Phy.documents.read(document.handle);
  const text = sort(new TextDecoder().decode(bytes));
  return { changes: [{ path, content: text }], summary: 'Moves finished items to the end.' };
});
```

- **`effect: "read"`** returns any plain data.
- **`effect: "write"`** returns `{ changes: [{ path, content }], summary }` and writes nothing. The person reviews each file
  first. `content` is the whole new text. At most 50 files and 4 MB. If a file changes in the meantime, it is left alone.

A command that throws shows its message to the person.

## Installing, updating, going back

- **Install and update** store the new version beside the current one, check it, then switch in one step. If the browser
  closes halfway, the next start undoes it and says so.
- **An update keeps a copy of the app's saved data** (`Phy.store`), and the previous version. A new permission starts off until
  the person allows it.
- **Migrate your own data.** When the new version starts, it finds what the old one saved. Convert it then, as `recents()` in
  the example does, and raise `dataVersion`.
- **Going back** restores the previous version. If `dataVersion` changed, the copy of the data from before the update comes back
  too, and what was saved since is lost. If files of the old version are missing, the desktop says which and changes nothing.
- **Uninstall** removes the app, its handlers, commands, permissions and open files. The person chooses whether to keep its saved
  data, which a later install of the same `id` finds again. Files in projects are never touched.

## Before you share a package

1. Run `scripts/pack-app.mjs`.
2. Install it, with every permission off, then on.
3. Install the previous version first and update from it. Then go back.
4. Turn the network off and open it again.
