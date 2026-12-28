# Launch kit

Distribution assets for FounderKit and the steps that turn this repo into a package people can run.
Nothing here sends or publishes anything by itself.

## Positioning

One sentence: **Your startup's numbers, live inside your AI chat.**

The boundary that makes it credible: FounderKit is a planning tool, not a system of record. It models what you
type; Carta-class tools and your lawyer keep the official records. Put that sentence in the launch post — the
limit is part of the pitch, and it is the answer to "why not just use Carta?"

## One-line install today: straight from GitHub, no clone

Since 2026-12-21 the README's first install step needs no clone and no npm package: `npx` installs FounderKit from
the repository itself and `setup` prints (or, with `--write <host>`, writes) each chat app's config, pinned to the
commit it installed (Node.js 20.19+ and git):

```bash
npx -y github:baytechgenai-max/founderkit#main setup
npx -y github:baytechgenai-max/founderkit#main setup --write claude-desktop
```

This is safe to put in a post: `github:baytechgenai-max/founderkit` names the public repository, which nobody else can
claim. It works once the commit that added `setup` is on GitHub's `main`.

## One-command install (after the npm release)

FounderKit is **not on npm yet**, and the name `founderkit-mcp` is not reserved: it was still free on 2026-12-20
(registry 404), so anyone could register it. Until the owner reserves it and publishes, no public post may show
`npx -y founderkit-mcp`: posts point at the repository and the one-line `npx -y github:...` setup above.

The backend package is close to publish-ready (status: `reviews/2026-12-11-release-readiness.md`): esbuild
inlines every dependency, so the tarball is five files (`dist/index.js`, `dist/app.html`, `package.json`,
`README.md`, `LICENSE`) and declares no runtime dependencies, so it installs offline.

```bash
npm run verify                 # typecheck, tests, both builds and the web demo build
npm pack -w backend            # writes founderkit-mcp-<version>.tgz
npm run check:pack             # pack, unpack in a temp folder, serve HTTP from the tarball, call it
npm publish -w backend         # publishes the server package (owner only)
```

`npm run check:pack` (`infra/check-pack-http.mjs`) proves the packed artifact itself, with no publish and no
network: it runs `npm pack` on `backend/`, unpacks the tarball in a temporary folder outside the repository, runs
`node package/dist/index.js --version`, starts `node package/dist/index.js --http --port <free port>` there (empty
working folder, scratch `FOUNDERKIT_HOME`, no `node_modules` anywhere near it), calls `GET /health`, then
`initialize`, `tools/list` and `tools/call founder_dashboard` over Streamable HTTP, and stops it with SIGTERM. It
also fails if the tarball is not exactly the five shipped files (missing one, or shipping anything else), declares
a runtime dependency, or the packed version differs from `backend/package.json`. CI's `pack` job runs it on Node 20, the
oldest version the package supports.

After the release, the MCP client config will be (stdio config for MCP hosts; not yet tested in Claude, ChatGPT or
VS Code):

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

For HTTP hosts, after the release: `npx -y founderkit-mcp --http`, then point the host at
`http://127.0.0.1:3333/mcp`. Until then, `npx -y github:baytechgenai-max/founderkit#main serve --http`, or
`node backend/dist/index.js --http` from a clone.

Publish checklist:

- [x] `npm run verify` green (2026-12-27, round-45 merged tree `5716af4` = `08e9403` QA + `a106930` docs +
      `5716af4` STATUS: 161 files, 2,352 passed, 1 skipped locally — 1 skipped is the git-checkout test in a cache
      copy without `.git`; CI run 52065496827 on 5716af4 is all green, 8 of 8 jobs: macOS 2,353 passed, Linux Node
      20/22 2,352 passed + 1 skipped, Windows Node 22 and Windows Node 24 2,348 passed + 5 skipped; the run before,
      52057224513 on e789c16 (the round-44 merged tree), was all green too: macOS 2,347 passed, Linux Node 20/22
      2,346 passed + 1 skipped, Windows Node 22 and Windows Node 24 2,342 passed + 5 skipped; the Windows Node 24
      `windows` job was green on ebb6edf (52030659000) and 4343b33 (52042854384), red once on 6122eeb (52052320034)
      on the 413 body test's `read ECONNRESET` (1 failed, 2,341 passed, 5 skipped), and fixed in e789c16 — see STATUS)
- [x] Confirm the pre-money SAFE formula against YC's text: the pool top-up counts in the pre-money Company
      Capitalization and the SAFEs themselves do not. Done 2026-12-15 against YC's Post-Money Safe User Guide (its
      comparison table and Example 2), and both of its worked examples are now tests (`code/test/yc-guide.test.ts`;
      `docs/ACCURACY.md`). YC no longer posts the original pre-money safe form, so that text itself was not read
