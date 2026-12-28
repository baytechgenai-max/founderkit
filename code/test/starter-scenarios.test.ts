/**
 * Starter scenarios (2026-12-28, round 47): a small set of named, ready-to-run what-if scenarios. Each one is
 * plain workspace-section data; every number below is computed by the existing models (computeCapTable,
 * computeRoundPath, simulateRunway, computeMetrics) and checked by hand in the comments from the terms alone.
 */
import { describe, expect, it } from 'vitest';
import { computeCapTable, computeRoundPath, computeMetrics, simulateRunway } from '../src/index';
import { STARTER_SCENARIO_IDS, STARTER_SCENARIO_SECTIONS, starterScenario, starterScenarioInfo, starterScenarios, type StarterScenario } from '../src/starter-scenarios';

const near = (got: number | null, want: number, what = '', tol = 0.01): void => {
  expect(got, `${what}: expected a number, got null`).not.toBeNull();
  expect(Math.abs(got! - want), `${what}: got ${got}, expected ${want}`).toBeLessThan(tol);
};

const row = (r: ReturnType<typeof computeCapTable>, name: string) => {
  const h = r.rows.find((x) => x.name === name);
  if (!h) throw new Error(`no row ${name}`);
  return h;
};

const capTableScenario = (id: string): Extract<StarterScenario, { section: 'capTable' }> => {
  const sc = starterScenario(id);
  if (!sc || sc.section !== 'capTable') throw new Error(`no cap table scenario ${id}`);
  return sc;
};
const runwayScenario = (id: string): Extract<StarterScenario, { section: 'runway' }> => {
  const sc = starterScenario(id);
  if (!sc || sc.section !== 'runway') throw new Error(`no runway scenario ${id}`);
  return sc;
};

describe('the starter scenario list', () => {
  it('has six named scenarios with unique ids, valid sections and text for how to try each', () => {
    const list = starterScenarios();
    expect(list).toHaveLength(6);
    expect(list.map((s) => s.id)).toEqual(['seed-round', 'safe-conversion', 'two-round-path', 'hire-two-engineers', 'bridge-raise', 'saas-scorecard']);
    expect(STARTER_SCENARIO_IDS).toEqual(list.map((s) => s.id));
    expect(new Set(list.map((s) => s.id)).size).toBe(list.length);
    for (const s of list) {
      expect(s.id, s.id).toMatch(/^[a-z][a-z0-9-]*$/);
      expect(s.name.trim(), s.id).not.toBe('');
      expect(s.summary.trim(), s.id).not.toBe('');
      expect(s.question.trim(), s.id).not.toBe('');
      expect(s.tryThis.trim(), s.id).not.toBe('');
      expect(STARTER_SCENARIO_SECTIONS, s.id).toContain(s.section);
    }
    // The three examples named in the brief are covered: a seed round, hiring two engineers, a SAFE converting.
    expect(list.some((s) => s.id === 'seed-round' && s.section === 'capTable')).toBe(true);
    expect(list.some((s) => s.id === 'hire-two-engineers' && s.section === 'runway')).toBe(true);
    expect(list.some((s) => s.id === 'safe-conversion' && s.section === 'capTable')).toBe(true);
    // Cap table, runway and metrics views are all represented.
    expect(new Set(list.map((s) => s.section))).toEqual(new Set(['capTable', 'runway', 'metrics']));
  });

  it('looks a scenario up by id, ignoring case and surrounding spaces, and returns fresh copies', () => {
    expect(starterScenario('seed-round')?.name).toBe('Seed round at $24M pre');
    expect(starterScenario('  SAFE-Conversion  ')?.id).toBe('safe-conversion');
    expect(starterScenario('nope')).toBeUndefined();
    expect(starterScenario('')).toBeUndefined();
    const a = starterScenario('seed-round')!;
    const b = starterScenario('seed-round')!;
    expect(a).not.toBe(b);
    expect(a.data).not.toBe(b.data);
    // Changing a returned copy does not change the list for the next caller.
    if (a.section === 'capTable') a.data.holders[0]!.shares = 1;
    const c = starterScenario('seed-round')!;
    if (c.section === 'capTable') expect(c.data.holders[0]!.shares).toBe(4_500_000);
    const list = starterScenarios();
    list[0]!.name = 'changed';
    expect(starterScenarios()[0]!.name).toBe('Seed round at $24M pre');
  });

  it('describes a scenario without its data (info carries the six public fields only)', () => {
    for (const s of starterScenarios()) {
      const info = starterScenarioInfo(s);
      expect(Object.keys(info).sort()).toEqual(['id', 'name', 'question', 'section', 'summary', 'tryThis']);
      expect(info).toEqual({ id: s.id, name: s.name, section: s.section, summary: s.summary, question: s.question, tryThis: s.tryThis });
      expect('data' in info).toBe(false);
    }
  });
});

