/**
 * Input schemas shared by the model-facing tools and the view-only save tool.
 * Descriptions are part of the tool contract the model sees: keep them stable.
 *
 * Model-facing schemas are strict: an unknown field (say `valuationCap` instead of `cap`)
 * is an error that names the valid fields, instead of being dropped silently and saving an
 * uncapped SAFE. The view's save tool stays lenient, because the view is our own code and
 * a field added there must not break saving.
 */
import { z } from 'zod';
import type { StandardSchemaWithJSON } from '@modelcontextprotocol/server';
import { COFOUNDER_FACTORS, DATE_MAX, DATE_MIN, DEFAULT_GRANT_CLIFF_MONTHS, DEFAULT_GRANT_TOTAL_MONTHS, MAX_COFOUNDERS, MAX_COFOUNDER_SCORE, MAX_EXIT_PRICES, MAX_FACTOR_WEIGHT, MAX_GRANT_SHARES, MAX_GRANT_STRIKE, MAX_GRANT_VESTING_MONTHS, MAX_OPTION_GRANTS, MAX_PLAN_GRANTS, MAX_ROUND_FORECAST_ROUNDS, MAX_ROUND_SCENARIO_POOL_PCT, MAX_ROUND_SCENARIOS, MAX_SAFE_SCENARIO_PREMONEYS, MAX_SECONDARIES, MAX_VESTING_MONTHS, MIN_COFOUNDERS, STAGES, dayNumber, plausibleDate, type FounderFactor } from '@founderkit/core';

type Shape = Record<string, z.ZodType>;

/**
 * A strict object whose unknown-key error lists the fields the model may use. A tool with no fields at all
 * (export_workspace) says so instead of "Valid fields: .".
 */
function strictWithHint<S extends Shape>(shape: S) {
  const valid = Object.keys(shape).join(', ');
  return z.strictObject(shape, {
    error: (iss) =>
      iss.code === 'unrecognized_keys'
        ? `Unknown field${iss.keys.length === 1 ? '' : 's'} ${iss.keys.join(', ')}. ${valid ? `Valid fields: ${valid}.` : 'This tool takes no fields.'}`
        : undefined,
  });
}

/** Top-level input schema for a tool the model calls. */
export const modelInput = <S extends Shape>(shape: S) => strictWithHint(shape);

/** Nested objects are strict for the model and lenient for the view. */
const obj = <S extends Shape>(shape: S, strict: boolean) => (strict ? strictWithHint(shape) : z.object(shape));

const money = z.number().min(-1e12).max(1e12);
const posMoney = z.number().min(0).max(1e12);
const growth = z.number().min(-100).max(500);
const monthNo = z.number().int().min(1).max(120);
const label = z.string().max(80);
/**
 * A share count: a whole number from 0 (a listed holder with nothing issued yet) to 10^13.
 * Fractions were accepted, and a cap table of 0.001 shares priced its round at "over USD 10¹⁸"
 * a share (optimize call 9).
 */
const shareCount = z.number().int('Use a whole number of shares (0 or more).').min(0).max(1e13);

const rowId = z.string().max(60).optional().describe('Row id; keep it when you resend a row. Omit for a new row.');
/**
 * A calendar date, YYYY-MM-DD, that exists (2026-02-30 is refused, not rolled over), from 1970 to 2100: a typo'd
 * year gave a note centuries of interest (QA 2026-12-19, B2).
 */
const isoDate = z
  .string()
  .max(10)
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD')
  .refine((v) => dayNumber(v) !== null, 'Not a calendar date')
  .refine((v) => dayNumber(v) === null || plausibleDate(v), `Use a date from ${DATE_MIN} to ${DATE_MAX} (check the year)`);
/**
 * Money that must be more than 0 for the model: a SAFE or note of 0 was accepted, saved and left out of the result
 * without a word (QA 2026-12-19, B5). The view keeps 0 for a row it just added and is still being filled in.
 */
const amountFor = (strict: boolean, what: string) =>
  strict ? z.number().gt(0, `${what} must be more than 0; to remove the row, leave it out of the list`).max(1e12) : posMoney;
const proRataPct = z
  .number()
  .min(0)
  .max(100)
  .optional();

/** Row shapes of the five editable lists (`strict` for the model, lenient for the view). */
const hireRow = (strict: boolean) => obj({ id: rowId, month: monthNo, title: label.optional(), monthlyCost: posMoney }, strict);
const cashEventRow = (strict: boolean) => obj({ id: rowId, month: monthNo, amount: posMoney, label: label.optional() }, strict);
/** Liquidation terms of a preferred series; every field defaults to the standard 1x non-participating. */
const termsShape = {
  multiple: z.number().min(0).max(10).optional().describe('Liquidation preference as a multiple of the money invested. Default 1.'),
  participating: z.boolean().optional().describe('Default false (non-participating: takes the greater of its preference or its as-converted share).'),
  participationCap: z
    .number()
    .min(0)
    .max(20)
    .optional()
    .describe('Participating only: most it takes in total, preference included, as a multiple of the money invested. Omit for no cap.'),
  seniority: z
    .number()
    .int()
    .min(0)
    .max(20)
    .optional()
    .describe('Higher is paid first; equal numbers share pro rata (pari passu). Default 0.'),
};
const termsObj = (strict: boolean) => obj(termsShape, strict);
const holderRow = (strict: boolean) =>
  obj(
    {
      id: rowId,
      name: z.string().min(1).max(80),
      kind: z.enum(['founder', 'investor', 'employee', 'advisor', 'other']).optional(),
      shares: shareCount,
      preferred: obj({ invested: posMoney, series: label.optional(), ...termsShape }, strict)
        .optional()
        .describe('Only for preferred stock from an earlier priced round: the money paid for these shares and its liquidation terms. Omit for common stock.'),
      proRataPct: proRataPct.describe(
        "Pro rata right: percent of its pro rata share of each priced round this holder buys (100 = all of it; omit for none). Its share is its shares over the cap table before the round (pool and converting SAFEs and notes included); it buys at the round price, out of the round's investment.",
      ),
    },
    strict,
  );
const safeRow = (strict: boolean) =>
  obj(
    {
      id: rowId,
      investor: z.string().min(1).max(80),
      amount: amountFor(strict, 'A SAFE amount'),
      kind: z.enum(['post-money', 'pre-money']).optional().describe('Default post-money (YC standard).'),
      cap: posMoney.optional().describe('Valuation cap. Omit for an uncapped SAFE.'),
      discountPct: z.number().min(0).max(90).optional().describe('Discount to the round price in percent (20 means 20%).'),
      proRataPct: proRataPct.describe(
        "Pro rata right in the round the SAFE converts in: percent of its pro rata share (conversion shares over the Company Capitalization) that the holder buys (100 = all), out of the round's investment. The right ends with that round. YC's Pro Rata Side Letter is for post-money SAFEs; FounderKit applies the same rule to pre-money SAFEs.",
      ),
    },
    strict,
  );
const noteRow = (strict: boolean) =>
  obj(
    {
      id: rowId,
      investor: z.string().min(1).max(80),
      principal: amountFor(strict, 'A note principal').describe('Money lent.'),
      interestRatePct: z.number().min(0).max(100).optional().describe('Interest per year in percent (8 means 8%), Actual/365, accrued to the round\'s closeDate.'),
      compounding: z.enum(['simple', 'annual']).optional().describe('How interest accrues: simple (default) = principal x rate x days / 365; annual = compounded once per full 365 days: principal x (1 + rate)^years x (1 + rate x days left / 365).'),
      issueDate: isoDate.optional().describe('YYYY-MM-DD the note was issued; interest accrues from it.'),
      maturityDate: isoDate.optional().describe('YYYY-MM-DD the note is due. A round closing later is flagged; the note is still shown converting.'),
      cap: posMoney.optional().describe('Pre-money valuation cap (cap / cap table before the round plus its pool increase). Omit for an uncapped note.'),
      discountPct: z.number().min(0).max(90).optional().describe('Discount to the round price in percent.'),
      proRataPct: proRataPct.describe('Pro rata right in the round the note converts in, by the same rule as a SAFE (FounderKit\'s choice; YC\'s side letter is for SAFEs).'),
      antiDilution: z
        .enum(['none', 'broad-based', 'narrow-based', 'full-ratchet'])
        .optional()
        .describe(
          "Default 'none'. Anti-dilution if a later priced round (laterRounds) prices below the note's conversion price: 'broad-based' or 'narrow-based' weighted average (CP' = CP x (A + B) / (A + C): A is the fully diluted pre-round capitalization including the option pool and all outstanding convertibles, or for narrow-based only the issued shares; B = round investment / CP; C = round investment / round price), or 'full-ratchet' (CP' = the round price). The extra shares dilute existing holders, not the new investor.",
        ),
      mfn: z
        .boolean()
        .optional()
        .describe(
          'Most-favoured-nation clause. Default false. true = the note converts at the lowest price of any later note in the list (issued after it by issueDate; without dates, listed after it): the lowest cap and the highest discount among them. Changes nothing if no later note has better terms.',
        ),
    },
    strict,
  ).refine(
    (n) => {
      const issued = dayNumber(n.issueDate);
      const due = dayNumber(n.maturityDate);
      return issued === null || due === null || due >= issued;
    },
    { message: 'The maturity date is before the issue date; check the dates', path: ['maturityDate'] },
  );

