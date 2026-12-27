# Add MCP tools to a built-in app
For contributors: the manifest, and the page's side of a call.

A built-in app is a folder, `builtin-sims/<slug>/`. A file `mcp.json` in it lists the tools an agent gets while the app is open.

```json
{
  "format": "phygineer-session-mcp@1",
  "enabled": true,
  "instructions": "What this app does, and which tool to start with.",
  "tools": [{
    "name": "add_item",
    "description": "Add an item to the list.",
    "method": "add_item",
    "args": ["$"],
    "inputSchema": {
      "type": "object",
      "properties": { "text": { "type": "string" } },
      "required": ["text"]
    }
  }]
}
```

- `args` lists the inputs to pass, by name. `"$"` passes the whole input object.
- `readOnly: true` marks a tool that changes nothing.
- `description` is all an agent knows about the tool, so say what it returns and what it needs.

The page answers the calls with the shared kit:

```js
Studio.tools({
  add_item: ({ text }) => ({ added: text }),
});
```

An error thrown there reaches the agent as an error message.

## Keep this documentation current

The tool reference is made from the same definitions the server uses. After changing a tool, an app or a page in `content/docs/`, run:

```sh
npm run docs
```

A test fails when this step was forgotten.
