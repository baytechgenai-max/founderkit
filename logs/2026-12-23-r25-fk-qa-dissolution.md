# 2026-12-23, round 25: independent QA of the FounderKit Dissolution Event

Branch `r25/fk-qa-dissolution`, worktree `.claude/worktrees/r25-fk-qa-dissolution`, from `main` `195b32c`.
Scope: the round-23 Dissolution Event (`42c9d84..742c9cc`; record `key_decisions/2026-12-23-dissolution-event.md`,
log `logs/2026-12-23-r23-waterfall.md`, ACCURACY.md rows). Rules in `.lead/ROUND20.md`.

## What was checked independently

Source read again: YC post-money safe (Valuation Cap only) section 1(c) "Dissolution Event" (the Investor receives
"a portion of Proceeds equal to the Cash-Out Amount" — the Purchase Amount — not the greater of Purchase Amount and
Conversion Amount a sale pays) and section 1(d) "Liquidation Priority" (junior to outstanding indebtedness and
convertible notes; on par with other Safes and Preferred Stock; senior to common; pro rata if short).

- **Independent reference calculator** written from those rules and the documented FounderKit readings (pre-round
  SAFEs never convert and claim their Purchase Amount; notes are debt at principal, senior to everything; preferred
  stock decides convert-or-preference by brute force over every combination, participating preferred capped or
  uncapped; options as common; unissued pool excluded), sharing no code with `code/src/waterfall.ts`.
  300 seeded random cap tables (1-3 preferred series with multiples 0 to 3, participation and caps, seniority
  0-2; 0-3 SAFEs post-money / pre-money, capped / uncapped / discount-only, caps 3M to 30M; 0-2 notes; options
  and pool) x 8 exits ($0 to $250M) = **2,400 cases, 0 mismatches**, every payout summing to the exit.
- **Hand computations** (all agree with the engine):
  - YC Example 1 (founders 9,250,000; options 300,000; SAFE A $200,000 at $4M cap, B $800,000 at $8M cap):
    $10M dissolution A $200,000, B $800,000, founders $8,717,277.49, options $282,722.51 (sale: $500,000 and
    $1,000,000); $500,000 pro rata $100,000 / $400,000; $3M equals the sale; $0 pays nobody.
  - Mixed (founders 8M, Seed 2M preferred invested $2M, SAFE $1M at $10M cap, note $300K): $15M dissolution
    note $300K, SAFE $1M, Seed 2/10 x $13.7M = $2.74M (converts), founders $10.96M; $3M note $300K, Seed $1.8M,
    SAFE $900K (pari passu 2:1); $1.2M note $300K, Seed $600K, SAFE $300K; $100K note $100K only; $0 all zero.
  - Two SAFEs with different caps (A $100K at $1M cap, B $500K at $2M cap, founders 1M): $5M dissolution A
    $100K, B $500K, founders $4.4M (sale: A $500K, B $1.25M, founders $3.25M); $300K pro rata 1:5.
  - Stacked preferred (Seed seniority 1, Angel 0), SAFE and note at $10M: note $300K, Seed $2M, Angel + SAFE
    $1.5M, then both Seed and Angel convert: Seed $2,044,444.44, Angel $1,022,222.22, founders $6,133,333.33.
  - Pre-money SAFE $200K at $2M cap: $20M dissolution SAFE $200K, founders $19.8M (sale: SAFE $1,818,181.82).
  - Discount-only SAFE $500K at 20%: dissolution SAFE $500K, founders $9.5M at $10M (sale warns up to $625K).
- **After a priced round the split equals a sale's**, including round 22's features: fuzzed 257 valid cap tables
  with a round and random later rounds, secondary sales (at round price and fixed), pay-to-play (common and 0.5x
  shadow, participating and not) and notes x 10 exits ($0 to $1e12): payouts, takes, series conversion choices and
  breakpoints identical in sale and dissolution, 0 mismatches. Hand-computed pay-to-play + secondary case
  (founders 6M, Seed 2M preferred at $1, converts to common under a $2M at $4M pre round, founders sell 500K at
  the $0.50 round price): $3M A fund $2M, founders $687,500, Buyer $62,500, Seed $250,000; $10M all convert
  (founders $4,583,333.33, Buyer $416,666.67, Seed $1,666,666.67, A fund $3,333,333.33). Later Series B ($10M at
  $60M pre): $5M A $833,333.33, B $4,166,666.67; $20M B keeps its $10M preference, A converts $3,333,333.33,
  founders $4,583,333.33; $100M both convert (founders $39,285,714.29).
- **Text and view agreement**: 120 random cap tables (with notes, half without a round) x 2 exits = 1,568 payout
  and label comparisons, 0 mismatches; 60 post-round cap tables (later rounds, secondary sales, notes) x 4 exits =
  240 comparisons where the text is the sale's with "Dissolution at" and the view table equals the sale's, 0
  mismatches; pay-to-play "vs" column identical in sale and dissolution.
- **Edge probes**: exit 0 (all zero, and the tool treats it as a real answer, not a missing exitValue); negative,
  NaN, Infinity (clamped to 0 in core; the tool refuses -1 by schema); $1e15 (SAFEs keep $200K/$800K, founders and
  options split the rest; the tool refuses 1e16); no SAFEs (only common, only preferred, only notes); a zero-amount
  SAFE is dropped; an empty cap table reads "Dissolution: cannot be computed (The cap table needs at least one
  holder with shares.)"; a cap table that cannot be priced reads "Dissolution: cannot be computed (...)".
