# A 90-second demo

For a launch post, a screen recording or a quick try. Everything below runs on the bundled sample company, so
you can rehearse it before you have your own numbers.

**Setup:** `npm install && npm run build`, connect a host to `backend/dist/index.js`, start a chat. (FounderKit is
built for MCP Apps hosts; it has run in our own AppBridge host, `npm run dev:host`, and by a robot in MCP Inspector,
Open WebUI and DeepSeek Harness (`docs/HOST_RUNS.md`), but not yet in Claude, ChatGPT or VS Code, so rehearse there
first.) Recording
instead of presenting? Open `frontend/dist/app.html?autoplay&theme=dark` — it types the opening question and walks
the views in about 15 seconds by itself.

1. **Ask for the dashboard.** "Show my founder dashboard." The overview appears: runway 13.3 months, founders at
   54.6% after the Series A, burn multiple 2.08x, $1M committed of a $6M round.
2. **Make it a what-if.** "What if we hire two engineers in March at $16K a month each, and don't save it?"
   The runway view opens with the hiring plan; the chart turns dashed at the cash-out month, and a note says
   nothing was saved.
3. **Touch it.** Switch to Runway and change cash in the bank to 3,000,000. The tiles and chart update, the
   status reads Saved, and the assistant now knows the new number for your next question. Click **+ Add hire**,
   set month 1 and a large monthly cost, and watch the runway tile drop; the hiring plan is saved too.
4. **Model a term sheet.** "Model a $6M Series A at $24M pre-money with a 10% post-round option pool." The cap
   table shows the pool top-up diluting founders, not the new investor, and the exit waterfall shows what
   everyone would take home at a $100M exit. Set the exit to $20M: the Series A takes its $6M preference instead
   of its 22% share, and the note says it converts above $27M. Open **Edit shareholders, SAFEs and option pool** to change any
   number by hand.
5. **Work the pipeline.** "I met Priya from Northwind today, she wants the data room, cheque about $500K." The
   pipeline board moves her to Meeting with today's date. Ask "who do I need to follow up with?" and two stale
   conversations surface.
6. **Read the scorecard.** "Grade my SaaS metrics." Eight graded metrics with the formula and benchmark behind
   each, and the two that need work called out.

**Close:** everything lives in one JSON file on your machine. No account, no cloud, no telemetry.

## Web demo (static, no server)

`infra/web-demo/` builds a static site that plays the chat host: the built view in a sandboxed iframe, the real
FounderKit server and store running in the page over an in-memory MCP transport, and a few canned questions standing
in for the assistant. Node's `fs`, `os`, `path`, `crypto` and `process` are replaced by small browser stand-ins
(`infra/web-demo/shims/`); the workspace is kept in the visitor's localStorage. No request leaves the site
(`connect-src 'none'` in `_headers`).

Two modes, chosen at the top of the page and remembered in the browser: the **sample company** (Lumen Labs,
fictional) with the simulated assistant, and **Use my own company**, for a founder with no AI host. That one starts
blank in its own Store folder (`my-company/`, so neither mode's reset touches the other), has no assistant, and
offers buttons that call the same tools an assistant would (open the runway, metrics, cap table, pipeline and the
investor update; set the company name). The canned questions also include a draft term sheet (`term_sheet_draft`): the
cap table view shows the draft panel (round numbers, ownership before and after, key terms with plain-English
notes, warnings and the Markdown, with Copy Markdown); `app.html?demo&termsheet` loads the same panel directly. A cap
table audit question (`cap_table_audit`) shows the audit panel at the top of the cap table view (counts, findings
by severity with holder/field, Close); `app.html?demo&audit` loads it directly. Another asks what each investor
makes at a $5M, $10M or $25M sale (`investor_returns`): the cap table view shows the investor returns panel
(invested, proceeds and multiple at each exit price, best and worst exit, and the totals), and its table scrolls
sideways inside its own box on a phone; `app.html?demo&investorreturns` loads a four-price panel directly. A
cofounder split question (`cofounder_split`) shows the founder split panel at the top of the cap table view (each
cofounder's share with two decimals, the factor weights, the vesting terms, the monthly vesting schedule and Copy
Markdown, which copies the exact Markdown the tool returned); `app.html?demo&foundersplit` loads it directly. The cap table view also has the **Grant planner** panel: an
interactive plan of option grants for planned hires (shares or a percent of fully diluted per hire, strike,
vesting and cliff, grant date, before or after the round) whose grants table, option pool cost and dilution of
current holders update as the founder types, with **Add … to my option grants** to save the plan; a question
about planning option grants (`equity_grant_planner`) opens the panel with its plan to adjust, and
`app.html?demo&grantplan` loads a sample plan directly. The
founder types the numbers and the update's words in the view, copies the email and records it as sent.
**Export** downloads the workspace file exactly as an install keeps it
(`~/.founderkit/workspace.json`); **Import** reads one back through the store's own repair. In a chat the same file
round-trips with `export_workspace` and `import_workspace` (the import previews first and lists any row it could not
read; see README's "Workspace file"). The page says plainly
that it is stored only in this browser and that clearing site data deletes it. A link can open it directly:
`https://founderkit-a48.pages.dev/?mode=own` (`?mode=sample` opens the sample; a shared `#s=` link wins over both).

With no assistant the demo host does not offer `message` (ui/message) to the view, as a host that cannot take one;
the view then hides its "Ask the assistant" buttons and its wording says to type the numbers and words instead.
Any MCP Apps host that leaves `message` out of its capabilities gets the same. Runway's **Monthly revenue (all
sources)** and Metrics' **MRR** are different figures (services and one-off sales count in the first, not in MRR),
so neither is copied into the other by itself; when one is empty and the other is not, a button offers the copy.

```bash
npm run build && npm run demo:build      # writes infra/web-demo/dist/ (npm run verify does both)
PLAYWRIGHT_CORE=/path/to/playwright-core npm run demo:check   # 86 checks in headless Chrome
```

The build refuses to write if the output contains a local path, a personal email address or anything that looks
like a key (`scanForLeaks` in `build.mjs`, tested in `backend/test/web-demo.test.ts`). Live:
https://founderkit-a48.pages.dev/ (Cloudflare Pages project `founderkit`; the `.pages.dev` name got a suffix because
`founderkit.pages.dev` was taken).