describe('seed-round: a $6M seed at $24M pre with a 10% pool and one SAFE', () => {
  const sc = capTableScenario('seed-round');
  const r = computeCapTable({ ...sc.data, currency: 'USD', asOf: '2026-12-28' });

  it('prices the round at $24M pre, $30M post and the new investor at 20%', () => {
    expect(r.hasRound).toBe(true);
    expect(r.postMoney).toBe(30_000_000);
    // Pre-round shares: 8.1M common + 0.6M options + 0.4M pool = 9.1M. Angel SAFE: $500K / $8M cap = 6.25% of the
    // post-money capitalization (9.1M + 0.6067M SAFE shares) = 606,666.67 shares at a cap price of $0.8242.
    // The 10% pool target adds 929,523.81 pool shares pre-money: pre-money fully diluted 10,636,190.48.
    near(r.pricePerShare, 24_000_000 / 10_636_190.48, 'price per share', 1e-6);
    near(r.newInvestorShares, 2_659_047.62, 'new shares', 0.01);
    expect(row(r, 'Seed lead (Seed)').pctAfter).toBe(20);
    near(row(r, 'Option pool (unissued)').pctAfter, 10, 'pool', 1e-6);
    // Angel SAFE: 606,666.67 shares at the cap price (cap binds), 4.563% after the round.
    const safe = r.safeConversions!.find((s) => s.investor === 'Angel SAFE')!;
    expect(safe.basis).toBe('cap');
    near(safe.price, 8_000_000 / 9_706_666.67, 'safe cap price', 1e-6);
    near(safe.shares, 606_666.67, 'safe shares', 0.01);
    near(safe.pctAfter, 4.563, 'safe pct', 1e-3);
    // Founders: 4.5M and 3.5M shares of 13,295,238.10 fully diluted = 33.85% and 26.33%.
    near(row(r, 'Alex (CEO)').pctAfter, 33.8467, 'CEO', 1e-3);
    near(row(r, 'Sam (CTO)').pctAfter, 26.3252, 'CTO', 1e-3);
    expect(r.warnings).toEqual([]);
  });
});

describe('safe-conversion: two post-money SAFEs convert in a $4M seed at $12M pre', () => {
  const sc = capTableScenario('safe-conversion');
  const r = computeCapTable({ ...sc.data, currency: 'USD', asOf: '2026-12-28' });

  it('binds the $500K SAFE at its $8M cap and the $1M SAFE at its 20% discount', () => {
    // 9M founder shares, $4M at $12M pre with a 10% pool: price 12M / 12,705,882.35 = $0.9444; post-money $16M
    // and 16,941,176.47 fully diluted shares (pool 1,694,117.65 = 10%; new investor 4,235,294.12 = 25%).
    near(r.pricePerShare, 12_000_000 / 12_705_882.35, 'price', 1e-6);
    expect(row(r, 'Seed lead (Seed)').pctAfter).toBe(25);
    near(row(r, 'Option pool (unissued)').pctAfter, 10, 'pool', 1e-6);
    const safes = new Map(r.safeConversions!.map((s) => [s.investor, s]));
    // Angel: cap price $8M / 11,011,764.71 = $0.7265, the lowest (round $0.9444, discount $0.7556): 688,235.29 shares.
    const angel = safes.get('Angel SAFE')!;
    expect(angel.basis).toBe('cap');
    near(angel.price, 8_000_000 / 11_011_764.71, 'angel price', 1e-6);
    near(angel.shares, 688_235.29, 'angel shares', 0.01);
    near(angel.pctAfter, 4.0625, 'angel pct', 1e-4);
    // Bridge: the 20% discount gives $0.9444 x 0.8 = $0.7556, below its cap price and the round price:
    // 1M / 0.7556 = 1,323,529.41 shares = 7.8125% after the round.
    const bridge = safes.get('Bridge SAFE')!;
    expect(bridge.basis).toBe('discount');
    near(bridge.price, (12_000_000 / 12_705_882.35) * 0.8, 'bridge price', 1e-6);
    near(bridge.shares, 1_323_529.41, 'bridge shares', 0.01);
    near(bridge.pctAfter, 7.8125, 'bridge pct', 1e-4);
    // Founders: 4.5M each of 16,941,176.47 = 26.5625% each (53.125% together).
    expect(row(r, 'Alex (CEO)').pctAfter).toBeCloseTo(26.5625, 3);
    expect(row(r, 'Sam (CTO)').pctAfter).toBeCloseTo(26.5625, 3);
    expect(r.warnings).toEqual([]);
  });
});

