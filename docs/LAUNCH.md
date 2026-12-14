# Launch kit

Distribution assets for FounderKit and the steps that turn this repo into a package people can run.
Nothing here sends or publishes anything by itself.

## Positioning

One sentence: **Your startup's numbers, live inside your AI chat.**

The boundary that makes it credible: FounderKit is a planning tool, not a system of record. It models what you
type; Carta-class tools and your lawyer keep the official records. Put that sentence in the launch post — the
limit is part of the pitch, and it is the answer to "why not just use Carta?"

## One-command install (after publishing)

The backend package is close to publish-ready (status: `reviews/2026-12-11-release-readiness.md`): esbuild
inlines every dependency, so the tarball is five files (`dist/index.js`, `dist/app.html`, `package.json`,
`README.md`, `LICENSE`) and declares no runtime dependencies, so it installs offline.

```bash
npm run verify                 # typecheck, tests, both builds
npm pack -w backend            # writes founderkit-mcp-<version>.tgz
npm publish -w backend         # publishes the server package
npx -y founderkit-mcp --version
```

MCP client config (stdio, works in Claude Desktop, VS Code, Goose and other MCP hosts):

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

For HTTP hosts: `npx -y founderkit-mcp --http`, then point the host at `http://127.0.0.1:3333/mcp`.

Publish checklist:

- [ ] `npm run verify` green
- [x] Confirm the pre-money SAFE formula against YC's text: the pool top-up counts in the pre-money Company
      Capitalization and the SAFEs themselves do not. Done 2026-12-15 against YC's Post-Money Safe User Guide (its
      comparison table and Example 2), and both of its worked examples are now tests (`code/test/yc-guide.test.ts`;
      `docs/ACCURACY.md`). YC no longer posts the original pre-money safe form, so that text itself was not read
- [ ] Set the GitHub organization: replace every `GITHUB-ORG-TBD` in `backend/package.json` (`repository`,
      `homepage`, `bugs`, `mcpName`). `npm publish` refuses to run while the placeholder is there (`prepublishOnly`)
- [ ] Check that the npm name `founderkit-mcp` is free (or pick the final name) before the first publish
- [ ] Live-host check (Claude, ChatGPT, VS Code): what each host forwards to the model, to settle whether model-tool
      replies should shrink (`key_decisions/2026-12-11-response-shape.md`, decision 4)
- [ ] `CHANGELOG.md`: give the 0.1.0 entry its release date
- [ ] Install the packed tarball in a throwaway directory; `founderkit-mcp --version` and a stdio `tools/list`
      must work (13 tools)
- [ ] `VERSION` in `backend/src/server.ts` matches `backend/package.json`
- [ ] README: replace "not on npm yet" with `npx -y founderkit-mcp`
- [ ] Tag the release (`v0.1.0`)

## 15-second demo

Build first (`npm run build`), then open `frontend/dist/app.html?autoplay&theme=dark` in a browser. The page types
*"We have $900K in the bank and burn $75K a month on $30K MRR growing 8%. How long is our runway?"*, reveals the
dashboard, then walks Runway → Cap table → Metrics → Pipeline in about 15 seconds.

Record the window with macOS `Shift+Cmd+5` (or QuickTime → New Screen Recording), crop to the page, and put the
MP4 or a GIF of it at the top of the README. No voiceover. The interaction is the pitch; a static dashboard
screenshot is not.

## Show HN

Title: `Show HN: FounderKit – runway and cap table tools inside your AI chat`

Body:

> I kept doing the same thing in chat: dumping my numbers into a prompt and getting six paragraphs of arithmetic
> that I couldn't check or tweak. So I built FounderKit as an MCP App: the assistant calls a tool, and an
> interactive dashboard appears next to the conversation — runway with what-if scenarios, a cap table that
> converts SAFEs and tops up the option pool, a graded SaaS scorecard, and an investor pipeline.
>
> - Local only: your workspace is one JSON file, no account, no telemetry.
> - The math is a dependency-free TypeScript library with hand-checked tests, shared by the server and the view,
>   so the model's summary and the UI cannot drift apart.
> - Cap tables import from Carta stockholder CSV exports.
> - MIT. Works in Claude, VS Code and other MCP Apps hosts; hosts without view support still get text answers.
>
> It's a planning tool, not your system of record — Carta and your lawyer keep the official books.
> `npx -y founderkit-mcp`.
>
> Happy to answer anything about the SAFE and option-pool fixed-point solve, or how the exit waterfall decides
> which preferred converts.

First comment: the honest limits (one priced round at a time, exit payouts ignore option strike prices and taxes,
benchmarks are rules of thumb), plus a short explanation of how post-money SAFEs are modeled.

## X thread

1. Your startup's numbers should live where you already work: the chat.
2. FounderKit is an MCP App. Ask "how long is my runway if we hire two engineers in March?" and get a dashboard
   you can click, not a paragraph.
3. Cap table: post-money and pre-money SAFEs, cap and discount, option-pool top-up, dilution. The SAFE conversion
   is a fixed-point solve, not a spreadsheet formula.
4. Your data is one local JSON file. No account. MIT. `npx -y founderkit-mcp`.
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
