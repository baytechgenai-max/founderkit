# Host runs

Dated, factual runs of FounderKit in MCP Apps hosts. So far these are **open-source hosts driven by a
robot** (a script with headless Chrome): they show that an independent host lists the tools, renders
the view, and passes the view's clicks back to the server. They say nothing yet about Claude, ChatGPT
or VS Code, where FounderKit has not been run.

## 2026-12-21: DeepSeek Harness (dsh)

- **App:** branch `r13/dsh` from `main` at `ab28900`, `npm run build`, the stdio server through
  `infra/app-check-server.mjs` (a throwaway `FOUNDERKIT_HOME`, removed on exit).
- **Host:** DeepSeek Harness `@deepseek-ai/dsh` (`dsh web`) with the community host plugin
  `dsh-mcp-apps` 0.3.1. Core dsh has no MCP Apps view of its own; this plugin draws the view in
  the tool card.
- **Machine:** macOS, Node 24.22.0, pnpm 11.19.0, Chrome headless with a throwaway profile
  (playwright-core 1.65.2). No account, API key or model: a scripted stand-in on 127.0.0.1 plays
  the model (calls `founder_dashboard`, then answers one fixed sentence).
- **How:** `npm run check:dsh` ([`infra/dsh-check.mjs`](../infra/dsh-check.mjs)) installs both dsh
  versions and the plugin into its own cache folder with a throwaway `HOME`, runs `dsh web` once per
  `allowAppToolCalls` mode, opens Runway in the view and changes "Cash in bank today" (the view
  saves through `fk_save_section`, a view-only tool). 22 of 22 checks on each version.

| `allowAppToolCalls` | dsh 0.2.3-alpha.4 | dsh 0.3.0-rc.4 |
|---|---|---|
| install | `dsh plugin add dsh-mcp-apps@0.3.1` | refused (the plugin asks for dsh `^0.2.1-rc.5`) until `dsh plugin allow-version dsh-mcp-apps@0.3.1 --dsh-version 0.3.0-rc.4 --accept-risk` |
| `allow` | the dashboard draws in the tool card (sample company, all tabs); the cash edit saves: "Saved. This is now your workspace…" | same |
| `deny` (the default) | the dashboard draws; the edit is refused. Before this branch the view said "Could not reach the server: Tool "fk_save_section" is not permitted for this session"; now "The chat app did not let this view call FounderKit, so nothing changed (…). Ask in the chat instead, or allow this app's tool calls…" and the field says "Not saved" | same |
| `approve` | the dashboard draws; an edit while the model's turn runs asks "Allow once" and saves; an edit after the turn ends is refused (`Cannot request approval while agent "…" is idle`), with the same new message | same |
| what the model reads | the `founder_dashboard` text only, 2181 bytes, the same in every mode; 13 tools offered (the 4 view-only `fk_*` tools are not) | same |

Notes:

