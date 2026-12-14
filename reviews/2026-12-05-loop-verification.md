# Loop Verification — 2026-12-05

Independent verification pass for this loop. No source files were modified; this report is the only file written.

Repo root: the FounderKit repo root
Host: macOS Darwin 25.5.0 · Node via local toolchain · vitest 4.1.12 · vite 8.4.1 · tsc 7.0.2

Scope: the test files added this loop under `code/test`, `backend/test` and `frontend/test`. Since the previous verification (2026-12-04: 5 files / 86 tests) the suite grew to **10 files / 130 tests**.

## 1) `npm run typecheck`

Exit code: **0 (pass)**

```
> tsc -p code/tsconfig.json && tsc -p backend/tsconfig.json && tsc -p frontend/tsconfig.json
```

All three projects compile with no diagnostics.

## 2) `npm test`

Exit code: **0 (pass)**

```
 Test Files  10 passed (10)
      Tests  130 passed (130)
   Duration  538ms (transform 908ms, setup 0ms, import 1.15s, tests 1.24s, environment 0ms)
```

Per-file counts (verbose run, all green):

| File | Tests |
|---|---|
| `code/test/core.test.ts` | 40 |
| `code/test/csv.test.ts` | 15 |
| `code/test/fuzz.runway-metrics-pipeline.test.ts` | 11 |
| `code/test/captable.prop.test.ts` | 8 |
| `backend/test/server.e2e.test.ts` | 22 |
| `backend/test/store.test.ts` | 6 |
| `backend/test/store.fuzz.test.ts` | 7 |
| `backend/test/http.e2e.test.ts` | 3 |
| `frontend/test/ui.test.ts` | 15 |
| `frontend/test/perf.test.ts` | 3 |
| **Total** | **130** |

The suite was run twice (default reporter and `--reporter=verbose`) with identical results — no flakes observed.

## 3) `npm run build`

Exit code: **0 (pass)**

```
vite v8.4.1 building client environment for production...
✓ 183 modules transformed.
dist/app.html  308.32 kB │ gzip: 84.74 kB
✓ built in 86ms

> founderkit-mcp@0.1.0 build
> node build.mjs
dist/index.js  1.5mb ⚠️
⚡ Done in 35ms
Copied UI bundle to backend/dist/app.html
```

The 1.5 MB warning on `backend/dist/index.js` is the usual esbuild size notice, not an error.

## 4) `npx vitest run frontend/test/perf.test.ts`

Exit code: **0 (pass)** — 3/3 tests, 199ms.

Measured render averages (one run, 50 iterations each, warm render excluded, order shuffled with a fixed seed):

| Renderer | avg | p95 | max | output |
|---|---|---|---|---|
| shell: briefing (runway) | 0.249 ms | 0.500 ms | 0.762 ms | 12,663 chars |
| view: runway | 0.108 ms | 0.173 ms | 0.229 ms | 11,202 chars |
| view: cap table | 0.054 ms | 0.168 ms | 0.261 ms | 12,705 chars |
| view: overview | 0.049 ms | 0.119 ms | 0.283 ms | 1,291 chars |
| view: pipeline | 0.036 ms | 0.123 ms | 0.301 ms | 8,056 chars |
| shell: classic (runway) | 0.153 ms | 0.269 ms | 0.388 ms | 12,075 chars |
| view: metrics | 0.016 ms | 0.027 ms | 0.144 ms | 4,317 chars |

Slowest is `shell: briefing (runway)` at **0.249 ms average**, far under the 10 ms average / 25 ms p95 budgets. Cap table output: 12,705 chars / 12,716 UTF-8 bytes, well under the 200 KB bloat limit.

Stability: the perf file was re-run three more times; slowest average was 0.235 / 0.237 / 0.231 ms — variance well inside noise, as expected from the seeded shuffle and fixed "today" date.

## Flakiness / slowness notes

Nothing to report. No test failed in any run, no retries, no timing-sensitive assertions observed to wobble. Perf budgets have ~40x headroom on average latency, so they won't flake on a loaded machine. Whole suite runs in ~0.5 s; perf file in ~0.2 s.

## Verdict

**PASS** — typecheck, all 130 tests across 10 files, and both workspace builds are green; render timings are healthy and stable.