const runwayShapeFor = (strict: boolean) => ({
  cash: money.optional().describe('Cash in the bank today.'),
  monthlyRevenue: posMoney.optional().describe('Revenue this month.'),
  revenueGrowthPct: growth.optional().describe('Month-over-month revenue growth in percent (8 means 8%).'),
  grossMarginPct: z.number().min(0).max(100).optional().describe('Gross margin in percent.'),
  monthlyPayroll: posMoney.optional().describe('Fully loaded monthly payroll today.'),
  monthlyOpex: posMoney.optional().describe('Monthly non-payroll operating expenses.'),
  opexGrowthPct: growth.optional().describe('Month-over-month growth of non-payroll opex in percent.'),
  hires: z
    .array(hireRow(strict))
    .max(200)
    .optional()
    .describe('Planned hires. month is 1-based, where 1 is the current month. monthlyCost is fully loaded.'),
  raises: z.array(cashEventRow(strict)).max(50).optional().describe('Planned fundraises (cash in).'),
  oneOffs: z.array(cashEventRow(strict)).max(100).optional().describe('One-off expenses (cash out).'),
  horizonMonths: z.number().int().min(1).max(120).optional().describe('Months to project. Default 36.'),
});

const payToPlayObj = (strict: boolean) =>
  obj(
    {
      participating: z
        .array(z.string().min(1).max(60))
        .max(1000)
        .optional()
        .describe('Holder ids that participate: they keep their preferred and buy their full pro rata share of the round. Every other existing preferred holder in scope does not participate.'),
      appliesTo: z.array(label).max(100).optional().describe('Series names the provision applies to (case-insensitive); omit for every existing preferred holder.'),
      convertTo: z
        .union([
          z.literal('common'),
          obj({ name: label.optional().describe('Lesser series name. Default "Shadow preferred".'), ...termsShape }, strict),
        ])
        .optional()
        .describe("What a non-participating holder's preferred becomes: 'common' (default) or a lesser series with the given terms (e.g. { multiple: 0.5 }, or { multiple: 0, name: 'Shadow' } for no preference). Its preference is multiple x the holder's original money invested."),
    },
    strict,
  );
const payToPlayField = (strict: boolean) =>
  payToPlayObj(strict)
    .optional()
    .describe(
      "Pay-to-play provision in this round (a down-round term): an existing preferred holder that does not participate (is not in `participating`) and whose series is priced down (the round price is below its invested / shares) converts to common (or the lesser series in convertTo), keeping its shares but losing its liquidation preference. Participating holders keep their preferred and buy their full pro rata share of the round. Changes nothing on an up round.",
    );
/**
 * A secondary sale: an existing holder sells shares to a buyer at a price per share (pricePerShare, or
 * atRoundPrice: true for the round's price). Strict for the model (a whole number of shares above 0, one
 * price); lenient for the view, which holds a row while it is being filled in.
 */
const secondaryRow = (strict: boolean) => {
  const row = obj(
    {
      id: rowId,
      seller: strict
        ? z.string().min(1, 'A seller (holder id or name) is needed.').max(80)
        : z.string().max(80),
      shares: strict
        ? z.number().int('Use a whole number of shares.').gt(0, 'shares must be more than 0; to remove a sale, leave it out of the list').max(1e13)
        : shareCount,
      pricePerShare: strict
        ? z.number().gt(0, 'pricePerShare must be more than 0; give atRoundPrice: true to use the round price').max(1e12).optional()
        : posMoney.optional(),
      atRoundPrice: z.boolean().optional().describe("true = price the sale at the modelled round's price per share. Give this or pricePerShare, not both."),
      buyer: obj(
        {
          name: label.optional().describe('Buyer name. Default "Secondary buyer".'),
          kind: z.enum(['founder', 'investor', 'employee', 'advisor', 'other']).optional().describe('Buyer holder kind. Default investor.'),
        },
        strict,
      ).optional(),
    },
    strict,
  );
  if (!strict) return row;
  return row
    .refine((s) => s.atRoundPrice === true || s.pricePerShare !== undefined, {
      message: 'Give pricePerShare (more than 0) or atRoundPrice: true.',
      path: ['pricePerShare'],
    })
    .refine((s) => !(s.atRoundPrice === true && s.pricePerShare !== undefined), {
      message: 'Give pricePerShare or atRoundPrice, not both.',
      path: ['pricePerShare'],
    });
};
/**
 * An option grant: options to buy common stock at a strike price, and shares exercised so far. Strict for the model
 * (a holder, whole shares above 0, a strike of 0 or more, exercised at most shares); lenient for the view, which
 * holds a row while it is being filled in (0 shares is ignored by the engine).
 */
const grantRow = (strict: boolean) => {
  const row = obj(
    {
      id: rowId,
      holder: strict ? z.string().min(1, 'An option holder is needed.').max(80) : label,
      shares: strict
        ? z.number().int('Use a whole number of shares.').gt(0, 'shares must be more than 0; to remove a grant, leave it out of the list').max(1e13)
        : shareCount,
      strikePrice: strict ? z.number().min(0, 'strikePrice must be 0 or more.').max(1e12) : posMoney,
      exercised: strict ? z.number().int('Use a whole number of shares.').min(0, 'exercised must be 0 or more.').max(1e13).optional() : shareCount.optional(),
      kind: z.enum(['founder', 'investor', 'employee', 'advisor', 'other']).optional().describe("Kind of the common row an exercise creates. Default 'employee'."),
      afterRound: z.boolean().optional().describe('true = granted AFTER the priced round closes, out of the post-round pool: not in the round pre-money, the round price and pool top-up are unchanged and the unissued pool falls by the grant. Default false (granted before the round).'),
      grantDate: (strict ? isoDate : z.string().max(10))
        .optional()
        .describe('YYYY-MM-DD the options were granted (the vesting start). Needed when totalMonths is set.'),
      totalMonths: (strict ? z.number().int('Use a whole number of months.').min(0, 'totalMonths must be 0 or more.').max(600) : shareCount)
        .optional()
        .describe('Vesting period in months (monthly vesting: 1/totalMonths of the grant vests each month, rounded down to whole shares); omit or 0 = no vesting (all vested). Vesting is measured at the priced round\'s closeDate, else the exit date, else today.'),
      cliffMonths: (strict ? z.number().int('Use a whole number of months.').min(0, 'cliffMonths must be 0 or more.').max(600) : shareCount)
        .optional()
        .describe('Cliff in months (0 to totalMonths, default 0): nothing vests before it; the first cliffMonths all vest on the cliff date.'),
    },
    strict,
  );
  if (!strict) return row;
  return row
    .refine((g) => (g.exercised ?? 0) <= g.shares, { message: 'exercised cannot be more than shares', path: ['exercised'] })
    .refine((g) => (g.totalMonths ?? 0) === 0 || g.grantDate !== undefined, { message: 'grantDate is needed when totalMonths is set (the vesting start).', path: ['grantDate'] })
    .refine((g) => (g.cliffMonths ?? 0) === 0 || (g.totalMonths ?? 0) > 0, { message: 'cliffMonths needs totalMonths (the vesting period).', path: ['cliffMonths'] })
    .refine((g) => g.cliffMonths === undefined || (g.totalMonths ?? 0) === 0 || g.cliffMonths <= g.totalMonths!, { message: 'cliffMonths cannot be more than totalMonths.', path: ['cliffMonths'] });
};

