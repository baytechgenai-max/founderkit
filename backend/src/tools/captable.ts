/** cap_table_modeler: interactive cap table, SAFE conversion and dilution. */
import type { McpServer } from '@modelcontextprotocol/server';
import { registerAppTool } from '@modelcontextprotocol/ext-apps/server';
import { z } from 'zod';
import { isoDate, sectionRevisions } from '../store';
import type { ToolDeps } from './deps';
import { OVERWRITE, READ_ONLY } from './annotations';
import { capTableAuditSchema, capTableDiffSchema, capTableShape, defined, dissolutionField, exitDateField, exitPricesField, exitValueField, investorReturnsSchema, modelInput, offersField, preMoneysField, roundForecastRoundsField, roundInvestorField, roundPoolPctField, roundRaiseField, safeScenariosSchema, scenarioExitDateField, termSheetDraftSchema, vestingAsOfField, vestingGrantField } from './schemas';
import { capTableAuditReport, capTableDiffReport, compareLines, exitLines, exitScenarioReport, investorReturnsReport, roundForecastReport, roundScenarioReport, safeScenariosReport, termSheetDraftReport, vestingScheduleReport } from '../summaries';

/** `laterRounds: []`, `notes: []` or `optionGrants: []` removes the key, so the file is the same as one that never had them. */
function withPatch<T extends { laterRounds?: unknown[]; notes?: unknown[]; optionGrants?: unknown[] }>(saved: T, patch: Record<string, unknown>): T {
  const next = { ...saved, ...patch } as T;
  if (Array.isArray(next.laterRounds) && next.laterRounds.length === 0) delete next.laterRounds;
  if (Array.isArray(next.notes) && next.notes.length === 0) delete next.notes;
  if (Array.isArray(next.optionGrants) && next.optionGrants.length === 0) delete next.optionGrants;
  return next;
}

