/**
 * Draft term sheet for the next priced round: a Markdown document the founder can hand to a lawyer, plus the
 * numbers behind it.
 *
 * No new cap table math: the round is priced by `computeCapTable` (the same priced-round model as
 * `cap_table_modeler` and `compare_term_sheets`), applied to the saved cap table with the round the founder gave.
 * SAFEs and convertible notes on the cap table convert in the round as they do in the modeler; the ownership table
 * is the modeler's rows (holders, options, converting SAFEs and notes, the unissued pool, pro-rata purchases and the
 * new investor). The saved priced round is replaced, as in `round_scenarios` and `compare_term_sheets`; later
 * rounds, offers and secondary sales are left out.
 *
 * Anti-dilution and board seats are stated terms of the draft: the cap table model applies anti-dilution to
 * convertible notes (not to the round's preferred stock) and does not model board seats, so neither changes the
 * ownership numbers. The document says so.
 *
 * Planning model, not legal advice. All user-supplied names are escaped for Markdown.
 */
import {
  computeCapTable,
  normalizeTerms,
  ANTI_DILUTION_TYPES,
  type AntiDilution,
  type CapRowKind,
  type CapTableInput,
  type LiquidationTerms,
  type PayToPlay,
  type PoolTopUp,
  type PricedRound,
} from './captable';
import { ANTI_DILUTION_LABELS } from './rounds';
import { offerTermsText, payToPlayTermsText } from './offers';
import { fmtMoney, fmtNum, fmtPct, fmtSharePrice } from './format';

/** Placeholder for the date the founder or lawyer fills in when the draft is sent. */
export const TERM_SHEET_DATE_PLACEHOLDER = '[DATE]';

/** Proposed board composition: who designates each seat. */
export interface BoardSeats {
  /** Total directors (1 to 20). */
  total: number;
  /** Seats the new investors designate. */
  investor: number;
  /** Seats the founders designate. */
  founder: number;
  /** Independent seats. */
  independent: number;
}

/** Board seats as the caller may give them: founder or independent may be omitted and is filled from the total. */
export interface BoardSeatsInput {
  total: number;
  investor: number;
  founder?: number;
  independent?: number;
}

/** The round inputs of term_sheet_draft (the cap_table_modeler round fields plus the stated term-sheet terms). */
export interface TermSheetRoundInput {
  /** Round name, e.g. "Series A". Default: the saved round's name, else "Priced round". */
  roundName?: string;
  /** Lead investor / new money's name. Default "New investor". */
  investor?: string;
  /** Pre-money valuation (more than 0). */
  preMoney: number;
  /** New money the round raises (more than 0). */
  investment: number;
  /** Option pool top-up before the round: `{ shares }` or `{ percentOfPost }`. Omitted: no top-up. */
  poolTopUp?: PoolTopUp;
  /** Older form of the pool top-up: unissued pool as a percent of post-money fully diluted (0 to 50). */
  targetPoolPct?: number;
  /** Liquidation preference of the round's preferred stock; omitted means 1x non-participating, pari passu. */
  liquidation?: LiquidationTerms;
  /** Anti-dilution protection stated for the new preferred stock. Default 'broad-based'. Stated only (not modelled). */
  antiDilution?: AntiDilution;
  /** Proposed board composition. Stated only (not modelled). */
  boardSeats?: BoardSeatsInput;
  /** Pro rata right of the round's new investors in later rounds, in percent of their pro rata share (0 to 100). */
  proRataPct?: number;
  /** Pay-to-play provision in this round (a down-round term). */
  payToPlay?: PayToPlay;
  /** YYYY-MM-DD the round closes: notes accrue interest to it. Default: the saved round's closeDate. */
  closeDate?: string;
}

/** What the draft reads from the workspace: the company name and currency and the saved cap table. */
export interface TermSheetWorkspace {
  company?: { name?: string; currency?: string };
  capTable: CapTableInput;
}

