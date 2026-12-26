/**
 * Safe and convertible-note scenarios (2026-12-26, round 38): what one SAFE or note converts to at several
 * next-round pre-money valuations.
 *
 * No new conversion math: every scenario is a priced round on the saved cap table run through `computeCapTable`,
 * exactly as `round_scenarios` does, and the instrument's conversion price, converted shares, ownership after the
 * round and the binding term (`cap`, `discount` or `round`) come straight from its `safeConversions` / `noteConversions`
 * entry (`price`, `shares`, `pctAfter`, `basis`); `pricePerShare` is the result's round price.
 *
 * The instrument is one saved SAFE or note (by `id` or 0-based `index` in the list of SAFEs then notes; with
 * neither, the first SAFE, else the first note), or a hypothetical given inline (`hypothetical: { type, amount,
 * cap?, discountPct?, interestRatePct?, issueDate?, maturityDate? }`) added alongside any saved SAFEs and notes.
 * The round at each pre-money is:
 * - the saved priced round's other terms (investment, option pool top-up / target, close date), with `preMoney`
 *   replaced by the scenario's, when `investment` is omitted and a saved round exists — so at the saved round's
 *   pre-money the scenario reproduces `computeCapTable` on the saved cap table;
 * - a plain round with `investment` (given, or the saved round's) when `investment` is given (no pool top-up);
 * - the cap table right after conversion, with no new money, when neither is available (the model is run with a
 *   negligible investment so the round price and conversion are those of the pre-money fully diluted cap table).
 * As in `roundScenarios`, later rounds and offers are left out and the saved round is replaced. Planning model,
 * not legal advice. Read-only: the input is not mutated.
 */
import {
  computeCapTable,
  MAX_POOL_TOP_UP_PCT,
  type CapTableInput,
  type ConvertibleNote,
  type PricedRound,
  type Safe,
  type SafeBasis,
} from './captable';
import { fmtMoney, fmtPct } from './format';

/** Most pre-money valuations `safeScenarios` (and the safe_scenarios tool) compares at once. */
export const MAX_SAFE_SCENARIO_PREMONEYS = 10;

/** What a hypothetical instrument is: a post-money or pre-money SAFE, or a convertible note. */
export type SafeScenarioType = 'safe post-money' | 'safe pre-money' | 'note';
export const SAFE_SCENARIO_TYPES: readonly SafeScenarioType[] = ['safe post-money', 'safe pre-money', 'note'];

/** Default valuation points around the cap: 0.5x, 0.75x, 1x, 1.5x, 2x. */
export const SAFE_SCENARIO_CAP_MULTIPLES: readonly number[] = [0.5, 0.75, 1, 1.5, 2];

/** What binds the conversion price at one valuation: the cap, the discount, or the round price itself. */
export type SafeScenarioBinding = 'cap' | 'discount' | 'round';

/** The instrument the scenarios are for (a saved SAFE or note, or the hypothetical). */
export interface SafeScenarioInstrument {
  source: 'saved' | 'hypothetical';
  kind: 'safe' | 'note';
  type: SafeScenarioType;
  /** The saved SAFE's or note's id (or its list default `safe-N` / `note-N`); null for a hypothetical. */
  id: string | null;
  investor: string;
  /** The SAFE's purchase amount or the note's principal. */
  amount: number;
  /** Valuation cap, or null when uncapped. */
  cap: number | null;
  /** Discount to the round price in percent, or null when none. */
  discountPct: number | null;
  /** Note only: annual interest rate in percent (0 when none). */
  interestRatePct?: number;
  /** Note only: YYYY-MM-DD interest accrues from. */
  issueDate?: string | null;
  /** Note only: the round close date interest accrues to (null when not set). */
  closeDate?: string | null;
  /** Note only: interest accrued to the close date (0 without the dates). */
  interest?: number;
  /** Note only: principal + interest, what converts. */
  convertingAmount?: number;
}