/** Pool top-up before a priced round: new unallocated option shares, `{ shares }` or `{ percentOfPost }`, not both. */
const poolTopUpField = (strict: boolean) => {
  const base = obj(
    {
      shares: shareCount
        .optional()
        .describe(
          'New unallocated option shares created immediately before the round closes (0 or more). Issued pre-money, so existing holders (founders and earlier investors) bear the dilution; the new investors\' ownership and the price per share are unchanged.',
        ),
      percentOfPost: z
        .number()
        .min(0, 'percentOfPost must be 0 or more.')
        .max(50, 'percentOfPost cannot be more than 50.')
        .optional()
        .describe('Size the new pool so the unissued option pool after the round is this percent (0 to 50) of the post-money fully diluted cap table.'),
    },
    strict,
  );
  if (!strict) return base;
  return base.superRefine((p, ctx) => {
    const hasShares = p.shares !== undefined;
    const hasPct = p.percentOfPost !== undefined;
    if (hasShares && hasPct) ctx.addIssue({ code: 'custom', message: 'Give poolTopUp shares or percentOfPost, not both.', path: ['percentOfPost'] });
    else if (!hasShares && !hasPct) ctx.addIssue({ code: 'custom', message: 'poolTopUp needs shares or percentOfPost.', path: ['shares'] });
  });
};

const poolTopUpFieldDesc =
  'Option pool top-up before the round closes: give either shares (new unallocated option shares created immediately before the round closes) or percentOfPost (size the new pool so the unissued pool is that percent, 0 to 50, of the post-money fully diluted cap table). The new shares are issued pre-money, so existing holders (founders and earlier investors) bear the dilution; the new investors\' ownership and the price per share are unchanged. The pool appears as the unissued option pool row and counts fully diluted. Omit for no top-up.';

const notBothPoolFields = <T extends { targetPoolPct?: number; poolTopUp?: unknown }>(r: T): boolean =>
  !(r.poolTopUp !== undefined && r.targetPoolPct !== undefined && r.targetPoolPct > 0);

const roundObj = (strict: boolean, what: string) => {
  const base = obj(
    {
      name: label.optional(),
      investor: label.optional(),
      preMoney: posMoney,
      investment: posMoney,
      targetPoolPct: z.number().min(0).max(50).optional().describe('Unissued pool as a percent of the post-round cap table.'),
      poolTopUp: poolTopUpField(strict).optional().describe(poolTopUpFieldDesc),
      liquidation: termsObj(strict).optional().describe(what),
      payToPlay: payToPlayField(strict),
      proRataPct: proRataPct.describe("Pro rata right of this round's investors in the rounds after it (percent of their pro rata share)."),
    },
    strict,
  );
  return strict
    ? base.superRefine((r, ctx) => {
        if (!notBothPoolFields(r)) ctx.addIssue({ code: 'custom', message: 'Give either poolTopUp or targetPoolPct, not both.', path: ['poolTopUp'] });
      })
    : base;
};

const capTableShapeFor = (strict: boolean) => ({
  holders: z.array(holderRow(strict)).max(1000).optional().describe('Current shareholders with issued shares.'),
  optionsGranted: shareCount.optional().describe('Options already granted, in shares.'),
  optionPoolAvailable: shareCount.optional().describe('Unissued option pool, in shares.'),
  safes: z.array(safeRow(strict)).max(100).optional().describe('Outstanding SAFEs.'),
  notes: z
    .array(noteRow(strict))
    .max(100)
    .optional()
    .describe('Outstanding convertible notes. They convert in the priced round on principal plus interest to its closeDate (simple by default, or compounded once per full 365 days with compounding: "annual"), at the lowest of the pre-money cap price, the discount price and the round price. A note may have an MFN clause (the lowest price of any later note in the list) and anti-dilution (if a later priced round prices below its conversion price: broad-based or narrow-based weighted average, or full ratchet). Pass [] to remove them.'),
  secondaries: z
    .array(secondaryRow(strict))
    .max(MAX_SECONDARIES)
    .optional()
    .describe(
      'Secondary sales: existing holders sell shares to a buyer at a price per share (pricePerShare, or atRoundPrice: true for the round\'s price). A sale is modelled when the priced round closes (or today without a round): the money goes to the seller and none to the company; total shares, the round price, SAFE and note conversions and pro rata do not change; the buyer is a new row holding the seller\'s class (common, or the same preferred series with the money invested moved in proportion). Pro rata rights stay with the seller. Pass [] to remove them.',
    ),
  optionGrants: z
    .array(grantRow(strict))
    .max(MAX_OPTION_GRANTS)
    .optional()
    .describe(
      'Option grants with a strike price: holder, shares, strikePrice and exercised (shares exercised so far; default 0), optionally with vesting: grantDate, totalMonths (monthly vesting, 1/totalMonths a month) and cliffMonths (nothing vests before the cliff; the first cliffMonths all vest on the cliff date). When listed these are the granted options (optionsGranted is ignored). Exercising moves shares from Options granted to a new common row for the holder and pays exercised x strikePrice cash to the company: issued shares rise (the other holders\' share of the issued stock falls), fully diluted ownership does not change (granted options were already counted), and the holder is paid as common in the exit. Exercising more than the vested shares is refused (vesting is measured at the priced round\'s closeDate, else the exit date, else today); the unvested part is not exercisable and is not paid at an exit. Vested unexercised options are paid their spread (common price less strike) when in the money and nothing when out of the money; the strike is cash to the company on exercise. Pass [] to remove them.',
    ),
  round: obj(
    {
      name: label.optional(),
      investor: label.optional(),
      preMoney: posMoney,
      investment: posMoney,
      targetPoolPct: z.number().min(0).max(50).optional().describe('Unissued pool as a percent of the post-round cap table.'),
      poolTopUp: poolTopUpField(strict).optional().describe(poolTopUpFieldDesc),
      liquidation: termsObj(strict)
        .optional()
        .describe("Liquidation terms of the round's preferred; omitted means the standard 1x non-participating, so resend them with the round. SAFEs converting in the round get the same terms."),
      payToPlay: payToPlayField(strict),
      closeDate: isoDate.optional().describe('YYYY-MM-DD the round closes: convertible notes accrue interest to this date.'),
      proRataPct: proRataPct.describe("Pro rata right of this round's investors in the later rounds (percent of their pro rata share)."),
    },
    strict,
  )
    .superRefine((r, ctx) => {
      if (strict && !notBothPoolFields(r)) ctx.addIssue({ code: 'custom', message: 'Give either poolTopUp or targetPoolPct, not both.', path: ['poolTopUp'] });
    })
    .nullable()
    .optional()
    .describe('A priced round to model. Pass null to remove it.'),
  laterRounds: z
    .array(roundObj(strict, "Liquidation terms of this round's preferred; omitted means the standard 1x non-participating."))
    .max(4)
    .optional()
    .describe(
      'Priced rounds after `round`, in order (e.g. a Series A after the seed), to answer "how much will we own after the next rounds". Each starts from the cap table the round before it leaves: SAFEs and earlier investors keep their shares and preferences, the pool is topped up again. Needs `round`. Pass [] to remove them.',
    ),
});

/**
 * One term sheet for the next priced round (compare_term_sheets). The model may give the post-money instead of the
 * pre-money (the tool converts: pre = post - investment); the view and the file keep the pre-money.
 */
const offerRow = (strict: boolean) =>
  strict
    ? strictWithHint({
        name: z.string().min(1).max(80).describe('Lead investor or a short label for this term sheet.'),
        preMoney: z.number().gt(0).max(1e12).optional().describe('Pre-money valuation as the term sheet states it (it usually includes the new option pool).'),
        postMoney: z.number().gt(0).max(1e12).optional().describe('Post-money valuation, if the term sheet quotes that instead of the pre-money. Give one of the two.'),
        investment: z.number().gt(0, 'investment must be more than 0').max(1e12).describe('Money this offer puts in.'),
        targetPoolPct: z.number().min(0).max(50).optional().describe('Unissued option pool after the round, in percent of the post-round fully diluted cap table (e.g. 10). Default 0.'),
        liquidation: termsObj(true).optional().describe('Liquidation terms; omitted means 1x non-participating, pari passu.'),
        payToPlay: payToPlayField(true).describe("Pay-to-play provision in this offer's round (a down-round term); omitted means none. Non-participants priced down convert to common (or convertTo), participants keep their preferred and buy their pro rata share."),
      }).superRefine((o, ctx) => {
        if (o.preMoney === undefined && o.postMoney === undefined) ctx.addIssue({ code: 'custom', message: 'Give preMoney or postMoney.', path: ['preMoney'] });
        if (o.preMoney !== undefined && o.postMoney !== undefined && Math.abs(o.preMoney + o.investment - o.postMoney) > 1e-6 * o.postMoney) {
          ctx.addIssue({ code: 'custom', message: `preMoney + investment (${o.preMoney + o.investment}) is not postMoney (${o.postMoney}); give one of the two.`, path: ['postMoney'] });
        }
        if (o.preMoney === undefined && o.postMoney !== undefined && o.postMoney <= o.investment) {
          ctx.addIssue({ code: 'custom', message: 'postMoney must be more than investment.', path: ['postMoney'] });
        }
      })
    : z.object({ name: label, preMoney: posMoney, investment: posMoney, targetPoolPct: z.number().min(0).max(50).optional(), liquidation: termsObj(false).optional(), payToPlay: payToPlayField(false) });