- [x] Set the GitHub home: `repository`, `homepage`, `bugs` and `mcpName` in `backend/package.json` point at
      `baytechgenai-max/founderkit`, the interim home (decision N4, 2026-12-15). If the repos move to an org, update
      them; GitHub keeps redirects. The repository is public since 2026-12-20
- [x] Check that the npm name `founderkit-mcp` is free: it was on 2026-12-15 and 2026-12-20 (registry 404). `founderkit` is taken
      by an unrelated package
- [ ] Reserve `founderkit-mcp` on npm (owner). Until then no post may show `npx -y founderkit-mcp` (the
      `npx -y github:baytechgenai-max/founderkit#main setup` line is fine: it names the repository)
- [ ] Live-host check (Claude, ChatGPT, VS Code; a robot has run it in MCP Inspector and Open WebUI,
      `docs/HOST_RUNS.md`): what each host forwards to the model, to settle whether model-tool
      replies should shrink (`key_decisions/2026-12-11-response-shape.md`, decision 4)
- [ ] `CHANGELOG.md`: give the 0.1.0 entry its release date
- [ ] Install the packed tarball in a throwaway directory; `founderkit-mcp --version` and a stdio `tools/list`
      must work (41 tools: 37 for the model, 4 visible only to the view; 5 prompts)
- [ ] The packed tarball serves the HTTP transport: `npm run check:pack` (CI `pack` job) unpacks it in a temp
      folder, starts `node package/dist/index.js --http` on a free port, gets `/health` (200, `{ ok: true,
      version }`) and `founder_dashboard` over HTTP (41 tools), and stops it
- [ ] `VERSION` in `backend/src/server.ts` matches `backend/package.json`
- [ ] README: replace "not on npm yet" with `npx -y founderkit-mcp`
- [ ] Tag the release (`v0.1.0`)

## 15-second demo

Build first (`npm run build`), then open `frontend/dist/app.html?autoplay&theme=dark` in a browser. The page types
*"We have $900K in the bank and burn $75K a month on $30K MRR growing 8%. How long is our runway?"*, reveals the
dashboard, then walks Runway → Cap table → Metrics → Pipeline in about 15 seconds. The dashboard it reveals is the
bundled sample company ($1.45M cash, 13.3 months), not the typed numbers, so caption the video "sample company".

Record the window with macOS `Shift+Cmd+5` (or QuickTime → New Screen Recording), crop to the page. No voiceover.
The README already carries a 12-second clip recorded from the browser demo (`docs/screenshots/demo-clip.mp4` and
`.gif`, remade with `infra/web-demo/record-clip.mjs`); that clip can be attached to the posts as it is. The interaction is the pitch; a static dashboard
screenshot is not.

## Show HN

Title: `Show HN: FounderKit – runway and cap table tools inside your AI chat`

Body:

[OWNER: confirm or reword the first two sentences before posting. They are written in your voice ("I kept doing
the same thing", "So I built"); keep them only if they describe what actually happened to you. This note is not
part of the post.]

> I kept doing the same thing in chat: dumping my numbers into a prompt and getting six paragraphs of arithmetic
> that I couldn't check or tweak. So I built FounderKit as an MCP App: the assistant calls a tool, and an
> interactive dashboard appears next to the conversation — runway with what-if scenarios, a cap table that
> converts SAFEs and tops up the option pool, a graded SaaS scorecard, and an investor pipeline.
>
> - Local only: your workspace is one JSON file, no account, no telemetry.
> - The math is a dependency-free TypeScript library with hand-checked tests. The server and the view share one
>   engine, and tests check that the model's summary and the UI agree.
> - Cap tables import from an Open Cap Table Format export (`.ocf.zip`, as Carta and Pulley write) or a CSV.
> - Split founder equity among cofounders from weighted role, commitment, idea and capital scores, with vesting —
>   the cap table view shows the split as a Founder split panel (each share to two decimals, the factor weights, a
>   monthly vesting schedule) with Copy Markdown / Download .md.
- Plan option grants for your next hires right in the cap table view — shares or a percent of fully diluted,
  strike, vesting and cliff, before or after the next round — and watch the option pool cost and dilution update
  as you type; one click adds the grants to your option grants.
> - It also drafts the monthly investor update from the same numbers, each with the change since the update you
>   last recorded as sent, and follows up last month's goals and asks.
> - MIT. Built for MCP Apps hosts such as Claude and VS Code. So far it is tested in a local test host built on
>   the official MCP Apps SDK (AppBridge), and a robot has run it in MCP Inspector and Open WebUI; not yet in
>   Claude, ChatGPT or VS Code. Hosts without view support still get text answers. CI runs the tests on Linux,
>   macOS and Windows.
> - Try it in the browser first, on a fictional sample company: https://founderkit-a48.pages.dev/
>
> It's a planning tool, not your system of record — Carta and your lawyer keep the official books.
> It is not on npm yet, and needs no clone: `npx -y github:baytechgenai-max/founderkit#main setup --write claude-desktop`
> adds it to Claude Desktop (Node 20.19+ and git; it shows the change and asks first). Other chat apps:
> https://github.com/baytechgenai-max/founderkit#connect-it-in-one-line
>
> Happy to answer anything about the SAFE and option-pool fixed-point solve, or how the exit waterfall decides
> which preferred converts.

### Show HN, draft B (2026-12-20): lead with the term sheet comparison

[OWNER: an alternative to the draft above, built around the comparison; pick one. Same rule for the first person:
keep only what is true for you. Every number below is from the bundled fictional sample company and can be
reproduced in the web demo's "two term sheets" question at https://founderkit-a48.pages.dev/ (checked 2026-12-20:
the deployed demo carries that question; the $396M and 0.31x counter-offers assume a $72M sale).]

