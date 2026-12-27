# How tools work
Finding tools, calling the tools of an app, and handling errors.

## Three kinds of tools

- **Desktop tools**, such as `windows.open` and `files.read`. They are listed as soon as the agent is connected.
- **App tools**, such as `make_qr` in QR Studio. They exist while the app's window is open.
- **Workspace tools**, such as `workspace.read_file`. They are for an agent [limited to one project](#workspace).

[All MCP tools](#tools) lists every one, with its parameters.

## Use an app

1. Open it:

```json
{ "name": "apps.open", "arguments": { "slug": "qr-studio" } }
```

2. Read its tools. Never guess a tool's name:

```json
{ "name": "apps.tools", "arguments": { "slug": "qr-studio" } }
```

3. Call one:

```json
{
  "name": "apps.call",
  "arguments": {
    "slug": "qr-studio",
    "tool": "make_qr",
    "arguments": { "type": "url", "text": "https://phygineer.com" }
  }
}
```

Clients that refresh their tool list also see the same tool as `apps.qr-studio.make_qr`.

## Give an app a file

An app sees its own folder, `/apps/<app>`. For a file from somewhere else, call `files.open_in_app` first. The app can then use that path.

## Errors

A failed call returns an error result with a message that says what to do.

| What you see | What to do |
|---|---|
| Not paired with any desktop | Sign in again, or call `pair` |
| The desktop is not connected | Ask the person to open phygineer.com |
| Tool requires more access | The person removes the agent and connects it again with a higher level |
| The app is not open, or has no tools | Call `apps.open`, then `apps.tools` |
| This pairing is restricted to workspace tools | The agent is limited to a project, so desktop tools are off |
| The call timed out | A call has 60 seconds, or five minutes when a person has to answer |

Workspace tools also return a code: `invalid_args`, `not_found`, `conflict`, `denied`, `expired`, `cancelled`, `too_large` or `unavailable`. After a `conflict` the file has changed: read it again, then propose the change again.