/** Term sheets being compared: 2 to 4 for the model; the view may hold fewer while they are being entered. */
export const offersField = (strict: boolean) =>
  strict
    ? z
        .array(offerRow(true))
        .min(2, 'Compare at least two term sheets.')
        .max(4)
        .describe('Two to four term sheets for the next priced round, in the order to show them. Replaces the saved list.')
    : z.array(offerRow(false)).max(4);

/** Sale prices for exit_scenarios and investor_returns: 1 to MAX_EXIT_PRICES positive finite numbers. */
export const exitPricesField = z
  .array(z.number().gt(0, 'An exit price must be more than 0').max(1e15, 'An exit price must be at most 1e15'))
  .min(1, 'Pass at least one exit price.')
  .max(MAX_EXIT_PRICES, `At most ${MAX_EXIT_PRICES} exit prices can be compared at once.`)
  .describe('Sale prices to split through the liquidation waterfall, 1 to 20 positive numbers (e.g. [5e6, 10e6, 20e6]).');

/** Optional exit date for exit_scenarios and investor_returns. */
export const scenarioExitDateField = z
  .string()
  .max(10)
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD')
  .refine((v) => dayNumber(v) !== null, 'Not a calendar date')
  .refine((v) => plausibleDate(v), `Use a date from ${DATE_MIN} to ${DATE_MAX} (check the year)`)
  .optional()
  .describe('YYYY-MM-DD the exit closes: before a priced round a convertible note is repaid its principal plus interest accrued to this date, and option vesting is measured at this date (when the round has no closeDate). Not saved.');

/** investor_returns input: exitPrices (1 to 20) and an optional exitDate. */
export const investorReturnsSchema = modelInput({
  exitPrices: exitPricesField,
  exitDate: scenarioExitDateField,
});

/** New money for round_scenarios: more than 0. */
export const roundRaiseField = z
  .number()
  .gt(0, 'raise must be more than 0')
  .max(1e15, 'raise must be at most 1e15')
  .describe('New money the round raises (more than 0, e.g. 6000000).');

/** Pre-money valuations for round_scenarios: 1 to MAX_ROUND_SCENARIOS positive finite numbers. */
export const preMoneysField = z
  .array(z.number().gt(0, 'A pre-money valuation must be more than 0').max(1e15, 'A pre-money valuation must be at most 1e15'))
  .min(1, 'Pass at least one pre-money valuation.')
  .max(MAX_ROUND_SCENARIOS, `At most ${MAX_ROUND_SCENARIOS} pre-money valuations can be compared at once.`)
  .describe('Pre-money valuations to compare, 1 to 20 positive numbers (e.g. [24000000, 36000000, 48000000]).');

/** Option pool target for round_scenarios: 0 to MAX_ROUND_SCENARIO_POOL_PCT percent of post-money fully diluted. */
export const roundPoolPctField = z
  .number()
  .min(0, 'poolPct must be 0 or more')
  .max(MAX_ROUND_SCENARIO_POOL_PCT, `poolPct cannot be more than ${MAX_ROUND_SCENARIO_POOL_PCT}`)
  .optional()
  .describe(`Unissued option pool after the round, in percent of post-money fully diluted (0 to ${MAX_ROUND_SCENARIO_POOL_PCT}, e.g. 10). The new pool shares are issued pre-money, so existing holders bear the dilution and the new investor's ownership is unchanged. Omit for no pool top-up.`);

/** Name of the new money in round_scenarios. */
export const roundInvestorField = z
  .string()
  .min(1, 'investor must not be empty')
  .max(80, 'investor must be at most 80 characters')
  .refine((v) => v.trim() !== '', 'investor must not be blank')
  .optional()
  .describe('Name of the new money in the ownership table (e.g. "Acme Ventures"). Default "New investor".');

/** One future priced round for round_forecast: preMoney, raise, optional poolPct and investor. */
export const roundForecastRoundField = strictWithHint({
  preMoney: z
    .number()
    .gt(0, 'preMoney must be more than 0')
    .max(1e15, 'preMoney must be at most 1e15')
    .describe('Pre-money valuation of this round (more than 0, e.g. 24000000).'),
  raise: z
    .number()
    .gt(0, 'raise must be more than 0')
    .max(1e15, 'raise must be at most 1e15')
    .describe('New money this round raises (more than 0, e.g. 6000000).'),
  poolPct: roundPoolPctField,
  investor: z
    .string()
    .min(1, 'investor must not be empty')
    .max(80, 'investor must be at most 80 characters')
    .refine((v) => v.trim() !== '', 'investor must not be blank')
    .optional()
    .describe('Name of this round\'s new money in the ownership table (e.g. "Acme Ventures"). Default "New investor" for a single round, "Round N investor" for several.'),
});

/** Future priced rounds for round_forecast: 1 to MAX_ROUND_FORECAST_ROUNDS in order. */
export const roundForecastRoundsField = z
  .array(roundForecastRoundField)
  .min(1, 'Pass at least one future priced round.')
  .max(MAX_ROUND_FORECAST_ROUNDS, `At most ${MAX_ROUND_FORECAST_ROUNDS} future rounds can be forecast at once.`)
  .describe('Future priced rounds in order, 1 to 5: each { preMoney, raise, poolPct?, investor? }. raise is new money; poolPct (0 to 30) is the unissued option pool after that round as a percent of post-money fully diluted. Each round is priced on the fully diluted shares the round before it leaves.');

/** Option grant filter for vesting_schedule: a holder name or id, or a grant id; omitted = every grant. */
export const vestingGrantField = z
  .string()
  .min(1, 'grant must not be empty')
  .max(80, 'grant must be at most 80 characters')
  .refine((v) => v.trim() !== '', 'grant must not be blank')
  .optional()
  .describe('Show only this holder\'s (or this grant\'s) schedule: a holder name or id, or a grant id from the cap table (e.g. "Alice" or "grant-1a2b3c4d"). Omit for every grant.');

/** As-of date for vesting_schedule: a calendar date, default today. */
export const vestingAsOfField = isoDate
  .optional()
  .describe('YYYY-MM-DD the schedule is measured at: vested and unvested shares are counted to this date. Default today.');

export const runwayShape = runwayShapeFor(true);
export const capTableShape = capTableShapeFor(true);

/** Sale price for the exit waterfall (cap_table_modeler's exitValue; cap_table_diff accepts it too). Not saved. */
export const exitValueField = z
  .number()
  .min(0)
  .max(1e15)
  .optional()
  .describe('A sale price to split through the liquidation waterfall (who gets what). Not saved.');

/** Dissolution Event switch for the exit waterfall (cap_table_modeler's dissolution; cap_table_diff accepts it too). */
export const dissolutionField = z
  .boolean()
  .optional()
  .describe('With exitValue: true = split it as a Dissolution Event (the company shuts down and distributes what is left) instead of a sale: each SAFE before a priced round gets its Purchase Amount back and never converts (YC post-money safe, Dissolution Event). Default false (a sale). Not saved.');

/** Exit date for notes' accrued interest and option vesting (cap_table_modeler's exitDate; cap_table_diff accepts it too). */
export const exitDateField = z
  .string()
  .max(10)
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD')
  .refine((v) => dayNumber(v) !== null, 'Not a calendar date')
  .refine((v) => plausibleDate(v), `Use a date from ${DATE_MIN} to ${DATE_MAX} (check the year)`)
  .optional()
  .describe('YYYY-MM-DD the exit closes (with exitValue, or alone to show the accrued debt in the cap table). Before a priced round a convertible note is debt repaid its principal plus interest accrued to this date (simple, or annual compounding as on the note), ahead of every SAFE and share, in a sale and in a dissolution; without it only the principal is repaid. Ignored after a priced round (the notes have converted). Not saved.');

/**
 * cap_table_diff input: a cap_table_modeler what-if request (the cap table fields plus exitValue, dissolution and
 * exitDate; no save). Omitted fields keep the saved values; lists replace saved lists; round replaces the saved
 * round (null removes it).
 */
export const capTableDiffSchema = modelInput({
  ...capTableShape,
  exitValue: exitValueField,
  dissolution: dissolutionField,
  exitDate: exitDateField,
});

/** cap_table_audit input: optional asOf (default today). No save field: nothing is saved. */
export const capTableAuditSchema = modelInput({
  asOf: isoDate.optional().describe('YYYY-MM-DD the audit is run as of: note maturity dates and option vesting are measured to it. Default today.'),
});

