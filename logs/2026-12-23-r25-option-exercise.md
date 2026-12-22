# 2026-12-23, round 25: option grants and option exercise

Branch `r25/option-exercise` from main `195b32c`, rebased onto `9e07862` (the round-25 Dissolution Event QA merge;
two conflicts resolved by keeping both: the `cap_table_modeler` description's dissolution wording and the new
option-grants clause, and the e2e annotation assertions). Rules in `.lead/ROUND20.md`. Decision record:
`key_decisions/2026-12-23-option-grants-and-exercise.md`.

## What was asked

FounderKit's modelling gap: option exercise was listed as not modelled (`docs/ACCURACY.md`,
`logs/2026-12-23-r23-waterfall.md`): the cap table had no per-grant options or strike prices. Implement it end to
end: an option grant (holder, shares, strike price, vesting not needed) on the cap table and an exercise (shares
exercised, cash to the company at strike, new common shares, dilution of everyone, the cap table's post-exercise
ownership and exit waterfall, the effect on later rounds), with core, MCP tool schemas/store repair, e2e through
`cap_table_modeler`, the view editor/table, docs, a decision record and this log.

## Choice: option grants and exercise (no switch)

On reading the code, option exercise fits cleanly: granted options were already one fully diluted bucket
(`optionsGranted`) counted in `S` and paid as common in the exit, so per-grant options are a list replacing that
bucket and an exercise is a well-defined move from granted options to issued common plus cash to the company. No
reason was found to switch to another gap.

## Model (what an exercise is, and is not)

- `CapTableInput.optionGrants?: OptionGrant[]` (at most `MAX_OPTION_GRANTS` = 200): `holder`, `shares`,
  `strikePrice`, `exercised?` (default 0), `kind?` (default `employee`). When grants are listed they are the
  granted options: the total granted is their sum and `optionsGranted` is ignored (a warning when a non-zero
  `optionsGranted` differs). A 0-share row is ignored (a row being filled in the view).
