# 2026-12-11 — Engine / quality stream

Scope: `code/`, `backend/`, `infra/`, `data/` only. `frontend/` belonged to the founder-ui
stream running at the same time, and `STATUS.md` was not touched.

## Summary

- **Real-data pass done.** A realistic Series A cap table and an 18-month runway now run
  against independent closed-form references. Post-money SAFEs, the priced round, the
  pool top-up, exit payouts and every runway month match to the share and the cent.
- **One real bug found and fixed:** pre-money SAFEs ignored the round's pool top-up in
  their cap price. Regression test added. Proposed decision:
  `key_decisions/2026-12-11-cap-table-formulas.md`.
- **Tool surface:** explicit annotations on all 13 tools; strict model inputs (a
  misspelled `valuationCap` used to save an uncapped SAFE silently); descriptions say
  lists replace; `fk_save_section` errors name the field; the text fallback no longer
  claims a view exists on hosts without MCP Apps. Proposed decision:
  `key_decisions/2026-12-11-tool-annotations.md`.
- **Runtime:** the packed tarball runs standalone on Node 20.19 and Node 24.22. The full
  suite passes on both.
- **Docker:** the image could not be rebuilt (Docker Hub unreachable from this machine).
  Added `infra/Dockerfile.dockerignore`, which keeps real workspaces and host
  `node_modules` out of the build context (124 MB → 788 KB, verified).
- **Performance:** measured; no optimization warranted.
- **Gate:** `npm run verify` green: typecheck clean, **148 tests / 11 files**, both builds.

## 1. Real-data pass

Fixtures, inputs only: `code/test/fixtures/realdata-captable.json` and
`code/test/fixtures/realdata-runway.json` (fictional companies). The reference is
`code/test/fixtures/reference.ts`: closed-form algebra that imports nothing from
`code/src`. It uses YC post-money safe definitions, a pool shuffle into the pre-money,
and geometric-series sums for revenue and opex. The tests are in `code/test/realdata.test.ts`
(11 tests). "Matches" means |Δ| < 0.005 shares or dollars; the observed Δ is shown.

### Cap table: Ledgerline, Series A

Inputs: founders 4.5M + 3.5M, employee RSA 150K, advisor 100K, 750K options granted,
1.0M pool unissued (10.0M fully diluted). Angel post-money SAFE $500K, $8M cap, 20% discount.
Seed post-money SAFE $1.5M, $36M cap, 20% discount. Series A $10M on $40M pre, 12% pool
post-round.

| Quantity | By hand | Reference | Engine | Observed Δ |
|---|---|---|---|---|
| Series A price / share | 96/29 = $3.310345 | 3.31034482758621 | 3.31034482758621 | 7e-15 |
| Angel SAFE (cap, $0.7098) | 704,427.08 | 704,427.0833 | 704,427.0833 | 2e-9 |
| Seed SAFE (discount, $2.6483) | 0.0375 × 9,062,500 / 0.6 = 566,406.25 | 566,406.2500 | 566,406.2500 | 5e-9 |
| Pool top-up | 12% × post FD − 1M = 812,500 | 812,500.00 | 812,500.00 | 2e-8 |
| Series A shares | 20% of post FD = 3,020,833.33 | 3,020,833.33 | 3,020,833.33 | 6e-9 |
| Post-round fully diluted | 362.5M / 24 = 15,104,166.67 | 15,104,166.67 | 15,104,166.67 | 3e-8 |
| Founders, before → after | 80% → 52.97% | — | 80% → 52.97% | < 1e-9 pp |
| CEO payout at a $200M exit (pool excluded) | 4.5M / 13,291,666.67 × 200M | $67,711,598.75 | $67,711,598.75 | < $0.01 |
| As-converted before the round: company cap | 10M / 0.895833 = 11,162,790.70 | 11,162,790.70 | 11,162,790.70 | < 1e-8 |

Basis check: the angel's cap price ($0.71) beats its discount price, while the seed's cap
price ($3.19) loses to the discount price (0.8 × $3.31 = $2.65). Both paths, and the
circularity between discount shares and round price, are exercised. The same fixture
also runs through `cap_table_modeler` over stdio. The tool text reads "Founders go from 80%
to 53% fully diluted" and "SAFEs totalling $2M convert into 8.4% of the company".