/** Pre-money valuations for safe_scenarios: 1 to MAX_SAFE_SCENARIO_PREMONEYS positive finite numbers. */
export const safePreMoneysField = z
  .array(z.number().gt(0, 'A pre-money valuation must be more than 0').max(1e15, 'A pre-money valuation must be at most 1e15'))
  .min(1, 'Pass at least one pre-money valuation.')
  .max(MAX_SAFE_SCENARIO_PREMONEYS, `At most ${MAX_SAFE_SCENARIO_PREMONEYS} pre-money valuations can be compared at once.`)
  .optional()
  .describe("Next-round pre-money valuations to try, 1 to 10 positive numbers (e.g. [4000000, 6000000, 8000000, 12000000, 16000000]). Omit for 0.5x, 0.75x, 1x, 1.5x and 2x the instrument's valuation cap.");

const safeScenarioTypeField = z
  .enum(['safe post-money', 'safe pre-money', 'note'], { message: 'type must be one of: safe post-money, safe pre-money, note' })
  .optional()
  .describe('A hypothetical instrument given inline (instead of a saved one): "safe post-money", "safe pre-money" or "note". Needs amount; cap, discountPct, interestRatePct, issueDate and maturityDate as they apply. Cannot be combined with id or index.');

const safeScenarioDateField = (what: string) => isoDate.optional().describe(what);

/** safe_scenarios input: a saved SAFE or note (id or index; default the first SAFE, else the first note) or a hypothetical, and 0 to 10 pre-money valuations. No save field: nothing is saved. */
export const safeScenariosSchema = modelInput({
  id: z
    .string()
    .min(1, 'id must not be empty')
    .max(120, 'id must be at most 120 characters')
    .refine((v) => v.trim() !== '', 'id must not be blank')
    .optional()
    .describe('A saved SAFE or note to model, by its id (e.g. "safe-1"). Omit id, index and type for the first SAFE, else the first note.'),
  index: z
    .number()
    .int('index must be a whole number')
    .min(0, 'index must be 0 or more')
    .max(10000, 'index must be at most 10000')
    .optional()
    .describe('A saved SAFE or note by its 0-based position in the saved list: SAFEs first, then notes (e.g. 0 = first SAFE, 1 = second SAFE or first note).'),
  type: safeScenarioTypeField,
  amount: z.number().gt(0, 'amount must be more than 0').max(1e15, 'amount must be at most 1e15').optional().describe('Hypothetical only: the SAFE purchase amount or the note principal (more than 0, e.g. 500000). Needs type.'),
  cap: z.number().min(0, 'cap must be 0 or more (0 = uncapped)').max(1e15, 'cap must be at most 1e15').optional().describe('Hypothetical only: valuation cap (0 or omitted = uncapped; e.g. 8000000). A post-money SAFE converts at cap / post-money fully diluted; a pre-money SAFE and a note at cap / pre-money fully diluted. Needs type.'),
  discountPct: z.number().min(0, 'discountPct must be 0 or more').max(90, 'discountPct cannot be more than 90').optional().describe('Hypothetical only: discount to the round price, in percent (0 to 90, e.g. 20 for 20%). Needs type.'),
  interestRatePct: z.number().min(0, 'interestRatePct must be 0 or more').max(100, 'interestRatePct cannot be more than 100').optional().describe('Hypothetical note only: annual interest rate in percent (0 to 100, e.g. 8 for 8%), simple from issueDate to the round close date. Needs type "note".'),
  issueDate: safeScenarioDateField('Hypothetical note only: YYYY-MM-DD interest accrues from. Without a round close date too, no interest is counted.'),
  maturityDate: safeScenarioDateField('Hypothetical note only: YYYY-MM-DD the note is due (a round closing later gets a warning; the note still converts).'),
  preMoneys: safePreMoneysField,
  investment: z.number().gt(0, 'investment must be more than 0').max(1e15, 'investment must be at most 1e15').optional().describe("The next round's new money (more than 0, e.g. 6000000), used for ownership after the round. Omitted: the saved priced round's investment is reused with its pool terms and close date; with no saved round, the conversion is shown with no new money. Given: a plain round with no option pool top-up."),
  closeDate: safeScenarioDateField("YYYY-MM-DD the next round closes: a note's interest accrues to it. Default the saved round's closeDate."),
}).superRefine((v, ctx) => {
  const hypoFields = ['amount', 'cap', 'discountPct', 'interestRatePct', 'issueDate', 'maturityDate'] as const;
  if (v.type !== undefined) {
    if (v.id !== undefined || v.index !== undefined) {
      ctx.addIssue({ code: 'custom', message: 'Give either a saved SAFE or note (id or index) or a hypothetical (type, amount, ...), not both.', path: ['type'] });
    }
    if (v.amount === undefined) ctx.addIssue({ code: 'custom', message: 'amount is required with type (the SAFE purchase amount or the note principal).', path: ['amount'] });
    if (v.type !== 'note' && v.interestRatePct !== undefined) ctx.addIssue({ code: 'custom', message: 'interestRatePct only applies to a note (type "note").', path: ['interestRatePct'] });
    if (v.issueDate !== undefined && v.maturityDate !== undefined && dayNumber(v.maturityDate)! < dayNumber(v.issueDate)!) {
      ctx.addIssue({ code: 'custom', message: `maturityDate (${v.maturityDate}) is before issueDate (${v.issueDate}).`, path: ['maturityDate'] });
    }
  } else {
    for (const f of hypoFields) {
      if (v[f] !== undefined) {
        ctx.addIssue({ code: 'custom', message: `${f} needs type: give the hypothetical instrument type ("safe post-money", "safe pre-money" or "note").`, path: [f] });
        break;
      }
    }
    if (v.id !== undefined && v.index !== undefined) ctx.addIssue({ code: 'custom', message: 'Give id or index, not both.', path: ['index'] });
  }
});

/** starter_scenarios input: optional id of the scenario to load; no id lists them. No save field: nothing is saved. */
export const starterScenariosSchema = modelInput({
  id: z
    .string()
    .min(1, 'id must not be empty')
    .max(60, 'id must be at most 60 characters')
    .refine((v) => v.trim() !== '', 'id must not be blank')
    .optional()
    .describe('A starter scenario id from the list (e.g. "seed-round", "safe-conversion", "two-round-path", "hire-two-engineers", "bridge-raise", "saas-scorecard"): loads that scenario into the view as an unsaved what-if. Omit to list the scenarios by name.'),
});

/** A factor score of cofounder_split: 0 to MAX_COFOUNDER_SCORE (fractions allowed, e.g. 7.5). */
const cofounderScore = z
  .number()
  .min(0, 'A score must be 0 or more')
  .max(MAX_COFOUNDER_SCORE, `A score must be at most ${MAX_COFOUNDER_SCORE}`);
/** A factor weight of cofounder_split: 0 to MAX_FACTOR_WEIGHT (relative; need not add to 100). */
const cofounderFactorWeight = z
  .number()
  .min(0, 'A factor weight must be 0 or more')
  .max(MAX_FACTOR_WEIGHT, `A factor weight must be at most ${MAX_FACTOR_WEIGHT}`);

/** One cofounder of cofounder_split: name, optional title and factor scores (role, commitment, idea, capital). */
const cofounderRow = strictWithHint({
  name: z
    .string()
    .min(1, 'A name is needed.')
    .max(80, 'A name must be at most 80 characters.')
    .refine((v) => v.trim() !== '', 'A name is needed.')
    .describe('Name of the cofounder (e.g. "Ana"). Names must be unique (case-insensitive).'),
  title: z
    .string()
    .min(1, 'title must not be empty')
    .max(60, 'title must be at most 60 characters')
    .refine((v) => v.trim() !== '', 'title must not be blank')
    .optional()
    .describe('Role or title, e.g. "CEO" or "CTO". A label only; the role score is in scores.role.'),
  scores: strictWithHint({
    role: cofounderScore.optional().describe('Score for the role (the job and responsibility they take on), 0 to 10.'),
    commitment: cofounderScore.optional().describe('Score for commitment (time and stake they put in, e.g. full-time vs part-time), 0 to 10.'),
    idea: cofounderScore.optional().describe('Score for the idea and its origin (who came up with it and shaped it), 0 to 10.'),
    capital: cofounderScore.optional().describe('Score for capital or assets brought in (cash, equipment, IP), 0 to 10.'),
  }).describe('Factor scores, each 0 to 10 (e.g. { role: 9, commitment: 10, idea: 8 }). A factor left out counts as 0.'),
});