- **Exercise**: `exercised` shares move from "Options granted" to a new common row for the holder (id
  `exercise:<grant id>`), the company receives `exercised x strikePrice` cash, issued shares rise by `exercised`
  (the other holders' share of the issued stock becomes `issuedBefore / (issuedBefore + exercised)`), and the
  fully diluted total and ownership are **unchanged**: the shares were already counted as granted options. The
  brief said "dilution of everyone": the dilution is in the **issued** shares (and the grant itself diluted in
  fully diluted terms when it was entered); the insight, view note, README and ACCURACY say so plainly, because
  unchanged fully diluted percentages would otherwise look like a bug.
- **Exit waterfall** (`code/src/waterfall.ts`): an unexercised grant is an exit class with a `strike`, paid its
  spread `shares x (common price - strike)` when in the money and nothing when out of the money (it is also left
  out of the common split). The strike on the in-the-money options is cash to the company (`strikeCash`); payouts
  plus `strikeCash` equal the exit value. The common price solves `left = p x (units + pure common + ITM option
  shares)`, options taken in strike order each only while the price after including it stays above its strike.
  `ExitTake` gains `'options'`; `ExitPayout` gains `strike` and `inTheMoney`. A strike-0 grant and the plain
  `optionsGranted` total are paid as common exactly as before (every existing waterfall test unchanged).
- **Results**: `optionGrants` (`OptionGrantOutcome`: exercised, unexercised, cashPaid, holderId, pctAfter,
  valueAtRoundPrice, gainAtRoundPrice, inTheMoney), `optionsExercised`, `optionCash`, `optionsOutstanding`,
  `issuedSharesBefore`, `issuedSharesAfterExercise`. Insights: per exercise the cash, new shares, issued shares
  before -> after and the other holders' share, that fully diluted ownership is unchanged, and the in-the-money
  value/gain or the out-of-the-money loss at the round price; per unexercised grant whether it is in or out of the
  money at the round price.
- **Later rounds** (`rounds.ts`): exercised shares are ordinary common holders from the first round on; the
  unexercised options carry their strikes into the next round, so the exit after the last round pays the spread.
- **OCF export**: one `OPTION` grant per holder at its strike for the unexercised shares and the exercised shares
  as common stock issued at the strike; notes on what is assumed (one grant per holder, no vesting/expiry) and not
  carried (exercise dates). Without `optionGrants` the old placeholder grant is unchanged.
- **Storage/tools/view**: `repairGrant` + `withRowIds(..., 'grants')`; `optionGrants` on `capTableShapeFor` (strict
  for the model: holder, whole shares > 0, strike >= 0, exercised <= shares; lenient for the view);
  `cap_table_modeler` and `compare_term_sheets` take it, `optionGrants: []` removes the key; the view has an
  "Option grants" table and editor, the Options take and strike note in the exit waterfall, the plain total input
  replaced by the sum while grants exist, and `add-grant` / `del-grant` / `patchGrant` in `main.ts`.

## Tests (written first; all new core tests fail on the old code)

- `code/test/captable.option-exercise.test.ts` (13: 11 hand-computed in the comments, a seeded sweep, the OCF export test; 13/13 fail on main's core):
  part exercise (Founders 8M, pool 1M, Alice 1M at $0.10, 400,000 exercised: $40,000 cash, issued 8M -> 8.4M, FD
  Founders 80% / Alice 4% / options 6% / pool 10%; $10M exit p = 10/9: Founders $8.89M, Alice common $444K, Alice
  options $607K, strike cash $60,000, payouts + strike cash = $10M); zero exercise; all exercised; strike above
  the exit price ($2.00 against $1.25: paid nothing, Founders take $10M; at $25M: spread $777,778 and $2M strike
  cash); strike above the round price (500,000 at $2.00, Seed $8M/$2M: price 8/9, loss $555,555.56; same round
  numbers without the exercise); in the money at the round price (price 7/9, gain $271,111.11, ownership
  62.2222% / 3.1111% / 4.6667% / 20%, unchanged without the exercise; exit at $20M p = 140/81, same Founders,
  Alice's net equal); later rounds (Seed then Series A $30M/$5M: price 7/3, total 15M, Founders 53.3333%, Alice
  2.6667%, options 4%; exit at $50M p = 350/96, strike cash $60,000); next to preferred stock (preference first,
  then the spread; $22M where it converts) and a dissolution; grants replacing `optionsGranted` and a strike-0
  grant; refusals (too many exercised, negative strike/exercise, bad kind, 0-share row ignored, same-name holder
  a separate row with a warning); a founder-kind grant; a seeded sweep (60 cap tables x 5 exits: payouts + strike
  cash = exit, spread rule, strike cash, no net change when in the money, dilution when out of the money);
  the OCF export (OPTION 600,000 at 0.1, common issuance 400,000 at 0.1, plan reserve 2M, authorized 10M, notes).
- `backend/test/option-exercise.test.ts` (5): schema accepts/refuses by field; store keeps `optionGrants` only when
  present, repairs and ids them, a repaired grant computes what the engine was given.
- `backend/test/server.e2e.test.ts` (3): `cap_table_modeler` models the grant and exercise, the insight text, the
  saved JSON, the exit line and strike note; refusals (schema error for exercised > shares and negative strike;
  the view's lenient save then the engine's words; a 0-share row ignored; `optionGrants: []` removes the key);
  `fk_save_section` saves a grant list with a row being filled in.
- `frontend/test/option-exercise.display.test.ts` (4): the Option grants table and total, the exercised common row
  and the Options granted row in ownership, the exit rows and strike note, summary agreement; out of the money;
  after a priced round (value/gain, round ownership, exit); editor rows, the sum replacing the plain total and the
  old footer without grants.
- `infra/web-demo/check.mjs`: two browser checks: a grant typed into the editor (Sam, 200,000 at $0.50, 100,000
  exercised) shows the table ($50K cash), Sam's common row and the Options take in the exit; removing it and
  restoring the plain total (600,000) returns the sample cap table.

## Gates

Load averages were 90-130 throughout, so the shared `heavy.sh founder` queue (starts only under load 80) was not
used: gates ran at `nice -n 19` directly in the cache copy `~/.cache/vibe-r13/r25-fk-option-exercise` (Node
24.22), as the task allows, noted here.

- `npm run verify` (on the rebased branch, main `9e07862`): **pass** (exit 0): typecheck of code, backend and
  frontend clean; vitest **88 files, 1281 passed, 1 skipped (1282)** (main `9e07862` has 85 files; this branch adds
  3 files and 25 tests: 13 core, 5 backend schema/store, 3 e2e, 4 view); frontend build (app.html 635.77 kB) and
  backend build ok; web demo built (infra/web-demo/dist, 6 files). Log `/tmp/r25-option-verify2.log`.
- `npm run demo:check` (from the scratch copy with the scratch-only `check.r25.mjs`, which adds
  `--use-mock-keychain --password-store=basic` to Chrome's launch; `lockf /tmp/headless-browser.lock`,
  `PLAYWRIGHT_CORE=~/.cache/vibe-r18/check/node_modules/playwright-core`): **pass**, **75 passed, 0 failed**
  (exit 0), including the two new checks (main has 73 checks). Log `/tmp/r25-option-demo2.log`, screenshots
  `/tmp/r25-option-shots`.
- The demo numbers are unchanged: the sample workspace has no `optionGrants`, and defaults leave every existing
  number alone.

## Left out

- Vesting, expiry, early exercise (83(b)), ISO/NSO tax and withholding: not modelled.
- The company's cash from exercises is reported (`optionCash`, `cashPaid`), not carried into runway, the exit
  value or a later round's pre-money.
- A mix of grants with strikes and a plain `optionsGranted` total; options granted after a round's close out of
  the post-round pool (or between later rounds); options granted out of a term sheet's pool top-up; OCF import of
  exercise prices (still imported as the plain total). Listed under Limits in `docs/ACCURACY.md`.
