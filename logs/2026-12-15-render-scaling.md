# 2026-12-15: render scaling check on Node 20

Agent founder-perf, branch `fix/render-scaling` (from main at bb39c75), 01:11 to about 02:15 HKT. Draft PR:
https://github.com/baytechgenai-max/founderkit/pull/2. Load average 17 to 56 (other sessions).

## Problem

Main's CI failed on Node 20 / ubuntu only, in `frontend/test/perf.test.ts`: "grows at most linearly: 4x the rows
costs under 10x the CPU time". Cap table growth from 64x to 256x the rows, by run:

| Run | When | Node 20 | Node 22 |
|---|---|---|---|
| 49325636463 | before the waterfall | 1.50x | 3.99x |
| 49334269916 | after the waterfall | 9.84x | 3.81x |
| 49342021764 | after the waterfall review | 10.38x (fail) | 2.28x |

## Findings, in order

All numbers are from CI on this branch (Linux, Node 20.20 and 22.23) unless marked local.

1. **The render work is linear.** The exit waterfall alone grew 1.07–1.10x (constant in the number of holders, as
   expected: 3 preferred series). `computeCapTable` grew 2–3x. The render with breakpoints off grew the same as
   with them on. Output grew 3.88x. (Run 49345503018.)
2. **The extra is off the rendering thread.** The same samples timed three ways, Node 20: process CPU 2.29 → 23.53
   ms (10.3x), rendering-thread CPU from `/proc/thread-self/schedstat` 2.37 → 11.98 ms (5.1x), wall 2.35 → 11.97 ms
   (5.1x). (Run 49345503018.) An in-process profile of 15 renders, Node 20: 256x took 223–275 ms of process CPU
   against 138–160 ms of wall time (the main thread, sampled), whereas 64x took 55–63 against 51–54. Node 22: 124–139
   against 111–124. The main thread's hot spots were the same functions in both (`esc`, `holdersEditor`, `render`,
   `fmtMoney`). (Run 49349645620.)
3. **It is per process, all or nothing.** In a given worker either every 256x render paid it (process CPU 18–20 ms)
   or none did (6–7 ms). Warm-up renders, a full GC before the rounds, or both did not change that. (Run
   49347834678: 12 of 16 Node 20 processes affected.)
4. **No GC or deopt explains it on the main thread.** `--trace-gc` showed no mark-compact during the scaling test,
   only scavenges of 0.3–1 ms. `--trace-deopt` showed 17–57 deopts per file and no loop in cap table code. No
   repeated compiles in `--trace-opt`. (Runs 49349175819, 49348573814, 49350906590.)
5. **Which helper.** Node 20, 3 processes per flag (run 49350252810):

   | Flag | Cap table growth |
   |---|---|
   | none | 3.44x, 9.93x, 10.43x |
   | `--no-parallel-scavenge` | 3.12x, 3.13x, 1.16x |
   | `--no-concurrent-recompilation` | 3.11x, 3.11x, 3.13x |
   | `--no-concurrent-marking` | 10.32x, 1.22x, 10.35x |
   | `--no-concurrent-sweeping` | 10.50x, 10.03x, 10.35x |
   | `--single-threaded-gc` | 3.15x, 10.12x, 10.05x |

   Turning off either parallel scavenging or background TurboFan compilation removes it. I did not pin down the
   V8-internal interaction between the two. Node 22 (V8 12.4) does not show it.
6. **Why the waterfall made it visible** is not proven. Before it the same test read 1.50x on Node 20. The waterfall
   adds many small allocations (scavenges) and hot functions (compile jobs) to every render, which fits finding 5.

## Fix (perf.test.ts)

- Each sample is `min(process CPU, wall)`. Both are microsecond clocks; neither can be below the rendering thread's
  CPU time. Wall time does not count helper threads. Process CPU does not count waiting for a core (the reason the
  test moved off wall time on 2026-12-11). Both figures are still logged.
- Tried and dropped: `process.threadCpuUsage()` and schedstat. On Linux both are tick-granular: sub-ms renders read
  0.000 ms, so overview and one-pager "grew" 7–22x (run 49346438732). A full GC before every sample made the small
  side 3–6x slower and diluted the ratio toward 2x.
- New canary test: a shareholder table that scans all rows for each row, timed by the same `scaling()` helper, must
  exceed the 10x bound. This keeps the check honest if the clock ever stops seeing superlinear work.
- Thresholds unchanged (10x time, 4.5x output).

CI after the fix, 6 runs per Node plus the gate's own run (run 49352388854; run 49351896295 is the same with the
first canary): cap table 3.37–5.35x on Node 20 (process CPU 4.1–10.9x for the
same samples), 2.6–3.6x on Node 22. Canary 14.7–15.2x on Node 20, 14.0–14.9x on Node 22. An earlier canary with less
work per pair read 13.4–14.3x; it now does two passes per row. Locally (macOS, load 20–35): cap table 2.9–3.8x,
canary 15.2–16.6x.

## Gate

- CI on the final commit: see the PR checks (both Node 20 and Node 22).
- Local: typecheck clean; 478 of 478 tests outside `backend/test/web-demo.test.ts`; frontend build ok
  (342.87 kB / 96.88 kB gzip, unchanged).
- Not run locally: the backend build, the web demo build and `web-demo.test.ts`. esbuild's `open()` blocks on any
  file under `~/Documents` tonight, also in the main checkout and outside the shell sandbox; a file in /tmp bundles
  in 33 ms. It looks like a pending macOS privacy prompt for the esbuild binary. Not caused by this change.

## Owner actions

- If local `npm run verify` hangs in "the bundled host script" or the backend build: check for a macOS privacy
  prompt (Files and Folders / Documents) for `esbuild`.
