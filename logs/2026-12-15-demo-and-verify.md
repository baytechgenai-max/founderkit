# 2026-12-15 — Demo and verification pass

Agent founder-demo, worktree `.wt/founder-demo`, branch `launch/demo`, from 23:15 HKT on 2026-12-14. Decision D7
freezes features: only fixes, checks, docs and release work. Machine load average 50 to 235 throughout.

## 1. The "Not verified" checks

Baseline gate before any change: `npm run verify` green, 405 tests / 29 files.

| Check | Command | Result |
|---|---|---|
| Headless Chrome harness | `node --experimental-websocket frontend/scripts/browser-check.mjs --port 9565` | 42/42 on the first run; **45/45** after adding a suite for the 12-12 and 12-13 changes |
| Real save path | `node --experimental-websocket backend/scripts/view-e2e.mjs --port 9563` | 13/14 first ("no page errors" failed), **14/14** after the fix below |
| Dev-host self-test | HTTP server (`backend/dist/index.js --http --port 3593`, throwaway `FOUNDERKIT_HOME`) + `infra/dev-host/serve.mjs` on 3594, page `?selftest` in headless Chrome | `ok: true`, `whatIf.pass: true`; after the fix below, Start empty (two clicks) and Load sample are exercised too |
| `--host` suite | `browser-check.mjs --only hostSave --host http://127.0.0.1:3594/` | 5/7 first, **8/8** after the fixes below |

Starting servers was allowed this time. Every server, Chrome and temp home was stopped or removed afterwards.

What the view-e2e run shows (it is the first run of this script): a field save sends `base`, `delta: true` and the
runway revision, and gets a 1.2 KB reply; two rapid edits both land; a stale edit is refused with the reason under
the field and the saved numbers reloaded; a cash edit merges with an opex change made elsewhere; a section changed
elsewhere is reloaded after a save to another one; Keep is refused after a save elsewhere and allowed otherwise.

### Bugs found (harness, not product)

1. `view-e2e.mjs` and `infra/dev-host/host.js` called `bridge.setHostContext()` before `bridge.connect()`. With
   the current ext-apps SDK that sends a notification with no transport and rejects with `SdkError: Not
   connected`, an uncaught page error. The initial context now goes to the `AppBridge` constructor
   (`{ hostContext }`), which is what the SDK reads at `ui/initialize`.
2. The self-test and the `--host` suite clicked "Start empty" after their first edit, but the first view edit adopts
   the sample (owner decision 3, 2026-12-11) and the button only appears on the sample banner. Both now have the
   model reload the sample first (`reset_workspace` mode `sample`; the dev host exposes its tool runner as
   `window.fkHost` for this).
3. The `--host` assertion "the second click starts an empty workspace" required no "sample" in the banner, but the
   empty banner says "...or load the sample company to explore". It now rules out only the sample banner.

### Product fix

Metric tiles joined missing inputs with "and": "Needs customers and new MRR and churned MRR and new customers and
sales and marketing spend." They now use the same list form as the text summary (`joinNames` in
`code/src/metrics.ts`): "Needs customers, new MRR, churned MRR, new customers and sales and marketing spend." The
updated test in `frontend/test/ui.test.ts` fails on the old code (A/B by stashing the two source files).

## 2. Static web demo

`infra/web-demo/` (record: `key_decisions/2026-12-15-web-demo.md`):

- `host.js` plays the chat host. It runs `createFounderKitServer` and `Store` from `backend/src/` unchanged, over the
  SDK's `InMemoryTransport`, and connects the real `app.html` through `AppBridge` with the client attached (the bridge
  forwards the view's own tool calls). The client declares MCP Apps support, so the tool text is the one a real host
  gets. Five canned questions run the tool call an assistant would make (dashboard, a hiring what-if, a Series A
  what-if, the scorecard, the pipeline) and show the text the model reads. A panel shows the view's latest
  model-context note.
- `shims/`: `fs` (in-memory files; the workspace file is also kept in localStorage under `founderkit-demo:`; lock and
  temp files stay in memory), `crypto` (synchronous SHA-256 for the section revisions, `randomUUID`), `os`, `path`,
  `process` (pid 1, `hrtime` from `performance.now()`).