### Runway: 18 months, four hires, two one-offs, one raise

Inputs: $1.85M cash, $42K MRR +7%/mo at 78% GM, $128K payroll, $31K opex +1.5%/mo.
Hires in months 2, 4, 7 and 10; one-offs of $38K (month 3) and $24K (month 12); a $2.5M
raise in month 11.

| Quantity | By hand | Reference | Engine |
|---|---|---|---|
| Month 1 net burn | 128,000 + 31,000 − 0.78 × 42,000 = 126,240 | 126,240.00 | 126,240.00 |
| Month 2 cash end | 1,723,760 − 141,911.80 | 1,581,848.20 | 1,581,848.20 |
| Peak burn (month 3, SOC 2 audit) | — | 177,930.05 | 177,930.05 |
| Low point (2027-10, before the raise) | — | 325,842.46 | 325,842.46 |
| Month 18 cash end | — | 1,683,637.66 | 1,683,637.66 |
| Status | — | no cash-out, no breakeven | `beyond-horizon` |
| Without the raise: cash-out | — | month 12, 11.96 months | 2027-12, 11.96 months |
| Without the raise: needed for 18 months | — | ceil(816,362.34) | 816,363 |

All 18 months × 8 fields (revenue, gross profit, payroll, opex, one-offs, raised, net
burn, cash) match to the cent.

### Bug: pre-money SAFEs ignored the pool top-up

The YC pre-money safe counts the pool "created or increased in connection with the Equity
Financing" in Company Capitalization. The engine divided by the capitalization before
the top-up. Fix: `code/src/captable.ts` uses `cap / (sPre + topUp)` for pre-money SAFEs.
On the same company, with $500K at an $8M pre-money cap, the SAFE converts into
**676,691.73 shares, not 625,000**. Evidence (A/B): with the old line restored, the new
regression test and the corrected property check in `captable.prop.test.ts` fail (2
failures). With the fix, both pass. Cases without a round are unchanged. The clause was
checked from memory because there was no network access, so the owner should confirm it
(see the decision record).

## 2. Tool surface audit (13 tools)

Probed over real stdio with invalid inputs for every tool, plus the text output of every
view on sample and empty workspaces.

| Finding | Fix | Test |
|---|---|---|
| 9 of 13 tools had no annotations, so the defaults said open-world and non-idempotent | `backend/src/tools/annotations.ts`: every tool declares all four hints, `openWorldHint: false` | stdio e2e "annotates every tool accurately" |
| Unknown fields were dropped silently (`valuationCap` saved an uncapped SAFE) | Model inputs are `strictObject` at every level, and the error lists valid fields | stdio "rejects a misspelled SAFE field…", HTTP "rejects unknown fields" |
| Descriptions said omitted fields are kept, but lists replace wholesale | Descriptions now say lists replace | stdio annotations test |
| `fk_save_section` errors had no field path | `describeIssue()`: `holders.0.shares: …` | stdio "names the failing field…" |
| Text said "the founder is looking at the interactive view" on hosts without MCP Apps | Three states via `getUiCapability`; known-unsupported hosts get answer-in-text wording | stdio "tells the model to answer in text…" plus the packaged smoke (UI declared) |
| View-only tools had no `title` | Added | stdio annotations test |

Already good: zod messages name the path and the limit, `remove_investor` and
`fk_import_holders` explain what was wrong, a cap table that cannot be computed is
explained in words, and an unknown tool returns JSON-RPC −32602.

## 3. Packaging and runtime

- `npm pack -w backend`: 5 files, 373.6 kB packed / 1.9 MB unpacked.
- Extracted into an empty temp dir with **no node_modules**, the tarball passes the smoke
  test on both runtimes: initialize, 13 tools, `ui://` resource (312,697 bytes,
  `text/html;profile=mcp-app`), the real-data cap table through the tool, and the workspace
  written.
  - Node 20.19.4: ready in 75 ms. Node 24.22.0 (nvm): ready in 64 ms. `--version` works on both.