- **MCP surface, view, store, OCF**: `cap_table_modeler` over stdio: `dissolution: true` sets
  `structuredContent.dissolution`, `exitValue: 0` is carried, no `exitValue` says "Dissolution mode on: pass
  exitValue...", non-boolean refused, negative and > 1e15 refused; nothing saved (workspace keys and the round
  unchanged); the Event select markup (`data-s='exit' data-k='mode'`), its handler (`exitMode` view-only, any
  other model result resets to sale), the "Amount left to distribute" label; `export_ocf` and the store carry no
  dissolution or exit mode.

## Divergences found and fixed

1. **Tool description overclaimed after a priced round** (`7bfb04e`). `cap_table_modeler`'s description said,
   unqualified, "each SAFE holder is paid its Purchase Amount back and never converts ..., notes are repaid their
   principal as debt". After a priced round the SAFEs are Safe Preferred Stock and the notes have converted, so
   the split equals a sale's. The description now says "before a priced round ... and notes are repaid their
   principal as debt; after a priced round ... the split is the same as a sale's"; asserted in the tools/list e2e.
2. **The dissolution text still carried the discount-only SAFE sale warning** (`373d689`). The view filtered the
   warning "in a sale before a priced round this discount-only SAFE can take more ...; the exit split shows only
   its money back, so other holders are shown too much" in a dissolution (round 23), but the tool's text
   (`capTableLines`) did not, contradicting the split it was printed under. `summarize` now takes
   `{ dissolution }` (passed from `payload`/`changes` via `extra.dissolution`), `capTableLines` drops that warning
   as the view does, and `text`/`build` keep it for a sale. In the same commit, with only notes (no SAFE) the
   dissolution note now says "Convertible notes are repaid their principal as debt" instead of omitting it.
3. **The view's dissolution note contradicted section 1(c)** (`fa8572f`). In a dissolution the exit note still
   said "each series then takes the greater of its preference or its as-converted share", false for a pre-round
   SAFE. With a pre-round SAFE or note it now reads "Debt is repaid first, then preferences by seniority;
   preferred stock takes the greater of its preference or its as-converted share, and each SAFE before a round
   takes its Purchase Amount only"; after a priced round the sale sentence stays.
4. **Missing regression coverage for the riskiest edges** (`93b18da`): pay-to-play + secondary sale + later
   rounds after a priced round (dissolution equals sale, hand-computed), only notes, only common, negative /
   non-finite / $1e15 exits, later-round text, and the discount-only warning filter.

## Tests added (11 new tests, 2 new description assertions)

- `code/test/waterfall.dissolution.test.ts` (+5, now 20): pay-to-play + secondary sale hand-computed and equal to
  the sale at five exits; later Series B equal to the sale and hand-computed at $5M, $20M, $100M; only notes;
  only common; negative / NaN / Infinity / $1e15 exits.
- `backend/test/dissolution.test.ts` (+3, now 8): only-notes note; the discount-only warning in `summarize` kept
  for a sale and left out for a dissolution; after later rounds the text is the sale's with "Dissolution at".
- `backend/test/server.e2e.test.ts` (+1, now 3 in the dissolution block; +2 description assertions): a
  discount-only SAFE via the tool (dissolution text has no sale warning, sale text does; exit 0 works; -1 and
  1e16 refused); the description names "before a priced round" and "the split is the same as a sale's".
- `frontend/test/dissolution.display.test.ts` (+2, now 7): the dissolution note sentence before a round and the
  sale sentence after one; only notes (debt sentence + footer).

## Gates

Run in the scratch copy `~/.cache/vibe-r13/r25-fk-qa-dissolution` (Node 24.22) directly at `nice -n 19`: the
shared `heavy.sh founder` queue was blocked (load averages 182 to 215; it starts only under load 80), which the
round brief allows when noted.

- `npm run verify`: **pass** (exit 0): typecheck of code, backend and frontend clean; vitest **85 files, 1256
  passed, 1 skipped (1257)**; frontend build (app.html 621.48 kB) and backend build ok; web demo built
  (`infra/web-demo/dist`, 6 files, host.js 1,171,193 bytes). Log `/tmp/r25-fk-qa-verify.log`.
- `npm run demo:check` (from the scratch copy with the scratch-only `check.r25.mjs` that adds
  `--use-mock-keychain --password-store=basic` to Chrome's launch; headless Chrome under
  `lockf /tmp/headless-browser.lock`, `PLAYWRIGHT_CORE=~/.cache/vibe-r18/check/node_modules/playwright-core`):
  **pass**, **73 passed, 0 failed** (exit 0), including `the Event select splits the exit as a Dissolution Event
  (a wind-down) and back to a sale`. Log `/tmp/r25-fk-qa-demo.log`, screenshots `/tmp/r25-fk-qa-shots` (29).

## Notes

- No numeric divergence was found in the dissolution waterfall: the core matches the YC section 1(c)/(d) rules and
  the documented readings on every hand case, the 2,400-case reference sweep and the post-round fuzz. The fixes
  are model-facing and view wording plus regression tests.
- `compare_term_sheets`, the term-sheet `exitPayoutFn` and OCF export are sale-only and were not changed.
- The view's exit field is bounded to 1e12 while `cap_table_modeler` accepts up to 1e15 (pre-existing for
  `exitValue`, not specific to the dissolution); left unchanged.