describe('two-round-path: a seed then a Series A', () => {
  const sc = capTableScenario('two-round-path');
  const path = computeRoundPath({ ...sc.data, currency: 'USD', asOf: '2026-12-28' });

  it('prices the seed at $16M pre and the Series A at $40M pre on the shares the seed left', () => {
    expect(path.results).toHaveLength(2);
    expect(path.finalRoundName).toBe('Series A');
    const seed = path.results[0]!;
    // 9M founder shares, $4M at $16M pre with a 10% pool: 12,857,142.86 shares after; founders 9M = 70%.
    near(seed.pricePerShare, 16_000_000 / 10_285_714.29, 'seed price', 1e-6);
    near(row(seed, 'Alex (CEO)').pctAfter, 38.8889, 'CEO after seed', 1e-3);
    expect(row(seed, 'Seed lead (Seed)').pctAfter).toBe(20);
    // Series A on the 12,857,142.86 shares after the seed: $10M at $40M pre = $3.0247 a share (1.94x the seed's
    // $1.5556); 3,306,122.45 shares = 20%; the 10% pool is expanded again.
    const a = path.results[1]!;
    near(a.pricePerShare, 40_000_000 / 13_224_489.80, 'Series A price', 1e-6);
    expect(row(a, 'Series A lead (Series A)').pctAfter).toBe(20);
    near(row(a, 'Option pool (unissued)').pctAfter, 10, 'pool after A', 1e-6);
    // Founders: 100% today -> 70% after Seed -> 54.4% after Series A (Alex 30.25%, Sam 24.20%).
    near(row(a, 'Alex (CEO)').pctAfter, 30.2469, 'CEO after A', 1e-3);
    near(row(a, 'Sam (CTO)').pctAfter, 24.1975, 'CTO after A', 1e-3);
    near(row(a, 'Seed lead (Seed)').pctAfter, 15.5556, 'seed lead after A', 1e-3);
    expect(path.insights).toContain('Founders: 100% today → 70% after Seed → 54.4% after Series A.');
    expect(path.warnings).toEqual([]);
  });
});

describe('hire-two-engineers: two senior engineers at $16K a month from months 2 and 4', () => {
  const sc = runwayScenario('hire-two-engineers');
  const r = simulateRunway({ ...sc.data, startMonth: '2026-12', currency: 'USD' });

  it('shows the cash running out before 12 months, and 14.2 months without the hires', () => {
    // Month 1: $130K payroll + $25K opex - 80% of $42K revenue = $121.4K net burn; revenue grows 6% a month.
    near(r.currentNetBurn, 121_400, 'month 1 net burn', 1e-6);
    expect(r.status).toBe('default-dead');
    near(r.runwayMonths!, 10.97, 'runway months', 0.05);
    expect(r.cashOutMonth).toBe(11);
    expect(r.cashOutLabel).toBe('2027-10');
    // The same plan with no hires lasts 14.15 months (cash out in month 15): the two hires cost about 3 months.
    const without = simulateRunway({ ...sc.data, hires: [], startMonth: '2026-12', currency: 'USD' });
    near(without.runwayMonths!, 14.15, 'runway without hires', 0.05);
    expect(without.cashOutMonth).toBe(15);
    expect(r.insights.some((i) => i.includes('Cash runs out in 2027-10'))).toBe(true);
  });
});

describe('bridge-raise: a $1.5M bridge in month 4 keeps the company alive', () => {
  const sc = runwayScenario('bridge-raise');
  const r = simulateRunway({ ...sc.data, startMonth: '2026-12', currency: 'USD' });

  it('turns four months of cash into a default-alive plan that reaches breakeven', () => {
    // Month 1: $140K payroll + $30K opex - 80% of $55K revenue = $126K net burn.
    near(r.currentNetBurn, 126_000, 'month 1 net burn', 1e-6);
    expect(r.totalRaised).toBe(1_500_000);
    expect(r.status).toBe('default-alive');
    expect(r.runwayMonths).toBeNull();
    expect(r.breakevenLabel).toBe('2028-04');
    expect(r.insights.some((i) => i.includes('The plan assumes $1.5M of new funding'))).toBe(true);
    // Without the bridge the same plan runs out in month 5 (2027-04): about 4.8 months.
    const without = simulateRunway({ ...sc.data, raises: [], startMonth: '2026-12', currency: 'USD' });
    expect(without.status).toBe('default-dead');
    expect(without.cashOutMonth).toBe(5);
    near(without.runwayMonths!, 4.8, 'runway without the bridge', 0.05);
  });
});

describe('saas-scorecard: one month of SaaS numbers', () => {
  const sc = starterScenarios().find((s) => s.id === 'saas-scorecard')!;
  const data = sc.section === 'metrics' ? sc.data : null;
  const r = computeMetrics({ ...data!, currency: 'USD' });
  const grade = (key: string) => r.metrics.find((m) => m.key === key)?.grade;

  it('grades growth, payback and the magic number well, NRR poorly and churn ok', () => {
    // Net new MRR 6,000 + 1,200 - 1,800 - 400 = 5,000 on 45,000 -> 11.1% growth; ARR $600K; 120 customers -> ARPA $417.
    near(r.metrics.find((m) => m.key === 'growth')!.value!, 11.1111, 'growth', 1e-3);
    expect(grade('growth')).toBe('good');
    expect(grade('payback')).toBe('good');
    expect(grade('quickRatio')).toBe('good');
    expect(grade('magicNumber')).toBe('great');
    expect(grade('burnMultiple')).toBe('ok');
    expect(grade('revenueChurn')).toBe('ok');
    expect(grade('nrr')).toBe('poor');
    expect(r.insights).toContain('Strong: Magic number.');
    expect(r.insights).toContain('Needs work: Net revenue retention (annualized).');
  });
});
