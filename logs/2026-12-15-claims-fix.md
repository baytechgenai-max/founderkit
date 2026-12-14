# 2026-12-15 — Claims fix (launch copy, docs, demo page)

Agent fix-founder, branch `docs/claims-fix` from main (ff9178c). Input: the cross-product claims audit of
2026-12-15, section 0 and the FounderKit section. Every Wrong and Stale item for FounderKit is addressed below.

## What changed

| Audit item | Fix |
|---|---|
| `npx -y founderkit-mcp` in the Show HN body and X post (name not registered on npm) | Both now point at the repository and the from-source quick start. LAUNCH's install section is titled "after the npm release" and says the name is not reserved yet. A checklist item asks the owner to reserve it |
| Package README (ships in the tarball) shows `npx -y founderkit-mcp` without a caveat | "Not on npm yet", then the from-source `node /ABSOLUTE/PATH/TO/founderkit/backend/dist/index.js` config and `--http` |
| "Works in Claude, VS Code…" (LAUNCH:86), "stdio, works in Claude Desktop, VS Code, Goose" (LAUNCH:27) | "Built for MCP Apps hosts such as Claude and VS Code. So far tested in a local test host built on the official MCP Apps SDK (AppBridge), not yet in a live host" |
| Web demo note: "in Claude, ChatGPT, VS Code or another MCP host the assistant opens this view" | "in an MCP Apps host (such as Claude or VS Code) … tested in a local test host built on the official MCP Apps SDK, not yet tested in a live host". Rebuilt, **not deployed** |
| `chatgpt` keyword, root description naming ChatGPT | Dropped |
| README host lists (quick start, troubleshooting), ARCHITECTURE:4 | Same caveat added |
| "Nine graded metrics" (DEMO:26, also CHANGELOG) | Eight. `computeMetrics` returns 12 metrics; ARR, CAC, ARPA and LTV are graded `na` by design; the other 8 are graded. The re-shot metrics screenshot shows the same 12 tiles |
| README screenshots show "Pro rata split. Ignores liquidation preferences" | All 7 PNGs re-shot on the current build with a new script, `frontend/scripts/readme-screenshots.mjs` (playwright-core, channel `chrome`, headless, throwaway profile, 900 px, full page). The cap table now shows the exit waterfall |
| "the model's summary and the UI cannot drift apart" | "share one engine, and tests check that the model's summary and the UI agree" |
| "Carta stockholder CSV exports" | "Carta-style" (only synthetic Carta-style fixtures are tested) |
| Autoplay types different numbers from the sample it shows | LAUNCH notes it and says to caption the video "sample company" |
| `GITHUB-ORG-TBD` in `backend/package.json` | `baytechgenai-max` (decision N4). `prepublishOnly` still checks for the old placeholder, so it no longer blocks; publishing still needs the owner |
| STATUS: CI never ran, Linux lock branch unverified, 452 tests, old bundle and pack sizes, deploy from a34b753 | Refreshed with CI run 49370966210 and this branch's numbers |
| UI_LAYER:369 "have not been run" | Records the 2026-12-15 runs (14/14, 8/8, selftest ok) |
| ARCHITECTURE:171 "about 325 KB (91 KB gzipped)" | 343 kB (97 kB gzipped) |

Regression test: `backend/test/web-demo.test.ts` "does not present Claude, ChatGPT or VS Code as tested hosts"
reads the page shell (`PAGE`, now exported from `infra/web-demo/build.mjs`). It failed on the old text (no "not yet
tested in a live host") and passes on the new. `infra/web-demo/check.mjs` checks the same on the rendered page.

## Checks

The esbuild hang on files under `~/Documents` is still there (backend build: "The service was stopped" after the
200 s alarm), so the gate ran in an APFS clone of the worktree in `/tmp` (no `.git`). Load average 12–23.

- `npm run verify`: typecheck clean; **485 passed / 38 files**; view `dist/app.html` **342.87 kB / 96.88 kB gzip**;
  server bundle 1.6 MB; web demo built (host.js 918,327 bytes; leak scan clean).
- Web demo check (`infra/web-demo/check.mjs`, headless Chrome): **16/16** on the rebuilt site.
- `npm pack -w backend`: 5 files, **402.1 kB** packed, 2.0 MB unpacked. `npm install --offline` of the tarball in
  an empty folder: 1 package; the bin prints `0.1.0`; stdio `tools/list` returns **13** tools. The installed
  README has no `npx`; `repository` and `bugs` point at `baytechgenai-max/founderkit`.
- CI on main before this branch (run 49370966210): verify Node 20 and 22 (483 passed, 1 skipped), the Linux lock
  and store step (40 passed, 1 skipped) and the quick-start job, all green.

- CI on this branch (draft PR #4, commit c000c2e, run 49378027840): verify Node 20 and 22 (**484 passed, 1 skipped**,
  485), the Linux lock and store step and the quick-start job, all green.

## Built, not deployed

The rebuilt demo is at `/tmp/founderkit-claims-fix-demo` (6 files). The live https://founderkit-a48.pages.dev/
still shows the old host sentence until the lead deploys it (Pages project `founderkit`).

## Left for the owner

- Reserve the npm name `founderkit-mcp` (free on 2026-12-15) before the repository goes public.
- A live-host run (Claude, VS Code; ChatGPT if wanted) before any copy says it works there.
