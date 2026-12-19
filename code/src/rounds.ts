/**
 * Dilution path: the priced round, then up to four later rounds, one after another.
 *
 * Each later round is the same model as the first (`computeCapTable`), applied to the cap table the
 * round before it left: every holder keeps its shares, the SAFEs that converted and the round's new
 * investors become preferred holders (money invested and the round's liquidation terms), granted
 * options stay granted, and the unissued pool after the round is the pool the next round starts
 * from. A later round has no SAFEs of its own (they all converted in the first priced round).
 *
 * The question it answers is "how much will I own after this round and the next one?", and in a
 * sale after the last round, who gets what (every series keeps its own preference and price).
 *
 * This is a planning model, not legal or tax advice.
 */
import { computeCapTable, type CapRowKind, type CapTableInput, type CapTableResult, type Holder, type PricedRound } from './captable';
import { fmtMoney, fmtPct, fmtSharePrice } from './format';

/** At most this many rounds after the priced round. */
export const MAX_LATER_ROUNDS = 4;

/** `laterRounds` are ignored (with a warning) when `round` is not set. */
export type RoundPathInput = CapTableInput;

export interface StageHolder {
  /** Stable across stages: a holder's id, a SAFE's id, `options-granted`, `option-pool`, `round-<n>`. */
  id: string;
  name: string;
  kind: CapRowKind;
  shares: number;
  pct: number;
}

export interface RoundStage {
  /** "Today", or the round's name. */
  label: string;
  /** Null for today. */
  roundName: string | null;
  pricePerShare: number | null;
  preMoney: number | null;
  postMoney: number | null;
  investment: number | null;
  totalShares: number;
  poolTopUp: number;
  founderPct: number;
  holders: StageHolder[];
}

export interface RoundPath {
  /** Today, then one stage per priced round. Just today when no round is set. */
  stages: RoundStage[];
  /** One cap table per priced round (empty when no round is set). */
  results: CapTableResult[];
  /** The cap table after the last round (or today's when no round is set): use it for an exit. */
  final: CapTableResult;
  /** Name of the last round, or null when no round is set. */
  finalRoundName: string | null;
  warnings: string[];
  insights: string[];
}

/** Valid later rounds: positive pre-money and investment, at most `MAX_LATER_ROUNDS`. */
export function laterRoundsOf(input: Pick<RoundPathInput, 'laterRounds'>): PricedRound[] {
  return (input.laterRounds ?? [])
    .filter((r) => r && Number.isFinite(r.preMoney) && r.preMoney > 0 && Number.isFinite(r.investment) && r.investment > 0)
    .slice(0, MAX_LATER_ROUNDS);
}

/**
 * The cap table a round leaves, as the input for the next round. `roundNo` numbers the new-investor
 * row ids (`round-1` is the priced round), so the same investors keep one id through later stages.
 */
function carryForward(prev: CapTableResult, prevInput: CapTableInput, roundNo: number): CapTableInput {
  const original = new Map((prevInput.holders ?? []).map((h, i) => [h.id || `holder-${i + 1}`, h]));
  const round = prevInput.round!;
  const roundName = prev.roundName ?? `Round ${roundNo}`;
  const terms = round.liquidation ?? {};
  const takes = new Map(prev.proRata.map((t) => [t.id, t]));
  // The group's right in the next rounds: the take-up of the holder rows in it (a SAFE's or note's right ends here).
  const groupPct = (group: string): number => {
    let best = 0;
    for (const [id, h] of original) if ((h.proRataGroup || id) === group) best = Math.max(best, h.proRataPct ?? 0);
    return best;
  };
  const holders: Holder[] = [];
  let optionsGranted = 0;
  let pool = 0;
  for (const row of prev.rows) {
    if (row.kind === 'options') optionsGranted = row.sharesAfter;
    else if (row.kind === 'pool') pool = row.sharesAfter;
    else if (row.kind === 'safe' || row.kind === 'note') {
      // Safe Preferred Stock: the round's terms on the SAFE's purchase amount; its own price keeps it its
      // own series unless it converted at the round price (the series key includes the price per share).
      // A converted note is the same, on principal + interest.
      if (row.sharesAfter > 0) {
        holders.push({ id: row.id, name: row.name, kind: 'investor', shares: row.sharesAfter, preferred: { ...terms, invested: row.invested, series: roundName } });
      }
    } else if (row.kind === 'pro-rata') {
      // Bought at the round price, in the round's series; it stays with its group for the next pro rata.
      const t = takes.get(row.id);
      const group = t?.group ?? row.id;
      const pct = t?.continues ? groupPct(group) : 0;
      holders.push({
        id: `${row.id}:${roundNo}`,
        name: row.name,
        kind: 'investor',
        shares: row.sharesAfter,
        preferred: { ...terms, invested: row.invested, series: roundName },
        ...(t?.continues ? { proRataGroup: group } : {}),
        ...(pct > 0 ? { proRataPct: pct } : {}),
      });
    } else if (row.kind === 'new-investor') {
      const pct = round.proRataPct ?? 0;
      holders.push({
        id: `round-${roundNo}`,
        name: row.name,
        kind: 'investor',
        shares: row.sharesAfter,
        preferred: { ...terms, invested: row.invested, series: roundName },
        ...(pct > 0 ? { proRataPct: pct } : {}),
      });
    } else {
      const h = original.get(row.id);
      holders.push({
        id: row.id,
        name: row.name,
        kind: row.kind as Holder['kind'],
        shares: row.sharesAfter,
        ...(h?.preferred ? { preferred: h.preferred } : {}),
        ...(h?.proRataPct ? { proRataPct: h.proRataPct } : {}),
        ...(h?.proRataGroup ? { proRataGroup: h.proRataGroup } : {}),
      });
    }
  }
  return { holders, optionsGranted, optionPoolAvailable: pool, safes: [], round: null, currency: prevInput.currency };
}