- `build.mjs` writes `index.html`, `demo.css`, `favicon.svg`, `host.js` (906 kB minified), `app.html` and
  `_headers` (CSP with `connect-src 'none'`). It refuses to write output containing a home or temp path, a file URL,
  a personal email address or a key pattern.
- `check.mjs`: 14 checks in headless Chrome (playwright-core, channel `chrome`).
- `backend/test/web-demo.test.ts` (5 tests): SHA-256 against `node:crypto` across block boundaries and Unicode in
  hex, base64 and base64url; the fs stand-in's `wx`, `link`, `rm` and localStorage behaviour; the leak scan catches
  each planted leak and passes a clean file; the bundled host has no leak and no `node:` import, and contains the
  real server and store; the built view has no leak.
- `npm run verify` now ends with `npm run demo:build`.

The page says, in a highlighted note at the top: "This is a demo; real use runs locally in your AI chat." and that
Lumen Labs is fictional and edits stay only in this browser, with a Reset button.

Deploy: `.lead/deploy_pages.sh <copy of dist> founderkit`. The script created the project; Cloudflare gave it the
domain **founderkit-a48.pages.dev** (`founderkit.pages.dev` belongs to someone else).

Verified live:

- `curl https://founderkit-a48.pages.dev/` 200, title "FounderKit demo: runway, cap table, SaaS metrics and
  fundraising in your AI chat"; `/host.js` 200 (906,257 bytes, identical to the build); `/demo.css`,
  `/favicon.svg` 200; `/app.html` 308 to `/app` (Pages drops `.html`; the iframe follows it). The CSP and
  `X-Content-Type-Options` headers are served.
- `check.mjs --url https://founderkit-a48.pages.dev/`: **14/14** — loads, demo note on screen, sample company shown,
  an edit saves into localStorage only, the model-context panel updates, the edit survives a reload, the hiring
  what-if and the Series A what-if run, Reset restores the sample, no horizontal scroll at 390 px, dark mode reaches
  the view, no request leaves the site, no page errors.
- Screenshots looked at (1280 light and dark, 390 phone, scrolled phone): layout fine. A first local run had a 404
  for `/favicon.ico` (fixed with an SVG icon) and needed waits in the check for the view's 800 ms model-context
  debounce.

## 3. Accuracy

`docs/ACCURACY.md` lists every formula with its source and status. Sources read for it (downloaded 2026-12-15):

- YC post-money safe forms (cap only, discount only): Company Capitalization, Safe Price, Discount Price, the
  "greater of" conversion.
- YC Post-Money Safe User Guide: the comparison table with the original (pre-money) safe, and Appendix II Examples 1
  and 2. Both examples are now tests (`code/test/yc-guide.test.ts`, 6 tests). FounderKit reproduces YC's share counts,
  prices and ownership within YC's closing rounding (pool increase rounded up to 1,695,000 / 1,700,000 shares, price
  truncated to 4 decimals). Reverting the pre-money rule to `cap / S` fails 3 of the 6. This closes the launch
  checklist's "YC text check" (README, `docs/LAUNCH.md` and the cap-table formula record updated).
- Paul Graham, "Default Alive or Default Dead?" (2015), and David Sacks, "The Burn Multiple" (2020; formula read, the
  grading table is an image).

Not checked (403 or 404 to a script): David Skok's SaaS metrics pages, the Social Capital quick ratio article, Scale
Venture Partners' magic number page. They are marked "not checked". Known limits written down, the main one being that
exit payouts ignore liquidation preferences (the YC guide describes safes as non-participating preferred in a sale).

## 4. CI

`.github/workflows/ci.yml`: on push to main, pull requests and manual runs; ubuntu, Node 20 and 22 (fail-fast off,
20-minute limit, read-only token): `npm ci`, `npm run verify`, then the store and lock tests by name, since ubuntu
reaches the lock's Linux `/proc` branch that macOS never does. It has not run: the repository does not exist yet.

## Gate

`npm run verify` green: **416 tests / 31 files**, typecheck clean, view 332.65 kB / 93.40 kB gzip, demo built.
