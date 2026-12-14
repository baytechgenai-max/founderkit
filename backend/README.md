# founderkit-mcp

FounderKit's MCP server: runway, cap table, SaaS metrics and a fundraising pipeline as an interactive
[MCP App](https://github.com/modelcontextprotocol/ext-apps). The server is a single bundled file with no runtime
dependencies; the view is one self-contained HTML resource.

Run it from an MCP host that supports MCP Apps (Claude, VS Code, Goose and others):

```json
{
  "mcpServers": {
    "founderkit": {
      "command": "npx",
      "args": ["-y", "founderkit-mcp"]
    }
  }
}
```

For HTTP hosts: `npx -y founderkit-mcp --http`, then connect to `http://127.0.0.1:3333/mcp`.

Your workspace is one readable JSON file at `~/.founderkit/workspace.json` (override with `FOUNDERKIT_HOME`). No
account, no cloud, no telemetry. Hosts without MCP Apps view support still get text summaries from every tool.

FounderKit is a planning tool, not a system of record, and not legal, tax or investment advice.

Full documentation, screenshots and the source layout are in the repository README. MIT.
