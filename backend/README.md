# founderkit-mcp

FounderKit's MCP server: runway, cap table, SaaS metrics and a fundraising pipeline as an interactive
[MCP App](https://github.com/modelcontextprotocol/ext-apps). The server is a single bundled file with no runtime
dependencies; the view is one self-contained HTML resource.

It is made for MCP hosts that support MCP Apps (such as Claude, VS Code and Goose). So far it has been tested in a
local test host built on the official MCP Apps SDK (AppBridge), not yet in a live host.

**Not on npm yet.** With Node.js 20.19+ and git, and no clone, `npx -y github:baytechgenai-max/founderkit#main setup`
prints the config for each chat app (`setup --write claude-desktop` writes it; see the repository README, "Connect it in
one line"). Or build it from a clone of the repository (`npm install && npm run build` at the repository root), then
point your host's MCP config at the built file, with your real path:

```json
{
  "mcpServers": {
    "founderkit": {
      "command": "node",
      "args": ["/ABSOLUTE/PATH/TO/founderkit/backend/dist/index.js"]
    }
  }
}
```

For HTTP hosts: `node /ABSOLUTE/PATH/TO/founderkit/backend/dist/index.js --http`, then connect to
`http://127.0.0.1:3333/mcp`.

Your workspace is one readable JSON file at `~/.founderkit/workspace.json` (override with `FOUNDERKIT_HOME`). No
account, no cloud, no telemetry. Hosts without MCP Apps view support still get text summaries from every tool.

FounderKit is a planning tool, not a system of record, and not legal, tax or investment advice.

Full documentation, screenshots and the source layout are in the repository README. MIT.