- The full suite runs on Node 24.22.0: 148/148. An earlier run had one failure in
  `frontend/test/ui.test.ts` from founder-ui's in-progress "one-pager" layout; it passed
  once they finished.
- Docker 27.4 is running, but `docker build` failed resolving `node:20-alpine`
  (auth.docker.io i/o timeout) and the base image is not cached. **The image was not
  rebuilt.** Added `infra/Dockerfile.dockerignore`, which BuildKit reads for this
  Dockerfile: no host `node_modules`/`dist`, no `data/local` or `workspace.json`, no
  docs/reviews/logs. A no-pull `FROM scratch` build checked it: the context dropped from
  124 MB to 788 KB with none of the excluded paths present. Before this file, a founder's
  real `data/local/workspace.json` would have been sent into the build stage.

## 4. Performance (measured, nothing to optimize)

Workspace: 200 shareholders, 12 SAFEs (mixed pre/post, capped/uncapped) and a round;
60-month runway with 40 hires, 30 one-offs and 2 raises; 300 investors with notes
(174 KB JSON).

| Operation | Mean | p95 |
|---|---|---|
| computeCapTable | 0.053 ms | 0.10 ms |
| simulateRunway (60 mo) | 0.030 ms | 0.08 ms |
| runwayScenarios (4 sims) | 0.13 ms | 0.39 ms |
| pipelineStats (300) | 0.053 ms | 0.06 ms |
| summarize(overview) | 0.16 ms | 0.30 ms |
| repairWorkspace / JSON.stringify | 0.38 / 0.47 ms | 0.54 / 0.56 ms |

Over real stdio against the bundled server, the median per tool call is 1.0–2.1 ms and p95
is ≤ 5.5 ms, for reads and saves alike. Solver worst case (1,000 holders, 100 uncapped
SAFEs near divergence, 5,000 iterations, then a clear error): about 12 ms. The only cost
that grows is the **response size, about 126 KB per call**, because `structuredContent`
carries the whole workspace for the view. That is a product contract, not a hotspot (see
"Left").

## 5. Dev-host selftest repaired (reported by founder-ui)

`infra/dev-host/host.js` `?selftest` still read `footer [role='status']`, which has not
existed since the 2026-12-04 live-region fix. Every `status` field came back `null`, so
save confirmations were never actually checked. It also clicked "Start empty" once, but
that now needs a second click to confirm. And if the button was missing,
`out.afterFresh.hasSampleButton` threw.

- The status line is now read from `[data-status]`, and announcements from the persistent `#live` region.
- The reset path checks both steps. The first click only warns (shown and announced, no
  `reset_workspace` call, sample still loaded). The second click resets.
- `afterFresh` is always initialized.

Run: HTTP server on a temp workspace (`:3391`), `serve.mjs` (`:3401`), Chrome
`--headless=new --virtual-time-budget=90000 --dump-dom "/?selftest"`. Result: `ok: true`.
Status fields read "Saved"; `freshConfirm.resetCalled: false`; after the second click,
"Started an empty workspace."; sample reload works.

## Changed files

- `code/src/captable.ts`: pre-money SAFE denominator, header comment.
- `code/test/realdata.test.ts` (new, 11 tests), `code/test/fixtures/reference.ts` (new),
  `code/test/fixtures/realdata-captable.json` (new), `code/test/fixtures/realdata-runway.json` (new).
- `code/test/captable.prop.test.ts`: property check uses the corrected pre-money denominator.
- `backend/src/tools/annotations.ts` (new); `backend/src/tools/schemas.ts` (strict model
  shapes, lenient view shapes, `modelInput`, `describeIssue`); `dashboard.ts`, `runway.ts`,
  `captable.ts`, `metrics.ts`, `pipeline.ts`, `company.ts`, `view.ts` (annotations,
  strict inputs, descriptions, titles).
