/** Glue for the review tests: builds the independent scenario from a cap table input and compares. */
import { computeCapTable, exitWaterfall, type CapTableInput, type LiquidationTerms } from '../../src/captable';
import { indepWaterfall, type PrefClass, type Scenario } from './indep-waterfall';

/** Own reading of the terms (not the engine's normalizeTerms). */
function terms(t: LiquidationTerms | undefined) {
  const multiple = t?.multiple ?? 1;
  const participating = t?.participating === true;
  const cap = participating && (t?.participationCap ?? 0) > 0 ? t!.participationCap! : Infinity;
  return { multiple, participating, cap, seniority: t?.seniority ?? 0 };
}

/** Builds the independent scenario from the input; only share counts come from the (older, separately tested) cap table. */
export function scenarioOf(input: CapTableInput, exit: number): Scenario {
  const r = computeCapTable(input);
  const sc: Scenario = { common: [], preferred: [], safes: [], exit };
  input.holders.forEach((h, i) => {
    const id = h.id ?? `holder-${i + 1}`;
    if (h.preferred && h.preferred.invested > 0) {
      const t = terms(h.preferred);
      sc.preferred.push({ id, series: `h:${h.preferred.series ?? id}`, shares: h.shares, invested: h.preferred.invested, ...t });
    } else sc.common.push({ id, shares: h.shares });
  });
  if ((input.optionsGranted ?? 0) > 0) sc.common.push({ id: 'options-granted', shares: input.optionsGranted! });
  const round = input.round && input.round.preMoney > 0 && input.round.investment > 0 ? input.round : null;
  (input.safes ?? []).forEach((s, i) => {
    const id = s.id ?? `safe-${i + 1}`;
    if (round) {
      const conv = r.safeConversions.find((c) => c.id === id)!;
      const t = terms(round.liquidation);
      // Safe Preferred Stock: a sub-series per conversion price; at the round price it is the round's series.
      const series = conv.basis === 'round' ? 'round' : `safe:${(s.amount / conv.shares).toPrecision(10)}`;
      sc.preferred.push({ id, series, shares: conv.shares, invested: s.amount, ...t });
    } else {
      // YC: the Cash-Out Amount is on par with Preferred Stock. Own reading for stacked preferred:
      // with the most junior preferred level (with one level that is simply "on par").
      const levels = input.holders.filter((h) => h.preferred && h.preferred.invested > 0).map((h) => h.preferred!.seniority ?? 0);
      sc.safes!.push({ id, amount: s.amount, cap: s.cap ?? 0, kind: s.kind ?? 'post-money', seniority: levels.length ? Math.min(...levels) : 0 });
    }
  });
  if (round) {
    const t = terms(round.liquidation);
    sc.preferred.push({ id: 'new-investors', series: 'round', shares: r.newInvestorShares, invested: round.investment, ...t } as PrefClass);
  }
  return sc;
}

export function compare(input: CapTableInput, exit: number) {
  const w = exitWaterfall(computeCapTable(input), exit);
  const ind = indepWaterfall(scenarioOf(input, exit));
  // At an exact tie there can be several equilibria; compare with the closest one.
  let best: { id: string; engine: number; indep: number; diff: number }[] = [];
  let bestWorst = Infinity;
  for (const pay of ind.all) {
    const rows = Object.keys(pay).map((id) => {
      const e = w.payouts.find((p) => p.id === id);
      return { id, engine: e ? e.payout : NaN, indep: pay[id]!, diff: e ? e.payout - pay[id]! : NaN };
    });
    const worst = Math.max(...rows.map((r) => (Number.isNaN(r.diff) ? Infinity : Math.abs(r.diff))));
    if (worst < bestWorst) {
      bestWorst = worst;
      best = rows;
    }
  }
  // No equilibrium: the engine must say its split is not stable.
  if (!ind.all.length) return { w, ind, rows: best, worst: w.stable ? Infinity : 0 };
  return { w, ind, rows: best, worst: bestWorst };
}