const stageHolders = (r: CapTableResult, after: boolean, roundNo: number): StageHolder[] =>
  r.rows
    .filter((row) => (after ? row.sharesAfter > 0 : row.sharesBefore > 0))
    .map((row) => ({
      id: row.kind === 'new-investor' ? `round-${roundNo}` : row.kind === 'pro-rata' ? `${row.id}:${roundNo}` : row.id,
      name: row.name,
      kind: row.kind,
      shares: after ? row.sharesAfter : row.sharesBefore,
      pct: after ? row.pctAfter : row.pctBefore,
    }));

/** The priced round and every later round, in order. Throws as `computeCapTable` does, naming the round. */
export function computeRoundPath(raw: RoundPathInput): RoundPath {
  const later = laterRoundsOf(raw);
  const warnings: string[] = [];
  const first = computeCapTable(raw);
  const today: RoundStage = {
    label: 'Today',
    roundName: null,
    pricePerShare: null,
    preMoney: null,
    postMoney: null,
    investment: null,
    totalShares: first.totalBefore,
    poolTopUp: 0,
    founderPct: first.founderPctBefore,
    holders: stageHolders(first, false, 1),
  };
  if (!first.hasRound) {
    if (later.length) warnings.push('Later rounds are modelled after the priced round: set the priced round first.');
    return { stages: [today], results: [], final: first, finalRoundName: null, warnings, insights: [] };
  }

  const stageOf = (r: CapTableResult, roundNo: number, investment: number): RoundStage => ({
    label: r.roundName ?? `Round ${roundNo}`,
    roundName: r.roundName,
    pricePerShare: r.pricePerShare,
    preMoney: r.preMoney,
    postMoney: r.postMoney,
    investment,
    totalShares: r.totalAfter,
    poolTopUp: r.poolTopUp,
    founderPct: r.founderPctAfter,
    holders: stageHolders(r, true, roundNo),
  });

  const results = [first];
  const stages = [today, stageOf(first, 1, raw.round!.investment)];
  let prev = first;
  let prevInput: CapTableInput = raw;
  later.forEach((round, i) => {
    const roundNo = i + 2;
    const named = { ...round, name: round.name || `Round ${roundNo}` };
    const input: CapTableInput = { ...carryForward(prev, prevInput, roundNo - 1), round: named };
    let r: CapTableResult;
    try {
      r = computeCapTable(input);
    } catch (err) {
      throw new Error(`${named.name}: ${err instanceof Error ? err.message : String(err)}`);
    }
    results.push(r);
    stages.push(stageOf(r, roundNo, named.investment));
    prev = r;
    prevInput = input;
  });

  const currency = raw.currency || 'USD';
  const insights: string[] = [];
  if (later.length && first.founderPctBefore > 0) {
    insights.push(`Founders: ${stages.map((s) => `${fmtPct(s.founderPct)} ${s.roundName ? `after ${s.label}` : 'today'}`).join(' → ')}.`);
  }
  for (let i = 1; i < results.length; i++) {
    const r = results[i]!;
    const prevPrice = results[i - 1]!.pricePerShare!;
    const step = r.pricePerShare! / prevPrice;
    insights.push(
      `${r.roundName}: ${fmtMoney(stages[i + 1]!.investment!, currency)} at ${fmtMoney(r.preMoney!, currency)} pre-money, ${fmtSharePrice(r.pricePerShare!, currency)} a share (${step >= 1 ? `${step.toFixed(2)}x` : `down ${fmtPct((1 - step) * 100)}`} on ${results[i - 1]!.roundName}).`,
    );
    if (step < 1) warnings.push(`${r.roundName} is priced below ${results[i - 1]!.roundName} (a down round). Anti-dilution protection, which would give earlier investors more shares, is not modelled.`);
  }
  for (const r of results.slice(1)) for (const w of r.warnings) if (!w.startsWith('No holder is marked as a founder')) warnings.push(`${r.roundName}: ${w}`);
  return { stages, results, final: results[results.length - 1]!, finalRoundName: results[results.length - 1]!.roundName, warnings, insights };
}

/** Ownership by holder across the stages: one row per id, `pcts[i]` null where the holder is not yet on the table. */
export function pathRows(path: RoundPath): Array<{ id: string; name: string; kind: CapRowKind; pcts: Array<number | null> }> {
  const out = new Map<string, { id: string; name: string; kind: CapRowKind; pcts: Array<number | null> }>();
  path.stages.forEach((stage, i) => {
    for (const h of stage.holders) {
      let row = out.get(h.id);
      if (!row) {
        row = { id: h.id, name: h.name, kind: h.kind, pcts: path.stages.map(() => null) };
        out.set(h.id, row);
      }
      row.pcts[i] = h.pct;
    }
  });
  return [...out.values()];
}