- dsh-mcp-apps 0.3.1 has no handler for `ui/update-model-context`: after an edit in the view the
  model is not told (a second message in the `allow` run carried none of the view's context).
- A long turn ends folded ("Completed in 40s", then "Called tools"); the view is inside.
- So in dsh, set `allowAppToolCalls: allow` for FounderKit if you want to edit in the view: the
  view's writes go only to your local workspace file. With the default `deny` you can read
  everything in the view and make changes by asking in the chat.
- Not covered: a real model, dsh's `tui` and desktop profiles, Windows and Linux.

```yaml
# $HOME/.dsh/profiles/web/cordis.patch.yml, after `dsh plugin --profile web add dsh-mcp-apps@0.3.1`
- id: mcp-apps
  config:
    servers:
      founderkit:
        transport: stdio
        command: node
        args: ["/path/to/founderkit/backend/dist/index.js"]
        allowAppToolCalls: allow
```

## 2026-12-20

- **App:** `main` at `90c8d79`, built from a copy of the checkout (`npm run build`), MCP server over Streamable HTTP on 127.0.0.1 (a throwaway `FOUNDERKIT_HOME`).
- **Machine:** macOS, Node 24.22.0, Chrome headless with a throwaway profile (playwright-core 1.65.2). No account, API key or model.
- **Hosts:** MCP Inspector `@modelcontextprotocol/inspector@2.20.0` (CLI and web Apps tab, opened by its documented deep link);
  Open WebUI `open-webui==0.14.3` (a real chat UI; a scripted stand-in model on 127.0.0.1 calls the tool, so the chat and the host are real and the model is not);
  MCPJam CLI `@mcpjam/cli@7.5.0` `apps conformance` (server-side checks, no rendering).

| Host | Version | What was exercised | Result |
|---|---|---|---|
| MCP Inspector, CLI | 2.20.0 | `tools/list --app-info` | pass: 15 tools, all with the view `ui://founderkit/app.html` (4 of them visible to the view only), `investor_update` among them |
| MCP Inspector, web | 2.20.0 | open `founder_dashboard` on the bundled sample company | pass: app ready; Overview, Runway, Cap table, Metrics, Pipeline and Investor update tabs |
| MCP Inspector, web | 2.20.0 | open `investor_update` with highlights, lowlights, goals, asks and what became of November's goals and asks (workspace below) | pass: "Investor update, December 2026", compared with the November update: the cash-out warning (no cash-out in November, January 2028 now), each figure with its November value and change, the goals and asks with their status and note, the words, the email text |
| Open WebUI | 0.14.3 | chat message; the model calls `founder_dashboard`; click "Start empty" twice | pass: dashboard renders; the first click only arms it, the second calls `reset_workspace` (HTTP 200) after the host's dialog |
| Open WebUI | 0.14.3 | **investor update**: the model calls `investor_update` with the same words; click "Record as sent" twice and confirm | pass: the update renders in the chat with the comparison, follow-ups and words; the first click arms, the second calls `investor_update {"record": true}` (HTTP 200); "Recorded as sent", December 2026 joins November 2026 under "Updates you sent", and the workspace file then held both updates with the email text |
| MCPJam CLI | 7.5.0 | `apps conformance`, `founder_dashboard` as fixture tool | pass: 7 of 7 |

Workspace for the investor-update checks: the bundled sample company as the founder's own, with its
November 2026 update recorded as sent, which is where a founder is a month after recording their first
update. The robot made it with the server's own `reset_workspace` (`mode: "sample"`), then set
`isSample` to false, dropped the `sample` mark from the November update and the "(sample)" from the
company name in `workspace.json`:

```sh
node -e 'const f=process.env.FOUNDERKIT_HOME+"/workspace.json", fs=require("fs"), w=JSON.parse(fs.readFileSync(f));
  w.isSample=false; w.company.name=w.company.name.replace(/ *\(sample\) *$/i,"");
  for (const u of w.updates.sent) delete u.sample; w.updates.draft=null; fs.writeFileSync(f, JSON.stringify(w,null,2));'
```

Run it once the workspace file holds the sample: a fresh `FOUNDERKIT_HOME` gets it on the first tool call
(for example `founder_dashboard` from the Inspector's Tools tab), or call `reset_workspace` with `mode: "sample"`.
Then open `investor_update` as in steps 3 and 5 below.
On the sample company itself `investor_update` shows the draft without saving and refuses to record,
by design.

Notes:

- Open WebUI asks the user to confirm each tool call the view makes; the record dialog showed
  `investor_update { "record": true }`.
- After recording, the view keeps the December words on screen with "Your December 2026 update is
  already recorded; recording this one replaces it". That is the documented behaviour for a second
  update in the same month.
- Not found: no app bug in this run. Earlier robot runs used a build from before the investor update;
  this is the first host run of it.

![FounderKit's investor update in Open WebUI 0.14.3 after the robot recorded it: what became of the November goals and asks (hire an account executive: not done, the offer goes out in January; ship SSO: done; intros to heads of finance: answered), the highlights, lowlights, goals and asks, the email text with each figure and its change since November, and "Updates you sent" listing December 2026 ($1.45M cash, $42K MRR, 13.3 months, cash out in January 2028) above November 2026, with "Recorded as sent. The next update is compared with it."](screenshots/host-run-open-webui-investor-update.png)

## Reproduce it from this repository

Everything below binds to 127.0.0.1 and needs no account, API key or model. Versions as in the run.
Node 24.22.0 was used (Inspector 2.20 and MCPJam CLI 7.x ask for Node ^24.22.1; npm only warned).

**1. Build and start the MCP server over HTTP** (terminal 1):

```sh
git clone https://github.com/baytechgenai-max/founderkit.git && cd founderkit
npm install && npm run build
export FOUNDERKIT_HOME="$(mktemp -d)"
node backend/dist/index.js --http --port 3103
```

**2. MCP Inspector, CLI:** the tools and which of them open a view.

```sh
npx -y @modelcontextprotocol/inspector@2.20.0 --cli --transport http \
  --server-url http://127.0.0.1:3103/mcp --method tools/list --app-info
```

**3. MCP Inspector, web** (terminal 2), then open the app through the Inspector's documented deep link:

```sh
export TOKEN=$(openssl rand -hex 24)
HOST=127.0.0.1 CLIENT_PORT=6274 MCP_SANDBOX_PORT=6275 MCP_AUTO_OPEN_ENABLED=false \
  MCP_INSPECTOR_API_TOKEN=$TOKEN npx -y @modelcontextprotocol/inspector@2.20.0 --web
# in a third terminal: print the link and open it in a browser
node -e 'const t=process.env.TOKEN, a=Buffer.from(JSON.stringify({"highlights": ["Closed two mid-market logistics customers"], "lowlights": ["The account executive hire slipped to January"], "goals": ["Send the account executive offer in January"], "asks": ["Intros to Series A leads in logistics software"], "follow_up": [{"kind": "goal", "number": 1, "status": "not-done", "note": "The offer goes out in January"}, {"kind": "goal", "number": 2, "status": "done", "note": "SSO shipped"}, {"kind": "ask", "number": 1, "status": "done", "note": "Two intros to heads of finance came in"}]})).toString("base64url");
  console.log(`http://127.0.0.1:6274/?serverUrl=${encodeURIComponent("http://127.0.0.1:3103/mcp")}&transport=http&autoConnect=${t}&openApp=investor_update&appArgs=${a}&autoOpen=${t}`)'
```

Or connect by hand (Streamable HTTP, `http://127.0.0.1:3103/mcp`), open the Apps tab and run `investor_update`.

**4. MCPJam CLI, conformance:**

```sh
DO_NOT_TRACK=1 MCPJAM_TELEMETRY_DISABLED=1 npx -y @mcpjam/cli@7.5.0 apps conformance \
  --transport http --url http://127.0.0.1:3103/mcp --fixture-tool founder_dashboard --reporter json-summary
```

**5. Open WebUI with a stand-in model.** Save the stand-in below as `stand-in-model.mjs` outside the
clone, then (terminals 2 and 3; the first `uvx` run downloads about 1 GB into uv's cache):

```sh
TOOL=investor_update ARGS='{"highlights":["Closed two mid-market logistics customers"],"lowlights":["The account executive hire slipped to January"],"goals":["Send the account executive offer in January"],"asks":["Intros to Series A leads in logistics software"],"follow_up":[{"kind":"goal","number":1,"status":"not-done","note":"The offer goes out in January"},{"kind":"goal","number":2,"status":"done","note":"SSO shipped"},{"kind":"ask","number":1,"status":"done","note":"Two intros to heads of finance came in"}]}' node stand-in-model.mjs

DATA_DIR="$(mktemp -d)" WEBUI_AUTH=False ENABLE_OLLAMA_API=False ENABLE_TOOL_SERVERS=True \
  CORS_ALLOW_ORIGIN=http://127.0.0.1:8191 WEBUI_SECRET_KEY=$(openssl rand -hex 32) \
  OPENAI_API_BASE_URL=http://127.0.0.1:9999/v1 OPENAI_API_KEY=unused \
  ANONYMIZED_TELEMETRY=false DO_NOT_TRACK=1 SCARF_NO_ANALYTICS=true OFFLINE_MODE=True HF_HUB_OFFLINE=1 \
  ENABLE_VERSION_UPDATE_CHECK=False RAG_EMBEDDING_MODEL_AUTO_UPDATE=False \
  TOOL_SERVER_CONNECTIONS='[{"url":"http://127.0.0.1:3103/mcp","path":"","type":"mcp","auth_type":"none","key":"","config":{"enable":true},"info":{"id":"founderkit","name":"founderkit","description":"FounderKit"}}]' \
  uvx --python 3.12 --from open-webui==0.14.3 open-webui serve --host 127.0.0.1 --port 8191
```

Open `http://127.0.0.1:8191`, pick the model `stand-in`, switch on the `founderkit` tool server for the chat,
set function calling to native, and send any message. The robot did those last steps through Open
WebUI's own API instead of its menus: `POST /api/v1/models/create` with `id: "stand-in"`, `base_model_id: null`,
`meta.toolIds: ["server:mcp:founderkit"]` and `params.function_calling: "native"`. Open WebUI shows
the tool as `founderkit_investor_update` and asks you to confirm every tool call the view makes.

<details><summary><code>stand-in-model.mjs</code> (no model, no key, no network)</summary>

```js
// A stand-in for a model (no model, no key, no network): an OpenAI-compatible API on 127.0.0.1:9999.
// It answers a new user message with one call to the tool named TOOL (ARGS as its arguments; hosts
// may prefix the name, e.g. "tripcanvas_plan_trip") and the tool's result with one sentence.
import http from 'node:http';
const TOOL = process.env.TOOL;
const ARGS = process.env.ARGS ?? '{}';
http
  .createServer((req, res) => {
    const json = (o) => res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(o));
    if (req.url.endsWith('/models')) return json({ object: 'list', data: [{ id: 'stand-in', object: 'model', owned_by: 'local' }] });
    let raw = '';
    req.on('data', (d) => (raw += d));
    req.on('end', () => {
      const b = JSON.parse(raw || '{}');
      const msgs = b.messages ?? [];
      const answered = msgs.slice(msgs.map((m) => m.role).lastIndexOf('user')).some((m) => m.role === 'tool');
      const name = (b.tools ?? []).map((t) => t.function?.name).find((n) => n === TOOL || n?.endsWith(`_${TOOL}`));
      const call = !answered && name ? { id: 'call_1', type: 'function', function: { name, arguments: ARGS } } : null;
      const text = answered ? 'Here is the view.' : '{}'; // '{}' for the host's own title and tag requests
      const finish = call ? 'tool_calls' : 'stop';
      const body = (choice) => ({ id: 'stand-in', object: b.stream ? 'chat.completion.chunk' : 'chat.completion', model: b.model, choices: [{ index: 0, ...choice }] });
      if (!b.stream) return json(body({ message: { role: 'assistant', content: call ? null : text, ...(call && { tool_calls: [call] }) }, finish_reason: finish }));
      const chunk = (choice) => JSON.stringify(body(choice));
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      res.write(`data: ${chunk({ delta: { role: 'assistant', ...(call ? { tool_calls: [{ index: 0, ...call }] } : { content: text }) }, finish_reason: null })}\n\n`);
      res.write(`data: ${chunk({ delta: {}, finish_reason: finish })}\n\n`);
      res.end('data: [DONE]\n\n');
    });
  })
  .listen(9999, '127.0.0.1', () => console.log(`stand-in model on http://127.0.0.1:9999/v1, calls ${TOOL}`));
```

The robot's runs above used an equivalent scripted stand-in with one model id per app. This file
itself was run once on the same day with TripCanvas in Open WebUI 0.14.3: the view rendered and the
"Budget" click reached the server (`plan_trip`, HTTP 200).

</details>