export function registerCapTableTools(server: McpServer, deps: ToolDeps): void {
  const { store, payload, fail, fromModel, whatIfBase, ui } = deps;

  registerAppTool(
    server,
    'cap_table_modeler',
    {
      title: 'Cap table and dilution modeler',
      description:
        'Show an interactive cap table: current ownership, SAFE conversion (post-money and pre-money, caps and discounts), convertible notes (simple or annually compounded interest to the round\'s closeDate, pre-money cap, discount, maturity, MFN: the lowest price of a later note, anti-dilution in later down rounds: broad-based or narrow-based weighted average or full ratchet), a priced round with option pool top-up (round.poolTopUp: { shares } for new unallocated option shares created immediately before the round closes, or { percentOfPost } to size the new pool to that percent, 0 to 50, of post-money fully diluted; the new shares are issued pre-money so existing holders bear the dilution and the new investors\' ownership and price per share are unchanged; the pool shows as the unissued option pool row and counts fully diluted; the older round.targetPoolPct is the same percent rule) and pay-to-play (participating preferred holders keep their preferred and buy their full pro rata share; non-participants priced down convert to common or a lesser series), pro rata rights (proRataPct on holders, SAFEs, notes and rounds), secondary sales (secondaries: an existing holder sells shares to a buyer at a price per share, or at the round price: proceeds to the seller, the cap table after, and the buyer carried into later rounds), option grants, vesting and exercise (optionGrants: holder, shares, strikePrice, exercised, afterRound and optional vesting: grantDate, totalMonths monthly vesting, cliffMonths; exercised shares become a common row for the holder and pay exercised x strikePrice cash to the company; issued shares rise, fully diluted ownership does not change; that exercise cash is carried into the company\'s cash in the bank on the runway and into the exit\'s company proceeds — optionCash already paid plus the strike withheld from the in-the-money options at the exit; in a dissolution the exercise cash already received is part of the amount left to distribute and is not counted again; afterRound: true = the grant was made after the priced round\'s close, out of the post-round pool: not in the pre-money, the round price and pool top-up unchanged, the unissued pool falls by the grant; only vested shares can be exercised, an exercise above the vested shares is refused; vested unexercised options are paid their spread in the exit when in the money and nothing when out of the money; the unvested part is not exercisable and is not paid at an exit; vesting is measured at the round\'s closeDate, else the exit date, else today; expiry and tax are not modelled), founder dilution and exit payouts through the liquidation waterfall (preferences, participation, seniority). Pass exitValue to answer "what do we each get if we sell for X", and exitValue with dissolution: true to answer "if we shut down with $X left, who gets what": a Dissolution Event, where before a priced round each SAFE holder is paid its Purchase Amount back and never converts (YC post-money safe, Dissolution Event) and notes are repaid their principal as debt (plus interest accrued to exitDate when given; principal only without it); after a priced round the SAFEs are Safe Preferred Stock and the notes have converted, so the split is the same as a sale\'s. Pass exitDate (YYYY-MM-DD, the date the exit closes) with exitValue to accrue a convertible note\'s interest to that date: before a priced round the note is debt repaid its principal plus interest, ahead of every SAFE and share, in a sale and in a dissolution; after a priced round the date does not matter (the notes have converted on interest to the round\'s closeDate). Preferred takes its preference or converts if that pays more, and common is paid last. Pass holders, SAFEs, notes or round terms the founder mentioned; omitted fields keep their saved values. holders, safes, notes and secondaries each replace the saved list, so include the entries that should stay; optionGrants replaces the saved grants too. Set save=false for a hypothetical term sheet.',
      inputSchema: modelInput({
        ...capTableShape,
        save: z.boolean().optional().describe('Default true. false = what-if only, nothing is saved.'),
        exitValue: exitValueField,
        dissolution: dissolutionField,
        exitDate: exitDateField,
      }),
      annotations: OVERWRITE,
      _meta: { ui },
    },
    async ({ save, exitValue, dissolution, exitDate, ...fields }) => {
      const patch = defined(fields);
      // An exit value is a question about the numbers, not a change: the waterfall goes first in
      // the text, and the view's exit field shows the same value (and the same event: sale or dissolution).
      const windDown = dissolution === true;
      const exit = (ws: Parameters<typeof exitLines>[0], note?: string) => {
        const lines =
          exitValue === undefined
            ? windDown
              ? ['Dissolution mode on: pass exitValue (the amount left to distribute) to split the wind-down.']
              : []
            : exitLines(ws, exitValue, { dissolution: windDown, ...(exitDate ? { exitDate } : {}), asOf: isoDate() });
        return [lines.join('\n'), note].filter(Boolean).join('\n\n') || undefined;
      };
      const extra = { ...(exitValue === undefined ? {} : { exitValue }), ...(windDown ? { dissolution: true } : {}), ...(exitDate ? { exitDate } : {}) };
      if (Object.keys(patch).length === 0) {
        const ws = await store.load();
        return payload('captable', ws, exit(ws), extra);
      }
      if (save === false) {
        const { saved, draft, note } = await whatIfBase();
        draft.capTable = withPatch(draft.capTable, patch);
        // Revisions of the saved workspace: "Keep" is refused if the capTable changes before it.
        return payload('captable', draft, exit(draft, note), {
          draft: true,
          revisions: sectionRevisions(saved),
          ...extra,
        });
      }
      const { ws, note } = await fromModel((w) => {
        w.capTable = withPatch(w.capTable, patch);
      });
      return payload('captable', ws, exit(ws, note), extra);
    },
  );

  // The cap table fields a founder may give in the same breath as the offers ("we have two founders and a SAFE").
  const { holders, optionsGranted, optionPoolAvailable, optionGrants, safes, notes } = capTableShape;
  registerAppTool(
    server,
    'compare_term_sheets',
    {
      title: 'Term sheet comparison',
      description:
        'Compare two to four term sheets for the next priced round on the founder\'s own cap table (SAFEs, notes, option pool and pro rata rights included): ownership and price per share under each, the effective pre-money once the option pool top-up comes out of it, what the founders (or any holder: focus) get in a sale at several prices through each offer\'s liquidation preference, the exact sale prices where one offer starts to pay more than another, and what each term (valuation, amount, pool, preference multiple, participation, seniority, pay-to-play) costs, one term at a time, and a counter-offer: the pre-money at which a weaker offer would match the best one at a likely sale price (matchAt). Use it when a founder has several offers, is negotiating one ("what if they drop participation?"), or asks "which term sheet is better". Opens the cap table view at the comparison. offers replace the saved list (save=false: compare without saving). Pass holders, safes or notes the founder mentioned; omitted fields keep their saved values.',
      inputSchema: modelInput({
        offers: offersField(true).optional(),
        exits: z.array(z.number().min(0).max(1e15)).max(8).optional().describe('Sale prices to table (up to 8). Default: 0.5x, 1x, 2x, 4x and 10x the largest post-money. Not saved.'),
        focus: z.string().max(80).optional().describe('Whose payout is compared: "founders" (default) or a holder\'s, SAFE\'s or note\'s name or id. Not saved.'),
        matchAt: z.number().gt(0).max(1e15).optional().describe('The sale price for the counter-offer: the pre-money at which each weaker offer, its other terms unchanged, would pay as much as the best one at this price (e.g. the sale the founder thinks likely). Default: about 2x the largest post-money. Not saved.'),
        holders,
        optionsGranted,
        optionPoolAvailable,
        optionGrants,
        safes,
        notes,
        afterLaterRounds: z.boolean().optional().describe('true = the sale is after the saved later rounds (each offer followed by them, e.g. "which seed offer is better once we raise the A"). Default false: just after the offer\'s round. Not saved.'),
        save: z.boolean().optional().describe('Default true. false = compare without saving anything.'),
      }),
      annotations: OVERWRITE,
      _meta: { ui },
    },
    async ({ save, exits, focus, matchAt, afterLaterRounds, offers, ...fields }) => {
      const patch: Record<string, unknown> = defined(fields);
      // The file keeps the pre-money: a post-money quote becomes post - investment.
      if (offers) {
        patch.offers = offers.map((o) => ({
          name: o.name,
          preMoney: o.preMoney ?? (o as { postMoney?: number }).postMoney! - o.investment,
          investment: o.investment,
          ...(o.targetPoolPct !== undefined ? { targetPoolPct: o.targetPoolPct } : {}),
          ...(o.liquidation ? { liquidation: o.liquidation } : {}),
          ...(o.payToPlay !== undefined ? { payToPlay: o.payToPlay } : {}),
        }));
      }
      const opts = defined({ exits, focus, matchAt, afterLaterRounds });
      const extra = { compare: opts };
      const text = (ws: Parameters<typeof compareLines>[0], note?: string) => [compareLines(ws, { ...opts, asOf: isoDate() }).join('\n'), note].filter(Boolean).join('\n\n');
      if (Object.keys(patch).length === 0) {
        const ws = await store.load();
        return payload('captable', ws, text(ws), extra);
      }
      if (save === false) {
        const { saved, draft, note } = await whatIfBase();
        draft.capTable = withPatch(draft.capTable, patch);
        return payload('captable', draft, text(draft, note), { draft: true, revisions: sectionRevisions(saved), ...extra });
      }
      const { ws, note } = await fromModel((w) => {
        w.capTable = withPatch(w.capTable, patch);
      });
      return payload('captable', ws, text(ws, note), extra);
    },
  );

  registerAppTool(
    server,
    'exit_scenarios',
    {
      title: 'Exit scenarios across sale prices',
      description:
        'What every holder gets at several sale prices through the same liquidation waterfall as cap_table_modeler. Pass exitPrices (1 to 20 positive numbers): for each price it returns the total paid to holders and each holder\'s proceeds (preferred stock takes its preference or converts, participation caps and seniority; SAFEs before or after a priced round; convertible notes repaid as debt with interest accrued to exitDate; option grants paid their spread on the vested unexercised options only, out of the money paid nothing, exercised shares as common), plus the multiple of invested capital where there is one (proceeds over money invested; for an in-the-money option grant, over the strike paid to exercise) — common stock has none. The text is a compact aligned table of exit prices by holder and of multiples; structuredContent.scenarios is [{ exitPrice, total, holders: [{ holder, proceeds, kind, invested?, multiple? }] }]. Reads the saved cap table and changes nothing. Pass exitDate (YYYY-MM-DD, the date the exit closes) to accrue a note\'s interest to it and to measure option vesting at it when the round has no closeDate.',
      inputSchema: modelInput({
        exitPrices: exitPricesField,
        exitDate: scenarioExitDateField,
      }),
      annotations: READ_ONLY,
      _meta: { ui },
    },
    async ({ exitPrices, exitDate }) => {
      const ws = await store.load();
      const report = exitScenarioReport(ws, exitPrices, { exitDate, asOf: isoDate() });
      return payload('captable', ws, report.lines.join('\n'), { scenarios: report.scenarios });
    },
  );

  registerAppTool(
    server,
    'investor_returns',
    {
      title: 'What investors make at exit prices',
      description:
        'What each investor makes at several sale prices: the money they put in, what they get and the multiple of invested capital (proceeds / invested, rounded to 2 decimals) at each exit price, and their best and worst multiple across the range, through the same liquidation waterfall as cap_table_modeler and exit_scenarios. Pass exitPrices (1 to 20 positive numbers). Investors are anyone who put money in the cap table: preferred holders, SAFE holders (Purchase Amount), note holders (principal, not interest), the round investor and pro-rata buyers. Common stock, founders, advisors, employees, option grants (their strike is an exercise cost, not an investment) and any investor row with 0 invested are summed in a separate "Founders and common" total with no invested amount and no multiple. Text: a table (investor, invested, then one column per exit price with the proceeds and the multiple in parentheses), the founders-and-common row, and a one-line best/worst summary; structuredContent is { exitPrices, investors: [{ holder, kind, invested, proceeds: [...], multiples: [...], bestMultiple, bestAt, worstMultiple, worstAt }], common: { label, holders, proceeds: [...] } }. Reads the saved cap table and changes nothing. Pass exitDate (YYYY-MM-DD, the date the exit closes) to accrue a note\'s interest to it and to measure option vesting at it when the round has no closeDate.',
      inputSchema: investorReturnsSchema,
      annotations: READ_ONLY,
      _meta: { ui },
    },
    async ({ exitPrices, exitDate }) => {
      const ws = await store.load();
      const report = investorReturnsReport(ws, exitPrices, { exitDate, asOf: isoDate() });
      return payload('captable', ws, report.lines.join('\n'), { exitPrices: report.exitPrices, investors: report.investors, common: report.common });
    },
  );

  registerAppTool(
    server,
    'round_scenarios',
    {
      title: 'Round scenarios across valuations',
      description:
        'What raising the same new money does to ownership at several pre-money valuations, on the saved cap table, with the same priced-round model as cap_table_modeler (SAFEs and notes convert in the round; a saved priced round is replaced for the scenarios; later rounds, offers and secondary sales are left out). Pass raise (the new money, more than 0) and preMoneys (1 to 20 positive pre-money valuations), optionally poolPct (unissued option pool after the round as a percent of post-money fully diluted, 0 to 30: the new pool shares are issued pre-money, so existing holders bear the dilution and the new investor\'s ownership is unchanged) and investor (the new money\'s name in the ownership table, default "New investor"). For each pre-money it returns pricePerShare (pre-money / fully diluted shares before the round), newShares (every share the round issues: the raise / price), postMoney, and the ownership before and after the round for each existing holder, the new investor and the unissued pool. Text: an aligned table of valuations by key holder, the new investor and the pool, the ownership before the round, and the new investor\'s percent at each valuation; structuredContent.scenarios is [{ preMoney, postMoney, pricePerShare, newShares, holders: [{ holder, before, after }] }]. Reads the saved cap table and changes nothing.',
      inputSchema: modelInput({
        raise: roundRaiseField,
        preMoneys: preMoneysField,
        poolPct: roundPoolPctField,
        investor: roundInvestorField,
      }),
      annotations: READ_ONLY,
      _meta: { ui },
    },
    async ({ raise, preMoneys, poolPct, investor }) => {
      const ws = await store.load();
      const report = roundScenarioReport(ws, {
        raise,
        preMoneys,
        ...(poolPct !== undefined ? { poolPct } : {}),
        ...(investor !== undefined ? { investor } : {}),
      });
      return payload('captable', ws, report.lines.join('\n'), { scenarios: report.scenarios });
    },
  );

  registerAppTool(
    server,
    'round_forecast',
    {
      title: 'Multi-round forecast: ownership across future rounds',
      description:
        'Where your ownership goes across several future priced rounds, on the saved cap table, with the same priced-round model as cap_table_modeler (SAFEs and notes convert in the first forecast round; a saved priced round and saved later rounds are replaced by the forecast; offers and secondary sales are left out). Pass rounds: an ordered list of 1 to 5 future priced rounds, each { preMoney, raise, poolPct?, investor? }: raise is the new money (more than 0), preMoney the pre-money valuation (more than 0), optional poolPct (0 to 30) the unissued option pool after that round as a percent of post-money fully diluted (the new pool shares are issued pre-money, so existing holders bear the dilution and that round\'s new investor is unchanged), optional investor the name of that round\'s new money (default "New investor" for one round, "Round N investor" for several). Each round is priced on the fully diluted shares the round before it leaves, so price per share compounds: for each round it returns pricePerShare (pre-money / fully diluted shares before that round), newShares (every share the round issues: raise / price), postMoney (pre-money + raise), and every holder\'s ownership before and after that round (existing holders, converted SAFEs and notes, options, the unissued pool, earlier rounds\' investors and this round\'s new investor). Text: a table of each round\'s terms, a table of every holder by round (today and after each round) and the founders\' total dilution from today to the last round; structuredContent.rounds is [{ preMoney, raise, postMoney, pricePerShare, newShares, holders: [{ holder, before, after }] }]. Reads the saved cap table and changes nothing.',
      inputSchema: modelInput({
        rounds: roundForecastRoundsField,
      }),
      annotations: READ_ONLY,
      _meta: { ui },
    },
    async ({ rounds }) => {
      const ws = await store.load();
      const report = roundForecastReport(ws, { rounds });
      return payload('captable', ws, report.lines.join('\n'), { rounds: report.rounds });
    },
  );

  registerAppTool(
    server,
    'vesting_schedule',
    {
      title: 'Option vesting schedule',
      description:
        'Show the vesting schedule of the option grants on the saved cap table: for each grant (or one holder\'s grants, or one grant) its grant date, total months, cliff, shares, strike price and exercised shares, the vested and unvested shares and percent vested at asOf (YYYY-MM-DD, default today), and a month-by-month vesting table (date, vested shares, unvested, exercised and the percent vested at each vesting date). Uses the same monthly vesting as cap_table_modeler: 1/totalMonths vests each month from grantDate, nothing before the cliff, the first cliffMonths all vest on the cliff date, rounded down to whole shares. Pass grant to filter: a holder name or id, or a grant id from the cap table (default all grants). A grant without vesting dates is reported as not time-based (all its shares are vested). Text: a small table per grant; structuredContent is { asOf, grants: [{ holder, id, grantDate, totalMonths, cliffMonths, shares, strikePrice, exercised, vestedAtAsOf, unvestedAtAsOf, schedule: [{ date, vested }] }] } (grantDate, totalMonths and cliffMonths are null and schedule is empty when not time-based). Reads the saved cap table and changes nothing.',
      inputSchema: modelInput({
        grant: vestingGrantField,
        asOf: vestingAsOfField,
      }),
      annotations: READ_ONLY,
      _meta: { ui },
    },
    async ({ grant, asOf }) => {
      const ws = await store.load();
      const report = vestingScheduleReport(ws, {
        ...(grant !== undefined ? { grant } : {}),
        asOf: asOf ?? isoDate(),
      });
      return payload('captable', ws, report.lines.join('\n'), { asOf: report.asOf, grants: report.grants });
    },
  );

  registerAppTool(
    server,
    'cap_table_diff',
    {
      title: 'Cap table what-if diff',
      description:
        'Compare the saved cap table with a what-if: pass the same fields as cap_table_modeler (round, holders, safes, notes, optionGrants, secondaries, optionsGranted, optionPoolAvailable, laterRounds, exitDate, exitValue, dissolution). Omitted fields keep the saved values; holders, safes, notes, optionGrants and secondaries replace the saved lists; round replaces the saved round (null removes it) — exactly as a cap_table_modeler what-if (save: false). The before side is the saved cap table as it stands (after its saved round, if any); the after side is the same cap table with the what-if applied, through the same model. For each holder (matched by id, then by name): shares and ownership % before and after, and the change (deltaShares, deltaPct in percentage points). Also lists the holders added and removed, and totals (fully diluted shares before and after, and the net new shares issued). Text: a compact table of the holders that changed (before, after, delta), a line for the added and removed holders and the totals. structuredContent is { before, after, holders: [{ holder, beforeShares, afterShares, beforePct, afterPct, deltaShares, deltaPct }], added, removed, totals: { fullyDilutedBefore, fullyDilutedAfter, newSharesIssued } }. Read-only: nothing is saved and there is no save field.',
      inputSchema: capTableDiffSchema,
      annotations: READ_ONLY,
      _meta: { ui },
    },
    async (fields) => {
      const ws = await store.load();
      const report = capTableDiffReport(ws, fields, { asOf: isoDate() });
      return payload('captable', ws, report.lines.join('\n'), {
        before: report.before,
        after: report.after,
        holders: report.holders,
        added: report.added,
        removed: report.removed,
        totals: report.totals,
      });
    },
  );

  registerAppTool(
    server,
    'term_sheet_draft',
    {
      title: 'Draft term sheet',
      description:
        'Draft a term sheet for the next priced round as a Markdown document the founder can hand to a lawyer, plus the computed numbers. Takes the round inputs of cap_table_modeler (preMoney and investment, the amount; optional poolTopUp { shares } or { percentOfPost }, or targetPoolPct, for the option pool top-up; liquidation: { multiple, participating, participationCap, seniority }; proRataPct for the new investors\' pro rata right in later rounds; payToPlay, {} for the standard provision; investor name; roundName; closeDate for note interest) and two stated term-sheet terms: antiDilution (broad-based default, narrow-based, full-ratchet or none) and boardSeats ({ total, investor, founder?, independent? }). The draft has a header (company name from the saved profile, a [DATE] placeholder), the round (amount, pre-money, price per share, post-money, fully diluted shares before and after, new shares, option pool top-up), the ownership table before and after the round for every holder, options, converting SAFEs and notes, the unissued option pool, pro-rata purchases and the new investor, and a key terms section with one-line plain-English explanations and the current value of each term, ending with a "not legal advice" line. Every number comes from the same priced-round model as cap_table_modeler (computeCapTable; no separate math): the round replaces any saved priced round, SAFEs and notes convert in it as the modeler does, and later rounds, offers and secondary sales are left out. Anti-dilution and board seats are stated terms: the model applies anti-dilution to convertible notes, not to the round\'s preferred stock, and does not model board seats, so neither changes the ownership numbers. structuredContent is { company, round: { name, investor, preMoney, investment, postMoney, pricePerShare, newShares, fullyDilutedSharesBefore, fullyDilutedSharesAfter, poolTopUp, poolAfter, poolPctAfter }, ownership: [{ holder, kind, sharesBefore, pctBefore, sharesAfter, pctAfter }], terms: { liquidation, optionPool, antiDilution, boardSeats, proRataPct, payToPlay, payToPlayText }, warnings, markdown }. Reads the saved cap table and changes nothing (no save field). Bad inputs or a round that cannot be priced return an error.',
      inputSchema: termSheetDraftSchema,
      annotations: READ_ONLY,
      _meta: { ui },
    },
    async (fields) => {
      const ws = await store.load();
      try {
        const draft = termSheetDraftReport(ws, fields, { asOf: isoDate() });
        return payload('captable', ws, draft.markdown, {
          rawText: true,
          company: draft.company,
          round: draft.round,
          ownership: draft.ownership,
          terms: draft.terms,
          warnings: draft.warnings,
          markdown: draft.markdown,
        });
      } catch (err) {
        return fail(`Term sheet draft: cannot be computed (${err instanceof Error ? err.message : String(err)}).`);
      }
    },
  );

  registerAppTool(
    server,
    'cap_table_audit',
    {
      title: 'Cap table audit',
      description:
        'A read-only health check of the saved cap table: lists the problems a founder should fix before an investor sees it, each with a severity (error, warning or info), a short message, and the holder or field it concerns. Checks: holders with zero, negative or invalid shares; duplicate holder names (info); optionsGranted not matching the sum of the option grants; the model\'s fully diluted total and ownership percentages against the sum of its rows (percentages are flagged only when the model\'s own numbers disagree, never for display rounding); a priced round whose numbers do not reconcile (post-money, price per share, new investor shares, the new-investor and pro-rata rows, and the option pool against its percent target — a target the existing pool already exceeds is a warning); option grants whose strike is above the round price (warning), grants already fully vested (info), and exercised shares that are a separate row from a holder of the same name in the holdings list (warning); SAFEs and notes whose valuation cap is below the current pre-money (info), a valuation cap and discount both set (info), and a note whose maturity date has passed (warning); and an unissued option pool below 1% of fully diluted shares (warning). Text: findings grouped by severity (Errors, Warnings, Info) with a one-line summary ("2 errors, 1 warning, 3 info — fix the errors before sharing"), "No problems found" when clean, and a clear message on an empty cap table. structuredContent is { ok, empty, counts: { error, warning, info }, findings: [{ severity, code, message, holder?, field? }] }; ok is true when there are no errors and empty is true when the cap table has nothing to audit. Pass asOf (YYYY-MM-DD, default today) for note maturity and option vesting. Reads the saved cap table and changes nothing (no save field).',
      inputSchema: capTableAuditSchema,
      annotations: READ_ONLY,
      _meta: { ui },
    },
    async ({ asOf }) => {
      const ws = await store.load();
      const report = capTableAuditReport(ws, { asOf: asOf ?? isoDate() });
      return payload('captable', ws, report.lines.join('\n'), {
        rawText: true,
        ok: report.ok,
        empty: report.empty,
        counts: report.counts,
        findings: report.findings,
      });
    },
  );

  registerAppTool(
    server,
    'safe_scenarios',
    {
      title: 'What a SAFE or note converts to at next-round prices',
      description:
        'What one SAFE or convertible note converts to across 5 to 10 next-round pre-money valuations, using the same priced-round model as cap_table_modeler (no separate math: each valuation is a priced round on the saved cap table, the saved round replaced, later rounds and offers left out). Pick the instrument: a saved one by id or by index (0-based in the saved list: SAFEs first, then notes), or none for the first SAFE, else the first note; or give a hypothetical inline with type ("safe post-money", "safe pre-money" or "note") and amount, plus cap, discountPct, interestRatePct (note), issueDate and maturityDate as they apply, added alongside any saved SAFEs and notes. preMoneys: 1 to 10 positive next-round pre-money valuations; omit for 0.5x, 0.75x, 1x, 1.5x and 2x the instrument\'s valuation cap (so an uncapped instrument needs preMoneys). Optional investment (the next round\'s new money, more than 0) is used for ownership after the round: omitted, the saved priced round\'s investment and its pool terms and close date are reused; given, a plain round with no option pool top-up; with neither, the conversion is shown with no new money (ownership over the fully diluted cap table after conversion). Optional closeDate (YYYY-MM-DD) is the next round\'s close date, which a note\'s interest accrues to. For each valuation it returns pricePerShare (pre-money / fully diluted shares before the round), conversionPrice (the model\'s conversion price: the lower of the cap price, the discount price and the round price; a post-money SAFE at cap / post-money fully diluted), shares (converted shares), ownershipPct (fully diluted ownership after the round) and binding (cap, discount or round: which set the conversion price). Text: a heading naming the instrument, an aligned table (pre-money, price/share, conversion price, shares, ownership, binding) and notes on the model (round investment and pool terms, note interest and maturity, what binding means). structuredContent is { instrument: { source, kind, type, id, investor, amount, cap, discountPct, interestRatePct?, issueDate?, closeDate?, interest?, convertingAmount? }, scenarios: [{ preMoney, pricePerShare, conversionPrice, shares, ownershipPct, binding }], notes }. A saved cap table with no SAFE or note (or no holders with shares) returns a clear message instead of a table; bad inputs return an error. Reads the saved cap table and changes nothing (no save field).',
      inputSchema: safeScenariosSchema,
      annotations: READ_ONLY,
      _meta: { ui },
    },
    async ({ id, index, type, amount, cap, discountPct, interestRatePct, issueDate, maturityDate, preMoneys, investment, closeDate }) => {
      const ws = await store.load();
      try {
        const report = safeScenariosReport(ws, {
          ...(id !== undefined ? { id } : {}),
          ...(index !== undefined ? { index } : {}),
          ...(type !== undefined
            ? {
                hypothetical: {
                  type,
                  amount: amount!,
                  ...(cap !== undefined ? { cap } : {}),
                  ...(discountPct !== undefined ? { discountPct } : {}),
                  ...(interestRatePct !== undefined ? { interestRatePct } : {}),
                  ...(issueDate !== undefined ? { issueDate } : {}),
                  ...(maturityDate !== undefined ? { maturityDate } : {}),
                },
              }
            : {}),
          ...(preMoneys !== undefined ? { preMoneys } : {}),
          ...(investment !== undefined ? { investment } : {}),
          ...(closeDate !== undefined ? { closeDate } : {}),
        });
        return payload('captable', ws, report.lines.join('\n'), {
          rawText: true,
          instrument: report.instrument,
          scenarios: report.scenarios,
          notes: report.notes,
        });
      } catch (err) {
        return fail(`SAFE scenarios: cannot be computed (${err instanceof Error ? err.message : String(err)}).`);
      }
    },
  );
}