/** One valuation's conversion of the instrument. */
export interface SafeScenario {
  preMoney: number;
  /** The round price implied by the pre-money: preMoney / fully diluted shares before the round. */
  pricePerShare: number;
  /** The instrument's conversion price (the model's conversion price: lower of cap, discount and round price). */
  conversionPrice: number;
  /** Shares the instrument converts into. */
  shares: number;
  /** Ownership after the round, in percent of the fully diluted cap table (the model's `pctAfter`). */
  ownershipPct: number;
  /** Which term set the conversion price. */
  binding: SafeScenarioBinding;
}

/** The hypothetical instrument given inline. */
export interface SafeScenarioHypothetical {
  type: SafeScenarioType;
  /** SAFE purchase amount or note principal (more than 0). */
  amount: number;
  /** Valuation cap (0 or omitted = uncapped). */
  cap?: number;
  /** Discount to the round price in percent (0 to 90). */
  discountPct?: number;
  /** Note only: annual interest rate in percent (0 to 100). */
  interestRatePct?: number;
  /** Note only: YYYY-MM-DD interest accrues from. */
  issueDate?: string;
  /** Note only: YYYY-MM-DD the note is due. */
  maturityDate?: string;
}

/** Options for `safeScenarios`. Everything is optional; no arguments models the first SAFE (else the first note). */
export interface SafeScenariosOptions {
  /** A saved SAFE or note id. */
  id?: string;
  /** 0-based position in the saved list: SAFEs first, then notes. */
  index?: number;
  /** A hypothetical instrument given inline (cannot be combined with `id` or `index`). */
  hypothetical?: SafeScenarioHypothetical;
  /** Pre-money valuations to try, 1 to `MAX_SAFE_SCENARIO_PREMONEYS` positive finite numbers. Default: 0.5x, 0.75x, 1x, 1.5x and 2x the instrument's cap. */
  preMoneys?: readonly number[];
  /** The next round's new money (more than 0). Omitted: the saved round's investment if there is one; otherwise no new money. */
  investment?: number;
  /** YYYY-MM-DD the next round closes (a note's interest accrues to it; overrides a saved round's close date). */
  closeDate?: string;
  /** Currency code for the notes' text. */
  currency?: string;
}

/** The result: the instrument, one scenario per valuation, and plain-English notes on the model. */
export interface SafeScenariosResult {
  instrument: SafeScenarioInstrument | null;
  scenarios: SafeScenario[];
  notes: string[];
}

const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

function checkDate(what: string, date: string | undefined, required = false): string | undefined {
  if (date === undefined) {
    if (required) throw new Error(`${what} is required (YYYY-MM-DD).`);
    return undefined;
  }
  if (typeof date !== 'string') throw new Error(`${what} must be a YYYY-MM-DD date; got ${String(date)}.`);
  const d = date.trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(d) || !Number.isFinite(Date.parse(`${d}T00:00:00Z`)) || new Date(`${d}T00:00:00Z`).toISOString().slice(0, 10) !== d) {
    throw new Error(`${what} must be a real YYYY-MM-DD calendar date; got "${date}".`);
  }
  const year = Number(d.slice(0, 4));
  if (year < 1970 || year > 2100) throw new Error(`${what} must be from 1970-01-01 to 2100-12-31; got ${d}.`);
  return d;
}

/** One saved SAFE or note that takes part in a conversion. */
type SavedEntry =
  | { kind: 'safe'; at: number; id: string; investor: string; raw: Safe }
  | { kind: 'note'; at: number; id: string; investor: string; raw: ConvertibleNote };

/**
 * The instrument a call picks: one of the saved SAFEs and notes (effective ids `safe-N` / `note-N` when the
 * saved row has no id), or the hypothetical appended to the matching list.
 */