export interface TermSheetDraftOptions {
  /** YYYY-MM-DD the option vesting is measured at (today in the app); a round closeDate takes precedence. */
  asOf?: string;
}

/** One row of the ownership table (the modeler's rows, plus an empty pool row when there is no pool). */
export interface TermSheetOwnershipRow {
  holder: string;
  kind: CapRowKind;
  sharesBefore: number;
  pctBefore: number;
  sharesAfter: number;
  pctAfter: number;
}

/** The round numbers, every figure from `computeCapTable`. */
export interface TermSheetRoundNumbers {
  name: string;
  investor: string;
  preMoney: number;
  investment: number;
  postMoney: number;
  pricePerShare: number;
  /** Every share the round sells (the new investors' and any pro rata purchases). */
  newShares: number;
  fullyDilutedSharesBefore: number;
  fullyDilutedSharesAfter: number;
  /** New unallocated option shares the top-up created. */
  poolTopUp: number;
  /** Unissued option pool after the round (shares). */
  poolAfter: number;
  /** Unissued option pool after the round, percent of post-money fully diluted. */
  poolPctAfter: number;
}

/** The key terms stated in the draft, with their normalised values. */
export interface TermSheetKeyTerms {
  liquidation: { multiple: number; participating: boolean; participationCap: number | null; seniority: number; text: string };
  optionPool: { topUpShares: number; percentOfPost: number | null; text: string };
  antiDilution: { type: AntiDilution; label: string; modelled: boolean };
  boardSeats: BoardSeats | null;
  proRataPct: number | null;
  payToPlay: PayToPlay | null;
  payToPlayText: string;
}

export interface TermSheetDraft {
  company: string;
  currency: string;
  datePlaceholder: string;
  round: TermSheetRoundNumbers;
  ownership: TermSheetOwnershipRow[];
  terms: TermSheetKeyTerms;
  warnings: string[];
  markdown: string;
}

const POOL_LABEL = 'Option pool (unissued)';

const oneLine = (s: unknown): string => String(s ?? '').replace(/\s+/g, ' ').trim();

/**
 * Text for Markdown: runs of whitespace collapse, `& < >` become entities (no raw HTML or script), and Markdown
 * punctuation that can change meaning (`\ ` ` * _ [ ] | ~ #`) is backslash-escaped, so a company or holder name
 * like `Acme *Labs* [Inc.]` renders literally.
 */