/** cofounder_split input: 2 to 12 scored cofounders, optional relative factor weights and optional vesting terms. No save field: nothing is saved. */
export const cofounderSplitSchema = modelInput({
  cofounders: z
    .array(cofounderRow)
    .min(MIN_COFOUNDERS, `Give at least ${MIN_COFOUNDERS} cofounders.`)
    .max(MAX_COFOUNDERS, `At most ${MAX_COFOUNDERS} cofounders can be split at once.`)
    .describe('2 to 12 cofounders in the order ties are broken: name, optional title, and scores for role, commitment, idea and capital (each 0 to 10; a missing score counts as 0).'),
  factorWeights: strictWithHint({
    role: cofounderFactorWeight.optional().describe('Weight of the role score (e.g. 40).'),
    commitment: cofounderFactorWeight.optional().describe('Weight of the commitment score (e.g. 35).'),
    idea: cofounderFactorWeight.optional().describe('Weight of the idea score (e.g. 25).'),
    capital: cofounderFactorWeight.optional().describe('Weight of the capital score.'),
  })
    .optional()
    .describe('How much each factor counts: relative weights, 0 to 1000 (e.g. { role: 40, commitment: 35, idea: 25 }; they need not add to 100). Omit for equal weight across the factors someone scored above 0; a factor left out here has weight 0.'),
  vesting: strictWithHint({
    startDate: isoDate.optional().describe('YYYY-MM-DD vesting starts: the cliff date and every schedule date count from it. Default today.'),
    cliffMonths: z
      .number()
      .int('cliffMonths must be a whole number')
      .min(0, 'cliffMonths must be 0 or more')
      .max(MAX_VESTING_MONTHS, `cliffMonths must be at most ${MAX_VESTING_MONTHS}`)
      .optional()
      .describe('Months before anything vests, 0 to 120 (0 = no cliff). Default 12 (a 1-year cliff).'),
    totalMonths: z
      .number()
      .int('totalMonths must be a whole number')
      .min(1, 'totalMonths must be at least 1')
      .max(MAX_VESTING_MONTHS, `totalMonths must be at most ${MAX_VESTING_MONTHS}`)
      .optional()
      .describe('Vesting period in months, 1 to 120. Default 48 (4 years).'),
  })
    .superRefine((v, ctx) => {
      if (v.cliffMonths !== undefined && v.totalMonths !== undefined && v.cliffMonths > v.totalMonths) {
        ctx.addIssue({ code: 'custom', message: `cliffMonths (${v.cliffMonths}) cannot be more than totalMonths (${v.totalMonths}).`, path: ['cliffMonths'] });
      }
    })
    .optional()
    .describe('Vesting terms shared by all cofounders. Defaults: a 12-month cliff, a 48-month period, starting today.'),
}).superRefine((v, ctx) => {
  const seen = new Map<string, number>();
  v.cofounders.forEach((c, i) => {
    const key = c.name.trim().toLowerCase();
    if (seen.has(key)) ctx.addIssue({ code: 'custom', message: `Cofounder names must be unique: "${c.name.trim()}" appears twice.`, path: ['cofounders', i, 'name'] });
    else seen.set(key, i);
  });
  const factors: FounderFactor[] = [...COFOUNDER_FACTORS];
  const fw = v.factorWeights;
  if (fw !== undefined && !factors.some((f) => (fw[f] ?? 0) > 0)) {
    ctx.addIssue({ code: 'custom', message: 'factorWeights must give at least one factor a weight more than 0.', path: ['factorWeights'] });
    return;
  }
  if (fw === undefined && !factors.some((f) => v.cofounders.some((c) => (c.scores[f] ?? 0) > 0))) {
    ctx.addIssue({ code: 'custom', message: `At least one cofounder needs a score for a factor (${factors.join(', ')}).`, path: ['cofounders'] });
    return;
  }
  const weightOf = (f: FounderFactor): number => (fw ? (fw[f] ?? 0) : v.cofounders.some((c) => (c.scores[f] ?? 0) > 0) ? 1 : 0);
  const total = v.cofounders.reduce((sum, c) => sum + factors.reduce((t, f) => t + weightOf(f) * (c.scores[f] ?? 0), 0), 0);
  if (!(total > 0)) ctx.addIssue({ code: 'custom', message: 'At least one cofounder needs a positive score for a weighted factor.', path: ['cofounders'] });
});

/** One planned grant of equity_grant_planner: the hire or holder, shares or a percent of fully diluted shares, and optional overrides. */
const equityGrantPlanGrantRow = strictWithHint({
  name: z
    .string()
    .min(1, 'A name (or role) is needed.')
    .max(80, 'A name must be at most 80 characters.')
    .refine((v) => v.trim() !== '', 'A name (or role) is needed.')
    .describe('The planned hire or holder label, e.g. "CTO" or "Senior engineer".'),
  shares: z
    .number()
    .int('Use a whole number of shares.')
    .min(1, 'shares must be at least 1 (to leave a grant out, omit it from grants)')
    .max(MAX_GRANT_SHARES, `shares must be at most ${MAX_GRANT_SHARES}`)
    .optional()
    .describe('Shares to grant (a whole number from 1 to 10,000,000,000,000). Give shares or pct, not both.'),
  pct: z
    .number()
    .gt(0, 'pct must be more than 0 (to leave a grant out, omit it from grants)')
    .max(100, 'pct must be at most 100')
    .optional()
    .describe("Grant as a percent of the saved cap table's fully diluted shares before the plan (more than 0 to 100, e.g. 0.25 for 0.25%), converted to whole shares by rounding. Give shares or pct, not both."),
  strikePrice: z
    .number()
    .min(0, 'strikePrice must be 0 or more.')
    .max(MAX_GRANT_STRIKE, `strikePrice must be at most ${MAX_GRANT_STRIKE}`)
    .optional()
    .describe("Exercise (strike) price per share. Default: the plan strikePrice, else the saved priced round's price per share, else 0."),
  grantDate: isoDate.optional().describe('YYYY-MM-DD vesting starts. Default: the plan vesting.grantDate, else asOf.'),
  totalMonths: z
    .number()
    .int('totalMonths must be a whole number')
    .min(0, 'totalMonths must be 0 or more')
    .max(MAX_GRANT_VESTING_MONTHS, `totalMonths must be at most ${MAX_GRANT_VESTING_MONTHS}`)
    .optional()
    .describe('Vesting period in months, 0 to 600; 0 = no vesting (all shares vested). Default: the plan vesting.totalMonths, else 48.'),
  cliffMonths: z
    .number()
    .int('cliffMonths must be a whole number')
    .min(0, 'cliffMonths must be 0 or more')
    .max(MAX_GRANT_VESTING_MONTHS, `cliffMonths must be at most ${MAX_GRANT_VESTING_MONTHS}`)
    .optional()
    .describe('Cliff in months (0 to totalMonths): nothing vests before it. Default: the plan vesting.cliffMonths, else 12 (0 when totalMonths is 0).'),
  kind: z.enum(['founder', 'investor', 'employee', 'advisor', 'other']).optional().describe("Kind of the common row an exercise creates. Default 'employee'."),
  afterRound: z
    .boolean()
    .optional()
    .describe('true = granted AFTER the saved priced round closes, out of the post-round pool: not in the round pre-money and the unissued pool falls by the grant. Default false (granted before the round; with no saved round, a grant today).'),
});

