# Option grants and option exercise

Date: 2026-12-23. Status: **decided by Claude for the owner, pending owner review** (round 25, branch
`r25/option-exercise`).

## Context

`README.md`, `docs/ACCURACY.md` and the round-23 log listed option exercise as not modelled: the cap table had one
`optionsGranted` total with no holder, no strike price and no exercise. A founder with a grant list ("Alice has
1M options at $0.10 and exercised 400k") could not see the cash the exercise brings in, the new common shares,
who is diluted, what the options are worth at an exit (in or out of the money) or how the grant carries into the
next round. Option exercise was the remaining cleanly specified cap table gap after secondary sales (round 22),
pay-to-play (round 21) and the Dissolution Event (round 23).

## What an exercise is, and is not

Granted options have always been counted in the fully diluted total (`S = issued shares + granted options +
unissued pool`; YC's Company Capitalization counts them too). An exercise therefore moves `exercised` shares from
"Options granted" to a new common row for the holder:

- the company receives `exercised x strikePrice` cash;
- **issued** shares rise by `exercised`, so the other holders' share of the issued stock falls
  (`issuedBefore / (issuedBefore + exercised)`: 8M -> 8.4M is 100% -> 95.2%);
- **fully diluted** ownership does not change: the shares were already counted as granted options. Granting
  dilutes (the grant is in the fully diluted count); exercising only converts what was already there. This is
  said in the insight, the view's note, README and ACCURACY so nobody reads the unchanged fully diluted
  percentages as a bug.

## Decisions

1. **A list on the cap table**: `CapTableInput.optionGrants?: OptionGrant[]` (at most `MAX_OPTION_GRANTS` = 200),
   each grant:
   - `holder`: the option holder's name (the common row an exercise creates is named after them);
   - `shares`: options granted, whole and > 0 (a 0-share row is one being filled in: ignored);
   - `strikePrice`: exercise price per share, 0 or more;
   - `exercised`: shares exercised so far, 0 or more and at most `shares` (default 0);
   - `kind`: kind of the common row an exercise creates (`founder | investor | employee | advisor | other`,
     default `employee`).
   - *When grants are listed they are the granted options*: the granted total is their sum and `optionsGranted`
     is not added (a warning says so when a non-zero `optionsGranted` differs). The view hides the plain total
     input while grants exist and shows the sum; adding the first grant sets `optionsGranted` to 0. This avoids
     double counting when a model passes both, and leaves every file without `optionGrants` unchanged.
2. **When**: the exercise is modelled when the priced round closes, or today without a round (as secondary sales
   are). Because the fully diluted total does not change, the round price, SAFE and note conversions, pool
   top-up, pro rata, anti-dilution and pay-to-play are unchanged either way. Options granted *after* a round's
   close out of the post-round pool are not modelled separately (a grant is part of the pre-round fully diluted
   count, as `optionsGranted` always was).
3. **Outputs**:
   - `CapTableResult.optionGrants` (`OptionGrantOutcome`): id, holder, kind, shares, strikePrice, exercised,
     unexercised, cashPaid (`exercised x strike`), holderId (the common row, `exercise:<grant id>`; null when
     nothing is exercised), pctAfter (ownership of the exercised shares after the round), valueAtRoundPrice and
     gainAtRoundPrice (null without a round), inTheMoney (strike below the round price; null without a round).
   - `CapTableResult.optionsExercised`, `optionCash`, `optionsOutstanding`, `issuedSharesBefore`,
     `issuedSharesAfterExercise`.
   - Rows: the holder's new common row (`sharesBefore: 0`, `pctBefore: 0`, `sharesAfter: exercised`); the
     "Options granted" row shows `sharesBefore: granted` (the total entering), `sharesAfter: granted - exercised`
     (and stays at 0 after when all are exercised); `founderPctAfter` counts an exercised grant marked `founder`.
   - An insight per grant with an exercise: cash to the company, new common shares, issued shares before ->
     after and the other holders' share of the issued stock, that fully diluted ownership is unchanged, and
     in-the-money value/gain or out-of-the-money loss at the round price. A grant with no exercise gets an
     insight saying whether its unexercised options are in or out of the money at the round price.
   - A grant holder with the same name as a holder already on the table gets its own common row (never merged),
     with a warning (as a secondary buyer does).
4. **The exit waterfall** (`code/src/waterfall.ts`): an unexercised option grant is an exit class with a `strike`
   and is paid its **spread**: `shares x (common price - strike)` when the common price is above the strike (in
   the money), and nothing when it is at or below (out of the money), where it is also left out of the common
   split so the common holders are not diluted by an option no one would exercise. The strike on the in-the-money
   options is cash to the company on exercise (`ExitWaterfall.strikeCash`); **payouts plus `strikeCash` equal the
   exit value**. Exercised shares are common stock: paid the common price, having paid the strike.
   - *How the price is solved*: `left = p x (units + pure common + in-the-money option shares)`, the options
     taken in strike order, each only while the price after including it stays above its strike (an option that
     would not gain by exercising is out of the money). Out-of-the-money options are excluded from the split,
     the standard "only options in the money are exercised" treatment.
   - *Convention*: the exit value is what the buyer pays for the equity; the strike is withheld from the option
     holder's share and paid to the company. With no strike (the plain `optionsGranted` total, or a grant at
     strike 0) the treatment is exactly today's: paid as common, `strikeCash` 0.
   - `ExitTake` gains `'options'`; `ExitPayout` gains `strike` and `inTheMoney`; `ExitWaterfall` gains
     `strikeCash`.
   - *Alternative rejected*: adding the strike cash to the exit pot (`p = (left + strikeCash) / shares`, payouts
     summing to the exit). That pays the option holder more than the spread and moves money from common to the
     option holders. The chosen convention keeps the invariant that exercising changes no one's net payout while
     the options are in the money (tested in the seeded sweep).
5. **Later rounds** (`rounds.ts` `carryForward`): the exercised shares are an ordinary common holder row from the
   first round on (they show in the stages and are diluted by later rounds); the unexercised options carry their
   strike into the next round (`optionGrants` with `shares: unexercised`), so the exit after the last round pays
   their spread too.
6. **OCF export** (`code/src/ocf-export.ts`): one `OPTION` grant per holder at its strike for the unexercised
   shares (instead of one placeholder grant for the total, which stays for files without `optionGrants`), and the
   exercised shares as common stock issued at the strike price. The notes say what is assumed (one grant per
   holder, no vesting or expiry) and what is not carried (the exercise dates). OCF import is unchanged: an
   imported package's options come in as the plain total with no strike (listed as not imported in ACCURACY).
7. **Validation** (refused with a sentence; `Option grant <n> (<holder>): ...`): exercising more than granted,
   a negative or non-numeric strike, a negative exercise, a bad kind. The model schema also refuses `shares: 0`,
   a missing holder and `exercised > shares` at once; the view's lenient save holds a row while it is typed.
8. **Defaults**: `optionGrants` omitted (or empty) leaves every number, insight and test unchanged; the sample
   workspace has none and the demo numbers are unchanged.

## Storage, tools, view

- Store (`repairGrant`): holder trimmed, whole shares, strike clamped 0..1e12, exercised only when above 0, kind
  when valid; ids via `withRowIds(..., 'grants')` (prefix `grant-`); kept only when there are some, so older
  files repair to the same JSON and keep their revisions. A 0-share row is kept.
- Schemas: `optionGrants` on `capTableShapeFor` (model and view); strict rows need a holder, whole shares > 0, a
  strike >= 0, exercised <= shares; `cap_table_modeler` and `compare_term_sheets` take it; `optionGrants: []`
  removes the key; the tool description names option grants and exercise.
- Text: `exitLines` maps the `options` take and adds the strike note (out-of-the-money count, strike cash); the
  cap table summary carries the insights.
- View: an "Option grants" table (holder, options, strike, exercised, unexercised, cash to company, shares
  after, at round price), an editor (holder, options, strike, exercised, kind; add/remove), the plain
  `optionsGranted` input replaced by the sum while grants exist, the Options take and the strike note in the
  exit waterfall, and the later-rounds copy updated. `main.ts` saves the list as one field (`optionGrants`),
  adds/removes rows (`add-grant` / `del-grant`), and bounds `grant.shares`, `grant.strikePrice`,
  `grant.exercised`.

## Checks

`code/test/captable.option-exercise.test.ts`: 13 core tests (11 hand-computed: part exercise with issued vs fully
diluted ownership and the exit spread; zero exercise; all exercised; strike above the exit price; strike above
the round price; in the money at the round price with the round numbers unchanged; later rounds; next to
preferred stock and in a dissolution; grants replacing `optionsGranted` and a strike-0 grant; refusals; founder
kind; plus a seeded sweep of 60 cap tables x 5 exits checking payouts + strike cash = exit, the spread rule and
that an exercise changes no one's net payout when in the money; and the OCF export test); all 13 fail on the code
before this change. Plus schema/store tests (`backend/test/option-exercise.test.ts`), e2e through
`cap_table_modeler` and `fk_save_section` (`backend/test/server.e2e.test.ts`), view tests
(`frontend/test/option-exercise.display.test.ts`) and two demo checks.
