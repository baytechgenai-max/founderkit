# FounderKit

[![CI: Linux, macOS, Windows](https://github.com/baytechgenai-max/founderkit/actions/workflows/ci.yml/badge.svg)](https://github.com/baytechgenai-max/founderkit/actions/workflows/ci.yml)

**Write your monthly investor update in your AI chat, with every number right and nothing you told investors forgotten.**

**No AI chat, nothing to install?** Open [founderkit-a48.pages.dev/?mode=own](https://founderkit-a48.pages.dev/?mode=own)
(**Use my own company**): start blank (or import your cap table from a CSV or an Open Cap Table Format export), type
your cash, costs and MRR, write this month's update yourself, copy the email and record it as sent. Next month's
update then shows the change since and asks about the goals and asks you sent. It is kept only in your browser
(localStorage), nothing is sent anywhere; export the workspace file to keep a copy (it is the same file an install
keeps, so you can move to your AI chat later: paste it to your assistant and ask it to import the workspace file,
`import_workspace`).

**In your AI chat, one line, no clone** (Node.js 20.19+ and git): `npx -y github:baytechgenai-max/founderkit#main setup --write claude-desktop`
shows the change to Claude Desktop's config and asks first; other chat apps: [Connect it in one line](#connect-it-in-one-line).

Tell your assistant how the month went. FounderKit, an [MCP App](https://github.com/modelcontextprotocol/ext-apps),
opens the update right in the conversation with every number taken from your own workspace: cash, net burn, runway
and the month cash runs out, MRR and growth, customers, burn multiple, the round's commitments. Each comes with
**the change since the update you last sent**, and FounderKit says **what investors will notice** ("your November
update showed no cash-out on the plan; now cash runs out in January 2028"). Your assistant writes the highlights,
lowlights, asks and **next month's goals** from what you said, in your words; you edit them in the view, copy the
email, and **record it as sent**, so next month's update is compared with it, **opens with what you promised and asked
for** ("Last month you said: hire our first account executive by January; ship SSO. Did they happen? You asked for
intros to heads of finance [...]: did any come in?") and reports what became of each, in your words. "What did we tell
investors about runway last month?" has an answer too. A spreadsheet has the numbers but cannot write the update; an assistant on its own writes well but has
to be handed the numbers, does the arithmetic itself and does not know what you sent last month. It is built for MCP Apps hosts; it is tested in our own
AppBridge host and a robot has run it in MCP Inspector and Open WebUI, but not yet in Claude, ChatGPT or VS Code.

![The FounderKit web demo after "Draft this month's investor update." The simulated assistant quoted the fictional sample company's November update ("Last month you said: hire our first account executive by January; ship SSO. Did they happen? You asked for intros to heads of finance: did any come in?") and the founder answered: "SSO shipped. The account executive hire slipped: the offer goes out in January. Two intros to heads of finance came in..." The view shows the December update: a warning that the November update showed no cash-out but cash now runs out in January 2028, the key numbers with last month's values and the change (cash $1.45M, -$130K; MRR $42K, +$4,400, +11.7%; Series A $1M committed, +$750K), a "Since your November 2026 update" table with each goal and ask, what happened (not done, done, answered) and the founder's note, then the highlights, lowlights, goals for next month and asks in editable boxes, and the email text ready to copy](docs/screenshots/investor-update.png)

_The browser demo on the fictional sample company, whose update from last month is on file; the assistant is simulated
there (its question maps to the tool call an assistant would make). How every number is worked out:
[docs/ACCURACY.md](docs/ACCURACY.md#investor-update-codesrcupdatets)._

**Try it in your browser:** [founderkit-a48.pages.dev](https://founderkit-a48.pages.dev/) runs the real view and
server in the page, on a fictional sample company with a simulated assistant (ask it to draft the investor update), or on
your own company with no assistant (**Use my own company**, above); your edits stay in your browser. From a clone, `npm run demo` serves the same demo on your machine. Real use runs locally in your AI
chat. How the numbers are worked out, with sources and limits: [docs/ACCURACY.md](docs/ACCURACY.md).

The same workspace gives the rest of a founder's numbers, each as a view the assistant opens and you can click on:
tell it "we have $900K in the bank and burn $75K a month" and get a runway simulator, not a paragraph of arithmetic.

![FounderKit runway simulator on the bundled sample company](docs/screenshots/runway.png)

![FounderKit in the browser demo on the fictional sample company: the payroll is cut from $118K to $82K a month and runway goes from 13.3 months (default dead) to 36+ months (default alive) with the cash curve redrawn; then the cap table's exit waterfall at a $20M exit, where the Series A investor takes its $6M preference](docs/screenshots/demo-clip.gif)

_A 12-second clip, recorded from the browser demo; in a chat app the view looks the same but has not been recorded in a
real host yet. [MP4](docs/screenshots/demo-clip.mp4); remake it with `infra/web-demo/record-clip.mjs` and
`infra/web-demo/cut-clip.sh`._

| View | What you get |
|---|---|
| **Overview** | One card per area (runway, cap table, metrics, pipeline) as shortcuts; **starter scenarios** (`starter_scenarios`): six named, ready-to-run what-ifs — a seed round at $24M pre, two SAFEs converting in a seed, a seed then a Series A, hiring two engineers, a bridge round, and a SaaS scorecard — listed by name and loaded in one call as an unsaved what-if in their view (Keep saves that section, Discard drops it); **Print or save a company summary**: one self-contained HTML page (inline CSS, no scripts, no external requests) with the company name, the ownership table (holder, shares, % fully diluted), the option pool, the latest round (amount, pre/post, price per share), runway (months, cash-out date, default alive or dead) and the key metrics that are filled in, with the date in the footer — open it in any browser or print it to PDF (`export_summary` builds the same file from chat); **back up or move the whole workspace**: `export_workspace` saves it as one JSON file — the same file an install keeps at `~/.founderkit/workspace.json` and the web demo's Export downloads — and `import_workspace` previews it and restores it exactly (see [Workspace file](#workspace-file-backup-and-restore)) |
| **Investor update** | This month's update to your investors: the key numbers from your workspace, each with the change since the last update you recorded as sent (the cash-out month investors track, not just months of runway), what investors will notice (a cash-out that moved earlier or appeared, MRR that fell, under six months of runway, a long gap since the last update), what became of the goals and asks of the update you last sent (done, partly, not done, dropped; answered or not, with your note), your highlights, lowlights, goals for next month and asks (written by your assistant from the conversation, editable), the email text to copy, **save the update as a file** (one self-contained HTML page: inline CSS, no scripts, no external requests, print-friendly; or Markdown), and every update you sent with its numbers and text (`export_investor_update` builds the same files from chat) |
| **Runway** | Months of cash, cash-out date, default alive or dead, breakeven, hiring and fundraising what-ifs, four scenarios side by side; **compare two runway plans side by side** (`compare_runway_plans`): runway, cash-out, cash at the horizon, default alive or dead, total raised, total burn and the first cash-flow-positive month for each, the B minus A difference and which plan lasts longer; **month-by-month runway table** (`runway_table`): for each of the first N months (default 12) starting cash, revenue, payroll (including hires from their start month), opex, one-offs, raises, net burn and ending cash, a totals row over the whole horizon and the month the cash runs out; **hiring plan** (`hiring_plan`): a list of planned hires (role, fully loaded monthly salary, start month 1-24 from now or a YYYY-MM date) applied on top of the saved runway plan for a month-by-month headcount, added payroll, total costs, net burn and cash, the cash-out month and runway with the hires against the same plan without them, the runway difference in months, and the total payroll added over the horizon; the cash in the bank includes the cash received from option exercises on the cap table |
| **Cap table** | Ownership before and after, post-money and pre-money SAFE conversion (caps and discounts), convertible notes (simple or annually compounded interest to the round's close date, pre-money cap, discount, a maturity warning, **MFN** and **anti-dilution**: broad-based or narrow-based weighted average, or full ratchet, when a later round prices below the note's conversion price), pro rata rights in each round, a priced round with option pool top-up (`round.poolTopUp`: `{ shares }` for new unallocated option shares issued pre-money before the round closes, or `{ percentOfPost }` to size the pool to that percent of post-money fully diluted, 0 to 50; existing holders bear the dilution, the new investors' ownership and price per share are unchanged), later rounds ("how much will we own after the seed and the Series A?"), founder dilution, **option grants, vesting and exercise** (each grant's holder, shares and strike price; **vesting**: grant date, vesting period in months and a cliff — only vested shares can be exercised and only vested unexercised options are paid a spread at an exit, the unvested part is shown beside them and is not exercisable or paid; exercised shares become a common row for the holder and pay the strike to the company as cash — which is carried into the cash in the bank on the Runway view and into the exit proceeds the company receives; a grant marked after the round was granted out of the post-round pool, so it is not in the pre-money; vested unexercised options are paid their spread at an exit when in the money and nothing when out of the money; expiry, early exercise and tax are not modelled), exit payouts, **exit scenarios across several sale prices** (`exit_scenarios`: proceeds per holder at 1 to 20 prices and the multiple of invested capital), **investor returns** (`investor_returns`: each investor's money in, proceeds and multiple at 1 to 20 sale prices, their best and worst multiple, and founders and common summed separately; the cap table view shows the result as a panel: a proceeds-by-investor table with each investor's invested, proceeds and multiple at every exit price, the best and worst exit and the totals, which scrolls sideways on a phone), **round scenarios across valuations** (`round_scenarios`: the same priced round at 1 to 20 pre-money valuations for one raise, with each holder's ownership before and after, the new investor's percent and the unissued pool), **multi-round forecast** (`round_forecast`: 1 to 5 future priced rounds in order on the saved cap table, each priced on the fully diluted shares the round before it leaves, with each round's terms, every holder's ownership by round and the founders' total dilution from today to the last round), **option vesting schedule** (`vesting_schedule`: each grant's month-by-month vesting dates and its vested and unvested shares at any date, for every grant or one holder), **what-if diff** (`cap_table_diff`: the saved cap table against a what-if with the modeler's fields — each holder's shares and ownership before and after and the change, the holders added and removed, and the fully diluted totals), **term sheet draft** (`term_sheet_draft`: a Markdown draft term sheet for the next priced round to hand to a lawyer — company header with a date placeholder, the round's amount, pre-money, price per share, post-money and fully diluted shares, the ownership table before and after with converting SAFEs and notes and the new investor, and key terms with plain-English explanations and current values for liquidation preference, option pool, anti-dilution, board seats, pro rata and pay-to-play, plus a "not legal advice" line; the cap table view shows the draft as a panel: the round numbers, the ownership table before and after, each key term with its plain-English note, the warnings, and the full Markdown in a copyable block with **Copy Markdown** and **Download .md**), **cap table audit** (`cap_table_audit`: a health check of the saved cap table — errors, warnings and info for zero or negative holder shares, duplicate holder names, `optionsGranted` not matching the grants, the model's totals and ownership percentages, a priced round whose numbers do not reconcile and an option pool target the existing pool already exceeds, option strikes above the round price, grants fully vested, exercised shares not merged with a holder of the same name, SAFE and note caps below the pre-money, a cap and discount both set, a note past maturity, and an unissued option pool below 1% of fully diluted, with a one-line summary and a "No problems found" clean result; the cap table view shows the audit as a panel at the top: the counts (errors, warnings, info), the findings grouped by severity with each message, code and holder or field, and **Close** hides it while any other assistant result clears it), **SAFE and note scenarios** (`safe_scenarios`: what one SAFE or convertible note converts to at 1 to 10 next-round pre-money valuations — 5 by default: 0.5x, 0.75x, 1x, 1.5x and 2x its cap — by id, index or as a hypothetical, with the price per share, conversion price, converted shares, ownership after the round and whether the cap, the discount or the round price binds), and a **Dissolution Event** split (the company shuts down: each SAFE before a priced round is paid its Purchase Amount back and never converts, notes are repaid their principal plus interest accrued to the exit date, preferred takes its preference or converts, common last). **Import a whole cap table in one step from an Open Cap Table Format export** (`.ocf.zip` or its JSON files): shareholders with preferred terms, option grants with their strike prices, the pool, SAFEs and convertible notes (simple or annually compounded interest), with a preview of what comes in and what is left out (warrants, notes with other compounding or day counts) before anything is replaced. CSV import (comma, semicolon or tab) for a plain list of holders, and a round-trip **Cap table CSV** export and import (see [Cap table CSV](#cap-table-csv)); **equity grant planner** (`equity_grant_planner`): plan option grants for planned hires or a grant plan on the saved cap table — each grant as whole shares or as a percent of fully diluted shares (converted to whole shares), its percent of fully diluted before and after, its monthly vesting at a date (grant date, months, cliff, cliff date, vested, unvested and schedule; the same vesting as `vesting_schedule`), what the plan costs the unissued option pool (shares used, pool before and after, whether the pool covers it or the shortfall adds shares and dilutes existing holders) and what it does to the saved cap table (a holder-by-holder diff with the same model as `cap_table_modeler`); read-only; the cap table view's **Grant planner** panel (an interactive plan of option grants for planned hires, on the same model: per hire shares or a percent of fully diluted, strike, vesting months and cliff, grant date, before or after the round, with plan-level defaults; the grants table, the option pool cost and the dilution of current holders update as you type; it is a view-only draft, and **Add N planned grants to my option grants** saves the grants — with the strikes, vesting and after-round setting, a saved plain optionsGranted total carried as a grant and the unissued pool lowered by the shares granted before the round — so the saved cap table matches the plan; an `equity_grant_planner` result from the assistant opens the panel with its plan to adjust); **cofounder equity split** (`cofounder_split`): split founder equity among 2 to 12 cofounders from role, commitment, idea and capital scores (0 to 10) with relative factor weights, each share rounded to 0.01% so they add up to exactly 100%, and shared vesting (cliff months, total months) with the cliff date and a monthly vesting schedule; the cap table view shows the result as a **Founder split** panel: each cofounder's share (two decimals), the factor weights, the vesting terms and the monthly vesting schedule, with **Copy Markdown** and **Download .md** |
| **Compare term sheets** | Two to four offers for your next round, each on your own cap table (SAFEs, notes, pool and pro rata included): ownership and price per share, the **effective pre-money** once the option pool top-up comes out of it, what you get in a sale at several prices under each offer's liquidation preference, the **exact sale price where one offer overtakes another**, what each term costs you one term at a time (valuation, amount, pool, preference, participation, seniority, **pay-to-play**), and a **counter-offer**: the pre-money, or the lower preference multiple, at which the weaker offer would pay you as much at the sale you think likely. An offer can carry a **pay-to-play** provision (round 21's: non-participants priced down convert to common or a lesser series, participants keep their preference and buy their pro rata share), shown per offer in ownership, preferences and sale proceeds; a note's **anti-dilution** (after the later rounds), **MFN** and **annual compounding** apply to every offer and are stated in the comparison. The sale can be just after the round or after the later rounds you modelled ("which seed offer is better once we raise the A?"). A higher headline valuation with a 2x participating preference can pay you less than a lower clean one at every sale below hundreds of millions; this shows where, by how much, and what to ask for |
| **Metrics** | A graded SaaS scorecard: MoM growth, burn multiple, LTV:CAC, CAC payback, quick ratio, churn, net revenue retention, magic number. A metric whose inputs were left blank shows "No data", never a grade; emptying an entered input sets it back to blank |
| **Pipeline** | Investor board from target to committed, committed versus target, weighted coverage, follow-up nudges for stale conversations and overdue next steps |

![Compare term sheets on the fictional sample company: Lead A offers $6M at $30M pre with a 15% pool and a 2x participating preference, Lead B $6M at $24M pre with a 10% pool, 1x. Lead B pays the founders more at every sale from $7.5M to $461M (up to $8.77M more), and Lead A would need a $396M pre-money, or a preference of at most 0.31x, to match it at a $72M sale; the effective pre-money is $25.6M against $21.8M once the pool top-up comes out](docs/screenshots/term-sheets.png)

_Compare term sheets, on the sample company: the higher headline valuation pays the founders less at every sale
below $461M; to match at a $72M sale it would need a $396M pre-money, or a preference of at most 0.31x instead of 2x. Every number here is checked
against an independently written waterfall ([docs/ACCURACY.md](docs/ACCURACY.md#term-sheet-comparison-codesrcoffersts))._

<details>
<summary>More screenshots (sample data)</summary>

![Overview](docs/screenshots/overview.png)
![Cap table and dilution](docs/screenshots/captable.png)
![SaaS metrics scorecard](docs/screenshots/metrics.png)
![Fundraising pipeline](docs/screenshots/pipeline.png)
![Runway, dark theme](docs/screenshots/runway-dark.png)

</details>

Everything is local. Your workspace is one readable JSON file at `~/.founderkit/workspace.json`. No account, no
cloud, no telemetry. To show a co-founder or an investor, **Share a read-only link** (at the bottom of the view):
the runway, cap table and metrics travel inside the link after the `#`, which browsers never send to a website, and
open in the browser demo as a copy that saves nothing. The investor pipeline, the term sheets you are comparing and your investor updates are never included. Current test results are in the latest CI run (the badge at the top); [STATUS.md](STATUS.md) keeps the dated history, the next queue and the work log.

## Connect it in one line

You need Node.js 20.19+ (or 22.12+ on Node 22) and git. No clone. This prints the config for each chat app:

```bash
npx -y github:baytechgenai-max/founderkit#main setup
```

The first run downloads and builds FounderKit once (about 10 seconds on a fast connection). Then let it add itself to Claude Desktop:

```bash
npx -y github:baytechgenai-max/founderkit#main setup --write claude-desktop
```

It shows the change and asks first. It keeps a backup of the file and changes only the `founderkit` entry.
The entry it writes is pinned to the commit you installed, so it does not change under you.
Quit Claude Desktop fully and reopen it. `--remove claude-desktop` takes it out again.

Claude Desktop and VS Code are MCP Apps hosts: that is where the dashboard views draw (in VS Code with the
`chat.mcp.apps.enabled` setting on; not yet run inside them; see [Use it in your chat app](#use-it-in-your-chat-app)). The other hosts it knows are `vscode`, `claude-code`,
`codex`, `cursor` (add `--global` for every project), `gemini` and `opencode` (like `cursor`: the project's
`opencode.json`, or the `opencode.jsonc` it has; `--global` writes `~/.config/opencode/opencode.json`); Claude Code,
Codex, Cursor, Gemini CLI and OpenCode get the answers in text. For `vscode`, `cursor` and `opencode`, run it in your
project folder.

`copilot` is GitHub Copilot CLI (`~/.copilot/mcp-config.json`, or `$COPILOT_HOME`); it is a terminal, so
the dashboard does not draw there and the tools answer in text. `cline` writes Cline's `cline_mcp_settings.json` (Cline 4.x: `~/.cline/data/settings/`; an older Cline 3.x file in VS Code's storage when only that exists, or `--editor code|insiders|vscodium|cursor|windsurf|shared`); its chat draws no MCP Apps view, so the dashboard does not draw there and the tools answer in text. `roo` (Roo Code) writes this folder's `.roo/mcp.json`, or with `--global` the `mcp_settings.json` in an editor's `rooveterinaryinc.roo-cline` storage (`--editor code|insiders|vscodium|cursor|windsurf`; plain JSON, so comments are refused; its `disabled`, `alwaysAllow`, `timeout`, `watchPaths`, `disabledTools` kept), and `kilo` (Kilo Code, an OpenCode fork) this folder's `kilo.json` (or the `.kilo/` / `.kilocode/` / `kilo.jsonc` file `kilo mcp add` would pick), `--global` for `~/.config/kilo/kilo.json` (comments kept); neither draws the dashboard, the tools answer in text. `zed` writes this folder's `.zed/settings.json` (`context_servers`, the flat `{ command, args }` entry; an older nested `source: custom` entry is replaced), or with `--global` Zed's own `settings.json` (`~/.config/zed` on macOS and Linux, `$XDG_CONFIG_HOME/zed` when set, `%APPDATA%\Zed` on Windows); comments and trailing commas are kept, so are your `enabled` / `remote` / `timeout`. Zed starts a project's server only in a trusted worktree, and does not draw the dashboard, the tools answer in text. `continue` (Continue, the VS Code and JetBrains extension) writes FounderKit's own block file, this folder's `.continue/mcpServers/founderkit.yaml`, or with `--global` the one in `~/.continue/mcpServers/` (`$CONTINUE_GLOBAL_DIR` when set); `--remove` deletes that file, a file of that name that is not FounderKit's is refused, and your `connectionTimeout` is kept. Its tools work in Agent mode; its chat renders MCP Apps views (read in its source, not run yet), so the dashboard should draw there; its `cn` command line reads `~/.continue/config.yaml` instead. `goose` adds the `founderkit` extension to Goose's `config.yaml` (`~/.config/goose`, `$XDG_CONFIG_HOME/goose`, `%APPDATA%\Block\goose\config` on Windows, `$GOOSE_PATH_ROOT/config`), one file for every project; the file must exist (run `goose configure` once first), comments and other extensions are kept, so are your `enabled` / `timeout` / `description`. Goose Desktop renders MCP Apps views (since 1.19, read in its source, not run yet); the Goose CLI answers in text. `qwen` (Qwen Code, a Gemini CLI fork) writes `mcpServers` in `~/.qwen/settings.json` (`$QWEN_HOME/settings.json` when set: `$QWEN_HOME` replaces `~/.qwen`), one file for every project, Gemini CLI's `{ "command", "args" }` entry, comments kept; `setup` also prints the `qwen mcp add --scope user founderkit ...` line. Its Web Shell (`qwen serve`, also the Qwen Code desktop app) renders MCP Apps views, so the dashboard should draw there (read in its source at v0.30.9, not run yet); the `qwen` terminal answers in text. Qwen Code connects no MCP server in an untrusted folder. `kimi` (Kimi CLI) writes `mcpServers` in `~/.kimi/mcp.json` (`$KIMI_SHARE_DIR/mcp.json` when set), one file for every project, the `{ "command", "args" }` entry `kimi mcp add` writes; the file stays plain JSON (Kimi CLI reads no comments, so a file with them is refused); `setup` also prints the `kimi mcp add --transport stdio founderkit -- ...` line. No Kimi CLI front end (the terminal, `kimi web`, an editor over ACP) draws MCP Apps views (read in its source at tag 1.52.0, not run), so the dashboard does not draw there and the tools answer in text. `crush` (Crush) writes `mcp` in Crush's global `crush.json` (`~/.config/crush/crush.json`; `$CRUSH_GLOBAL_CONFIG/crush.json`, or `crush/` in `$XDG_CONFIG_HOME`, Windows too), one file for every project, the `{ "type": "stdio", "command", "args" }` entry with `$`, backquotes and the backslashes before them escaped (Crush shell-expands both); the file stays plain JSON, and your `disabled`, `disabled_tools`, `enabled_tools` and `timeout` on the entry are kept. A `crushrc` beside it still wins on the same key; `setup` also prints the crushrc line (`mcp add founderkit --command ... --args ...`). Crush is a terminal and draws no MCP Apps views (read in its source at tag v1.1.0, not run), so the dashboard does not draw there and the tools answer in text. VS Code marks `.vscode/mcp.json` deprecated (removed February 2027):
`setup --write vscode --vscode-file root` writes the project's `.mcp.json` instead (off by default).

DeepSeek Harness (`dsh web`) draws the dashboard with the community `dsh-mcp-apps` 0.3.1 plugin (run by a robot with a stand-in model on dsh 0.2.3-alpha.4 and 0.3.0-rc.4); edits in the view save with `allowAppToolCalls: allow` (or `'approve'`, during the model's turn; the default `deny` refuses them) ([config and results](docs/HOST_RUNS.md#2026-12-21-deepseek-harness-dsh)).

## From a clone

To change the code, or to run it without npx:

<!-- quickstart -->
```bash
git clone https://github.com/baytechgenai-max/founderkit.git && cd founderkit
npm install
npm run build
```

`node backend/dist/index.js setup` prints the config for this clone, and `setup --write claude-desktop` writes it.

To look before you set up a host, `npm run demo` builds and serves the browser demo on
[http://127.0.0.1:4173/](http://127.0.0.1:4173/) (the real view and server in your browser, on the fictional sample
company; your edits stay in that browser; Ctrl+C stops it).

To add it by hand to an MCP host that supports MCP Apps, such as Claude, VS Code or Goose (not yet tested in Claude,
ChatGPT or VS Code: so far it runs in a local test host built on the official MCP Apps SDK, and a robot has run it in
MCP Inspector and Open WebUI; see Development): for hosts that launch
stdio servers, add this to the host's MCP config, with your real path:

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

For hosts that connect over HTTP, start the server and point them at `http://127.0.0.1:3333/mcp`:

<!-- quickstart -->
```bash
npm start -- --http
```

Hosts that do not support MCP Apps still work: every tool returns a short text summary (runway status, the
largest holders, graded metrics, follow-ups due), and the assistant is told to put the numbers in its reply, so
you get the answers even without the interactive views.

It starts with a fictional sample company so every view has something to show. The first real financial number you
give the assistant replaces the sample. Investors you add and a company name you set are kept; only the fabricated
financial sections are discarded. If you start by editing in the view instead, your first saved edit makes the
sample your workspace in place: every number on screen is kept (delete the sample rows that do not apply), and the
assistant stops treating it as sample data. Until the first save, from the assistant or the view, nothing is written
to disk: the sample is held in memory, so opening the dashboard creates no folder or file.

## Use it in your chat app

**Not yet run inside Claude, ChatGPT or VS Code themselves.** [A robot has run it in two open-source MCP Apps hosts (MCP Inspector and Open WebUI)](docs/HOST_RUNS.md); the real apps are next. The steps below follow each app's
documented way to add an MCP server. Until the check is done, nothing here claims the dashboard
renders in them. `setup --write <host>` (above) makes these changes for you; this is how to do them by hand.

### Claude Desktop

Open Claude > Settings > Developer > Edit Config (`claude_desktop_config.json`), merge the
`mcpServers` entry from "From a clone" into it, then quit Claude fully and reopen it. Claude
Desktop starts servers without your shell's `PATH`, so if `node` comes from nvm, fnm or Volta, put
the full path from `which node` in `"command"`.

### VS Code

Save this as `.vscode/mcp.json` in a folder you open, press Start above the entry, then use the
Chat view in Agent mode:

```json
{
  "servers": {
    "founderkit": {
      "type": "stdio",
      "command": "node",
      "args": ["/ABSOLUTE/PATH/TO/founderkit/backend/dist/index.js"]
    }
  }
}
```

### Claude on the web and ChatGPT (developer mode)

These connect to a URL, so they need a public HTTPS address. FounderKit runs on your machine, so
use a temporary tunnel ([`cloudflared`](https://developers.cloudflare.com/cloudflare-one/connections/connect-networks/do-more-with-tunnels/trycloudflare/),
no account needed). Point it at a throwaway workspace, not your real one:

```bash
FOUNDERKIT_HOME="$HOME/.founderkit-try" npm start -- --http    # terminal 1: http://127.0.0.1:3333/mcp
cloudflared tunnel --url http://127.0.0.1:3333 --http-host-header 127.0.0.1:3333   # terminal 2
```

Use the printed `https://<random>.trycloudflare.com/mcp` as the URL:

- **Claude on the web:** Settings > Connectors > Add custom connector, paste the URL, no OAuth. In
  a chat, "+" > Connectors > switch it on.
- **ChatGPT:** Settings > Apps & Connectors > Advanced settings > Developer mode on. Then Create,
  paste the URL, Authentication: No authentication. In a chat, "+" > Developer mode > pick it.

**Security:** while the tunnel runs, anyone who has the URL can call every tool, which means they
can read and change the workspace the server uses. There is no login. That is why the command
above uses a separate `FOUNDERKIT_HOME` with the sample company: do not tunnel your real
`~/.founderkit`. Your numbers also go to Anthropic or OpenAI as part of the chat. Stop both
commands with Ctrl-C when you are done, remove the connector, and delete `~/.founderkit-try`.

### DeepSeek Harness

Core DeepSeek Harness (`dsh`) is an MCP client only: add FounderKit as a stdio MCP server with the
same command and arguments as above (see DeepSeek Harness's docs for where the entry goes). The
tools work and answer in text (the summaries described above). The dashboard does not render in
core `dsh`.

The community host plugin [`dsh-mcp-apps`](https://www.npmjs.com/package/dsh-mcp-apps) (0.3.1)
renders MCP App views. From reading its code (not run with FounderKit): it drops a result's
`_meta` but keeps `structuredContent`, which the dashboard draws from, so the first view should
show. Saving an edit from the view, and loading the workspace when the view opens without a tool
result, are calls from the view to the server, and the plugin denies those by default; set
`allowAppToolCalls` to `'allow'` or `'approve'` for this server to use them.

## Things to say

- "Show me the starter scenarios."
- "Load the seed round starter scenario." (or "Show me what FounderKit does: load the hiring two engineers scenario.")
- "Show my founder dashboard."
- "Give me a one-page company summary I can print for an investor meeting."
- "Export this month's investor update as a Markdown file (or a printable HTML page)."
- In the Investor update tab, "Download investor update (HTML)" or "Download investor update (Markdown)" saves the update as a file.
- "We have $900K in the bank, $75K payroll and $30K MRR growing 8% a month. How long is our runway?"
- "What if we hire two engineers in March at $16K a month each? Don't save it."
- "Compare my saved runway plan with hiring two engineers in March: how much runway do I lose, and which plan lasts longer?"
- "Show my runway month by month for the next 18 months: cash at the start of each month, payroll, opex, one-offs, net burn and cash at the end."
- "Plan hiring two engineers at $16K a month from March and a designer at $12K from June: what happens to my runway, and how long do we last without them?"
- "Model a $6M Series A at $24M pre-money with a 10% post-round option pool."
- "What changes if we raise $12M at $40M pre with a 10% pool instead of the saved Series A: who is diluted, who is added, and how many new shares?"
- "Same Series A, but create 500,000 new option shares in the pool just before it closes: who gets diluted?"
- "Alice has 1M options at $0.10 and exercised 400k; the rest of the pool is 1M. What does she own after the seed, and what does everyone get in a $20M sale?"
- "If we sell for $5M, $10M or $25M, what does each investor make on their money?"
- "Our SAFEs convert in a $3M seed at $12M pre. Then a $10M Series A at $40M pre. How much will we own after each?"
- "We have a $500K note at 8% from January 2025 with a $5M cap. If the seed closes on 1 January 2026 at $12M pre, what does it convert into? Our angel has pro rata: what if she takes all of it?"
- "The note has full ratchet anti-dilution (or broad-based weighted average), and a later note was issued at a lower cap with MFN on the first: what if the Series A prices below the cap?"
- "We have two term sheets: $6M at $30M pre with a 15% pool and a 2x participating preference, or $6M at $24M pre with a 10% pool, 1x. Which is better for us, and what valuation would make the first one as good at a $72M sale?"
- "Draft a term sheet for a $6M Series A at $24M pre with a 10% pool, 1x non-participating, broad-based anti-dilution, a 3-person board with 1 investor seat and full pro rata, for my lawyer to review."
- "Audit my cap table before I send it to investors: what should I fix?"
- "What does my SAFE (or convertible note) convert to if the next round is at $6M, $12M or $24M pre-money?"
- "Split equity between my two cofounders and me: I'm CEO full-time, one CTO full-time, one designer part-time; score us on role, commitment and idea and use a 4-year vest with a 1-year cliff."
- "We scored Ana, Ben and Cy on role, commitment and idea with weights 40/35/25: what is a fair split, and what does the monthly vesting look like?"
- "Plan option grants for my next hires: 2% for a CTO, 0.25% for a senior engineer and 100,000 shares for a designer, 4-year vest with a 1-year cliff. What does each get, what does it cost our option pool, and what does it do to the cap table?"
- "Can our option pool cover a 300,000-share plan for three planned hires? Show the pool before and after and who gets diluted."
- In the Cap table tab, open “Grant planner: plan option grants for planned hires” to add planned hires yourself (shares or % of fully diluted, strike, vesting and cliff, grant date, before or after the round), see the pool cost and dilution update as you type, and click “Add … to my option grants” to save them; an assistant `equity_grant_planner` answer opens the same panel with its plan.
- "Here is my Paddle (or Lemon Squeezy, Polar, Recurly, RevenueCat or Stripe) subscriptions export: what are my MRR, churn and customers? Show me before saving."
- "Import my shareholders from the Cap table tab's CSV box."
- In the Cap table tab, "Import a whole cap table (Open Cap Table Format)": choose your system's OCF export.
- In the Cap table tab, "Download cap table CSV" saves the shareholders and option grants; paste or choose that file under "Import from CSV" to restore it exactly. Or in chat: "Export my cap table as CSV."
- "Export my runway, cap table and vesting as CSV" (see [Financials CSV](#financials-csv)): one download with the runway table, the cap table and each option grant's month-by-month vesting, or any one of them ("Export my runway as CSV", "Export my vesting as CSV").
- "Back up my workspace to a file." (or "Export my workspace file before I reset.") saves everything — profile, runway plan, cap table, metrics, pipeline and investor updates — as one JSON file.
- "Here is my workspace file from the browser demo (or from my other computer): import it." Paste the file's text (the `founderkit-<company>-<date>.json` the web demo's Export downloads, or `~/.founderkit/workspace.json`); FounderKit previews what would replace the saved workspace, then restores it exactly.
- In the Runway tab, "Import from your accounting tool": choose your QuickBooks Online or Xero Profit and Loss and Balance Sheet exported to CSV (or a CSV with Month, Cash, Revenue, Costs, MRR), check what changes, save. Or in chat: "Here is my P&L export, update my runway."
- In the Runway tab, "Import from your billing system": choose Stripe, Paddle, Lemon Squeezy, Polar, Recurly or RevenueCat and your subscriptions export (CSV, all statuses); MRR, new, expansion, contraction and churned MRR and customers for the Metrics are computed month by month as Stripe defines MRR, shown before anything is saved. Or in chat: "Here is my Paddle subscriptions report, update my SaaS metrics."
- Billing through Polar: in the Polar dashboard open Sales, Subscriptions, clear the filters, choose Export CSV in the actions menu, start the date range before your first subscription, and tick Net Amount, Currency, Current Period End, Trial End, Canceled At, Ends At, Ended At and Discount besides the default columns. Choose Polar and that file under "Import from your billing system". FounderKit reads Net Amount (without tax, after discounts) and refuses a file with only Amount, which includes tax for most customers outside the US, Canada and India. The export comes from your own browser session; FounderKit never asks for a Polar access token or calls Polar.
- Billing through Recurly: in the Recurly admin console set the site time zone to UTC (Configuration > Site Settings), open Analytics > Exports, choose Subscriptions (version 7), Subscription Status **All**, Export On **Activated** and Time range **All Time**, click Generate Export, download the ZIP and unzip it, then choose the CSV inside under "Import from your billing system" with Recurly and "Count at the price before the discount" chosen. The export has no coupon or discount column (total_recurring_amount = unit_amount x quantity + add_on_amount is before coupons), so FounderKit asks you to choose list prices before it imports, and it refuses tax-inclusive, ramp-priced and shipping rows and rows whose stop date or billing period is missing. The same files can be fetched through the API (GET /export_dates, then GET /export_dates/{export_date}/export_files). The export comes from your own browser session; FounderKit never asks for a Recurly API key or calls Recurly.
- Billing through RevenueCat (app stores, or Stripe through RevenueCat): set up a Scheduled Data Export (S3, Google Cloud Storage, Azure or Email) with the **Transactions** feed as CSV and tick `rc_original_app_user_id`, `store_transaction_id`, `renewal_number`, `product_duration`, `start_time`, `end_time`, `effective_end_time`, `purchased_currency`, `price_in_purchased_currency`, `is_auto_renewable`, `is_trial_period`, `is_sandbox`, `ownership_type` and `store`, then choose the CSV under "Import from your billing system" with RevenueCat. Each transaction counts at `price_in_purchased_currency` from `start_time` to `effective_end_time`, normalised to a month by its `product_duration` (`P1M`, `P1Y`, `P1W`, ...); trials, one-time purchases, promotional, sandbox, family-shared, invalid and free rows are left out; a missing `product_duration` or `effective_end_time`, several currencies and two versions of one transaction are refused. One file per currency (the feed has no currency filter).
- "I met Priya from Northwind today, she wants the data room. Cheque is about $500K."
- "Which investors do I need to follow up with?"

You can also edit numbers directly in the view. Edits are saved and the assistant is told what changed, so the
next question you ask is answered from current numbers.

## Tools

| Tool | Purpose |
|---|---|
| `founder_dashboard` | Overview of all four areas |
| `runway_simulator` | Runway and burn; `save: false` for what-ifs |
| `compare_runway_plans` | Two runway plans side by side with the same simulator as `runway_simulator` (`a` and `b`, each the simulator's fields, all optional: omitted fields keep the saved values and `hires`, `raises`, `oneOffs` replace the saved lists; nothing is saved): runway months, cash-out month, cash at the horizon, default alive or dead, total raised, total burn over the horizon and the first month it turns cash-flow positive for each side, the difference B minus A and which plan lasts longer, in a compact Plan A / Plan B table and the difference line; `structuredContent` is `{ a, b, diff }`; validation errors name Plan A or Plan B; read-only |
| `runway_table` | The month-by-month runway table from the same simulator as `runway_simulator`: the simulator's fields, all optional (omitted fields keep the saved values; `hires`, `raises` and `oneOffs` replace the saved lists; nothing is saved; no `save` field), plus optional `months` (how many months to show, default 12, capped at the horizon): for each month 1..N its number, label (YYYY-MM), starting cash, revenue, payroll (including hires), opex, one-offs, raises, net burn and ending cash, a totals row over the whole horizon and the month the cash runs out (if any), in a compact aligned table with the summary lines (runway months, status, cash-out month, insights); `structuredContent` is `{ months: [{ month, label, startCash, revenue, costs, netBurn, endCash }], cashOutMonth, runwayMonths }` (`costs` is payroll + opex + one-offs + cost of revenue, so costs - revenue = net burn); the cash in the bank includes option exercise cash from the cap table; read-only |
| `hiring_plan` | A month-by-month hiring plan and what it does to runway, on top of the saved runway plan (read-only; no `save` field): `hires` (0 to 20, each `{ role, salary, start }`; `salary` is the fully loaded monthly cost; `start` is a whole month 1 to 24 from now, 1 = the current month, or a YYYY-MM date in that window; added on top of the saved hires, which stay), optional `months` (horizon 1 to 36, default 18, overriding the saved horizon) and optional `raise` (`{ amount, month? }`: one planned fundraise, month defaults to 1, added to the saved raises and included in both the plan and the comparison). For each month: headcount (these hires on payroll), added monthly payroll, total monthly costs (payroll, opex and one-offs plus cost of revenue, so costs - revenue = net burn), net burn and ending cash; plus a summary (cash-out month and runway months with the hires, the same without the hires, and the runway difference in months) and totals (total payroll added over the horizon, the monthly added payroll by the last month, the number of hires). Uses the same simulator as `runway_simulator`, with option exercise cash from the cap table; text is an aligned table plus the summary lines; `structuredContent` is `{ months: [{ month, label, headcount, addedPayroll, costs, netBurn, endCash }], summary: { cashOutMonth, cashOutLabel, runwayMonths, baselineCashOutMonth, baselineCashOutLabel, baselineRunwayMonths, runwayDifferenceMonths }, totals: { addedPayroll, monthlyAddedPayroll, hires } }` |
| `cap_table_modeler` | Cap table, SAFEs, convertible notes (MFN; anti-dilution in later down rounds: broad-based or narrow-based weighted average, full ratchet), pro rata, priced round and later rounds (option pool top-up: `poolTopUp` `{ shares }` or `{ percentOfPost }`, or `targetPoolPct`; pay-to-play: `payToPlay`), option grants, vesting and exercise (strike price; vesting: grant date, months, cliff; exercise only up to the vested shares; cash to the company; spread in the exit on vested unexercised options), secondary sales, exit split (sale or Dissolution Event); `save: false` for hypothetical term sheets |
| `compare_term_sheets` | Two to four offers for the next round side by side on your cap table: effective pre-money, payouts by sale price, crossovers, the cost of each term, a counter-offer pre-money or preference multiple (`matchAt`); `save: false` to compare without saving |
| `term_sheet_draft` | A Markdown draft term sheet for the next priced round, to hand to a lawyer. Takes the `cap_table_modeler` round inputs (`preMoney`, `investment`, `poolTopUp` `{ shares }` or `{ percentOfPost }` or `targetPoolPct`, `liquidation`: `{ multiple, participating, participationCap, seniority }`, `proRataPct`, `payToPlay`, `investor`, `roundName`, `closeDate`) and the stated terms `antiDilution` (`broad-based` default, `narrow-based`, `full-ratchet` or `none`) and `boardSeats` (`{ total, investor, founder?, independent? }`). The draft has a header (company name from the saved profile, a `[DATE]` placeholder), the round (amount, pre-money, price per share, post-money, fully diluted shares before and after, new shares, option pool top-up), the ownership table before and after the round for every holder, options, converting SAFEs and notes, the unissued option pool, pro-rata purchases and the new investor, and a key terms section with one-line plain-English explanations and the current value of each term, ending with a "not legal advice" line. Every number comes from the same priced-round model as `cap_table_modeler` (`computeCapTable`; no separate math): the round replaces any saved priced round, SAFEs and notes convert in it as the modeler does, and later rounds, offers and secondary sales are left out. Anti-dilution and board seats are stated terms only (the model does not apply anti-dilution to the round's preferred stock or model board seats), and the draft says so. Text is the Markdown draft itself; `structuredContent` is `{ company, round: { name, investor, preMoney, investment, postMoney, pricePerShare, newShares, fullyDilutedSharesBefore, fullyDilutedSharesAfter, poolTopUp, poolAfter, poolPctAfter }, ownership: [{ holder, kind, sharesBefore, pctBefore, sharesAfter, pctAfter }], terms: { liquidation, optionPool, antiDilution, boardSeats, proRataPct, payToPlay, payToPlayText }, warnings, markdown }`. Bad inputs or a round that cannot be priced return an error; read-only (no `save` field). The cap table view shows the draft as a panel: the round numbers, the ownership table before and after, each key term with its plain-English note, the warnings, and the full Markdown with **Copy Markdown** (copies `structuredContent.markdown` exactly) and **Download .md** |
| `exit_scenarios` | Proceeds per holder across several sale prices through the same liquidation waterfall as `cap_table_modeler` (1 to 20 prices): total paid to holders, each holder's proceeds (preferred/common split, SAFEs, notes with interest to `exitDate`, option strikes on vested unexercised options only), the multiple of invested capital where there is one, and an aligned table; read-only |
| `investor_returns` | What each investor makes at several sale prices through the same liquidation waterfall as `cap_table_modeler` and `exit_scenarios` (`exitPrices`, 1 to 20 positive numbers; optional `exitDate`): for each investor — preferred holders, SAFE holders (Purchase Amount), note holders (principal), the round investor and pro-rata buyers — the money invested, the proceeds and the multiple (proceeds / invested, rounded to 2 decimals) at each price, and the best and worst multiple across the range with the price where each occurs. Founders, common stock, advisors, employees, option grants and any investor row with 0 invested are summed in a separate "Founders and common" total with no invested amount. Text: a table (investor, invested, one column per exit price with the proceeds and multiple in parentheses), the founders-and-common row and a one-line best/worst summary; `structuredContent` is `{ exitPrices, investors: [{ holder, kind, invested, proceeds: [...], multiples: [...], bestMultiple, bestAt, worstMultiple, worstAt }], common: { label, holders, proceeds: [...] } }`; read-only. The cap table view shows the result as a panel at the top: a compact proceeds-by-investor table (invested, proceeds and multiple at each exit price, best and worst exit, and the totals rows: investors total, founders and common, all holders), which scrolls sideways on a phone |
| `round_scenarios` | What raising the same new money does to ownership at several pre-money valuations, with the same priced-round model as `cap_table_modeler` (`raise`, 1 to 20 `preMoneys`, optional `poolPct` 0 to 30 of post-money fully diluted, optional `investor` name): price per share, new shares, post-money, and every holder's ownership before and after the round (new investor and unissued pool included), in an aligned table and `structuredContent.scenarios`; read-only |
| `safe_scenarios` | What one SAFE or convertible note converts to across 1 to 10 next-round pre-money valuations, with the same priced-round model as `cap_table_modeler` (no separate math: each valuation is a priced round on the saved cap table, the saved round replaced, later rounds and offers left out). Pick a saved instrument by `id` or 0-based `index` (SAFEs first, then notes), or neither for the first SAFE, else the first note; or give a hypothetical inline with `type` (`safe post-money`, `safe pre-money` or `note`) and `amount`, plus `cap`, `discountPct`, `interestRatePct`, `issueDate`, `maturityDate` as they apply, added alongside any saved SAFEs and notes. `preMoneys`: 1 to 10 positive pre-money valuations; omit for 0.5x, 0.75x, 1x, 1.5x and 2x the instrument's cap (an uncapped instrument needs `preMoneys`). Optional `investment` (the next round's new money): omitted, the saved round's investment, option pool terms and close date are reused; given, a plain round with no pool top-up; with neither, conversion is shown with no new money. Optional `closeDate` for a note's interest. For each valuation: `pricePerShare` (pre-money / pre-round fully diluted shares), `conversionPrice` (lower of the cap price, discount price and round price; post-money SAFE cap / post-money fully diluted), `shares`, `ownershipPct` (fully diluted after the round) and `binding` (`cap`, `discount` or `round`). Text: a heading, an aligned table and notes; `structuredContent` is `{ instrument, scenarios: [{ preMoney, pricePerShare, conversionPrice, shares, ownershipPct, binding }], notes }`; empty cap table or no SAFE or note gives a clear message, bad inputs an error; read-only (no `save` field) |
| `starter_scenarios` | Six named, ready-to-run what-if scenarios to show what FounderKit does, with no setup: `seed-round` (a $6M seed at $24M pre with a 10% option pool top-up, a converting post-money SAFE and two founders; cap table view), `safe-conversion` (two post-money SAFEs in a $4M seed at $12M pre, one binding at its $8M cap and one at its 20% discount), `two-round-path` (a $4M seed at $16M pre then a $10M Series A at $40M pre; the founders' dilution), `hire-two-engineers` (two senior engineers at $16K a month from months 2 and 4; runway view), `bridge-raise` (one hire and a $1.5M bridge in month 4), `saas-scorecard` (one month of $50K MRR, growth, churn and CAC numbers; metrics view). With no `id` it lists them by name (id, section, summary, question, what to try; `structuredContent.scenarios`); with an `id` it loads that scenario as an unsaved what-if draft and opens its view (`draft: true`, the saved workspace's `revisions`, `scenario`; the view's Keep saves that section, Discard drops it, as with `cap_table_modeler` `save: false`). Each scenario is one complete workspace section for an example company (USD); every number shown is computed by the existing models (`computeCapTable`, `computeRoundPath`, `simulateRunway`, `computeMetrics`) on a blank workspace holding that section, so no saved or sample number is mixed in. Unknown ids are an error naming the available ids; nothing is saved; read-only (no `save` field) |
| `round_forecast` | Where ownership goes across 1 to 5 future priced rounds, applied in order to the saved cap table with the same priced-round model as `cap_table_modeler` (`rounds`: each `{ preMoney, raise, poolPct?, investor? }`, `poolPct` 0 to 30 of post-money fully diluted): each round is priced on the fully diluted shares the round before it leaves (price per share compounds), returning pre-money, raise, post-money, price per share, new shares, and every holder's ownership before and after that round (existing holders, converted SAFEs and notes, the pool, earlier rounds' investors and that round's new investor), plus the founders' total dilution from today to the last round; aligned tables and `structuredContent.rounds`; read-only |
| `vesting_schedule` | The vesting schedule of the option grants on the saved cap table (`grant` optional: a holder name or id, or a grant id; `asOf` optional YYYY-MM-DD, default today): for each grant its grant date, total months, cliff, shares, strike price and exercised shares, the vested and unvested shares and percent vested at `asOf`, and a month-by-month vesting table (date, vested, unvested, exercised, % vested) using the same monthly vesting as `cap_table_modeler`; a grant without vesting dates is reported as not time-based; an aligned table per grant and `structuredContent` `{ asOf, grants: [{ holder, id, grantDate, totalMonths, cliffMonths, shares, strikePrice, exercised, vestedAtAsOf, unvestedAtAsOf, schedule: [{ date, vested }] }] }`; read-only |
| `equity_grant_planner` | Plan option grants for planned hires (or a grant plan) against the saved cap table (read-only; no `save` field): `grants` (1 to 50, each `{ name, shares? | pct?, strikePrice?, grantDate?, totalMonths?, cliffMonths?, kind?, afterRound? }`; give `shares` (whole shares above 0) or `pct` (a percent of the saved cap table's fully diluted shares before the plan, more than 0 to 100, converted to whole shares by rounding), not both), optional `vesting` defaults `{ grantDate?, totalMonths?, cliffMonths? }` (defaults: `grantDate` = `asOf`, 48 months, a 12-month cliff; `totalMonths` 0 means no vesting; a grant can override each), optional plan `strikePrice` (a grant's own `strikePrice`, else the plan's, else the saved priced round's price per share, else 0) and optional `asOf` (YYYY-MM-DD, default today, the date vesting is measured at). Each grant is added to the saved option grants and modelled with the same cap table model as `cap_table_modeler` (no separate math): it counts as fully diluted from the start and comes out of the unissued option pool (a plan larger than the pool floors the pool at 0 and adds the shortfall, diluting existing holders; an `afterRound: true` grant comes out of the post-round pool; a saved plain `optionsGranted` total is kept beside the plan); vesting is the same monthly vesting as `vesting_schedule`. Text: a grants table (holder, shares, % of fully diluted before and after, strike, vesting with the cliff date, vested and unvested at `asOf`; a total row), the option pool before and after (shares used, whether the pool covers the plan, the shortfall), the cap table effect (changed rows, added rows, the fully diluted totals) and the warnings; `structuredContent` is `{ asOf, currency, grants: [{ id, holder, kind, shares, requestedPct, pctOfFullyDiluted, pctAfter, strikePrice, afterRound, grantDate, totalMonths, cliffMonths, cliffDate, vestedAtAsOf, unvestedAtAsOf, schedule }], totalShares, pctOfFullyDiluted, pctAfter, pool: { before, used, after, shortfall, sufficient, pctUsed, pctBefore, pctAfter }, before, after, holders, added, removed, totals: { fullyDilutedBefore, fullyDilutedAfter, newSharesIssued }, warnings }`. |
| `cofounder_split` | Split founder equity among 2 to 12 cofounders from weighted factor scores, with vesting (read-only; no `save` field). `cofounders`: 2 to 12, each `{ name, title?, scores }` (names unique, case-insensitive); `scores` are 0 to 10 on `role`, `commitment`, `idea` and `capital` (a factor left out counts as 0). `factorWeights`: relative weight per factor, 0 to 1000 (e.g. `{ role: 40, commitment: 35, idea: 25 }`; they need not add to 100); omit for equal weight across the factors someone scored above 0; a factor left out has weight 0. Each cofounder's `points` = sum of (weight x score), rounded to 4 decimals, and `totalPoints` is the sum of those rounded points (so the table's Points column adds up; shares use the exact points); `percentage` = points / total points rounded to 0.01% by largest remainder (`apportion`, ties to the earlier cofounder) so the shares add up to exactly 100, with `basisPoints` integers summing to 10000. Shared `vesting`: `{ startDate? (YYYY-MM-DD, default today), cliffMonths? (whole 0 to 120, default 12; 0 = no cliff), totalMonths? (whole 1 to 120, default 48) }`; nothing vests before the cliff, at the cliff `cliffMonths/totalMonths` vests, then `1/totalMonths` each month. Text: a split table (title, factor scores, points, share; total 100.00%), the factor weights, the rounding note, the vesting terms and `cliffDate`, a monthly table of cumulative vested % of the company per cofounder (months 1 to `totalMonths`) and the warnings. `structuredContent` is `{ cofounders: [{ name, title, scores, points, percentage, basisPoints }], totalPoints, factorWeights: [{ factor, weight, weightPct }], vesting: { startDate, cliffMonths, totalMonths, cliffDate, firstVestDate, fullyVestedDate }, schedule: [{ month, date, vestedMonths, vestedFraction, cofounders: [{ name, vestedPct }], totalVestedPct }], warnings, markdown }` (`markdown` is the same split as a Markdown document: split table, factor weights, vesting terms, monthly schedule and warnings, every share to two decimals). The cap table view draws the **Founder split** panel at the top when the host hands it the result: tiles (cofounders, total points, vesting months and cliff, fully vested date), the split table, the factor weights, the vesting terms, the monthly vesting schedule, the warnings, and the Markdown in a copyable block with **Copy Markdown** and **Download .md**. Warnings: a cofounder at 0% (with positive points under 0.01% the warning says the share rounds to 0.00%; with no points it says no points from the weighted factors), a 50/50 split or an exact 50% stake, a stake of 85% or more, a stake under 5%, a weighted factor nobody scored, scored factors left out of `factorWeights`, a cofounder missing a weighted factor's score, no cliff, cliff equal to the period, a period under 12 months. Reads nothing from the saved workspace and changes nothing; a planning model, not legal or tax advice |
| `cap_table_diff` | The saved cap table compared with a what-if: pass the same fields as `cap_table_modeler` (`round`, `holders`, `safes`, `notes`, `optionGrants`, `secondaries`, `optionsGranted`, `optionPoolAvailable`, `laterRounds`, `exitDate`, `exitValue`, `dissolution`; no `save` field). Omitted fields keep the saved values, lists replace the saved lists and `round` replaces the saved round (`null` removes it); both sides come from the same cap table model. Per holder (matched by id, then by name): shares and ownership % before and after and the change (`deltaShares`, `deltaPct` in percentage points); holders added and removed; totals (fully diluted shares before and after, net new shares issued). Text: a compact table of the holders that changed, a line for the added and removed holders and the totals; `structuredContent` is `{ before, after, holders: [{ holder, beforeShares, afterShares, beforePct, afterPct, deltaShares, deltaPct }], added, removed, totals: { fullyDilutedBefore, fullyDilutedAfter, newSharesIssued } }`; read-only |
| `cap_table_audit` | A read-only health check of the saved cap table: lists the problems a founder should fix before an investor sees it, each with a severity (`error`, `warning` or `info`), a short message, and the holder or field it concerns. Checks: holders with zero, negative or invalid shares; duplicate holder names (info); `optionsGranted` not matching the sum of the option grants; the model's fully diluted totals against the sum of its rows and its ownership percentages adding up to 100% (only when the model's own numbers disagree, never display rounding); a priced round whose numbers do not reconcile (post-money, price per share, new investor shares, the new-investor and pro-rata rows, and the option pool against its percent target — a target the existing pool already exceeds is a warning); option grants whose strike is above the round price (warning), grants already fully vested (info), and exercised shares that are a separate row from a holder of the same name in the holdings list (warning); SAFEs and notes whose valuation cap is below the current pre-money (info), a valuation cap and discount both set (info), and a note whose maturity date has passed (warning); and an unissued option pool below 1% of fully diluted shares (warning); a cap table the model cannot price is a `model_error` error. Text: findings grouped by severity (Errors, Warnings, Info) with a one-line summary ("2 errors, 1 warning, 3 info — fix the errors before sharing"), "No problems found" when clean, and a clear message on an empty cap table. `structuredContent` is `{ ok, empty, counts: { error, warning, info }, findings: [{ severity, code, message, holder?, field? }] }`; `ok` is true when there are no errors and `empty` is true when the cap table has nothing to audit. The cap table view draws the audit as a **Cap table audit** panel at the top (counts, findings grouped by severity, Close) when the host hands it the result. Optional `asOf` (YYYY-MM-DD, default today) for note maturity and option vesting; read-only (no `save` field) |
| `saas_metrics_scorecard` | Graded SaaS metrics from one month of numbers |
| `fundraising_pipeline` | Investor board; set the round target and name |
| `upsert_investor`, `remove_investor` | Keep the pipeline current from chat |
| `set_company_profile`, `reset_workspace` | Name, currency, stage; start over |
| `investor_update` | This month's investor update: every number from your workspace with the change since the last update you recorded as sent, last month's goals and asks followed up in your words; `record: true` records it as sent |
| `import_financials` | This month's cash, revenue and costs (and MRR) from a QuickBooks Online or Xero Profit and Loss and Balance Sheet CSV export, or a month-by-row CSV: previews every change first, lists what it did not import and why, refuses what it cannot read without guessing; `save: true` saves it |
| `import_subscriptions` | The SaaS scorecard's MRR, new, expansion, contraction and churned MRR, customers and new customers from a subscriptions CSV export of `source` "stripe" (Dashboard export), "paddle" (Billing's Subscriptions report), "lemonsqueezy" (a subscriptions CSV with the columns named as in its API; amounts in cents, before tax), "polar" (the dashboard's Export CSV with Net Amount), "recurly" (Analytics > Exports > Subscriptions, version 7: total_recurring_amount in main units, list prices, interval from the current billing period) or "revenuecat" (the Transactions feed of Scheduled Data Exports: one row per transaction, price_in_purchased_currency from start_time to effective_end_time, interval from product_duration), computed month by month (UTC) as Stripe defines MRR (trials, free and ended excluded; per customer), with ARPA, logo churn and 12-month net revenue retention: previews every change first, lists what it did not import and why, refuses several currencies, amounts that include tax, unknown discounts and anything it cannot read one way; `save: true` saves it. Rules and the six layouts: [docs/ACCURACY.md](docs/ACCURACY.md#saas-metrics-from-a-subscriptions-export) |
| `import_stripe` | The same as `import_subscriptions` with `source` "stripe" (kept as an alias for existing callers), including `amountIs` for quantities above 1 |
| `export_ocf` | The cap table as an Open Cap Table Format (OCF 1.2.1) `.ocf.zip`, the open standard Carta, Pulley and law firms' systems import: shareholders, stock classes with their preferred terms, option grants (each grant for its whole shares at its strike, any exercised shares as an OCF exercise of the grant into common stock issued from the plan at the strike) and pool, SAFEs and notes; lists what OCF cannot hold and every required field it had to fill in. Read-only; the cap table view's "Download OCF package" saves the same file |
| `export_summary` | A printable one-page company summary as one self-contained HTML file (inline CSS, no scripts, no external requests; open it in any browser or print it to PDF): the company name; the ownership table (holder, shares, % fully diluted, after the last modelled round); the option pool (granted, unissued, total); the latest round (amount, pre-money, post-money, price per share); runway (months, cash-out date, default alive or dead) when runway numbers are entered; the key metrics that are filled in (MRR, growth, customers, burn multiple, round committed and the graded SaaS metrics); and the date in the footer. The same computed values as the views and text summaries; names are HTML-escaped; empty sections say so. Read-only; the overview view's "Download company summary (HTML)" saves the same file (`asOf` defaults to today) |
| `export_investor_update` | This month's investor update as a file: `format` `html` (default: one self-contained HTML file, inline CSS, no scripts, no external requests, print-friendly, A4 `@page` and `@media print` rules) or `markdown` (plain text). It holds the company name, the month, the key numbers with the change since the last update recorded as sent (rows with nothing entered left out), what became of last update's goals and asks (those with a status), highlights, lowlights, goals for next month and asks (an empty section says "None added yet."), the signoff and a footer with the date; the coaching flags are left out. Built by the same `buildInvestorUpdate` as `investor_update` and the update view, so every number matches; HTML is escaped and Markdown escapes `& < >` and Markdown punctuation (`` \ ` * _ [ ] | ~ # ``), so no raw script or markup and no link or image is made (`[text](url)` and `![img](url)` stay text); no external URLs are made. Attached as a `text/html` or `text/markdown` resource, opens the investor update view; `month` (YYYY-MM, default the month of `asOf`) and `asOf` (YYYY-MM-DD, default today) optional. Read-only; the update view's "Download investor update (HTML)" and "(Markdown)" save the same files |
| `export_cap_table_csv` | The cap table as a round-trip CSV (see [Cap table CSV](#cap-table-csv)): a holder row per shareholder and an optionGrant row per option grant, with ids, strike, exercised, afterRound and vesting; attached as a `.cap-table.csv` file. Read-only; the cap table view's "Download cap table CSV" saves the same file |
| `export_financials_csv` | The founder's numbers as CSV (see [Financials CSV](#financials-csv)), `kind` required: `runway` (the `runway_table` rows: month, cash, revenue, costs, netBurn, endCash), `cap_table` (exactly the `export_cap_table_csv` rows), `vesting` (every option grant month by month: grantId, holder, month, date, shares, vested, unvested) or `all` (one CSV with a `# runway`, `# cap_table` and `# vesting` section separated by a blank line). Optional `asOf` (YYYY-MM-DD, default today) and `months` (runway rows shown, default 12, at most the horizon). RFC 4180 quoting, LF line endings, plain numbers, ISO dates; attached as `<company>-<as of>.<kind>.csv` (`.financials.csv` for `all`); `structuredContent` is `{ kind, rows, columns, csv }`. An empty workspace gets a short message instead of a CSV. Read-only |
| `import_cap_table_csv` | Import that CSV back: holders and option grants with ids, strike, exercised, afterRound and vesting. Strict: unknown columns, bad numbers, dates, kinds, vesting or duplicate ids are refused with the line number and nothing is saved; without `save: true` it only previews what would replace the saved shareholders and option grants |
| `export_workspace` | The whole workspace as one JSON file — the same file an install keeps at `~/.founderkit/workspace.json` and the one the web demo's Export downloads: the company profile, the runway plan (hires, raises, one-offs), the cap table (holders with preferred terms and pro rata, option grants with vesting, pool, SAFEs, notes, the priced round, later rounds, term-sheet offers, secondaries), the metrics, the pipeline and the investor updates (draft and sent). Attached as `founderkit-<company>-<date>.json` (`application/json`; two-space indented JSON ending in a newline, the bytes the store writes); the note lists what it holds. Read-only. Unlike `export_ocf` and the CSV exports, it is the complete workspace, and `import_workspace` restores it exactly (see [Workspace file](#workspace-file-backup-and-restore)) |
| `import_workspace` | Restore a workspace file: pass its text as `json`. Strict on the file — not JSON, not a FounderKit workspace (no company, runway, cap table or metrics section), a `version` other than 1, or a section that is not a JSON object is refused with the reason and nothing is changed; the file is then made whole with the store's own repair (the one an install runs on a hand-edited or older file), and rows it cannot read (a shareholder with no name, a SAFE with no investor, a sent update with no figures) are left out and listed. Without `save` it only previews what would replace the saved workspace (the company, what the file holds, what the saved workspace holds, the sections that differ); with `save: true` it replaces the whole saved workspace |

Four more tools (`fk_get_state`, `fk_save_section`, `fk_save_investor`, `fk_import_holders`) are visible only to the
view, not the model. `fk_import_holders` takes a plain shareholders CSV (`csv`), a round-trip cap table CSV (`capTableCsv`, or a `csv` with the exported header) or the JSON files of an OCF package (`ocf`); what an OCF
import maps, assumes, lists as not imported and refuses is in [docs/ACCURACY.md](docs/ACCURACY.md#import-from-the-open-cap-table-format-codesrcocfts).

### Cap table CSV

`export_cap_table_csv` (the cap table view's **Download cap table CSV**, and the web demo's "Download the cap table
as CSV") writes a UTF-8 CSV with one fixed header row and this stable column order:

```
type,id,name,kind,shares,holder,strikePrice,exercised,grantDate,totalMonths,cliffMonths,afterRound
```

- **`holder` row**: `id` (the saved row id, optional), `name` (up to 80 characters), `kind` (`founder`, `investor`,
  `employee`, `advisor` or `other`; blank reads as `other`), `shares` (a whole number). The grant columns are blank.
- **`optionGrant` row**: `id` (the grant's saved id, optional), `holder`, `kind` (optional; `employee` when blank),
  `shares` (a whole number above 0), `strikePrice` (a price of 0 or more), `exercised` (0 when none), and, when
  present, `grantDate` (`YYYY-MM-DD`), `totalMonths` (1 to 600; monthly vesting), `cliffMonths` (up to `totalMonths`)
  and `afterRound` (`true` when granted after the priced round's close). Blank cells for `grantDate`, `totalMonths`,
  `cliffMonths`, `afterRound` and an option grant's `kind` mean not set; `exercised` 0 means none exercised.
- A cell with a comma, double quote, newline or leading/trailing space is quoted, double quotes doubled
  (`"Ada, ""The CEO"" Lovelace"`). A cell that starts with `=`, `+`, `-`, `@`, a tab or a CR — which a spreadsheet
  would run as a formula — is written with a leading single quote and always in double quotes
  (`"'=SUM(A1)"`, CSV formula-injection guard), so it opens as text; the readers below take that one quote off a
  quoted guarded cell again, so a hostile name round-trips exactly. Rows are written holders first (in saved order),
  then option grants (in saved order). The file is named `<company>-<as of date>.cap-table.csv`.

`import_cap_table_csv` (preview first; `save: true` replaces), `fk_import_holders` with `capTableCsv` (or a `csv`
whose header is this one) and the cap table view's **Import from CSV** box all read the same CSV back into the
same holders and option grants, ids included. It accepts CRLF line endings, a UTF-8 BOM, blank and trailing lines,
the known columns in another order and optional columns left out. It refuses an unknown or duplicate column name,
a missing `type` or `shares` column, a bad number, kind, date or type, `exercised` above `shares`, a `cliffMonths`
above `totalMonths` (or with no `totalMonths`), `totalMonths` with no `grantDate`, a duplicate id, a holder row
with grant fields, an optionGrant row with `name`, or more than 1,000 holders or 200 grants: every problem is listed
as `Line N: ...` and nothing is saved.

The CSV carries shareholders and option grants only. SAFEs, notes, the option pool, the priced round, later rounds,
secondaries and offers are left as they are; **preferred terms and pro rata rights are not in the CSV** and are
cleared from replaced holders (the reply names any that were cleared). Use OCF for the whole cap table with those
terms. The rules and limits are in
[docs/ACCURACY.md](docs/ACCURACY.md#cap-table-csv-codesrccaptable-csvts-2026-12-23).

### Financials CSV

`export_financials_csv` exports the founder's numbers as CSV in one read-only download. `kind` is required:

- **`runway`**: the `runway_table` rows for the saved plan (the same simulation, with the option exercise cash from the
  cap table in cash today). Header `month,cash,revenue,costs,netBurn,endCash`: month 1..N (default 12, at most the
  plan's `horizonMonths`; optional `months` changes it), the cash the month starts with, revenue, costs (payroll
  including hires, opex, one-offs and cost of revenue, so costs − revenue = net burn), net burn and ending cash.
- **`cap_table`**: exactly the rows `export_cap_table_csv` writes, under its fixed header
  (`type,id,name,kind,shares,holder,strikePrice,exercised,grantDate,totalMonths,cliffMonths,afterRound`): a `holder`
  row per shareholder, then an `optionGrant` row per option grant. The file name is the same
  `<company>-<as of>.cap-table.csv`.
- **`vesting`**: every option grant of `vesting_schedule` month by month (measured at `asOf`, default today). Header
  `grantId,holder,month,date,shares,vested,unvested`: the cliff month (or month 1 without a cliff) through the end of
  the vesting period, each on its vesting date (`YYYY-MM-DD`), with cumulative vested and remaining unvested shares. A
  grant without a vesting period has one row with `month` and `date` blank and all its shares vested.
- **`all`**: one CSV with those three sections in order, each under a `# runway`, `# cap_table` or `# vesting` line,
  separated by one blank line. If a section has no data its header row is still written; if all three are empty the
  reply is the empty-workspace message.

Cells with a comma, double quote, newline or leading/trailing space are quoted RFC 4180 style (as in
[Cap table CSV](#cap-table-csv)), and a cell a spreadsheet would run as a formula (`= + - @`, tab or CR first) gets
the same leading-quote guard there; lines end in LF with a final newline, numbers are plain (no currency symbols or
thousands separators) and dates are ISO. The CSV is the text reply (after a short note) and is attached as a
`text/csv` file; `structuredContent` is `{ kind, rows, columns, csv }` — the data row count (headers and `# kind`
lines not counted; for `all` the three sections added up), the column names in order (for `all`, the three sections'
columns without repeats) and the CSV text. The file is `<company>-<as of>.runway.csv`, `-vesting.csv` or `-financials.csv`
(`-cap-table.csv` for `cap_table`, the same as `export_cap_table_csv`). A bad `kind` is an error naming the valid kinds. When nothing is saved for
the requested kind, the reply is a short message per kind instead of a CSV. Read-only: nothing is changed.

### Workspace file (backup and restore)

`export_workspace` saves the whole workspace as one JSON file: exactly the file an install keeps at
`~/.founderkit/workspace.json` (written the same way: two-space indented JSON ending in a newline) and the file the
web demo's **Export** downloads (`founderkit-<company>-<date>.json`; the company name as a file-name part is
lowercased Latin letters and digits, other runs as one dash, at most 40 characters, `company` when nothing is left).
It holds every section: the company profile (name, currency, stage), the runway plan (cash, revenue, costs, growth,
hires, raises, one-offs, horizon), the cap table (holders with preferred terms and pro rata, option grants with
strike, exercise and vesting, the option pool, SAFEs, convertible notes, the priced round, later rounds, term-sheet
offers, secondaries), the SaaS metrics, the pipeline (round name, target, investors) and the investor updates (the
draft and the updates recorded as sent). The JSON is attached as an `application/json` file;
`structuredContent.workspaceExport` is `{ fileName, bytes, counts, isSample }`, where `counts` are the rows in the
file (holders, optionGrants, safes, notes, hires, raises, oneOffs, investors, sentUpdates). Read-only: nothing is
written. On the bundled sample the note says so.

`import_workspace` reads one back. Pass the file's text as `json` (the web demo's Export and an install's
`workspace.json` are the same format; a leading UTF-8 BOM, as Windows Notepad saves, and CRLF line endings are
accepted, and an install's own `workspace.json` may have a BOM too). It is strict on the file before anything is
touched: a text that is not JSON, JSON that is not an object, a `version` other than 1, an object with none of
`company`, `runway`, `capTable` or `metrics`, or a section that is not a JSON object is refused with the reason
(`Nothing was imported or changed.`) and
the saved workspace is left byte for byte as it was (text over 5,000,000 characters is refused before parsing, as
in the web demo). A file that passes is made whole by the store's own
`repairWorkspace` — the same repair an install runs when it loads a hand-edited or older file: missing fields take
their defaults, numbers are clamped, bad dates dropped and text cut to the lengths the tools accept (a company name
80 characters, currency 5, stage 40, an investor's firm 80, next step 200, notes 2,000 and intro 120, a hire or
one-off title 80, a round or investor name 80), and a row that cannot be read at all (a shareholder with no name, a
SAFE with no investor, a note with no investor, a sent update with no figures or date; an empty name or investor
counts as none) is left out. Every row left out is listed by list (`Left out: 1 of 3 shareholder rows in the file
could not be read (or are beyond the limit saved in one file) and were left out.`). Each list is capped at the tools' limits — holders 1,000, option grants 200,
SAFEs and notes 100 each, hires 200, raises 50, one-offs 100, investors 1,000, later rounds and offers 4 each,
secondaries 50, sent updates 36 — and rows past a cap are counted in the same `Left out` lines.
Without `save` it only previews: the company and what the file holds, the saved workspace and what it holds, the
sections that differ (company profile, runway, cap table, SaaS metrics, pipeline, investor updates), the rows left
out, and whether saving would change anything at all; nothing is written. With `save: true` the file replaces the
whole saved workspace (everything saved now is replaced; the saved workspace's `updatedAt` becomes the import's
time). A file exported from the bundled sample is saved as the sample, and the note says the next number saved from
the chat replaces it. `structuredContent.workspaceImport` is `{ preview, ok, company, currency, stage, isSample,
counts, current: { company, currency, isSample, counts }, dropped, changed, changedSections }` (plus `errors` on a
refusal). Export → import gives back the same workspace section for section: the other exports leave things out
(OCF has no pro rata rights, note maturity dates, uncapped participation or modelled rounds; the cap table CSV has no
preferred terms, SAFEs, notes, pool or round; the financials CSV has no pipeline or updates), the workspace file has
everything.

## Prompts

Hosts that show a prompt menu get five ready-made starting points:

| Prompt | What it does |
|---|---|
| `startup-review` | Reviews runway, cap table, metrics and pipeline, and ends with three actions |
| `raise-readiness` | Checks whether the numbers and pipeline support the next round |
| `term-sheet-what-if` | Models a term sheet with `save=false` and compares it with the saved round |
| `compare-term-sheets` | Asks for every money term of your offers, compares them with `compare_term_sheets`, and explains the crossovers and the counter-offer |
| `investor-update` | Drafts this month's investor update: the numbers and what changed come from FounderKit, the story and last month's follow-ups from you |

## How the model works, and its limits

FounderKit is a planning tool, not a system of record. It models what you type; your lawyer and your
Carta-class tooling keep the official records.

- **Post-money SAFEs** follow the YC post-money definition: ownership is amount / cap of the company
  capitalization, which includes every converting SAFE and the existing pool but not the new round.
- **Pre-money SAFEs** follow the YC pre-money definition: the cap price is cap / (the capitalization before any
  SAFE converts, plus any option pool top-up made for the round). Other SAFEs are left out, so pre-money SAFEs
  do not dilute each other; the top-up is included, so pre-money SAFE holders are not diluted by it. This is the
  rule in YC's Post-Money Safe User Guide (its comparison with the original safe, and its Example 2), and both of
  the guide's worked examples are tests. Every formula, its source and its limits: [docs/ACCURACY.md](docs/ACCURACY.md).
- **A SAFE converts** at the lowest of its cap price, its discount price and the round price.
- **The pre-money valuation covers** converted SAFEs and the pool top-up, so both dilute existing holders and
  not the new investor.
- **Option pool top-up before a round** (`round.poolTopUp`, on the priced round or a later round): either
  `{ shares: N }` (N new unallocated option shares created immediately before the round closes) or
  `{ percentOfPost: P }` (the unissued pool after the round is P%, 0 to 50, of post-money fully diluted; the
  older `round.targetPoolPct` is the same percent rule). The new pool shares are issued pre-money, so existing
  holders (founders and earlier investors) bear the dilution, while the new investors' ownership
  (`investment / (pre-money + investment)`) and the price per share are what the round's terms give. The pool
  appears as the unissued option pool row, counts in fully diluted ownership and the pool %, and is the same
  unissued pool as before in the exit waterfall (not a payable class). Give one form, non-negative, percent at
  most 50; omit it and every number is unchanged.
- **Convertible notes** convert in the priced round on principal plus interest (Actual/365, from the issue
  date to the round's close date), at the lowest of the cap price, the discount price and the round price.
  Interest is simple by default (`principal x rate x days / 365`); with **annual compounding**
  (`compounding: "annual"`) it compounds once for each full 365 days and the days left over add simple interest:
  `principal x (1 + rate)^years x (1 + rate x rest / 365)`. The view and the assistant say what compounding adds
  over simple interest. The cap
  is read as a **pre-money cap** with the same denominator as a pre-money SAFE (shares before the round plus the
  round's pool top-up), so notes do not dilute each other or pre-money SAFEs; post-money SAFEs count the notes'
  shares, as YC's form says. A round after the maturity date gets a warning and the note is still shown converting,
  as if extended; what a note does at maturity is in its own terms and is not modelled. Before a round a note is
  debt, repaid its principal plus interest accrued to the exit date (`exitDate`, a query like `exitValue`; principal
  only without one) ahead of all stock in a sale or a dissolution. **MFN** (`mfn: true`): the note converts at the lowest
  price of any later note in the list (a lower cap or a higher discount); it says when that changes nothing.
  **Anti-dilution** (`antiDilution: 'broad-based' | 'narrow-based' | 'full-ratchet'`): if a later priced round
  prices below the note's conversion price, the conversion price falls by the industry formula: broad-based
  weighted average counts the fully diluted pre-round capitalization (issued shares, granted options, the
  unissued pool after its top-up, and all outstanding convertibles) as A; narrow-based counts issued shares only;
  full ratchet sets the price to the round price. The extra shares dilute existing holders, not the new investor,
  and the view and the assistant show the difference against no anti-dilution. Other compounding (daily, monthly) and other day
  counts are not modelled. Note forms vary: check yours against these rules
  ([record](key_decisions/2026-12-19-convertible-notes-pro-rata.md),
  [anti-dilution and MFN](key_decisions/2026-12-22-convertible-anti-dilution-mfn.md)).
- **Pro rata rights**: a holder's pro rata % is how much of its pro rata share of each round it buys; the share is
  its shares over the cap table just before the round (the YC side letter's Company Capitalization). It buys at the
  round price, out of the round's investment: the round's price and size do not change, the new investors buy the
  rest. A SAFE's or note's right is in the round it converts in only; a round's investors can have one in the
  rounds after it.
- **Secondary sales** (`secondaries`): an existing holder sells shares to a buyer at a price per share
  (`pricePerShare`, or `atRoundPrice: true` for the round's price). The sale is modelled when the priced round
  closes (or today without a round): the money goes to the seller and none to the company; total shares, the
  round price, SAFE and note conversions, pro rata, anti-dilution and pay-to-play do not change. The buyer is a
  new holder row holding the seller's class: common stock, or the same preferred series with the money invested
  moved in proportion (`invested x shares sold / shares held`, so total preferences are unchanged). Pro rata
  rights stay with the seller. The view and the assistant show each sale's shares, price, proceeds, the
  seller's ownership before and after, and the buyer's stake; the buyer and the seller's remaining shares are
  carried into later rounds. (record: [secondary sales](key_decisions/2026-12-23-secondary-sale.md)).
- **Option grants, vesting and exercise** (`optionGrants`): a list of grants, each with a holder, shares, strike price,
  any shares exercised and optional vesting (`grantDate`, `totalMonths` 1 to 600 for monthly vesting, `cliffMonths`).
  With `totalMonths` set, the grant vests monthly (1/totalMonths a month from `grantDate`; nothing before the cliff,
  the first `cliffMonths` vest on the cliff date; vested shares rounded down to whole shares) and is measured at one
  date: the priced round's `closeDate`, else `exitDate`, else today. Only vested shares can be exercised (an exercise
  above the vested shares is refused), and only vested unexercised options are paid a spread at an exit; the unvested
  part is not exercisable and is not paid. A grant without vesting dates is fully vested (with no date at all, a
  vesting grant is treated as fully vested with a warning). A grant marked `afterRound: true` was made after the priced
  round's close, out of the post-round pool: not in the pre-money, and the pool falls by the grant. When grants are listed they are the granted options (their sum
  replaces `optionsGranted`). Granted options count as fully diluted from the start, so **exercising** moves the
  exercised shares from Options granted to a new common row for the holder: the company receives
  `exercised x strikePrice` cash, issued shares rise (the other holders' share of the issued stock falls) and
  fully diluted ownership does not change. In the **exit waterfall** a vested unexercised option is paid its spread
  (common price less strike) when in the money and nothing when out of the money (it is left out of the common
  split), and the strike on the in-the-money options is cash to the company on exercise. Exercised shares are
  common stock; grants carry their strikes into the later rounds. The view shows an Option grants table and
  editor, and the assistant says what the exercise paid, issued and left. An OCF package carries each grant's
  holder and strike price, and importing one restores the grants (exercised shares are already shareholder rows),
  so exporting after an exercise and importing it back keeps the exit spread of the options still outstanding.
  (record: [option grants and exercise](key_decisions/2026-12-23-option-grants-and-exercise.md)).
- **The priced round, then up to four later rounds.** Each later round starts from the cap table the round before it
  left: SAFEs and earlier investors keep their shares and preferences, and the pool is topped up again. An exit is
  split after the last round. Anti-dilution is modelled for convertible notes that have it; anti-dilution for a
  round's other preferred shares and new SAFEs or notes between rounds are not modelled. Holder row ids are made
  unique on the way in (the first row keeps its id; a later row repeating it, or a row whose id collides with a row
  id the cap table creates such as `new-investors`, gets `holder:<id>`), so two holders sent with one id stay two
  holders and keep their own preferences and pro-rata rights in every later round. A holder, SAFE, note or
  secondary sale whose id is one the dilution path creates itself (`round-1`..`round-5`, or starting `pro-rata:`)
  gets a fresh id with its list's prefix (`holder:`, `safe:`, `note:`, `secondary:`, avoiding existing ids, holder
  and buyer names, pro-rata groups and reference strings), so it keeps its own row in later rounds, in the view's
  Later rounds table and in `round_forecast`; references to it (a secondary sale's `seller`, `payToPlay.participating` in the priced
  round and later rounds, a holder's `proRataGroup`, `noteProtections[].id`) follow the fresh id, and a
  `proRataGroup` written as a path row id (`round-1`) but naming no row gets its own name so it cannot join the
  path's investor row. A secondary sale's id is checked against the pro-rata (`pro-rata:<group>`) and exercised
  option (`option:exercise:<grant>`) row ids the cap table creates before it, so a sale sent with id `pro-rata:gA`
  gets the bumped id `computeCapTable` gives it, and a secondary sale's `seller` follows only the renames of holders
  and of earlier sales; a grant keeps the id `computeCapTable` gives it as sent (e.g. `grant:round-1` when a holder
  held `round-1`), so its exercised row keeps that id too; a later round's `payToPlay.participating` naming a
  carried pro-rata purchase by its group's old id (`pro-rata:<old group>:<round>`) follows the renamed group
  (`holder:`, `safe:`, `note:`, `secondary:` or `group:`). The with/without pay-to-play comparison keeps the same
  row ids and finds a carried pro-rata purchase in the run without the provision by the take that made it (its
  round, group and claim kind), so duplicate names cannot pair an outcome with another row; a participant's
  comparison purchase is its own claim group's holder take (its `proRataGroup`, else its id), so a labelled group
  keeps it and another claim sharing the id is not read. Model an earlier closed round by entering the resulting share counts as
  holders.
- **Pay-to-play** (`round.payToPlay`, on the priced round or a later round): a down-round term. An existing
  preferred holder that does not participate (is not in `participating`) and whose series is priced below its own
  price per share (`invested / shares`) converts to common stock, or to a defined lesser series (`convertTo:
  { name, multiple, ... }`), keeping its shares and losing its liquidation preference (or part of it). A holder in
  `participating` keeps its preferred and buys its full pro rata share of the round. `appliesTo` limits it to named
  series. A holder converted in one round stays converted in later rounds. The view and the assistant show the
  outcome per holder and the round with vs without the provision (ownership, preferences, and the exit waterfall's
  payout vs). A term sheet offer can carry its own `payToPlay` in **Compare term sheets** (`offers[i].payToPlay`;
  omitted = none, replacing the saved round's provision as its liquidation terms do), so two offers that differ only
  in the provision show the difference in ownership, preferences, sale proceeds and the one-term-at-a-time steps.
  (record: [pay-to-play](key_decisions/2026-12-22-pay-to-play.md)).
- **Draft term sheet** (`term_sheet_draft`): a Markdown draft for the next priced round, to hand to a lawyer. It takes
  the modeler's round inputs (`preMoney`, `investment`, `poolTopUp` or `targetPoolPct`, `liquidation`, `proRataPct`,
  `payToPlay`, `investor`, `roundName`, `closeDate`) and the stated terms `antiDilution` and `boardSeats`, and builds
  a header (the company name from the saved profile and a `[DATE]` placeholder), the round (amount, pre-money, price
  per share, post-money, fully diluted shares before and after, new shares, pool top-up), the ownership table before
  and after (every holder, options, converting SAFEs and notes, the unissued pool, pro-rata purchases and the new
  investor) from `computeCapTable` (the same priced-round model as `cap_table_modeler`; no separate math), and a key
  terms section with one-line plain-English explanations and the current value of liquidation preference, option
  pool, anti-dilution, board seats, pro rata and pay-to-play, ending with a "not legal advice" line. Anti-dilution
  and board seats are stated terms only: the model applies anti-dilution to convertible notes, not to the round's
  preferred stock, and does not model board seats. The round replaces any saved priced round (later rounds, offers
  and secondary sales are left out); read-only, nothing saved. The cap table view shows the draft as a panel at the
  top: the round numbers, the ownership table before and after, the key terms with their plain-English notes (from
  the same `termSheetKeyTermNotes` that writes the Markdown), the warnings, and the whole Markdown in a copyable
  block; **Copy Markdown** copies `structuredContent.markdown` exactly and **Download .md** saves it as a file. A
  text-only result (no `structuredContent`) is ignored and a malformed payload never reaches the panel.
- **Exit payouts** follow the liquidation waterfall: each preferred series (the round's, the SAFEs converting in
  it, and earlier preferred you mark on a shareholder) takes its preference first, by seniority, then the greater
  of that or its as-converted share; participating preferred, with or without a cap, is supported (a cap at or
  below the preference counts the preference, so it pays exactly as non-participating). Defaults are
  1x non-participating, pari passu. The view and the assistant give the exit value above which each series
  converts. **Dissolution Event** (`exitValue` with `dissolution: true` on `cap_table_modeler`; the view's Event
  select next to the exit value): the company shuts down and distributes what is left. Before any priced round each
  SAFE holder is paid its Purchase Amount back and never converts (YC post-money safe, Dissolution Event), on par
  with preferred, junior to convertible notes as debt (their principal plus interest accrued to the exit date,
  `exitDate`), senior to common; preferred stock and common are split as in a sale. After a priced round the SAFEs
  are already Safe Preferred Stock, so the split is the same as a sale.
  Option grants with a strike are paid their spread (above); the plain options granted total has no strike and is
  paid as common. **Exit scenarios** (`exit_scenarios`): the same waterfall at 1 to 20 sale prices at once, with the
  total paid to holders, each holder's proceeds and the multiple of invested capital where there is one (proceeds
  over money invested; for an option grant, over the strike paid to exercise it) — common stock has none.
  **Investor returns** (`investor_returns`): the same waterfall at 1 to 20 sale prices for each investor — money
  invested, proceeds and the multiple (proceeds / invested, rounded to 2 decimals) at each price, and the best and
  worst multiple across the range with the price where each occurs; founders, common stock, options and any
  zero-invested row are summed in a separate "Founders and common" total with no invested amount; read-only.
  The cap table view shows the result as a panel at the top: a proceeds-by-investor table with the invested amount,
  proceeds and multiple at each exit price, the best and worst exit, the totals (investors total, founders and
  common, all holders) and a one-line best/worst summary; a new result replaces it, any other result clears it,
  and a text-only result is ignored.
  **Round scenarios** (`round_scenarios`): the same priced round at 1 to 20 pre-money valuations for one raise
  (`raise`; optional `poolPct`, 0 to 30, sizes the unissued pool after the round, and `investor` names the new
  money), each with its price per share, new shares, post-money and every holder's ownership before and after the
  round; read-only. **SAFE and note scenarios** (`safe_scenarios`): what one SAFE or convertible note converts to
  at 1 to 10 next-round pre-money valuations (default 0.5x, 0.75x, 1x, 1.5x and 2x its cap), chosen by `id` or
  0-based `index` (SAFEs first, then notes; default the first SAFE, else the first note) or given inline as a
  hypothetical (`type` `safe post-money` / `safe pre-money` / `note`, `amount`, `cap`, `discountPct`,
  `interestRatePct`, `issueDate`, `maturityDate`), through the same priced-round model as `cap_table_modeler` (the
  saved round's investment, pool terms and close date are reused unless `investment` or `closeDate` is given, and
  with no round at all the conversion is shown with no new money). Each valuation gives the round price per
  share, the instrument's conversion price, its converted shares, its fully diluted ownership after the round and
  which term binds (`cap`, `discount` or `round`); an uncapped instrument needs `preMoneys`; read-only.
  **Multi-round forecast** (`round_forecast`): 1 to 5 future priced rounds in order on the saved
  cap table (`rounds`, each with `preMoney`, `raise`, optional `poolPct` 0 to 30 and `investor`): each round is the
  next priced round on the cap table the round before it leaves, so its price per share is built on the post-round
  fully diluted shares; it returns each round's terms, every holder's ownership before and after that round, and
  the founders' total dilution from today to the last round; read-only. **Option vesting schedule**
  (`vesting_schedule`): each grant's vesting dates (the cliff, then each month through the end of the period) with
  the cumulative vested shares, and the vested and unvested shares at `asOf` (default today), for every grant or the
  one matching `grant` (a holder name or id, or a grant id); a grant without vesting dates is reported as not
  time-based; read-only. **What-if diff** (`cap_table_diff`): the saved cap table against a what-if given the same
  fields as `cap_table_modeler` (omitted fields keep the saved values; lists replace saved lists; `round` replaces
  the saved round, so the after side is that round on the cap table before any priced round — pass `round: null` to
  see the cap table without it). Rows are matched by id, then by name: each matched holder gets shares and
  ownership before and after and the change (`deltaShares`, `deltaPct` in percentage points), the holders added
  and removed are listed, and the totals give fully diluted shares before and after and the net new shares issued;
  nothing is saved; read-only. **Cap table audit** (`cap_table_audit`): a health check of the saved cap table,
  grouped by severity with a one-line summary (`2 errors, 1 warning, 3 info — fix the errors before sharing`),
  or "No problems found". It flags holders with zero, negative or invalid shares and duplicate holder names
  (info); `optionsGranted` that does not match the sum of the option grants; the model's fully diluted total or
  ownership percentages not agreeing with the sum of its rows (only when the model's own numbers disagree;
  differences of 0.05 points or less are display rounding); a priced round whose post-money, price per share,
  new investor shares or new-investor and pro-rata rows do not reconcile, or whose pool does not reach its
  percent target (a target the existing pool already exceeds is a warning, since no top-up is added); option
  grants whose strike is above the round price (warning), grants already fully vested (info), and exercised
  shares that are a separate common row from a holder of the same name in the holdings list (warning); SAFEs and
  notes whose valuation cap is below the current pre-money (info), a valuation cap and discount both set (info),
  and a note whose maturity date has passed (warning); and an unissued option pool below 1% of fully diluted
  shares (warning). A cap table the model cannot price is an error (`model_error`), and the other checks still
  run. The workspace keeps no separate issued-share total, so the total-vs-sum checks are `optionsGranted`
  against the sum of the grants and the model's total against the sum of its rows; 409A valuations, board seats,
  option expiry and tax are not checked. Optional `asOf` (default today) sets the date for note maturity and
  option vesting; read-only, nothing saved. The cap table view shows it as a **Cap table audit** panel at the
  top: the counts as tiles, the findings grouped errors, warnings and info with each message, code and holder
  or field, and "No problems found" when clean (or that the cap table is empty); **Close** hides it, and any
  other assistant result clears it. Taxes and debt other than convertible notes
  are ignored. Rules and sources:
  [docs/ACCURACY.md](docs/ACCURACY.md).
- **Financials CSV** (`export_financials_csv`): one read-only CSV download for the founder's numbers, `kind` required:
  `runway` (the `runway_table` rows: month, cash, revenue, costs, netBurn, endCash), `cap_table` (exactly the
  `export_cap_table_csv` rows), `vesting` (every option grant month by month from `vestingSchedule`: grantId, holder,
  month, date, shares, vested, unvested) or `all` (one CSV with a `# runway`, `# cap_table` and `# vesting` section
  separated by a blank line). No separate math; RFC 4180 quoting, LF, plain numbers, ISO dates; attached as a CSV;
  `structuredContent` is `{ kind, rows, columns, csv }`; an empty workspace gets a message, a bad kind an error.
- **Workspace file** (`export_workspace` / `import_workspace`): the whole workspace as one JSON file — the bytes the
  store writes to `~/.founderkit/workspace.json` and the file the web demo's Export downloads — and a strict import
  that previews first and restores it through the store's own repair (the same repair an install runs on a
  hand-edited file). No math of its own: the file is the workspace as saved; the counts are list lengths. A row the
  repair cannot read is left out and listed; everything else comes back exactly.
- **Not modelled**: SAFE anti-dilution and MFN, anti-dilution for a round's other preferred shares, pay-to-play
  for unconverted SAFEs or notes, compounding other than annual (each full 365 days) and day counts other than
  Actual/365, exit multiples, a note's own maturity terms, new SAFEs or notes between priced rounds, secondary sales between
  later rounds or in term-sheet comparison, option expiry, early exercise or tax on exercise, options granted after a
  round's close out of a term sheet's pool top-up (saved grants apply to every offer as entered).
- **Share precision**: the cap-table solver stops when a step is under one part in 10^12 of the capitalization,
  with an error bound. Terms that cannot be priced at all (SAFEs that would need more than the round gives them)
  are refused with a sentence saying what to change, not priced wrong. Shares are shown as whole shares and the
  price to 4 decimals; only the display is rounded, never the math.
- **SAFEs above half the company**: when SAFEs convert into more than 50% of the company, the cap table and the
  assistant's summary add a warning (usually a typo, such as an extra zero). The terms are still priced.
- **Benchmarks** on the scorecard are common investor rules of thumb. They vary by stage and business model.
  Percentages, multiples and payback past 1,000 show as "over 1,000%" / "over 1,000x" / "over 1,000 mo" (display only;
  the value and grade use the exact number).
- **Runway** treats month 1 as the current month and applies hires, one-offs and raises in the month you give.
  **Comparing two runway plans** (`compare_runway_plans`) runs both through the same simulator over their own horizons and reports the B minus A differences; total burn is cash plus total raised less cash at the horizon (the sum of monthly net burn, excluding fundraises), and the first cash-flow-positive month is the operating breakeven month (one-offs excluded). On the bundled sample, omitted fields start blank, as in `runway_simulator`'s what-ifs.
  **The month-by-month table** (`runway_table`) is the same simulation's monthly series with each month's starting cash (the previous month's ending cash; month 1's is the plan's cash including option exercise cash) and a totals row over the whole horizon (net burn is cash plus total raised less ending cash, exact to the cent). The text table shows the first `months` months (default 12, capped at the horizon) and states that the totals row covers the whole horizon; the structured months are rounded to the cent like every other figure, so `costs - revenue` equals `netBurn` to within a cent. Cost of revenue (revenue less gross profit) is in net burn, not in the payroll, opex and one-off columns; the text says so when gross margin is below 100%. On the bundled sample, omitted fields start blank, as in `runway_simulator`'s what-ifs.
  **The hiring plan** (`hiring_plan`) adds the planned hires (0 to 20; start month 1 to 24 months from now or a `YYYY-MM` date in that window) on top of the saved runway plan's hires and simulates the same model over `months` (1 to 36, default 18; the saved horizon is overridden). "Without the hires" is the same plan minus the new hires: saved hires and an optional `raise` stay, so `runwayDifferenceMonths` (with minus without; negative means shorter) isolates the new hires' cost. `headcount` counts only these hires on payroll, and `totals.addedPayroll` is the sum of their monthly payroll over every month of the horizon (a hire starting after the horizon adds nothing). The tool uses the saved plan as it is, including the bundled sample on a fresh install. Total costs include cost of revenue, as in `runway_table`; a `YYYY-MM` start before the current month or more than 24 months away is an error.
  **The equity grant plan** (`equity_grant_planner`) adds planned option grants to the saved cap table and models them through the same `cap_table_modeler` cap table (`computeCapTable` / `capTableDiff`; no separate math) and the same monthly vesting as `vesting_schedule` (`vestingSchedule`; no separate vesting math). A `pct` grant is a percent of the saved cap table's fully diluted shares before the plan (after its saved priced round, if any), converted to whole shares by rounding (0.5 up), and the report shows the grant's resulting percent of fully diluted before and after the plan. Shares granted before the saved priced round come out of the unissued option pool (`optionPoolAvailable` falls by them); `afterRound: true` grants come out of the post-round pool as in `cap_table_modeler`; when the plan is larger than the pool, the pool floors at 0 and the shortfall adds shares to the fully diluted total, diluting existing holders, and when a saved round sizes the pool to a percent of post-money, the round's top-up rises for the shares the plan uses. A saved round with a fixed `poolTopUp` `{ shares }` does not grow for the plan: shares granted before the round beyond the unissued pool (`optionPoolAvailable`) are not covered by a bigger top-up, so they count as fully diluted before the round and dilute existing holders (the pool before / after are the modelled `Option pool (unissued)` row before and after the plan, so `shortfall` stays 0 when the fixed top-up alone covers the planned shares; the warning names the fixed top-up and the shares beyond the pool), while a plan within `optionPoolAvailable` uses the pool without diluting. A saved plain `optionsGranted` total with no individual grants is kept as one grant without vesting at strike 0, so the plan is priced beside it. Defaults: a 48-month vesting period with a 12-month cliff starting at `asOf` (default today); `totalMonths` 0 means no vesting; strike defaults to the plan's `strikePrice`, else the saved round's price per share, else 0, and does not change share counts or ownership. The planner models the saved priced round and its pool top-up as they stand: later rounds, term sheets and secondary sales are not modelled, and no 409A valuation, tax, option expiry, early exercise, performance vesting or board approval is modelled; it is a planning model, not legal or tax advice. **Cofounder equity split** (`cofounder_split`) computes straight from the cofounders, scores and weights given, not from the saved workspace: each cofounder's points are the sum of (factor weight x score) with a missing score counted as 0; with `factorWeights` omitted every factor someone scored above 0 weighs 1, and with it a factor left out weighs 0. `points` are rounded to 4 decimals and `totalPoints` is the sum of the returned `points`, so the Points column in the text, the Markdown and the Founder split panel adds up to its Total row; a cofounder at 0% whose points are positive but under 0.01% of the total is warned that their share rounds to 0.00% (with no points, that they have no points from the weighted factors), and a positive factor weight too small for the display reads `<0.01%` for its share of the total (or `<0.000001` when the weight rounds to 0 at six decimals) in the text report, the Markdown and the panel. Names and titles are single-line text (runs of whitespace collapse to one space) in the text report, the Markdown and the panel. `totalPoints` (and the panel's Total row) is the sum of the rounded points, which can be 0 when every score is tiny (the shares still come from the exact points). Each share is `points / total points` (from the exact weighted points, before that rounding) rounded to 0.01% by largest remainder (the largest remainders get the leftover hundredth first; a tie goes to the earlier cofounder), so the percentages add up to exactly 100.00% (`basisPoints` sum to 10000) and no share moves by more than 0.01 from its exact value. Vesting is shared: one `startDate` (default today), one cliff and one period for every cofounder; nothing vests before the cliff month (month 1 is one month after `startDate`, with month-end clamping, as in `vesting_schedule`), at the cliff month `cliffMonths / totalMonths` of each grant vests, then `1 / totalMonths` each month through `totalMonths`. The schedule's `vestedPct` is each cofounder's share of the company times the vested fraction, rounded to 4 decimals, and `totalVestedPct` is the sum of those rounded values. The cap table view's **Grant planner** panel runs the same `planOptionGrants` (no separate math) on the saved cap table (or the what-if cap table on screen) with plan-level defaults (date vesting is measured at, grant date, vesting months, cliff, strike) and optional per-hire overrides; blank or invalid rows are not counted and say why, and a plan-level problem is shown as text. **Add … to my option grants** appends the plan's grants to the saved `optionGrants` (each with its resolved strike, vesting `grantDate`/`totalMonths`/`cliffMonths` and `afterRound`; a saved plain `optionsGranted` total with no individual grants is carried as one grant named `Options granted` at strike 0 and `optionsGranted` is set to 0, as the planner models it) and lowers `optionPoolAvailable` by the planned shares granted before the saved round (every planned share when no priced round is saved, floored at 0), so the saved cap table then gives the plan's after side (the same fully diluted shares, unissued pool and ownership as `plan.after`; `code/test/grant-plan.test.ts`). The panel's draft rows are view-only (not in the workspace JSON; they last for the page session and are replaced only by a new `equity_grant_planner` result). The cap table view shows the result as a **Founder split** panel at the top: the split table (each share to two decimals, total 100.00%), the factor weights, the vesting terms, the monthly vesting schedule, the warnings, and the Markdown (from `cofounderSplitMarkdown`, the same numbers) with **Copy Markdown** and **Download .md**; any other assistant result clears it. The tool does not read the saved cap table, write anything, compare itself with it, or model cliffs that differ per cofounder, option pools, dilution, taxes or a founders' agreement; it is a planning model, not legal advice.
- **Two windows or two chats** on the same workspace: edits to different rows (shareholders, SAFEs, hires,
  raises, one-off costs, investors) or different fields (cash, the priced round, the pipeline target, ...) both
  save. An edit to a row or field that changed elsewhere since the view loaded it is refused, nothing is
  written, and the view reloads the saved numbers and names what changed. The priced round counts as one field.

The math lives in `code/` with no dependencies and is covered by tests with hand-checked numbers, YC's worked
examples, and a second, independently written engine (@1984vc/cap-table) that agrees to 1 part in 10^9 on 250 cap
tables with SAFEs, 510 later rounds and 200 cap tables with convertible notes (entered there as pre-money safes of
principal plus interest, because that engine has no notes). Pro rata, note anti-dilution and MFN have hand-computed
checks only.

## Repository layout

```
code/       Pure TypeScript domain library (runway, cap table, metrics, pipeline) and its tests
backend/    MCP server: tools, prompts, UI resource, JSON workspace store, stdio and HTTP transports
frontend/   The in-chat view, built into one self-contained HTML file
data/       Sample workspace (fictional company)
docs/       Architecture notes, demo script, screenshots
infra/      Dockerfile, docker-compose, example MCP client config, local dev host
```

## Development

```bash
npm test            # core math, store, text summaries, view layer, stdio and HTTP end-to-end tests
npm run typecheck
npm run build       # frontend single-file bundle, then the server bundle
npm run dev         # HTTP server from source on http://127.0.0.1:3333/mcp
```

Open `frontend/dist/app.html` directly in a browser to see the view on sample data without a host. The README
screenshots are taken from that file by `frontend/scripts/readme-screenshots.mjs` (headless Chrome; set
`PLAYWRIGHT_CORE` to a playwright-core folder); rerun it after a visible view change. Add `?autoplay`
for the recordable demo: it types a question, reveals the dashboard, then walks through the views in about 15
seconds (combine with `?theme=dark`).

The view is pluggable: layouts and views register themselves in `frontend/src/ui/`. Three layouts ship: **classic**
(tabs), **briefing** (a summary first, the full view underneath) and **one-pager** (every section's summary on
one printable page). Pick one from the layout menu in the header; `?ui=one-pager` and `?density=compact` force a
layout for a link or screenshot. Your choice is remembered per device in `localStorage`
under a versioned key (`founderkit.ui.v2`; the unversioned key from older builds is
migrated on first load, and a key from a newer version is left unread with a notice).
See `docs/UI_LAYER.md` to add a view or a layout.

To exercise the view inside the local dev host (built on the official MCP Apps AppBridge), run `npm start -- --http` in one terminal and `npm run dev:host`
in another, then open `http://127.0.0.1:3400/`. Add `?selftest` to run the scripted round-trip check (tool result,
field edit, runway and cap table editors, investor stage change, duplicate guard, model-context update, and
starting over). The dev host is for local testing only.
Set `FOUNDERKIT_HOME=./data/local` to keep a development workspace inside the clone (it is git-ignored).

## Troubleshooting

- **The view does not appear.** The host must support MCP Apps (such as Claude, VS Code or Goose; FounderKit has not
  yet been run in Claude, ChatGPT or VS Code, only in our AppBridge test host and by a robot in MCP Inspector and Open
  WebUI, see [docs/HOST_RUNS.md](docs/HOST_RUNS.md)). Elsewhere the
  tools still answer in text. If the tool works but the view is blank, run `npm run build` so
  `backend/dist/app.html` exists.
- **"UI bundle is missing" in the view.** The frontend was not built. Run `npm run build`.
- **The HTTP server rejects the host.** It only accepts local `Host` headers. For a tunnel you control, pass
  `--allowed-hosts your-tunnel.example`.
- **A browser call gets `403 Invalid Origin`.** Cross-origin browser requests are accepted only from `localhost`,
  `127.0.0.1`, `[::1]` and the hostnames given with `--allowed-hosts` (the browser's `Origin` hostname must be on
  that list; a non-browser client sends no `Origin` and is unaffected). Pass the page's host, e.g.
  `--allowed-hosts dev.example`.
- **`413 Payload Too Large` or `408 Request Timeout`.** Request bodies are capped at 4 MiB, headers must arrive
  within 30 seconds and the whole request within 120 seconds. A client that stalls is disconnected; ordinary tool
  calls are a few kilobytes to a few hundred kilobytes.
- **Port 3333 is in use.** Start with `--port 3400` (or set `PORT`; `--port 0` picks a free port and logs it).
- **Where is my data?** `~/.founderkit/workspace.json`, or `$FOUNDERKIT_HOME/workspace.json`. Delete it to start
  over; an unreadable file is kept as `workspace.json.corrupt-<timestamp>` at the next save.
- **Dates look off.** "Today" and the first projected month use your machine's local calendar, not UTC.
- **Node too old.** Node.js 20.19+ (or 22.12+) is required.

## Development checklist

`npm run verify` runs the typecheck, the full test suite (core math, store, stdio and HTTP transports), both
builds and the web demo build. CI runs it on Linux (Node 20 and 22), macOS (the standard Intel runner `macos-15-intel`, Node 22) and
Windows (Node 22 in the `os` matrix, and Node 24 in the `windows` job). `npm run check:pack` packs the backend
package, unpacks the tarball in a temporary folder, and serves `/health` and one MCP tool over HTTP from the
unpacked bundle (CI's `pack` job runs it on Node 20).
Contributors: see `CONTRIBUTING.md`.

## Privacy and security

- The server reads and writes only its workspace directory.
- The HTTP transport binds to `127.0.0.1` and rejects requests with a foreign `Host` header. It has no
  authentication: do not expose it to a network you do not trust.
- Tool results (your numbers) go to whichever AI host you connect, under that host's data policy.
- A read-only link holds the company name, runway, cap table and metrics (not the pipeline) in the part after `#`.
  Browsers do not send that part to the website it opens; the page decodes it in the reader's browser. Anyone who
  has the link can read those numbers, so share it like the numbers themselves.

## License

MIT