Title: `Show HN: FounderKit – compare term sheets on your own cap table, inside your AI chat`

> Two term sheets: $6M at $30M pre with a 15% pool and a 2x participating preference, or $6M at $24M pre with a 10%
> pool, 1x non-participating. The first looks better. On a cap table with two founders, an advisor, options and two
> SAFEs, the second pays the founders more at every sale from $7.5M to $461M, about $8.8M more at its peak; to match it at a $72M sale the first
> would need a $396M pre-money, or a preference of at most 0.31x instead of 2x.
>
> FounderKit is an MCP App (a tool with a view inside the chat). `compare_term_sheets` puts two to four offers on
> your own cap table (SAFEs, convertible notes, option pool, pro rata), shows the effective pre-money after the
> option pool shuffle, the payout by sale price through each offer's preferences, the exact sale price where one
> offer overtakes another, what each term costs you one at a time, and the counter-offer.
>
> - The crossover is computed, not sampled: payouts are piecewise linear in the sale price, so the difference is
>   split until each piece is linear and its zero is exact.
> - The cap table math is checked against YC's safe user guide examples and 1984 Ventures' open-source engine; the
>   waterfall, the crossovers and the counter-offers against a separately written brute-force waterfall on random
>   cap tables.
> - Local only: one JSON file, no account. Term sheets are never put in the read-only share links. MIT.
> - Tested in a local MCP Apps test host built on the official SDK, and a robot has run it in MCP Inspector and
>   Open WebUI; not yet in Claude, ChatGPT or VS Code. CI runs on Linux, macOS and Windows.
> - Not on npm yet, no clone needed: `npx -y github:baytechgenai-max/founderkit#main setup` prints the config for
>   each chat app (`--write claude-desktop` adds it). Or try it in the browser on the sample company:
>   https://founderkit-a48.pages.dev/
>
> It is a planning model, not legal advice; board seats, protective provisions and anti-dilution are not compared.

First comment: the honest limits (taxes, option expiry and early exercise are not modelled; benchmarks
are rules of thumb), plus a short explanation of how post-money SAFEs are modeled.

## X thread

1. Your startup's numbers should live where you already work: the chat.
2. FounderKit is an MCP App. Ask "how long is my runway if we hire two engineers in March?" It is built to open a
   dashboard you can click, not a paragraph (MCP Apps hosts; run in our test host, MCP Inspector and Open WebUI,
   not yet in Claude or ChatGPT).
3. Cap table: post-money and pre-money SAFEs, cap and discount, option-pool top-up, dilution, and a founder equity
   split from weighted scores with vesting (shown as a Founder split panel). The SAFE conversion is a fixed-point
   solve, not a spreadsheet formula.
4. It also drafts your monthly investor update, with what changed since the last one you sent. One local JSON
   file, no account, MIT. One line, no clone: npx -y github:baytechgenai-max/founderkit#main setup
   https://github.com/baytechgenai-max/founderkit
   Browser demo: https://founderkit-a48.pages.dev/
5. Planning, not bookkeeping. Carta and your lawyer keep the official records.

Attach the 12-second README clip (or a fresh 15-second recording) to post 1.

## Directory listings

For awesome-mcp lists and MCP directories:

> **FounderKit** — Interactive founder dashboard as an MCP App: monthly investor update drafted from your numbers,
> runway simulator, cap table with SAFE conversion and a cofounder equity split with vesting (Founder split panel),
> term sheet comparison, graded SaaS metrics, fundraising pipeline. Local-first workspace, MIT. Not on npm yet: `npx -y github:baytechgenai-max/founderkit#main setup`
> (no clone) prints the config for each chat app.

Tags: `mcp`, `mcp-apps`, `founder`, `runway`, `cap-table`, `safe`, `fundraising`, `saas-metrics`.

## Open decision: the name

"FounderKit" is generic, hard to search for, and collides with existing products. Before the first publish, do a
trademark and npm search for whatever name ships; a distinctive name buys more discovery than any feature. A
rename touches `backend/package.json`, the bin name, README, UI strings and the npm page — do it before
publishing, not after.