/** equity_grant_planner input: 1 to 50 planned grants, optional vesting defaults and strike, optional asOf. No save field: nothing is saved. */
export const equityGrantPlanSchema = modelInput({
  grants: z
    .array(equityGrantPlanGrantRow)
    .min(1, 'Give at least 1 planned grant.')
    .max(MAX_PLAN_GRANTS, `At most ${MAX_PLAN_GRANTS} planned grants can be planned at once.`)
    .describe("1 to 50 planned option grants, each for a planned hire or holder: { name, shares? | pct?, strikePrice?, grantDate?, totalMonths?, cliffMonths?, kind?, afterRound? }. Give shares (whole shares) or pct (percent of the saved cap table's fully diluted shares before the plan), not both."),
  vesting: strictWithHint({
    grantDate: isoDate.optional().describe('YYYY-MM-DD vesting starts for every grant that gives no grantDate. Default asOf.'),
    totalMonths: z
      .number()
      .int('totalMonths must be a whole number')
      .min(0, 'totalMonths must be 0 or more')
      .max(MAX_GRANT_VESTING_MONTHS, `totalMonths must be at most ${MAX_GRANT_VESTING_MONTHS}`)
      .optional()
      .describe('Vesting period in months, 0 to 600 (0 = no vesting). Default 48.'),
    cliffMonths: z
      .number()
      .int('cliffMonths must be a whole number')
      .min(0, 'cliffMonths must be 0 or more')
      .max(MAX_GRANT_VESTING_MONTHS, `cliffMonths must be at most ${MAX_GRANT_VESTING_MONTHS}`)
      .optional()
      .describe('Cliff in months (0 to totalMonths). Default 12 (0 when totalMonths is 0).'),
  })
    .superRefine((v, ctx) => {
      if (v.cliffMonths !== undefined && v.cliffMonths > 0 && v.totalMonths === 0) {
        ctx.addIssue({ code: 'custom', message: 'cliffMonths needs a vesting period (totalMonths): totalMonths 0 means no vesting.', path: ['cliffMonths'] });
      } else if (v.cliffMonths !== undefined && v.totalMonths !== undefined && v.cliffMonths > v.totalMonths) {
        ctx.addIssue({ code: 'custom', message: `cliffMonths (${v.cliffMonths}) cannot be more than totalMonths (${v.totalMonths}).`, path: ['cliffMonths'] });
      }
    })
    .optional()
    .describe('Vesting defaults shared by the planned grants. Defaults: a 12-month cliff, a 48-month period, starting at asOf. A grant can override grantDate, totalMonths and cliffMonths.'),
  strikePrice: z
    .number()
    .min(0, 'strikePrice must be 0 or more.')
    .max(MAX_GRANT_STRIKE, `strikePrice must be at most ${MAX_GRANT_STRIKE}`)
    .optional()
    .describe("Strike price per share for every grant that does not give its own. Default: the saved priced round's price per share, else 0."),
  asOf: isoDate.optional().describe('YYYY-MM-DD vesting is measured at and the default grant date. Default today.'),
}).superRefine((v, ctx) => {
  const vd = v.vesting;
  v.grants.forEach((g, i) => {
    if (g.shares !== undefined && g.pct !== undefined) {
      ctx.addIssue({ code: 'custom', message: 'Give shares or pct, not both.', path: ['grants', i, 'pct'] });
    } else if (g.shares === undefined && g.pct === undefined) {
      ctx.addIssue({ code: 'custom', message: 'Give shares or pct (a percent of fully diluted shares).', path: ['grants', i, 'shares'] });
    }
    const total = g.totalMonths ?? vd?.totalMonths ?? DEFAULT_GRANT_TOTAL_MONTHS;
    let cliff: number;
    if (g.cliffMonths !== undefined) cliff = g.cliffMonths;
    else if (g.totalMonths === 0) cliff = 0;
    else if (vd?.cliffMonths !== undefined) cliff = vd.cliffMonths;
    else cliff = total === 0 ? 0 : DEFAULT_GRANT_CLIFF_MONTHS;
    if (total === 0 && cliff > 0) {
      ctx.addIssue({ code: 'custom', message: 'cliffMonths needs a vesting period (totalMonths): totalMonths 0 means no vesting.', path: ['grants', i, 'cliffMonths'] });
    } else if (cliff > total) {
      ctx.addIssue({ code: 'custom', message: `cliffMonths (${cliff}) cannot be more than totalMonths (${total}).`, path: ['grants', i, 'cliffMonths'] });
    }
  });
});

/** Board composition for term_sheet_draft: total seats, seats the new investors designate, optional founder / independent seats. */
const boardSeatsField = strictWithHint({
  total: z.number().int('Use a whole number of directors.').min(1, 'total must be at least 1').max(20, 'total cannot be more than 20').describe('Total board seats (1 to 20).'),
  investor: z.number().int('Use a whole number of directors.').min(0, 'investor must be 0 or more').max(20, 'investor cannot be more than 20').describe('Seats the new investors designate (e.g. the lead investor\'s seat).'),
  founder: z.number().int('Use a whole number of directors.').min(0, 'founder must be 0 or more').max(20, 'founder cannot be more than 20').optional().describe('Seats the founders designate. Default: total - investor - independent.'),
  independent: z.number().int('Use a whole number of directors.').min(0, 'independent must be 0 or more').max(20, 'independent cannot be more than 20').optional().describe('Independent seats. Default: total - investor - founder.'),
}).superRefine((b, ctx) => {
  if (b.investor > b.total) {
    ctx.addIssue({ code: 'custom', message: `investor (${b.investor}) cannot be more than total (${b.total}).`, path: ['investor'] });
    return;
  }
  if (b.founder !== undefined && b.independent !== undefined) {
    const sum = b.founder + b.investor + b.independent;
    if (sum !== b.total) ctx.addIssue({ code: 'custom', message: `founder + investor + independent (${sum}) must equal total (${b.total}).`, path: ['total'] });
  } else if (b.founder !== undefined && b.founder + b.investor > b.total) {
    ctx.addIssue({ code: 'custom', message: `founder (${b.founder}) + investor (${b.investor}) cannot be more than total (${b.total}).`, path: ['founder'] });
  } else if (b.independent !== undefined && b.independent + b.investor > b.total) {
    ctx.addIssue({ code: 'custom', message: `independent (${b.independent}) + investor (${b.investor}) cannot be more than total (${b.total}).`, path: ['independent'] });
  }
});

/**
 * term_sheet_draft input: the cap_table_modeler round fields (preMoney, investment, poolTopUp / targetPoolPct,
 * liquidation, proRataPct, payToPlay, investor, closeDate) plus the stated term-sheet terms antiDilution and
 * boardSeats. No save field: nothing is saved.
 */
export const termSheetDraftSchema = strictWithHint({
  preMoney: z.number().gt(0, 'preMoney must be more than 0').max(1e15, 'preMoney must be at most 1e15').describe('Pre-money valuation of the round (more than 0, e.g. 24000000).'),
  investment: z.number().gt(0, 'investment must be more than 0').max(1e15, 'investment must be at most 1e15').describe('New money the round raises — the amount (more than 0, e.g. 6000000).'),
  poolTopUp: poolTopUpField(true).optional().describe(poolTopUpFieldDesc),
  targetPoolPct: z.number().min(0).max(50).optional().describe('Older form of the pool top-up: unissued pool as a percent of post-money fully diluted (0 to 50). Give either poolTopUp or targetPoolPct, not both.'),
  liquidation: termsObj(true)
    .optional()
    .describe("Liquidation preference of the round's preferred stock: multiple (default 1), participating (default false), participationCap and seniority. Omitted means 1x non-participating, pari passu."),
  antiDilution: z
    .enum(['none', 'broad-based', 'narrow-based', 'full-ratchet'])
    .optional()
    .describe(
      "Anti-dilution protection of the new preferred stock: 'broad-based' (default, market standard), 'narrow-based', 'full-ratchet' or 'none'. Stated in the term sheet; the cap table model applies anti-dilution to convertible notes, not to this preferred stock, so it does not change the ownership numbers.",
    ),
  boardSeats: boardSeatsField
    .optional()
    .describe("Proposed board composition: total seats, investor (the new investors' seats), and optional founder / independent seats. Stated in the term sheet; board seats are not modelled in the ownership numbers."),
  proRataPct: proRataPct.describe("Pro rata right of this round's new investors in later rounds (0 to 100: percent of its pro rata share; 100 = full pro rata). Omitted = none."),
  payToPlay: payToPlayField(true).describe(
    "Pay-to-play provision in this round (a down-round term): existing preferred holders that do not participate and are priced down convert to common (or the lesser series in convertTo). Pass {} for the standard provision; omit for none.",
  ),
  investor: z
    .string()
    .min(1, 'investor must not be empty')
    .max(80, 'investor must be at most 80 characters')
    .refine((v) => v.trim() !== '', 'investor must not be blank')
    .optional()
    .describe('Name of the new investor in the ownership table and term sheet (e.g. "Acme Ventures"). Default "New investor".'),
  roundName: label.optional().describe('Name of the round (e.g. "Series A"). Default: the saved round\'s name, else "Priced round".'),
  closeDate: isoDate.optional().describe('YYYY-MM-DD the round closes: convertible notes accrue interest to this date. Default: the saved round\'s closeDate, if any.'),
}).superRefine((r, ctx) => {
  if (!notBothPoolFields(r)) ctx.addIssue({ code: 'custom', message: 'Give either poolTopUp or targetPoolPct, not both.', path: ['poolTopUp'] });
});

/** One side of compare_runway_plans: the runway simulator's fields, all optional; unknown fields are refused. */
export const runwayPlanSchema = strictWithHint(runwayShape);

/**
 * Label validation issues that fall inside a named side, so the error says "Plan A: cash: ..." instead of only
 * "a.cash: ...". Top-level issues keep their own wording; the JSON schema is the wrapped schema's own.
 */
