# Connect an agent
Add the desktop to Claude, Claude Code, Cursor or another MCP client.

MCP (Model Context Protocol) lets an AI agent use tools. The desktop is an MCP server: a connected agent can open apps, work with files and run the tools of each app.

**Keep the desktop open.** Tools run in your browser, not on the server. When the page is closed, calls fail.

## Sign in

This is the best way. The connection lasts until you remove it.

1. In your agent, add this address as a connector or remote MCP server:

```text
https://phygineer.com/mcp
```

2. The agent opens Phygineer in your browser. Choose an access level and approve.
3. Ask the agent to call `status`. It answers with its access level and its tools.

In Claude Code, run this, then sign in with `/mcp`:

```sh
claude mcp add --transport http phygineer https://phygineer.com/mcp
```

Many clients take a configuration like this. The exact name of the fields can differ:

```json
{
  "mcpServers": {
    "phygineer": { "type": "http", "url": "https://phygineer.com/mcp" }
  }
}
```

## Connect only some apps

`/mcp` offers everything: the desktop, your files and every app, including apps added later. To give an agent less, use the address of a group of apps, or of one app:

```text
https://phygineer.com/tools/mcp
https://phygineer.com/tools/notes/mcp
```

An agent at such an address:

- sees only the tools of those apps, and `status`. It has no tools for the desktop or your files;
- can use an app that is closed. The desktop opens it;
- can only reach files in the app's own folder, and files you opened in the app.

You can connect the same agent to several addresses. Each asks you once, and has its own entry in **Settings → Agents**.

{{addresses}}

Apps without tools have no address yet.

## Pair with a code

Use this for an agent that cannot sign in. The pairing ends with the agent's session.

1. Add `https://phygineer.com/mcp/code` instead.
2. Ask the agent to call `pair`. It gets a short code, valid for five minutes.
3. Enter the code in **Settings → Agents** and choose an access level.

For only some apps, add `/code` to their address, such as `https://phygineer.com/tools/notes/mcp/code`.

## Remove an agent

**Settings → Agents** lists every agent. **Remove** cuts it off at once.

## Technical details

| | |
|---|---|
| Transport | Streamable HTTP |
| Sign-in | OAuth 2.1 with PKCE at `/mcp` |
| Without sign-in | `/mcp/code`, where only `pair` works until you approve |
| Fixed tool list | Add `?tools=static` for a client that reads the list once: workspace tools are then always listed |