interface Picked {
  kind: 'safe' | 'note';
  /** Position in the model's conversion list (SAFEs with amount > 0, or notes with principal > 0). */
  at: number;
  source: 'saved' | 'hypothetical';
  id: string | null;
  investor: string;
  amount: number;
  cap: number;
  discountPct: number;
  type: SafeScenarioType;
  note?: { interestRatePct: number; issueDate?: string; maturityDate?: string };
  /** The cap table with the hypothetical appended (a copy), or the original. */
  capTable: CapTableInput;
}

export function safeScenarios(rawInput: CapTableInput, opts: SafeScenariosOptions = {}): SafeScenariosResult {
  const input = rawInput ?? {};
  const currency = opts.currency || input.currency || 'USD';
  const o = opts ?? {};
  const hasHypo = o.hypothetical !== undefined && o.hypothetical !== null;
  if (hasHypo && (o.id !== undefined || o.index !== undefined)) {
    throw new Error('Give either a saved SAFE or note (id or index) or a hypothetical (type, amount, ...), not both.');
  }
  if (o.id !== undefined && o.index !== undefined) throw new Error('Give id or index, not both.');

  // Validate the shared options first, so every call gets the same clear message.
  let preMoneys: number[] | undefined;
  if (o.preMoneys !== undefined) {
    if (!Array.isArray(o.preMoneys)) throw new Error('preMoneys must be a list of 1 to 10 positive numbers.');
    if (o.preMoneys.length === 0) throw new Error('Pass at least one pre-money valuation (1 to 10 positive numbers).');
    if (o.preMoneys.length > MAX_SAFE_SCENARIO_PREMONEYS) {
      throw new Error(`At most ${MAX_SAFE_SCENARIO_PREMONEYS} pre-money valuations can be compared at once (got ${o.preMoneys.length}).`);
    }
    o.preMoneys.forEach((pm, i) => {
      if (!isNum(pm) || !(pm > 0)) throw new Error(`preMoneys[${i}] must be a positive number (more than 0 and finite); got ${String(pm)}.`);
      if (pm > 1e15) throw new Error(`preMoneys[${i}] must be at most 1e15; got ${pm}.`);
    });
    preMoneys = [...o.preMoneys];
  }
  if (o.investment !== undefined) {
    if (!isNum(o.investment) || !(o.investment > 0)) throw new Error(`investment must be a positive number (more than 0 and finite); got ${String(o.investment)}.`);
    if (o.investment > 1e15) throw new Error(`investment must be at most 1e15; got ${o.investment}.`);
  }
  const closeDateOpt = checkDate('closeDate', o.closeDate);
  if (o.index !== undefined) {
    if (!Number.isInteger(o.index) || o.index < 0) throw new Error(`index must be a whole number from 0 up; got ${String(o.index)}.`);
  }

  const savedSafes = (input.safes ?? []).filter((s): s is Safe => !!s && isNum(s.amount) && s.amount > 0);
  const savedNotes = (input.notes ?? []).filter((n): n is ConvertibleNote => !!n && isNum(n.principal) && n.principal > 0);
  const entries: SavedEntry[] = [
    ...savedSafes.map((raw, i): SavedEntry => ({ kind: 'safe', at: i, id: raw.id || `safe-${i + 1}`, investor: raw.investor || `SAFE ${i + 1}`, raw })),
    ...savedNotes.map((raw, i): SavedEntry => ({ kind: 'note', at: i, id: raw.id || `note-${i + 1}`, investor: raw.investor || `Note ${i + 1}`, raw })),
  ];

  const holdersWithShares = (input.holders ?? []).some((h) => h && isNum(h.shares) && h.shares > 0);
  const capTableEmpty = !holdersWithShares && entries.length === 0;

  let picked: Picked | null = null;
  if (hasHypo) {
    const h = o.hypothetical as SafeScenarioHypothetical;
    if (!SAFE_SCENARIO_TYPES.includes(h.type)) {
      throw new Error(`type must be one of ${SAFE_SCENARIO_TYPES.join(', ')}; got "${String(h.type)}".`);
    }
    if (!isNum(h.amount) || !(h.amount > 0)) throw new Error(`amount must be a positive number (more than 0 and finite); got ${String(h.amount)}.`);
    if (h.amount > 1e15) throw new Error(`amount must be at most 1e15; got ${h.amount}.`);
    const cap = h.cap ?? 0;
    if (!isNum(cap) || cap < 0) throw new Error(`cap must be 0 or more (0 = uncapped); got ${String(h.cap)}.`);
    const discountPct = h.discountPct ?? 0;
    if (!isNum(discountPct) || discountPct < 0 || discountPct > 90) throw new Error(`discountPct must be from 0 to 90 (percent); got ${String(h.discountPct)}.`);
    const issueDate = checkDate('issueDate', h.issueDate);
    const maturityDate = checkDate('maturityDate', h.maturityDate);
    if (issueDate && maturityDate && Date.parse(`${maturityDate}T00:00:00Z`) < Date.parse(`${issueDate}T00:00:00Z`)) {
      throw new Error(`maturityDate (${maturityDate}) is before issueDate (${issueDate}).`);
    }
    if (h.type !== 'note' && h.interestRatePct !== undefined) throw new Error('interestRatePct only applies to a note (type "note").');
    const interestRatePct = h.interestRatePct ?? 0;
    if (!isNum(interestRatePct) || interestRatePct < 0 || interestRatePct > 100) {
      throw new Error(`interestRatePct must be from 0 to 100 (percent); got ${String(h.interestRatePct)}.`);
    }
    if (h.type === 'note') {
      const investor = 'Hypothetical note';
      const note: ConvertibleNote = {
        investor,
        principal: h.amount,
        ...(interestRatePct > 0 ? { interestRatePct } : {}),
        ...(issueDate ? { issueDate } : {}),
        ...(maturityDate ? { maturityDate } : {}),
        ...(cap > 0 ? { cap } : {}),
        ...(discountPct > 0 ? { discountPct } : {}),
      };
      picked = {
        kind: 'note',
        at: savedNotes.length,
        source: 'hypothetical',
        id: null,
        investor,
        amount: h.amount,
        cap,
        discountPct,
        type: 'note',
        note: { interestRatePct, ...(issueDate ? { issueDate } : {}), ...(maturityDate ? { maturityDate } : {}) },
        capTable: { ...input, notes: [...(input.notes ?? []), note] },
      };
    } else {
      const investor = h.type === 'safe pre-money' ? 'Hypothetical pre-money SAFE' : 'Hypothetical post-money SAFE';
      const safe: Safe = {
        investor,
        amount: h.amount,
        kind: h.type === 'safe pre-money' ? 'pre-money' : 'post-money',
        ...(cap > 0 ? { cap } : {}),
        ...(discountPct > 0 ? { discountPct } : {}),
      };
      picked = {
        kind: 'safe',
        at: savedSafes.length,
        source: 'hypothetical',
        id: null,
        investor,
        amount: h.amount,
        cap,
        discountPct,
        type: h.type,
        capTable: { ...input, safes: [...(input.safes ?? []), safe] },
      };
    }
  } else if (entries.length === 0) {
    return {
      instrument: null,
      scenarios: [],
      notes: [
        capTableEmpty
          ? 'The cap table is empty: no holders, SAFEs or notes. Add holders and a SAFE or note in cap_table_modeler first, or pass a hypothetical (type, amount, cap).'
          : 'No SAFE or convertible note on the saved cap table. Add one in cap_table_modeler, or pass a hypothetical (type, amount, cap).',
      ],
    };
  } else {
    let entry: SavedEntry;
    if (o.id !== undefined) {
      const want = String(o.id).trim();
      if (!want) throw new Error('id must not be blank.');
      const matches = entries.filter((e) => e.id === want || (e.raw.id ?? '') === want);
      if (matches.length === 0) {
        throw new Error(`No SAFE or note with id "${want}" on the saved cap table. Saved: ${entries.map((e) => `${e.id} (${e.kind})`).join(', ')}.`);
      }
      if (matches.length > 1) throw new Error(`Both a SAFE and a note use id "${want}"; pass index to choose (${entries.map((e, k) => `${k} = ${e.id} (${e.kind})`).join(', ')}).`);
      entry = matches[0]!;
    } else if (o.index !== undefined) {
      if (o.index >= entries.length) {
        const nS = savedSafes.length;
        const nN = savedNotes.length;
        throw new Error(`index ${o.index} is out of range: the saved cap table has ${nS} SAFE${nS === 1 ? '' : 's'} and ${nN} note${nN === 1 ? '' : 's'} (index 0 to ${entries.length - 1}).`);
      }
      entry = entries[o.index]!;
    } else {
      entry = entries.find((e) => e.kind === 'safe') ?? entries[0]!;
    }
    if (entry.kind === 'safe') {
      const raw = entry.raw;
      picked = {
        kind: 'safe',
        at: entry.at,
        source: 'saved',
        id: entry.id,
        investor: entry.investor,
        amount: raw.amount,
        cap: isNum(raw.cap) && raw.cap > 0 ? raw.cap : 0,
        discountPct: isNum(raw.discountPct) ? Math.min(90, Math.max(0, raw.discountPct)) : 0,
        type: raw.kind === 'pre-money' ? 'safe pre-money' : 'safe post-money',
        capTable: input,
      };
    } else {
      const raw = entry.raw;
      picked = {
        kind: 'note',
        at: entry.at,
        source: 'saved',
        id: entry.id,
        investor: entry.investor,
        amount: raw.principal,
        cap: isNum(raw.cap) && raw.cap > 0 ? raw.cap : 0,
        discountPct: isNum(raw.discountPct) ? Math.min(90, Math.max(0, raw.discountPct)) : 0,
        type: 'note',
        note: {
          interestRatePct: isNum(raw.interestRatePct) ? Math.min(100, Math.max(0, raw.interestRatePct)) : 0,
          ...(raw.issueDate ? { issueDate: raw.issueDate } : {}),
          ...(raw.maturityDate ? { maturityDate: raw.maturityDate } : {}),
        },
        capTable: input,
      };
    }
  }

  // Default valuations around the cap; a valuation range is required without a cap.
  const savedRound = input.round && isNum(input.round.preMoney) && input.round.preMoney > 0 && isNum(input.round.investment) && input.round.investment > 0 ? input.round : null;
  let valuations: number[];
  if (preMoneys !== undefined) {
    valuations = preMoneys;
  } else if (picked.cap > 0) {
    valuations = SAFE_SCENARIO_CAP_MULTIPLES.map((m) => picked!.cap * m);
  } else {
    throw new Error(`Pass preMoneys: this ${picked.kind === 'note' ? 'note' : 'SAFE'} has no valuation cap to build the default 0.5x / 0.75x / 1x / 1.5x / 2x range around.`);
  }

  const roundCloseDate = closeDateOpt ?? (savedRound?.closeDate ? checkDate("the saved round's closeDate", savedRound.closeDate) : undefined);
  const { laterRounds: _later, offers: _offers, ...rest } = picked.capTable as CapTableInput & { offers?: unknown };
  const explicitInvestment = o.investment;
  const investment = explicitInvestment ?? (savedRound ? savedRound.investment : undefined);

  const scenarioRound = (preMoney: number): PricedRound => {
    if (investment !== undefined && explicitInvestment !== undefined) {
      // A plain next round with the given money: no option pool top-up.
      return {
        name: savedRound?.name || 'Next round',
        investor: savedRound?.investor || 'New investor',
        preMoney,
        investment,
        ...(roundCloseDate ? { closeDate: roundCloseDate } : {}),
      };
    }
    if (savedRound) {
      // The saved round's model at a new pre-money (its investment, pool top-up / target and close date).
      const sr = savedRound;
      const poolTopUp = sr.poolTopUp && (isNum(sr.poolTopUp.shares) || isNum(sr.poolTopUp.percentOfPost))
        ? { ...(isNum(sr.poolTopUp.shares) ? { shares: sr.poolTopUp.shares } : {}), ...(isNum(sr.poolTopUp.percentOfPost) ? { percentOfPost: Math.min(MAX_POOL_TOP_UP_PCT, Math.max(0, sr.poolTopUp.percentOfPost)) } : {}) }
        : undefined;
      // A saved round with poolTopUp is kept as a poolTopUp; otherwise targetPoolPct (clamped as the model does).
      const targetPoolPct = poolTopUp ? undefined : isNum(sr.targetPoolPct) ? Math.min(MAX_POOL_TOP_UP_PCT, Math.max(0, sr.targetPoolPct)) : undefined;
      return {
        name: sr.name || 'Next round',
        investor: sr.investor || 'New investor',
        preMoney,
        investment: sr.investment,
        ...(poolTopUp ? { poolTopUp } : targetPoolPct !== undefined ? { targetPoolPct } : {}),
        ...(roundCloseDate ? { closeDate: roundCloseDate } : {}),
        ...(sr.liquidation ? { liquidation: sr.liquidation } : {}),
        ...(sr.payToPlay ? { payToPlay: sr.payToPlay } : {}),
      };
    }
    // No saved round and no investment: the cap table right after conversion, no new money. The model needs a
    // positive investment for a round, so give a negligible one (1e-12 of the pre-money): the new investor's
    // shares and any pro-rata purchases are nil and the price per share is preMoney / pre-money fully diluted.
    return {
      name: 'Next round',
      investor: 'New investor',
      preMoney,
      investment: preMoney * 1e-12,
      ...(roundCloseDate ? { closeDate: roundCloseDate } : {}),
    };
  };

  const scenarios: SafeScenario[] = [];
  let firstNoteConversion: {
    interest: number;
    amount: number;
    days: number | null;
    maturityDate: string | null;
    pastMaturity: boolean;
    mfnApplied: boolean;
    mfnFrom: string[];
  } | null = null;
  for (const preMoney of valuations) {
    const round = scenarioRound(preMoney);
    let r: ReturnType<typeof computeCapTable>;
    try {
      r = computeCapTable({ ...rest, round, currency });
    } catch (err) {
      throw new Error(`Cannot price a round at ${fmtMoney(preMoney, currency)} pre-money: ${err instanceof Error ? err.message : String(err)}`);
    }
    if (r.pricePerShare === null || !(r.pricePerShare > 0)) {
      throw new Error(`The model did not price a round at ${fmtMoney(preMoney, currency)} pre-money.`);
    }
    const conv = picked.kind === 'safe' ? r.safeConversions[picked.at] : r.noteConversions[picked.at];
    if (!conv || conv.price === null || !(conv.price > 0) || !(conv.shares >= 0)) {
      throw new Error(`The model did not convert ${picked.investor} at ${fmtMoney(preMoney, currency)} pre-money.`);
    }
    if (conv.basis === 'unconverted') {
      throw new Error(`${picked.investor} did not convert in the round at ${fmtMoney(preMoney, currency)} pre-money.`);
    }
    if (picked.kind === 'note' && firstNoteConversion === null) {
      const nc = conv as (typeof r.noteConversions)[number];
      firstNoteConversion = {
        interest: nc.interest,
        amount: nc.amount,
        days: nc.days,
        maturityDate: nc.maturityDate,
        pastMaturity: nc.pastMaturity,
        mfnApplied: nc.mfnApplied,
        mfnFrom: nc.mfnFrom,
      };
    }
    scenarios.push({
      preMoney,
      pricePerShare: r.pricePerShare,
      conversionPrice: conv.price,
      shares: conv.shares,
      ownershipPct: conv.pctAfter,
      binding: conv.basis as SafeScenarioBinding,
    });
  }

  const instrument: SafeScenarioInstrument = {
    source: picked.source,
    kind: picked.kind,
    type: picked.type,
    id: picked.id,
    investor: picked.investor,
    amount: picked.amount,
    cap: picked.cap > 0 ? picked.cap : null,
    discountPct: picked.discountPct > 0 ? picked.discountPct : null,
    ...(picked.kind === 'note'
      ? {
          interestRatePct: picked.note?.interestRatePct ?? 0,
          issueDate: picked.note?.issueDate ?? null,
          closeDate: roundCloseDate ?? null,
          interest: firstNoteConversion?.interest ?? 0,
          convertingAmount: firstNoteConversion?.amount ?? picked.amount,
        }
      : {}),
  };

  const notes: string[] = [];
  if (picked.source === 'hypothetical') {
    notes.push(`The hypothetical ${picked.type} is added alongside any saved SAFEs and notes; nothing is saved.`);
  }
  if (explicitInvestment !== undefined) {
    notes.push(
      savedRound
        ? `Each valuation is a priced round on the saved cap table with ${fmtMoney(explicitInvestment, currency)} of new money and no option pool top-up (the saved round is replaced).`
        : `Each valuation is a priced round on the saved cap table with ${fmtMoney(explicitInvestment, currency)} of new money and no option pool top-up.`,
    );
  } else if (savedRound) {
    const keptPool = !!savedRound.poolTopUp?.shares || isNum(savedRound.poolTopUp?.percentOfPost) || (isNum(savedRound.targetPoolPct) && savedRound.targetPoolPct > 0);
    const bits = [
      `the same ${fmtMoney(savedRound.investment, currency)} investment`,
      ...(keptPool ? ['its option pool terms'] : []),
      ...(roundCloseDate ? [`a ${roundCloseDate} close date`] : []),
    ];
    notes.push(`Each valuation replaces the saved priced round's pre-money: ${bits.join(', ')} ${bits.length > 1 ? 'apply' : 'applies'}.`);
  } else {
    notes.push(
      'No round investment is given or saved, so each valuation is the cap table right after conversion with no new money (ownership is the converted shares over the fully diluted shares after conversion).',
    );
  }
  if (picked.kind === 'note' && picked.note) {
    const nc = firstNoteConversion;
    const toDate = roundCloseDate;
    if (picked.note.issueDate && toDate && nc) {
      notes.push(
        `Interest: ${fmtMoney(picked.amount, currency)} at ${fmtPct(picked.note.interestRatePct)} simple from ${picked.note.issueDate} to ${toDate} is ${fmtMoney(nc.interest, currency)}${nc.days !== null ? ` (${nc.days} days)` : ''}; ${fmtMoney(nc.amount, currency)} converts.`,
      );
    } else {
      notes.push('No issue date and round close date are set, so no interest is counted (principal only).');
    }
    if (nc?.pastMaturity && nc.maturityDate) {
      notes.push(`The note's maturity date (${nc.maturityDate}) is before the round closes (${toDate}); the model still converts it in the round.`);
    }
    if (nc?.mfnApplied && nc.mfnFrom.length) {
      notes.push(`An MFN clause lowered this note's conversion price using ${nc.mfnFrom.join(', ')}.`);
    }
  }
  notes.push(
    'Binding: cap = the valuation cap set the conversion price; discount = the discount gave the lower price; round = the round price was below both, so the instrument converts at the round price.',
  );
  if ((input.laterRounds ?? []).length || (input as { offers?: unknown[] }).offers?.length) {
    notes.push('Later rounds and offers are left out: each scenario is the next priced round on the cap table.');
  }
  return { instrument, scenarios, notes };
}