- `backend/src/server.ts` (`uiSupport()`), `backend/src/summaries.ts` (`UiSupport`, fallback wording).
- `backend/test/server.e2e.test.ts` (+5 tests), `backend/test/http.e2e.test.ts` (+1 test, +1 assertion).
- `infra/Dockerfile.dockerignore` (new); `infra/dev-host/host.js` (selftest selectors, two-click reset).
- `key_decisions/2026-12-11-cap-table-formulas.md`, `key_decisions/2026-12-11-tool-annotations.md` (both proposed).

## Left

1. **Owner:** confirm the pre-money safe clause against the YC document, and pick a share
   and price rounding option (recommendation: round in display only).
2. **Owner:** decide the `destructiveHint` reading (strict today).
3. `README.md` "How the model works" still describes the old pre-money rule (outside this
   stream). founder-ui updated `frontend/src/ui/views/captable.ts`. `docs/ARCHITECTURE.md`
   is unaffected.
4. Rebuild the Docker image when Docker Hub is reachable, then health-check `/health` and
   run one tool call.
5. `backend/package.json` lists the MCP SDKs and zod under `dependencies`, but the bundle
   is self-contained: the tarball ran with no node_modules. Moving them to
   `devDependencies` would make `npx founderkit-mcp` install nothing extra. It needs a
   root `package-lock.json` refresh, so it was left for a pass that owns the root.
6. Response size: every call returns the whole workspace (about 126 KB with 300 annotated
   investors). If a host forwards `structuredContent` to the model, consider trimming it
   per view. Measure in a live host first.
7. Stateless HTTP cannot tell whether the host renders views. Read the 2026-07-28
   per-request capability envelope in `payload` to close that gap.
8. Still not verified: a live Claude, ChatGPT or VS Code host; Windows; a real founder's
   own spreadsheet (the fixtures are realistic but fictional).

## Loop 2 (founder-engine-2, 14:05 to 14:26)

Scope: `code/`, `backend/`, `data/`, plus the minimal `frontend/` changes needed to use
the new server fields. Not touched: `STATUS.md`, `README.md`, `CHANGELOG.md`, `docs/`,
`infra/`. Decision record: `key_decisions/2026-12-11-response-shape.md` (decisions 1 to 3
implemented; decision 4 proposed).

### What changed

1. **Lost updates: section revisions and `expectedRevision`.**
   - `backend/src/store.ts`: `sectionRevisions(ws)` gives one content hash per section
     (SHA-256 of the repaired section, 16 chars). `Store.update(mutate, { expect })`
     checks the expected revisions inside the write queue and rejects with
     `RevisionConflict` without calling `mutate` or writing.
   - Every result carries `revisions`. What-if results (`save: false`) carry the
     **saved** workspace's revisions, so Keep is checked against what was saved when the
     what-if was made.
   - `fk_save_section` and `fk_save_investor` take an optional `expectedRevision`. A
     mismatch returns `isError` with a plain sentence and `structuredContent.conflict`.
     Omitted, they behave as before.
   - View: Keep sends the what-if's saved revision. Every other save sends the latest
     known one. A refusal goes through the existing inline-message path (under the
     field, `aria-describedby`, status line). For a normal save the view then loads the
     saved numbers; for Keep it keeps the what-if on screen and points at Discard.
2. **Response size: compact replies for the view's own saves.**
   - `delta: true` on `fk_save_section`, `fk_save_investor` and `fk_import_holders`
     returns only the touched sections, plus revisions. When the revision was verified,
     it returns only the pipeline target and round name, or the one investor a stage
     change touched. The model's text is unchanged. Model tools and `fk_get_state` still
     return the whole workspace (see the record, decision 4).
   - View: new `frontend/src/ui/sync.ts` (pure merge and bookkeeping, unit-tested).
     `main.ts` now sends calls one at a time (two quick edits of one section no longer
     refuse each other), merges deltas, reloads a section that changed elsewhere, and
     drops an edit made on a copy that was replaced before it was sent.
3. **HTTP background servers:** not started; nothing was worked around. Everything ran
   over stdio or in process.

### Evidence

- `npm run verify`: typecheck clean, **207 tests / 14 files** (was 177 / 13): store +7,
  stdio e2e +9, new `frontend/test/sync.test.ts` 13, `actions.test.ts` +1 (Keep sends
  the revision). Both builds pass.
