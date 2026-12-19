/**
 * Regressions from the 2026-12-15 waterfall review (reviews/2026-12-15-waterfall-review.md).
 * Each test failed on the code before the fix (commit 81e939d).
 */
import { describe, expect, it } from 'vitest';
import { computeCapTable, exitWaterfall, type CapTableInput } from '../src/captable';

/** CPU time of `fn` in ms (not wall time: the machine may be loaded). */
function cpuMs(fn: () => void): number {
  const t = process.cpuUsage();
  fn();
  const d = process.cpuUsage(t);
  return (d.user + d.system) / 1000;
}

describe('R1: many separate preferred holders do not freeze the server or the view', () => {
  // 300 preferred holders without a series name are 300 series (the schema allows 1000 holders).
  // Before: the payouts took about 1.5 s and the breakpoints (12 bisections of full solves) many
  // minutes; every cap-table summary computes them.
  const holders: CapTableInput['holders'] = [{ id: 'f', name: 'Founders', kind: 'founder', shares: 1e7 }];
  for (let i = 0; i < 300; i++) holders.push({ id: `p${i}`, name: `Angel ${i}`, kind: 'investor', shares: 1e5, preferred: { invested: 1e5 * (0.5 + i * 0.1) } });
  const r = computeCapTable({ holders });

  it('1000 series (the schema limit) in a sale where every series converts: payouts in well under the 30 s CPU it took before (about 0.1 s alone)', () => {
    const many: CapTableInput['holders'] = [holders[0]!];
    for (let i = 0; i < 1000; i++) many.push({ id: `p${i}`, name: `Angel ${i}`, kind: 'investor', shares: 1e5, preferred: { invested: 1e5 * (0.5 + i * 0.1) } });
    const big = computeCapTable({ holders: many });
    let w!: ReturnType<typeof exitWaterfall>;
    const ms = cpuMs(() => (w = exitWaterfall(big, 1e11, { breakpoints: false })));
    expect(w.series.every((s) => s.converts)).toBe(true);
    // CPU time still grows with load on this machine: 80 to 150 ms alone at load 37, but 1.3 to 1.8 s with the
    // suite's own workers at load 106 (QA 2026-12-19, B7: process CPU includes the GC and compiler threads, and
    // the slower cores and clocks a loaded machine runs on). 10 s keeps a 60x margin and still fails the 30 s
    // quadratic code this guards against.
    expect(ms).toBeLessThan(10_000);
  });

  it('with breakpoints: bounded work; the ones it gives are right, the rest are left out', () => {
    let w!: ReturnType<typeof exitWaterfall>;
    const ms = cpuMs(() => (w = exitWaterfall(r, 5e7)));
    expect(ms).toBeLessThan(3000);
    for (const s of w.series) {
      if (s.breakpoint === null) continue;
      const i = w.series.indexOf(s);
      expect(exitWaterfall(r, s.breakpoint * 1.001, { breakpoints: false }).series[i]!.converts).toBe(true);
      expect(exitWaterfall(r, s.breakpoint * 0.999, { breakpoints: false }).series[i]!.converts).toBe(false);
    }
  });

  it('a small table still gets every breakpoint', () => {
    const small = computeCapTable({ holders: holders.slice(0, 13) });
    expect(exitWaterfall(small, 5e6).series.filter((s) => s.breakpoint !== null)).toHaveLength(12);
  });
});

describe('R2: a SAFE in a sale before a round is on par with preferred whatever its seniority number', () => {
  // YC post-money safe, 1(d)(ii): the Cash-Out Amount is "on par with payments for other Safes and/or
  // Preferred Stock"; short proceeds go "pro rata ... in proportion to the full payments".
  const input = (seniority: number): CapTableInput => ({
    holders: [
      { id: 'f', name: 'Founders', kind: 'founder', shares: 8e6 },
      { id: 'seed', name: 'Seed', kind: 'investor', shares: 2e6, preferred: { invested: 2e6, seniority } },
    ],
    safes: [{ id: 'bridge', investor: 'Bridge', amount: 1e6, cap: 20e6 }],
  });

  it('one preferred series entered as seniority 1: a $1.5M sale is shared 2:1 (before: Seed $1.5M, SAFE $0)', () => {
    const w = exitWaterfall(computeCapTable(input(1)), 1.5e6);
    const pay = Object.fromEntries(w.payouts.map((p) => [p.id, p.payout]));
    expect(pay.seed).toBeCloseTo(1e6, 6);
    expect(pay.bridge).toBeCloseTo(0.5e6, 6);
    expect(pay.f).toBe(0);
  });

  it('the same answer as with the default seniority 0', () => {
    const a = exitWaterfall(computeCapTable(input(1)), 1.5e6).payouts.map((p) => p.payout);
    const b = exitWaterfall(computeCapTable(input(0)), 1.5e6).payouts.map((p) => p.payout);
    a.forEach((x, i) => expect(x).toBeCloseTo(b[i]!, 6));
  });
});

describe('R3: a discount-only SAFE in a sale before a round is flagged, not silently paid 1x', () => {
  it('warns with the range', () => {
    const r = computeCapTable({
      holders: [{ id: 'f', name: 'Founders', kind: 'founder', shares: 10e6 }],
      safes: [{ id: 'd', investor: 'Angel', amount: 400_000, discountPct: 20 }],
    });
    expect(r.warnings.join(' ')).toMatch(/Angel: in a sale before a priced round this discount-only SAFE can take more than its \$400K \(up to \$500K/);
  });
  it('no such warning once a round is modelled, or for an MFN-only (no discount) SAFE', () => {
    const withRound = computeCapTable({
      holders: [{ id: 'f', name: 'Founders', kind: 'founder', shares: 10e6 }],
      safes: [{ id: 'd', investor: 'Angel', amount: 400_000, discountPct: 20 }],
      round: { preMoney: 10e6, investment: 2e6 },
    });
    const mfn = computeCapTable({ holders: [{ id: 'f', name: 'Founders', kind: 'founder', shares: 10e6 }], safes: [{ id: 'm', investor: 'MFN', amount: 400_000 }] });
    expect(withRound.warnings.join(' ')).not.toMatch(/discount-only/);
    expect(mfn.warnings.join(' ')).not.toMatch(/discount-only/);
  });
});

describe('R8: participation caps that do nothing are said, not silently dropped', () => {
  const base = { holders: [{ id: 'f', name: 'Founders', kind: 'founder' as const, shares: 8e6 }] };
  it('a cap on non-participating preferred', () => {
    const r = computeCapTable({ ...base, round: { name: 'Series A', preMoney: 8e6, investment: 2e6, liquidation: { participationCap: 3 } } });
    expect(r.warnings).toContain('Series A: a participation cap of 3x has no effect on non-participating preferred.');
  });
  it('a cap not above the preference', () => {
    const r = computeCapTable({
      holders: [...base.holders, { id: 's', name: 'Seed fund', shares: 1e6, preferred: { invested: 1e6, multiple: 2, participating: true, participationCap: 1.5 } }],
    });
    expect(r.warnings.join(' ')).toContain('Seed fund: a participation cap of 1.5x is not above the 2x preference');
  });
  it('a normal capped participating series gets no such warning', () => {
    const r = computeCapTable({ ...base, round: { preMoney: 8e6, investment: 2e6, liquidation: { participating: true, participationCap: 3 } } });
    expect(r.warnings.join(' ')).not.toMatch(/participation cap/);
  });
});
