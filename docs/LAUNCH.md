# Launch kit

Distribution assets for FounderKit and the steps that turn this repo into a package people can run.
Nothing here sends or publishes anything by itself.

## Positioning

One sentence: **Your startup's numbers, live inside your AI chat.**

The boundary that makes it credible: FounderKit is a planning tool, not a system of record. It models what you
type; Carta-class tools and your lawyer keep the official records. Put that sentence in the launch post — the
limit is part of the pitch, and it is the answer to "why not just use Carta?"

## One-command install (after the npm release)

FounderKit is **not on npm yet**, and the name `founderkit-mcp` is not reserved: it was free on 2026-12-15, so
anyone could still register it. Until the owner reserves it and publishes, every public post points at the
repository and the from-source quick start in the README, never at an `npx` command.

The backend package is close to publish-ready (status: `reviews/2026-12-11-release-readiness.md`): esbuild
inlines every dependency, so the tarball is five files (`dist/index.js`, `dist/app.html`, `package.json`,
`README.md`, `LICENSE`) and declares no runtime dependencies, so it installs offline.

```bash
npm run verify                 # typecheck, tests, both builds
npm pack -w backend            # writes founderkit-mcp-<version>.tgz
npm publish -w backend         # publishes the server package (owner only)
```

After the release, the MCP client config will be (stdio config for MCP hosts; not yet tested in a live host):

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
`http://127.0.0.1:3333/mcp`. Until then, use `node backend/dist/index.js` (and `--http`) from a clone.

Publish checklist:

- [ ] `npm run verify` green
- [x] Confirm the pre-money SAFE formula against YC's text: the pool top-up counts in the pre-money Company
      Capitalization and the SAFEs themselves do not. Done 2026-12-15 against YC's Post-Money Safe User Guide (its
      comparison table and Example 2), and both of its worked examples are now tests (`code/test/yc-guide.test.ts`;
      `docs/ACCURACY.md`). YC no longer posts the original pre-money safe form, so that text itself was not read
- [x] Set the GitHub home: `repository`, `homepage`, `bugs` and `mcpName` in `backend/package.json` point at
      `baytechgenai-max/founderkit`, the interim home (decision N4, 2026-12-15). If the repos move to an org, update
      them; GitHub keeps redirects. The repository is private, so make it public before publishing
- [x] Check that the npm name `founderkit-mcp` is free: it was on 2026-12-15 (registry 404). `founderkit` is taken
      by an unrelated package
- [ ] Reserve `founderkit-mcp` on npm (owner). Until then no post may show an `npx` command for it
- [ ] Live-host check (Claude, ChatGPT, VS Code): what each host forwards to the model, to settle whether model-tool
      replies should shrink (`key_decisions/2026-12-11-response-shape.md`, decision 4)
- [ ] `CHANGELOG.md`: give the 0.1.0 entry its release date
- [ ] Install the packed tarball in a throwaway directory; `founderkit-mcp --version` and a stdio `tools/list`
      must work (14 tools)
- [ ] `VERSION` in `backend/src/server.ts` matches `backend/package.json`
- [ ] README: replace "not on npm yet" with `npx -y founderkit-mcp`
- [ ] Tag the release (`v0.1.0`)

## 15-second demo

Build first (`npm run build`), then open `frontend/dist/app.html?autoplay&theme=dark` in a browser. The page types
*"We have $900K in the bank and burn $75K a month on $30K MRR growing 8%. How long is our runway?"*, reveals the
dashboard, then walks Runway → Cap table → Metrics → Pipeline in about 15 seconds. The dashboard it reveals is the
bundled sample company ($1.45M cash, 13.3 months), not the typed numbers, so caption the video "sample company".

Record the window with macOS `Shift+Cmd+5` (or QuickTime → New Screen Recording), crop to the page, and put the
MP4 or a GIF of it at the top of the README. No voiceover. The interaction is the pitch; a static dashboard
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
> - Cap tables import from a Carta-style stockholder CSV.
> - MIT. Built for MCP Apps hosts such as Claude and VS Code. So far it is tested in a local test host built on
>   the official MCP Apps SDK (AppBridge), not yet in a live host. Hosts without view support still get text answers.
>
> It's a planning tool, not your system of record — Carta and your lawyer keep the official books.
> It is not on npm yet: clone the repo and follow the README quick start (`npm install && npm run build`).
>
> Happy to answer anything about the SAFE and option-pool fixed-point solve, or how the exit waterfall decides
> which preferred converts.

### Show HN, draft B (2026-12-20): lead with the term sheet comparison

[OWNER: an alternative to the draft above, built around the comparison; pick one. Same rule for the first person:
keep only what is true for you. Every number below is from the bundled fictional sample company and can be
reproduced in the web demo's "two term sheets" question once the demo is redeployed from this build.]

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
> - Tested in a local MCP Apps test host built on the official SDK, not yet in Claude or ChatGPT.
>
> It is a planning model, not legal advice; board seats, protective provisions and anti-dilution are not compared.

First comment: the honest limits (one priced round at a time, exit payouts ignore option strike prices and taxes,
benchmarks are rules of thumb), plus a short explanation of how post-money SAFEs are modeled.

## X thread

1. Your startup's numbers should live where you already work: the chat.
2. FounderKit is an MCP App. Ask "how long is my runway if we hire two engineers in March?" It is built to open a
   dashboard you can click, not a paragraph (MCP Apps hosts; so far tested in our own AppBridge host).
3. Cap table: post-money and pre-money SAFEs, cap and discount, option-pool top-up, dilution. The SAFE conversion
   is a fixed-point solve, not a spreadsheet formula.
4. Your data is one local JSON file. No account. MIT. Source and from-source quick start: <repo link>.
5. Planning, not bookkeeping. Carta and your lawyer keep the official records.

Attach the 15-second video to post 1.

## Directory listings

For awesome-mcp lists and MCP directories:

> **FounderKit** — Interactive founder dashboard as an MCP App: runway simulator, cap table with SAFE conversion,
> graded SaaS metrics, fundraising pipeline. Local-first workspace, MIT.

Tags: `mcp`, `mcp-apps`, `founder`, `runway`, `cap-table`, `safe`, `fundraising`, `saas-metrics`.

## Open decision: the name

"FounderKit" is generic, hard to search for, and collides with existing products. Before the first publish, do a
trademark and npm search for whatever name ships; a distinctive name buys more discovery than any feature. A
rename touches `backend/package.json`, the bin name, README, UI strings and the npm page — do it before
publishing, not after.