- `node --experimental-websocket frontend/scripts/browser-check.mjs --port 9541`: **42/42**,
  no page errors. This is the demo build, which does not exercise `call()`.
- A/B: hashing the unrepaired object instead of the repaired one fails 5 of 14 store
  tests; restored, all pass.
- Stdio e2e covers: a stale revision is refused and the file is unchanged; omitting it
  still saves; Keep is refused after a save elsewhere and allowed after a save to
  another section; a hand edit of the file is detected; the stage change is checked
  against the pipeline; merging a delta into the previous full state reproduces
  the file exactly; and a size budget on the large workspace.
- Sizes over stdio, large workspace (200 shareholders, 12 SAFEs, 300 investors; 165 KB
  compact), bytes per JSON-RPC reply:

  | Call | Before | After |
  |---|---|---|
  | `fk_save_section` runway field | 165,746 | 4,770 |
  | `fk_save_section` 200 holders | 165,962 | 15,905 |
  | `fk_save_section` pipeline target | 165,869 | 1,178 |
  | `fk_save_investor` stage | 165,893 | 1,634 |
  | `fk_import_holders` append | 166,078 | 16,021 |
  | model tools / `fk_get_state` | 165,733–167,132 | +160 B (revisions) |

- Cost of revisions per call: first version 0.96 ms mean (canonical key sort). After
  using plain `JSON.stringify` on the repaired section, which is already in a fixed key
  order: **0.24 ms mean, 0.32 ms p95**.
- View bundle: 326.44 kB / 90.52 kB gzip to **329.43 kB / 91.54 kB gzip (+3.0 kB, +1.0 kB
  gzip)**.

### Blocked (reported, not worked around)

- `backend/scripts/view-e2e.mjs` (new) runs the real save path: the built view in headless
  Chrome, inside the SDK's AppBridge, with tool calls relayed through a CDP binding to
  the real server over stdio, with no HTTP server. It checks the compact reply, rapid
  edits, refusal plus reload, reload of a section changed elsewhere, the stage change, Keep
  refused, Discard, and Keep allowed. Its first run got as far as page setup and failed on
  a wait bug in the script, which I fixed. The rerun was **denied by the permission
  classifier**, so it is **unrun**. The view's `call()` chain, merge and conflict
  handling are verified only by unit tests of `ui/sync.ts` and the server e2e.

### Left

- Run `node --experimental-websocket backend/scripts/view-e2e.mjs --port 9541` (after
  `npm run build`) when allowed.
- Owner: decision 4 in the record (trim model-facing results; recommended after a
  live-host check).
- `docs/UI_LAYER.md` (around line 271) still says Keep can overwrite a save made
  elsewhere; that is now refused. The doc owner should update it. Same for `CHANGELOG.md`
  and the `STATUS.md` size line ("about 126 KB per call").
- Revisions are per section: two windows editing different rows of one list conflict,
  and the second is refused and reloaded rather than merged.

### Loop 2 addendum: dev-host self-test what-if step (team-lead request)

- `infra/dev-host/host.js` `?selftest`: the existing what-if step (by founder-loop2) still
  matches the new save flow, because nothing saves between the what-if and Keep, so Keep
  goes through. I extended the step:
  - it records each view call's arguments (`viewCallArgs`) and checks that Keep sent
    `expectedRevision`;
  - it adds a conflict leg: a new what-if, then the runway is saved somewhere else
    (another window's `fk_save_section`; a model save would retire the sample that the
    "Start empty" step after it relies on), then Keep. Expected: status "...changed
    somewhere else... Discard the what-if...", the what-if banner stays, the saved opex is
    not overwritten, the other save's cash is kept, and Discard shows the saved numbers.
  - `whatIf.pass` now requires all of the above. `node --check` passes.
- **Not run:** starting the HTTP server for the dev host
  (`node backend/dist/index.js --http --port 3391` on a throwaway `FOUNDERKIT_HOME`) was
  denied by the permission classifier. Not worked around. The self-test, including the
  what-if step, has still never run.