function mdText(s: unknown): string {
  return oneLine(s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/([\\`*_[\]|~#])/g, '\\$1');
}

/** A Markdown table cell: `mdText` (which already escapes pipes). */
const mdCell = (s: unknown): string => mdText(s);

/** Normalises the board seats and checks they add up (the schema checks the same for the model). */
export function normalizeBoardSeats(input: BoardSeatsInput): BoardSeats {
  const { total, investor, founder, independent } = input;
  const whole = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v);
  if (!whole(total) || total < 1 || total > 20) throw new Error('boardSeats.total must be a whole number of directors from 1 to 20.');
  if (!whole(investor) || investor < 0 || investor > 20) throw new Error('boardSeats.investor must be a whole number from 0 to 20.');
  if (investor > total) throw new Error(`boardSeats.investor (${investor}) cannot be more than total (${total}).`);
  for (const [key, value] of [['founder', founder], ['independent', independent]] as const) {
    if (value !== undefined && (!whole(value) || value < 0 || value > 20)) throw new Error(`boardSeats.${key} must be a whole number from 0 to 20.`);
  }
  let founderSeats: number;
  let independentSeats: number;
  if (founder !== undefined && independent !== undefined) {
    if (founder + investor + independent !== total) {
      throw new Error(`boardSeats founder + investor + independent (${founder + investor + independent}) must equal total (${total}).`);
    }
    founderSeats = founder;
    independentSeats = independent;
  } else if (founder !== undefined) {
    independentSeats = total - investor - founder;
    if (independentSeats < 0) throw new Error(`boardSeats founder (${founder}) + investor (${investor}) cannot be more than total (${total}).`);
    founderSeats = founder;
  } else if (independent !== undefined) {
    founderSeats = total - investor - independent;
    if (founderSeats < 0) throw new Error(`boardSeats independent (${independent}) + investor (${investor}) cannot be more than total (${total}).`);
    independentSeats = independent;
  } else {
    founderSeats = total - investor;
    independentSeats = 0;
  }
  return { total, investor, founder: founderSeats, independent: independentSeats };
}

const ANTI_DILUTION_TEXT: Record<AntiDilution, string> = {
  'broad-based':
    "If a later round is priced below this round's price per share, the investor's conversion price is lowered on a broad-based weighted-average basis (counting all shares and options outstanding), so it receives more shares when it converts.",
  'narrow-based':
    "If a later round is priced below this round's price per share, the investor's conversion price is lowered on a narrow-based weighted-average basis (counting issued shares only), which gives it more shares than the broad-based formula.",
  'full-ratchet':
    "If a later round is priced below this round's price per share, the investor's conversion price drops all the way to the new lower price, the harshest form for founders.",
  none: "No anti-dilution protection: the investor's conversion price stays at this round's price per share.",
};

const antiDilutionLabel = (t: AntiDilution): string => (t === 'none' ? 'None' : ANTI_DILUTION_LABELS[t]);

function liquidationExplanation(t: ReturnType<typeof normalizeTerms>): string {
  const multiple = t.multiple === 1 ? '1x its money' : `${t.multiple}x its money`;
  let text: string;
  if (t.multiple === 0) {
    text = 'No liquidation preference: in a sale or wind-up the investor is paid only as a common shareholder.';
  } else if (!t.participating) {
    text = `In a sale or wind-up the investor takes the greater of ${multiple} back or its as-converted common share, so it does not double-dip.`;
  } else if (Number.isFinite(t.capMultiple)) {
    text = `In a sale or wind-up the investor takes ${multiple} back and then shares the remaining proceeds with common holders, up to a total of ${t.capMultiple}x its money (above that it converts to common).`;
  } else {
    text = `In a sale or wind-up the investor takes ${multiple} back and then also shares the remaining proceeds with common holders (uncapped participation).`;
  }
  if (t.seniority !== 0) text += ` Seniority ${t.seniority}: it is paid before series with lower seniority.`;
  return text;
}

/** One key term of the draft: its name, its current value and the plain-English note that explains it. */
export interface TermSheetKeyTermNote {
  name: string;
  value: string;
  note: string;
}

/**
 * The key terms in the order the draft states them, each with its plain-English note. Shared by the Markdown draft
 * and the view's draft panel, so both say the same thing (structured `terms` carries the values, not the notes).
 */
export function termSheetKeyTermNotes(terms: TermSheetKeyTerms): TermSheetKeyTermNote[] {
  const liquidation = {
    multiple: terms.liquidation.multiple,
    participating: terms.liquidation.participating,
    capMultiple: terms.liquidation.participationCap ?? Infinity,
    seniority: terms.liquidation.seniority,
  };
  const poolNote =
    terms.optionPool.topUpShares > 0
      ? "New unallocated option shares are reserved for future hires before the round closes; existing holders bear the dilution and the new investor's ownership is unchanged."
      : 'No new option shares are created before this round; the unissued pool stays as it is on the cap table.';
  const plural = (n: number, one: string, many = `${one}s`): string => `${n} ${n === 1 ? one : many}`;
  const bs = terms.boardSeats;
  const boardValue = bs
    ? `${plural(bs.total, 'director')} (${plural(bs.investor, 'new investor')}, ${plural(bs.founder, 'founder')}, ${bs.independent} independent)`
    : 'not specified';
  const boardNote = bs
    ? `The board hires and fires the CEO and approves major decisions; the new investors designate ${bs.investor} of ${bs.total} seats.`
    : 'The board hires and fires the CEO and approves major decisions; state the board size and who designates each seat in the term sheet.';
  const proRataPct = terms.proRataPct;
  const proRataValue =
    proRataPct === null
      ? 'none'
      : proRataPct === 100
        ? 'full pro rata (100% of its pro rata share in later rounds)'
        : `${fmtPct(proRataPct)} of its pro rata share in later rounds`;
  const proRataNote =
    proRataPct === null || proRataPct === 0
      ? 'The right to buy a share of later priced rounds to keep one\'s ownership percentage; this draft gives the new investor no pro rata right.'
      : proRataPct === 100
        ? 'The investor may buy its full pro rata share of each later priced round to keep its ownership percentage.'
        : `The investor may buy ${fmtPct(proRataPct)} of its pro rata share of each later priced round.`;
  const payToPlayNote =
    terms.payToPlay === null
      ? 'No pay-to-play provision: existing preferred holders keep their liquidation preference even if they do not participate in a down round.'
      : 'In a down round, existing preferred holders who do not buy their pro rata share lose their liquidation preference and convert; those who participate keep their preferred stock and buy their share.';
  return [
    { name: 'Liquidation preference', value: terms.liquidation.text, note: liquidationExplanation(liquidation) },
    { name: 'Option pool', value: terms.optionPool.text, note: poolNote },
    { name: 'Anti-dilution', value: terms.antiDilution.label, note: ANTI_DILUTION_TEXT[terms.antiDilution.type] ?? '' },
    { name: 'Board seats', value: boardValue, note: boardNote },
    { name: 'Pro rata rights', value: proRataValue, note: proRataNote },
    { name: 'Pay-to-play', value: terms.payToPlayText, note: payToPlayNote },
  ];
}

/**
 * Builds the draft term sheet for a priced round on the saved cap table: the round numbers and ownership table from
 * `computeCapTable` (no separate math), the key terms with one-line plain-English explanations and their current
 * values, and the Markdown document. Throws a clear Error when the round cannot be priced (no shareholders, bad
 * board seats, invalid anti-dilution, a pool top-up too large, SAFEs that would take 95% or more, ...).
 */
export function buildTermSheetDraft(ws: TermSheetWorkspace, input: TermSheetRoundInput, opts: TermSheetDraftOptions = {}): TermSheetDraft {
  const company = oneLine(ws.company?.name) || 'My company';
  const currency = (ws.company?.currency || 'USD').trim() || 'USD';
  const capTable = ws.capTable ?? { holders: [] };
  const savedRound = capTable.round ?? null;
  const { laterRounds: _later, offers: _offers, secondaries: _secondaries, ...base } = capTable as CapTableInput & { offers?: unknown };

  if (typeof input?.preMoney !== 'number' || !Number.isFinite(input.preMoney) || !(input.preMoney > 0)) {
    throw new Error(`preMoney must be a positive number (more than 0 and finite); got ${String(input?.preMoney)}.`);
  }
  if (typeof input?.investment !== 'number' || !Number.isFinite(input.investment) || !(input.investment > 0)) {
    throw new Error(`investment must be a positive number (more than 0 and finite); got ${String(input?.investment)}.`);
  }
  const antiDilution: AntiDilution = input.antiDilution ?? 'broad-based';
  if (!ANTI_DILUTION_TYPES.includes(antiDilution)) {
    throw new Error(`antiDilution must be one of ${ANTI_DILUTION_TYPES.join(', ')} (got ${JSON.stringify(input.antiDilution)}).`);
  }
  const boardSeats = input.boardSeats !== undefined ? normalizeBoardSeats(input.boardSeats) : null;
  const proRataPct = input.proRataPct;
  if (proRataPct !== undefined && (typeof proRataPct !== 'number' || !Number.isFinite(proRataPct) || proRataPct < 0 || proRataPct > 100)) {
    throw new Error(`proRataPct must be a number from 0 to 100; got ${String(proRataPct)}.`);
  }
  if (input.poolTopUp !== undefined && input.targetPoolPct !== undefined && input.targetPoolPct > 0) {
    throw new Error('Give either poolTopUp or targetPoolPct, not both.');
  }

  const roundName = oneLine(input.roundName) || oneLine(savedRound?.name) || 'Priced round';
  const investor = oneLine(input.investor) || 'New investor';
  const closeDate = input.closeDate ?? savedRound?.closeDate;
  const round: PricedRound = {
    name: roundName,
    investor,
    preMoney: input.preMoney,
    investment: input.investment,
    ...(input.poolTopUp !== undefined ? { poolTopUp: input.poolTopUp } : {}),
    ...(input.targetPoolPct !== undefined ? { targetPoolPct: input.targetPoolPct } : {}),
    ...(input.liquidation !== undefined ? { liquidation: input.liquidation } : {}),
    ...(proRataPct !== undefined ? { proRataPct } : {}),
    ...(input.payToPlay !== undefined ? { payToPlay: input.payToPlay } : {}),
    ...(closeDate !== undefined ? { closeDate } : {}),
  };

  const result = computeCapTable({ ...base, round, currency, ...(opts.asOf ? { asOf: opts.asOf } : {}) });
  if (!result.hasRound || result.pricePerShare === null || result.postMoney === null) {
    throw new Error('The round could not be priced: give a positive preMoney and investment.');
  }

  // The modeler's rows, plus an empty pool row when there is no pool at all (the ownership table always shows it).
  const ownership: TermSheetOwnershipRow[] = result.rows.map((row) => ({
    holder: row.name,
    kind: row.kind,
    sharesBefore: row.sharesBefore,
    pctBefore: row.pctBefore,
    sharesAfter: row.sharesAfter,
    pctAfter: row.pctAfter,
  }));
  if (!ownership.some((r) => r.kind === 'pool')) {
    const pool: TermSheetOwnershipRow = { holder: POOL_LABEL, kind: 'pool', sharesBefore: 0, pctBefore: 0, sharesAfter: 0, pctAfter: 0 };
    const at = ownership.findIndex((r) => r.kind === 'new-investor');
    if (at < 0) ownership.push(pool);
    else ownership.splice(at, 0, pool);
  }
  const poolRow = ownership.find((r) => r.kind === 'pool')!;

  const terms = normalizeTerms(input.liquidation);
  const liquidationText = offerTermsText(input.liquidation);
  const participationCap = terms.participating && Number.isFinite(terms.capMultiple) ? terms.capMultiple : null;
  const percentOfPost = input.poolTopUp?.percentOfPost ?? (input.targetPoolPct !== undefined ? input.targetPoolPct : null);
  const poolValueText =
    result.poolTopUp > 0
      ? percentOfPost !== null
        ? `${fmtPct(percentOfPost)} of post-money fully diluted (${fmtNum(result.poolTopUp)} new shares)`
        : `${fmtNum(result.poolTopUp)} new shares (${fmtPct(poolRow.pctAfter)} of post-money fully diluted)`
      : 'none';
  const payToPlayText = payToPlayTermsText(input.payToPlay);

  const roundNumbers: TermSheetRoundNumbers = {
    name: roundName,
    investor,
    preMoney: result.preMoney!,
    investment: input.investment,
    postMoney: result.postMoney,
    pricePerShare: result.pricePerShare,
    newShares: result.newInvestorShares,
    fullyDilutedSharesBefore: result.totalBefore,
    fullyDilutedSharesAfter: result.totalAfter,
    poolTopUp: result.poolTopUp,
    poolAfter: poolRow.sharesAfter,
    poolPctAfter: poolRow.pctAfter,
  };

  const keyTerms: TermSheetKeyTerms = {
    liquidation: { multiple: terms.multiple, participating: terms.participating, participationCap, seniority: terms.seniority, text: liquidationText },
    optionPool: { topUpShares: result.poolTopUp, percentOfPost, text: poolValueText },
    antiDilution: { type: antiDilution, label: antiDilutionLabel(antiDilution), modelled: false },
    boardSeats,
    proRataPct: proRataPct ?? null,
    payToPlay: input.payToPlay ?? null,
    payToPlayText,
  };

  // Warnings that matter to the founder; the founder-tracking note is about the view, not the term sheet.
  const warnings = result.warnings.filter((w) => !w.startsWith('No holder is marked as a founder'));

  const lines: string[] = [];
  lines.push(`# Term Sheet — ${mdText(company)}`, '');
  lines.push(`**Company:** ${mdText(company)}  `);
  lines.push(`**Date:** ${TERM_SHEET_DATE_PLACEHOLDER}  `);
  lines.push('**Status:** Draft for discussion purposes only — confidential', '');

  lines.push('## The round', '');
  lines.push('| Term | Value |', '|---|---|');
  const row = (label: string, value: string): void => void lines.push(`| ${label} | ${value} |`);
  row('Round', mdCell(roundName));
  row('Investor', mdCell(investor));
  row('Amount', fmtMoney(input.investment, currency));
  row('Pre-money valuation', fmtMoney(result.preMoney!, currency));
  row('Price per share', fmtSharePrice(result.pricePerShare, currency));
  row('Post-money valuation', fmtMoney(result.postMoney, currency));
  row('Fully diluted shares before', fmtNum(result.totalBefore));
  row('Fully diluted shares after', fmtNum(result.totalAfter));
  row('New shares issued', fmtNum(result.newInvestorShares));
  row('Option pool top-up', mdCell(poolValueText));
  lines.push('');

  lines.push('## Ownership', '');
  lines.push('| Holder | Shares before | % before | Shares after | % after |');
  lines.push('|---|---:|---:|---:|---:|');
  for (const r of ownership) {
    lines.push(`| ${mdCell(r.holder)} | ${fmtNum(r.sharesBefore)} | ${fmtPct(r.pctBefore)} | ${fmtNum(r.sharesAfter)} | ${fmtPct(r.pctAfter)} |`);
  }
  lines.push(`| **Total** | ${fmtNum(result.totalBefore)} | 100% | ${fmtNum(result.totalAfter)} | 100% |`);
  lines.push('');

  const converting = [
    ...result.safeConversions.filter((s) => s.shares > 0).map((s) => `${mdText(s.investor)} (SAFE, ${fmtNum(s.shares)} shares)`),
    ...result.noteConversions.filter((n) => n.shares > 0).map((n) => `${mdText(n.investor)} (note, ${fmtNum(n.shares)} shares)`),
  ];
  if (converting.length) lines.push(`- SAFEs and notes converting in this round: ${converting.join('; ')}.`, '');

  lines.push('## Key terms', '');
  for (const t of termSheetKeyTermNotes(keyTerms)) lines.push(`- **${mdCell(t.name)} — ${mdCell(t.value)}:** ${t.note}`);
  lines.push('');

  const notes: string[] = [];
  if (savedRound) {
    notes.push(
      `The saved priced round (${mdText(savedRound.name || 'Priced round')}) is replaced by this draft: the ownership above is this round on the cap table before any priced round.`,
    );
  }
  notes.push(
    'Anti-dilution and board seats are stated terms: the cap table model applies anti-dilution to convertible notes, not to this round\'s preferred stock, and does not model board seats, so neither changes the ownership numbers.',
  );
  for (const w of warnings) notes.push(mdText(w));
  lines.push('Notes:', ...notes.map((n) => `- ${n}`), '');

  lines.push('---', '');
  lines.push(
    '*This is a draft term sheet for discussion purposes only. It is not legal advice; have a lawyer review it before sharing or signing.*',
    '',
  );

  return {
    company,
    currency,
    datePlaceholder: TERM_SHEET_DATE_PLACEHOLDER,
    round: roundNumbers,
    ownership,
    terms: keyTerms,
    warnings,
    markdown: lines.join('\n'),
  };
}
