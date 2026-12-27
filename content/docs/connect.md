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

## Pair with a code

Use this for an agent that cannot sign in. The pairing ends with the agent's session.

1. Add `https://phygineer.com/mcp/code` instead.
2. Ask the agent to call `pair`. It gets a short code, valid for five minutes.
3. Enter the code in **Settings → Agents** and choose an access level.

## Remove an agent

**Settings → Agents** lists every agent. **Remove** cuts it off at once.

## Technical details

| | |
|---|---|
| Transport | Streamable HTTP |
| Sign-in | OAuth 2.1 with PKCE at `/mcp` |
| Without sign-in | `/mcp/code`, where only `pair` works until you approve |
| Fixed tool list | Add `?tools=static` for a client that reads the list once: workspace tools are then always listed |