export function sideLabeled<S extends z.ZodType>(schema: S, labels: Record<string, string>): StandardSchemaWithJSON<z.input<S>, z.output<S>> {
  const std = (schema as unknown as { '~standard': { jsonSchema: { input: (o: unknown) => Record<string, unknown>; output: (o: unknown) => Record<string, unknown> } } })['~standard'];
  return {
    '~standard': {
      version: 1,
      vendor: 'founderkit',
      types: undefined as unknown as { input: z.input<S>; output: z.output<S> },
      validate(value: unknown) {
        const parsed = schema.safeParse(value);
        if (parsed.success) return { value: parsed.data };
        return {
          issues: parsed.error.issues.map((issue) => {
            const label = labels[String(issue.path[0] ?? '')];
            if (!label) return { message: describeIssue(issue) };
            const rest = issue.path.slice(1);
            return { message: `${label}: ${rest.length ? `${rest.map(String).join('.')}: ` : ''}${issue.message}` };
          }),
        };
      },
      jsonSchema: {
        input: (options: unknown) => std.jsonSchema.input(options),
        output: (options: unknown) => std.jsonSchema.output(options),
      },
    },
  };
}

/** compare_runway_plans input: two runway plans, a (Plan A) and b (Plan B); each side's errors name the side. */
export const compareRunwayPlansSchema = sideLabeled(
  modelInput({
    a: runwayPlanSchema.describe('Plan A: a runway plan. Omitted fields keep the saved values.'),
    b: runwayPlanSchema.describe('Plan B: a runway plan to compare with Plan A. Omitted fields keep the saved values.'),
  }),
  { a: 'Plan A', b: 'Plan B' },
);

/** runway_table input: the runway simulator's fields (all optional) plus how many months to show. */
export const runwayTableSchema = modelInput({
  ...runwayShape,
  months: z
    .number()
    .int()
    .min(1)
    .max(120)
    .optional()
    .describe('How many months to show in the table, from month 1. Default 12; capped at the plan\'s horizonMonths.'),
});

/** export_financials_csv input (round 38): what to export, and optionally the as-of date and runway months shown. */
export const financialsCsvSchema = modelInput({
  kind: z
    .enum(['runway', 'cap_table', 'vesting', 'all'])
    .describe(
      'What to export: "runway" (the runway_table rows: month, cash, revenue, costs, netBurn, endCash), "cap_table" (the export_cap_table_csv rows), "vesting" (every option grant month by month: grantId, holder, month, date, shares, vested, unvested) or "all" (one CSV with a # runway, # cap_table and # vesting section, separated by a blank line).',
    ),
  asOf: isoDate.optional().describe('YYYY-MM-DD the export is as of: the file name, and the date the vesting rows are measured at. Default today.'),
  months: z
    .number()
    .int()
    .min(1)
    .max(120)
    .optional()
    .describe('For kind "runway" (and the runway section of "all"): how many months to show from month 1. Default 12; capped at the plan\'s horizonMonths.'),
});

/** A calendar month YYYY-MM (the target of a string start month in hiring_plan). */
const calendarMonth = /^\d{4}-(0[1-9]|1[0-2])$/;
/** One planned hire of hiring_plan: role, fully loaded monthly salary, and a start month (1-24 from now, or YYYY-MM). */
const hiringPlanHireRow = strictWithHint({
  role: z
    .string()
    .min(1, 'A role (or title) is needed.')
    .max(80)
    .refine((v) => v.trim() !== '', 'A role (or title) is needed.')
    .describe('Role or title, e.g. "Senior engineer".'),
  salary: z
    .number()
    .gt(0, 'salary must be more than 0 (the fully loaded monthly cost); to leave a hire out, omit it from hires')
    .max(1e12)
    .describe('Fully loaded monthly salary: the monthly cost the runway simulator adds from the start month.'),
  start: z
    .union(
      [
        z.number().int('Use a whole month from 1 to 24.').min(1).max(24),
        z.string().max(7).regex(calendarMonth, 'Use a calendar month YYYY-MM'),
      ],
      { error: 'Use a whole month from 1 to 24 (1 = the current month), or a YYYY-MM calendar month in that window.' },
    )
    .describe('Start month: a whole number 1 to 24 months from now (1 = the current month), or a YYYY-MM date 1 to 24 months from now.'),
});

/** hiring_plan input: planned hires (0 to 20), optional months (1 to 36, default 18) and an optional raise. */
export const hiringPlanSchema = modelInput({
  hires: z
    .array(hiringPlanHireRow)
    .max(20)
    .optional()
    .describe('Planned hires to add on top of the saved runway plan (0 to 20; empty or omitted = the saved plan alone). Each: role, salary (fully loaded monthly cost) and start (month 1-24 from now, or YYYY-MM). Saved hires stay.'),
  months: z.number().int().min(1).max(36).optional().describe('Months to project (the horizon), 1 to 36. Default 18.'),
  raise: strictWithHint({
    amount: z.number().gt(0, 'raise.amount must be more than 0').max(1e12).describe('Money raised (cash in).'),
    month: z.number().int().min(1).max(24).optional().describe('Month 1 to 24 (1 = the current month). Default 1.'),
  })
    .optional()
    .describe('One planned fundraise (cash in), added to the saved plan\'s raises. It applies to both the plan and the no-hires comparison.'),
});

/** `null` clears an entered metric input back to "not entered" (`patchMetrics`). */
const CLEARS = 'null clears it back to not entered.';

export const metricsShape = {
  mrr: posMoney.optional().describe('MRR at the end of the month.'),
  newMrr: posMoney.nullable().optional().describe(CLEARS),
  expansionMrr: posMoney.nullable().optional().describe(CLEARS),
  churnedMrr: posMoney.nullable().optional().describe(CLEARS),
  contractionMrr: posMoney.nullable().optional().describe(CLEARS),
  customers: z.number().min(0).max(1e9).nullable().optional().describe(`Paying customers at the end of the month; ${CLEARS}`),
  newCustomers: z.number().min(0).max(1e9).nullable().optional().describe(CLEARS),
  salesMarketingSpend: posMoney.nullable().optional().describe(`Sales and marketing spend in the month; ${CLEARS}`),
  grossMarginPct: z.number().min(0).max(100).nullable().optional().describe(`Default 80; ${CLEARS}`),
  netBurn: money.nullable().optional().describe(`Net cash burned in the month (positive means burning); ${CLEARS}`),
};

export const companyShape = {
  name: z.string().min(1).max(80).optional(),
  currency: z.string().min(1).max(5).optional().describe('ISO currency code, e.g. USD, EUR, GBP.'),
  stage: z.string().max(40).optional(),
};

export const pipelineMetaShape = {
  target: posMoney.nullable().optional().describe('How much the round aims to raise.'),
  roundName: label.optional(),
};

export const investorShape = {
  id: z.string().max(60).optional().describe('Existing investor id. Omit to match by name or create a new one.'),
  name: z.string().min(1).max(80).describe('Person or firm you are talking to.'),
  firm: label.optional(),
  stage: z.enum(STAGES).optional().describe('target, contacted, meeting, diligence, term-sheet, committed or passed.'),
  checkSize: posMoney.optional().describe('Expected cheque size.'),
  lastContact: z
    .string()
    .max(10)
    .regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD')
    .optional()
    .describe('Date of the last touch, YYYY-MM-DD. Defaults to today when the stage changes.'),
  nextStep: z.string().max(200).optional(),
  nextStepBy: z
    .string()
    .max(10)
    .regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD')
    .optional()
    .describe('Date by which the next step should happen, YYYY-MM-DD. Used to flag overdue follow-ups.'),
  notes: z.string().max(2000).optional(),
  intro: z.string().max(120).optional().describe('Who can make the warm intro.'),
};

/** Lenient validators for the view's fk_save_section (unknown keys are dropped, not rejected). */
export const sectionSchemas = {
  company: z.object(companyShape),
  runway: z.object(runwayShapeFor(false)),
  capTable: z.object({ ...capTableShapeFor(false), offers: offersField(false).optional() }),
  metrics: z.object(metricsShape),
  pipeline: z.object(pipelineMetaShape),
};
export type SaveSection = keyof typeof sectionSchemas;

/** Lenient validators for one row of each editable list, used by row-level saves. */
export const rowSchemas = {
  holders: holderRow(false),
  safes: safeRow(false),
  hires: hireRow(false),
  raises: cashEventRow(false),
  oneOffs: cashEventRow(false),
};

/** "holders.0.shares: Invalid input: expected number, received undefined" */
export function describeIssue(issue: { path: PropertyKey[]; message: string } | undefined): string {
  if (!issue) return 'validation failed';
  const where = issue.path.map(String).join('.');
  return where ? `${where}: ${issue.message}` : issue.message;
}

/** Drop undefined keys so a partial patch never erases saved values. */
export function defined<T extends object>(obj: T): Partial<T> {
  const out: Partial<T> = {};
  for (const key of Object.keys(obj) as Array<keyof T>) {
    if (obj[key] !== undefined) out[key] = obj[key];
  }
  return out;
}
