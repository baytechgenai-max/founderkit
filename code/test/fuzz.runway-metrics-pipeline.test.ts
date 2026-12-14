/**
 * Seeded property tests for the pure founder-math modules: runway simulation,
 * SaaS metrics and the fundraising pipeline.
 *
 * Every case comes from a deterministic mulberry32 stream, so a failure is
 * reproducible by seed and the suite never depends on Math.random or the clock.
 * Inputs stay inside the documented schema bounds (money in integer dollars,
 * growth/margin percentages inside their clamped ranges, ISO dates), so each
 * assertion checks documented behavior rather than out-of-contract clamping.
 */
import { describe, expect, it } from 'vitest';
import {
  STAGES,
  computeMetrics,
  pipelineStats,
  runwayScenarios,
  simulateRunway,
  type CashEvent,
  type Grade,
  type Hire,
  type Investor,
  type MetricUnit,
  type MetricsInput,
  type RunwayInput,
  type RunwayResult,
  type RunwayStatus,
  type Stage,
} from '../src/index';

// ---------------------------------------------------------------------------
// Deterministic PRNG and generation helpers.
// ---------------------------------------------------------------------------

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

interface Rng {
  next: () => number;
  int: (lo: number, hi: number) => number;
  real: (lo: number, hi: number) => number;
  chance: (p: number) => boolean;
  pick: <T>(items: readonly T[]) => T;
}

function makeRng(seed: number): Rng {
  const next = mulberry32(seed);
  return {
    next,
    int: (lo, hi) => lo + Math.floor(next() * (hi - lo + 1)),
    real: (lo, hi) => lo + next() * (hi - lo),
    chance: (p) => next() < p,
    pick: <T>(items: readonly T[]): T => items[Math.floor(next() * items.length)]!,
  };
}

/** Local failure helper: keeps per-row loops cheap while still failing loudly. */
function fail(message: string): never {
  throw new Error(message);
}

function assert(cond: boolean, message: string): void {
  if (!cond) fail(message);
}

const round2 = (v: number): number => Math.round(v * 100) / 100;

const DAY_MS = 86_400_000;
const EPOCH_2026 = Date.UTC(2026, 0, 1);
const isoDay = (offset: number): string => new Date(EPOCH_2026 + offset * DAY_MS).toISOString().slice(0, 10);
const daysBetween = (from: string, to: string): number => Math.floor((Date.parse(to) - Date.parse(from)) / DAY_MS);

const STATUSES: RunwayStatus[] = [
  'not-started',
  'no-burn',
  'profitable',
  'default-alive',
  'default-dead',
  'beyond-horizon',
];
const GRADES: Grade[] = ['great', 'good', 'ok', 'poor', 'na'];
const UNITS: MetricUnit[] = ['money', 'pct', 'months', 'x'];

/** The four stages the module treats as active conversations (see STAGES order). */
const ACTIVE_STAGES: Stage[] = ['contacted', 'meeting', 'diligence', 'term-sheet'];

// ---------------------------------------------------------------------------
// Runway generation and shared invariants.
// ---------------------------------------------------------------------------

interface GeneratedRunway {
  input: RunwayInput;
  /** Effective horizon in the schema (1..120; defaults to 36). */
  horizon: number;
}

function randomRunwayInput(rng: Rng): GeneratedRunway {
  const explicitHorizon = rng.chance(0.4) ? rng.int(1, 120) : undefined;
  const horizon = explicitHorizon ?? 36;
  const eventMonth = (): number =>
    rng.chance(0.12) ? rng.int(horizon + 1, horizon + 8) : rng.int(1, horizon);

  const hires: Hire[] = [];
  const hireCount = rng.int(0, 4);
  for (let j = 0; j < hireCount; j++) {
    hires.push({ month: eventMonth(), title: `Hire ${j}`, monthlyCost: rng.int(1_000, 80_000) });
  }
  const makeEvents = (max: number): CashEvent[] => {
    const out: CashEvent[] = [];
    const n = rng.int(0, max);
    for (let j = 0; j < n; j++) {
      out.push({ month: eventMonth(), amount: rng.int(1_000, 2_000_000), label: `Event ${j}` });
    }
    return out;
  };

  const input: RunwayInput = {
    cash: rng.int(0, 10_000_000),
    // Occasionally zero revenue so profitable/not-started edges show up.
    monthlyRevenue: rng.chance(0.15) ? 0 : rng.int(0, 1_000_000),
    monthlyPayroll: rng.int(0, 500_000),
    monthlyOpex: rng.int(0, 400_000),
    hires,
    raises: makeEvents(3),
    oneOffs: makeEvents(3),
    horizonMonths: explicitHorizon,
  };
  if (rng.chance(0.8)) input.revenueGrowthPct = round2(rng.real(-100, 500));
  if (rng.chance(0.7)) {
    input.grossMarginPct = rng.chance(0.5) ? rng.int(0, 100) : round2(rng.real(0, 100));
  }
  if (rng.chance(0.6)) input.opexGrowthPct = round2(rng.real(-100, 500));
  if (rng.chance(0.5)) input.startMonth = rng.pick(['2026-01', '2026-12', '2024-07', '1999-12']);
  if (rng.chance(0.3)) input.currency = 'EUR';

  return { input, horizon };
}

/** Documented invariants every RunwayResult must satisfy, for any schema input. */
function checkRunwayResult(r: RunwayResult, horizon: number, label: string): void {
  assert(r.months.length === horizon, `${label}: expected ${horizon} months, got ${r.months.length}`);
  assert(r.input.horizonMonths === horizon, `${label}: normalized horizon drifted`);
  assert(STATUSES.includes(r.status), `${label}: unknown status ${String(r.status)}`);
  assert(r.input.grossMarginPct >= 0 && r.input.grossMarginPct <= 100, `${label}: gross margin not clamped`);
  assert(r.input.revenueGrowthPct >= -100 && r.input.revenueGrowthPct <= 500, `${label}: growth not clamped`);
  assert(Array.isArray(r.insights) && r.insights.length > 0, `${label}: expected at least one insight`);
  assert(
    r.insights.every((line) => typeof line === 'string'),
    `${label}: insights must be strings`,
  );

  for (let m = 1; m <= horizon; m++) {
    const row = r.months[m - 1]!;
    assert(row.month === m, `${label}: month ${m} mislabeled as ${row.month}`);
    const fields = [row.revenue, row.grossProfit, row.payroll, row.opex, row.oneOffs, row.raised, row.netBurn, row.cashEnd];
    assert(
      fields.every((v) => Number.isFinite(v)),
      `${label}: non-finite monthly value in month ${m}`,
    );
    assert(
      row.revenue >= 0 && row.grossProfit >= 0 && row.payroll >= 0 && row.opex >= 0 && row.oneOffs >= 0 && row.raised >= 0,
      `${label}: negative component in month ${m}`,
    );
  }

  // Cash-out bookkeeping: null together, and the crossing month really is the first negative one.
  assert(
    (r.cashOutMonth === null) === (r.runwayMonths === null),
    `${label}: cashOutMonth and runwayMonths disagree`,
  );
  if (r.cashOutMonth !== null) {
    assert(r.cashOutMonth >= 1 && r.cashOutMonth <= horizon, `${label}: cashOutMonth out of horizon`);
    assert(r.months[r.cashOutMonth - 1]!.cashEnd < 0, `${label}: cashOutMonth was not negative`);
    for (let m = 1; m < r.cashOutMonth; m++) {
      assert(r.months[m - 1]!.cashEnd >= 0, `${label}: cash went negative before cashOutMonth`);
    }
    assert(r.runwayMonths! >= 0, `${label}: negative runway`);
    assert(r.runwayMonths! <= horizon, `${label}: runway extends past the horizon`);
  } else {
    for (const row of r.months) {
      assert(row.cashEnd >= 0, `${label}: cash went negative but no cash-out month was recorded`);
    }
  }

  assert(r.endCash === r.months[horizon - 1]!.cashEnd, `${label}: endCash must equal the last month's cashEnd`);
  assert(r.minCash <= r.input.cash, `${label}: minCash above starting cash`);
  assert(r.minCash <= r.endCash, `${label}: minCash above ending cash`);
  assert(Number.isFinite(r.minCash) && Number.isFinite(r.endCash) && Number.isFinite(r.peakNetBurn), `${label}: non-finite summary`);
  assert(Number.isFinite(r.currentNetBurn), `${label}: non-finite currentNetBurn`);
  assert(Number.isFinite(r.totalRaised) && r.totalRaised >= 0, `${label}: bad totalRaised`);
  assert(r.minCashMonth >= 0 && r.minCashMonth <= horizon, `${label}: minCashMonth out of range`);
  assert(
    r.peakNetBurn === Math.max(...r.months.map((m) => m.netBurn)),
    `${label}: peakNetBurn is not the monthly maximum`,
  );

  // Conservation: ending cash = starting cash + raises - cumulative net burn.
  // Cent-level rounding is the normal error; at extreme compounded magnitudes the
  // only slack is ordinary floating-point summation error, so allow a relative term.
  const summed = r.input.cash + r.totalRaised - r.months.reduce((a, m) => a + m.netBurn, 0);
  const scale = Math.max(1, Math.abs(r.endCash), Math.abs(summed));
  assert(
    Math.abs(r.endCash - summed) <= 0.005 * (horizon + 2) + 1e-9 * scale,
    `${label}: cash did not reconcile with net burn and raises (diff ${Math.abs(r.endCash - summed)}, scale ${scale})`,
  );
}

// ---------------------------------------------------------------------------
// 1. simulateRunway: structural invariants for arbitrary schema-valid inputs.
// ---------------------------------------------------------------------------

describe('fuzz: simulateRunway structural invariants', () => {
  it('keeps every projection finite and internally consistent', () => {
    const rng = makeRng(0x5eed_0001);
    for (let i = 0; i < 250; i++) {
      const { input, horizon } = randomRunwayInput(rng);
      const r = simulateRunway(input);
      checkRunwayResult(r, horizon, `case ${i}`);

      // Raised cash shows up exactly in the monthly rows, and nowhere outside the horizon.
      const summedRaised = r.months.reduce((a, m) => a + m.raised, 0);
      assert(r.totalRaised === summedRaised, `case ${i}: totalRaised disagrees with the monthly rows`);

      // runwayMonths either stays null or is a finite non-negative fractional month count.
      assert(
        r.runwayMonths === null || (Number.isFinite(r.runwayMonths) && r.runwayMonths >= 0),
        `case ${i}: bad runwayMonths`,
      );
    }
  });

  it('caps the horizon at the documented maximum and honors an explicit shorter one', () => {
    const short = simulateRunway({ cash: 10_000, monthlyPayroll: 1_000, horizonMonths: 1 });
    expect(short.months).toHaveLength(1);
    const long = simulateRunway({ cash: 10_000, monthlyPayroll: 1_000, horizonMonths: 120 });
    expect(long.months).toHaveLength(120);
    const clamped = simulateRunway({ cash: 10_000, monthlyPayroll: 1_000, horizonMonths: 9_999 });
    expect(clamped.months).toHaveLength(120);
    expect(simulateRunway({ cash: 10_000, monthlyPayroll: 1_000 }).months).toHaveLength(36);
  });
});

// ---------------------------------------------------------------------------
// 2. Constant burn: linear decline and a cash-out month consistent with cash / burn.
// ---------------------------------------------------------------------------

describe('fuzz: constant net burn declines linearly', () => {
  it('reduces cash by exactly the net burn each month when growth, hires and events are absent', () => {
    const rng = makeRng(0x5eed_0002);
    for (let i = 0; i < 250; i++) {
      const cash = rng.int(0, 5_000_000);
      const payroll = rng.int(1, 200_000);
      const opex = rng.int(0, 200_000);
      const revenue = rng.chance(0.35) ? 0 : rng.int(0, 300_000);
      const horizon = rng.int(1, 60);
      const netBurn = payroll + opex - revenue;
      const label = `case ${i} (cash=${cash}, payroll=${payroll}, opex=${opex}, revenue=${revenue}, horizon=${horizon})`;

      const r = simulateRunway({
        cash,
        monthlyRevenue: revenue,
        revenueGrowthPct: 0,
        opexGrowthPct: 0,
        grossMarginPct: 100,
        monthlyPayroll: payroll,
        monthlyOpex: opex,
        horizonMonths: horizon,
      });

      assert(r.months.length === horizon, `${label}: wrong month count`);
      let expectedCash = cash;
      for (let m = 1; m <= horizon; m++) {
        expectedCash -= netBurn;
        const row = r.months[m - 1]!;
        if (row.revenue !== revenue) fail(`${label}: revenue drifted in month ${m}`);
        if (row.grossProfit !== revenue) fail(`${label}: gross profit drifted in month ${m}`);
        if (row.payroll !== payroll) fail(`${label}: payroll drifted in month ${m}`);
        if (row.opex !== opex) fail(`${label}: opex drifted in month ${m}`);
        if (row.netBurn !== netBurn) fail(`${label}: net burn drifted in month ${m}`);
        if (row.cashEnd !== expectedCash) fail(`${label}: cash not linear in month ${m}`);
      }

      // The first month whose ending cash is negative, if it happens inside the horizon.
      const expectedOut = netBurn > 0 && Math.floor(cash / netBurn) + 1 <= horizon ? Math.floor(cash / netBurn) + 1 : null;
      assert(r.cashOutMonth === expectedOut, `${label}: cashOutMonth ${String(r.cashOutMonth)} != ${String(expectedOut)}`);

      if (expectedOut === null) {
        assert(r.runwayMonths === null, `${label}: runwayMonths should be null`);
      } else {
        assert(r.runwayMonths !== null, `${label}: runwayMonths should be set`);
        // Fractional runway equals cash / net burn (within the cent rounding of the output).
        assert(
          Math.abs(r.runwayMonths! - cash / netBurn) <= 0.0051,
          `${label}: runwayMonths ${r.runwayMonths} != ${cash / netBurn}`,
        );
        assert(r.runwayMonths! >= 0, `${label}: negative runway`);
      }

      const expectedStatus: RunwayStatus =
        expectedOut !== null
          ? 'default-dead'
          : revenue > 0 && netBurn <= 0
            ? 'profitable'
            : 'beyond-horizon';
      assert(r.status === expectedStatus, `${label}: status ${r.status} != ${expectedStatus}`);
    }
  });

  it('declines linearly no matter how many months are requested', () => {
    const r = simulateRunway({ cash: 120_000, monthlyPayroll: 10_000, horizonMonths: 12 });
    for (let m = 1; m <= 12; m++) {
      expect(r.months[m - 1]!.cashEnd).toBe(120_000 - 10_000 * m);
    }
    // Running out at exactly the horizon boundary leaves cash at zero, not below it.
    expect(r.cashOutMonth).toBeNull();
    expect(r.runwayMonths).toBeNull();
    expect(r.status).toBe('beyond-horizon');
  });
});

// ---------------------------------------------------------------------------
// 3. One-offs, raises and hires take effect in their own month.
// ---------------------------------------------------------------------------

describe('fuzz: cash events and hires land in their month', () => {
  it('applies one-offs, raises and hires exactly where they belong', () => {
    const rng = makeRng(0x5eed_0003);
    for (let i = 0; i < 200; i++) {
      const horizon = rng.int(1, 36);
      const cash = rng.int(0, 2_000_000);
      const payroll = rng.int(0, 100_000);
      const opex = rng.int(0, 100_000);
      const label = `case ${i} (horizon=${horizon})`;

      const monthPick = (): number =>
        rng.chance(0.12) ? rng.int(horizon + 1, horizon + 5) : rng.int(1, horizon);
      const oneOffBy = new Array<number>(horizon + 1).fill(0);
      const raiseBy = new Array<number>(horizon + 1).fill(0);
      const hireCostBy = new Array<number>(horizon + 1).fill(0);
      const oneOffs: CashEvent[] = [];
      const raises: CashEvent[] = [];
      const hires: Hire[] = [];

      const oneOffCount = rng.int(0, 5);
      for (let j = 0; j < oneOffCount; j++) {
        const month = monthPick();
        const amount = rng.int(1, 400_000);
        oneOffs.push({ month, amount, label: `one-off-${j}` });
        if (month <= horizon) oneOffBy[month]! += amount;
      }
      const raiseCount = rng.int(0, 4);
      for (let j = 0; j < raiseCount; j++) {
        const month = monthPick();
        const amount = rng.int(1, 1_500_000);
        raises.push({ month, amount, label: `raise-${j}` });
        if (month <= horizon) raiseBy[month]! += amount;
      }
      const hireCount = rng.int(0, 3);
      for (let j = 0; j < hireCount; j++) {
        const month = monthPick();
        const monthlyCost = rng.int(1_000, 40_000);
        hires.push({ month, monthlyCost, title: `hire-${j}` });
        if (month <= horizon) hireCostBy[month]! += monthlyCost;
      }

      const r = simulateRunway({
        cash,
        monthlyPayroll: payroll,
        monthlyOpex: opex,
        oneOffs,
        raises,
        hires,
        horizonMonths: horizon,
      });

      let expectedCash = cash;
      let runningPayroll = payroll;
      for (let m = 1; m <= horizon; m++) {
        runningPayroll += hireCostBy[m]!;
        expectedCash += raiseBy[m]! - (runningPayroll + opex) - oneOffBy[m]!;
        const row = r.months[m - 1]!;
        if (row.raised !== raiseBy[m]) fail(`${label}: raises misplaced in month ${m}`);
        if (row.oneOffs !== oneOffBy[m]) fail(`${label}: one-offs misplaced in month ${m}`);
        if (row.payroll !== runningPayroll) fail(`${label}: hire cost missing from month ${m} payroll`);
        if (row.netBurn !== runningPayroll + opex + oneOffBy[m]) fail(`${label}: net burn wrong in month ${m}`);
        if (row.cashEnd !== expectedCash) fail(`${label}: cash ledger wrong in month ${m}`);
      }

      const totalRaised = raiseBy.reduce((a, b) => a + b, 0);
      assert(r.totalRaised === totalRaised, `${label}: totalRaised ${r.totalRaised} != ${totalRaised}`);
      assert(
        r.months.every((row) => row.raised === 0 || row.month <= horizon),
        `${label}: an event leaked past the horizon`,
      );
    }
  });
});

// ---------------------------------------------------------------------------
// 4. runwayScenarios never inverts optimistic vs pessimistic (including negative growth).
// ---------------------------------------------------------------------------

describe('fuzz: runwayScenarios ordering', () => {
  it('keeps optimistic >= base >= pessimistic and lean >= base for seeded inputs', () => {
    const rng = makeRng(0x5eed_0004);
    for (let i = 0; i < 200; i++) {
      const { input, horizon } = randomRunwayInput(rng);
      const scenarios = runwayScenarios(input);
      const label = `case ${i}`;

      expect(scenarios.map((s) => s.key)).toEqual(['base', 'optimistic', 'pessimistic', 'lean']);
      for (const scenario of scenarios) {
        checkRunwayResult(scenario.result, horizon, `${label}/${scenario.key}`);
      }

      const by = (key: string): RunwayResult => scenarios.find((s) => s.key === key)!.result;
      // Growth is monotone: optimistic growth >= base growth >= pessimistic growth, so
      // with a non-negative revenue base and margin the ending cash follows. At extreme
      // compounded magnitudes the differences can fall below double precision, so allow
      // a relative floating-point slack (comparisons must never be inverted, but may tie).
      const cashScale = Math.max(1, Math.abs(by('optimistic').endCash), Math.abs(by('pessimistic').endCash));
      const slack = 1e-12 * cashScale;
      assert(by('optimistic').endCash >= by('base').endCash - slack, `${label}: optimistic ended below base`);
      assert(by('base').endCash >= by('pessimistic').endCash - slack, `${label}: base ended below pessimistic`);
      assert(by('lean').endCash >= by('base').endCash - slack, `${label}: lean ended below base`);
      assert(
        by('optimistic').input.revenueGrowthPct >= by('pessimistic').input.revenueGrowthPct,
        `${label}: optimistic growth rate below pessimistic`,
      );

      // For a clearly negative plan, the two must differ, not tie: optimistic halves the
      // decline while pessimistic accelerates it (runway.ts descriptions). Only require the
      // strict separation when the implied advantage is well above the float granularity.
      const g = input.revenueGrowthPct ?? 0;
      const revenue = input.monthlyRevenue ?? 0;
      const margin = input.grossMarginPct ?? 100;
      if (g <= -1 && g >= -99 && revenue >= 1_000 && margin >= 50 && horizon >= 2) {
        // Month-2 gross-profit head start of the optimistic case over the pessimistic one,
        // a conservative lower bound on the ending-cash difference.
        const advantageFloor = revenue * (margin / 100) * (-g / 100);
        if (advantageFloor > 1e-9 * cashScale) {
          assert(
            by('optimistic').endCash > by('pessimistic').endCash,
            `${label}: negative-growth scenarios inverted or tied (g=${g})`,
          );
          const optimisticRunway = by('optimistic').runwayMonths;
          const pessimisticRunway = by('pessimistic').runwayMonths;
          assert(
            optimisticRunway === null || pessimisticRunway === null || optimisticRunway >= pessimisticRunway,
            `${label}: optimistic runway shorter than pessimistic under decline`,
          );
        }
      }
    }
  });
});

// ---------------------------------------------------------------------------
// 5. computeMetrics: null-or-finite values and valid grades for any inputs.
// ---------------------------------------------------------------------------

function randomMetricsInput(rng: Rng): MetricsInput {
  const input: MetricsInput = {
    mrr: rng.int(0, 10_000_000),
    newMrr: rng.chance(0.2) ? 0 : rng.int(0, 1_000_000),
    expansionMrr: rng.chance(0.2) ? 0 : rng.int(0, 1_000_000),
    churnedMrr: rng.chance(0.2) ? 0 : rng.int(0, 1_000_000),
    contractionMrr: rng.chance(0.2) ? 0 : rng.int(0, 1_000_000),
    customers: rng.chance(0.15) ? 0 : rng.int(1, 100_000),
    newCustomers: rng.chance(0.2) ? 0 : rng.int(0, 5_000),
    salesMarketingSpend: rng.chance(0.2) ? 0 : rng.int(0, 2_000_000),
    grossMarginPct: rng.chance(0.3) ? undefined : round2(rng.real(0, 100)),
    netBurn: rng.chance(0.2) ? 0 : rng.int(-500_000, 5_000_000),
    currency: rng.chance(0.2) ? 'EUR' : undefined,
  };
  return input;
}

function checkMetricsResult(raw: MetricsInput, r: ReturnType<typeof computeMetrics>, label: string): void {
  assert(r.metrics.length > 0, `${label}: empty scorecard`);
  assert(
    new Set(r.metrics.map((m) => m.key)).size === r.metrics.length,
    `${label}: duplicate metric keys`,
  );
  for (const metric of r.metrics) {
    assert(typeof metric.key === 'string' && metric.key.length > 0, `${label}: metric without a key`);
    assert(
      metric.value === null || Number.isFinite(metric.value),
      `${label}: metric ${metric.key} is ${String(metric.value)}`,
    );
    assert(GRADES.includes(metric.grade), `${label}: metric ${metric.key} has grade ${String(metric.grade)}`);
    assert(UNITS.includes(metric.unit), `${label}: metric ${metric.key} has unit ${String(metric.unit)}`);
    assert(typeof metric.label === 'string' && typeof metric.benchmark === 'string' && typeof metric.formula === 'string',
      `${label}: metric ${metric.key} missing copy`);
  }
  // Missing new or churned MRR is not 0: then the month's movement is unknown (null).
  const flowsGiven = Number.isFinite(raw.newMrr) && Number.isFinite(raw.churnedMrr);
  if (flowsGiven) {
    assert(r.startMrr !== null && Number.isFinite(r.startMrr) && r.startMrr >= 0, `${label}: bad startMrr`);
    assert(r.netNewMrr !== null && Number.isFinite(r.netNewMrr), `${label}: bad netNewMrr`);
  } else {
    assert(r.startMrr === null && r.netNewMrr === null, `${label}: movement guessed from missing inputs`);
  }
  for (const metric of r.metrics) {
    if (metric.needs) assert(metric.value === null && metric.grade === 'na', `${label}: ${metric.key} graded without data`);
  }
  assert(Array.isArray(r.insights) && r.insights.every((s) => typeof s === 'string'), `${label}: bad insights`);
  const arr = r.metrics.find((m) => m.key === 'arr')!;
  const normalizedMrr = typeof raw.mrr === 'number' && Number.isFinite(raw.mrr) ? Math.max(0, raw.mrr) : 0;
  assert(arr.value === normalizedMrr * 12, `${label}: ARR formula drifted`);
}

describe('fuzz: computeMetrics robustness', () => {
  it('returns null-or-finite metrics with valid grades for seeded inputs', () => {
    const rng = makeRng(0x5eed_0005);
    for (let i = 0; i < 400; i++) {
      const input = randomMetricsInput(rng);
      const r = computeMetrics(input);
      checkMetricsResult(input, r, `case ${i}`);
    }
  });

  it('never throws or produces NaN for all-zero and empty inputs', () => {
    const zeros: MetricsInput = {
      mrr: 0,
      newMrr: 0,
      expansionMrr: 0,
      churnedMrr: 0,
      contractionMrr: 0,
      customers: 0,
      newCustomers: 0,
      salesMarketingSpend: 0,
      grossMarginPct: 0,
      netBurn: 0,
    };
    const inputs: MetricsInput[] = [zeros, { mrr: 0 }, {} as unknown as MetricsInput];
    for (const input of inputs) {
      const r = computeMetrics(input);
      checkMetricsResult(input, r, 'zeros');
    }
    expect(computeMetrics(zeros).metrics.find((m) => m.key === 'arr')!.value).toBe(0);
    expect(computeMetrics(zeros).startMrr).toBe(0);
    expect(computeMetrics(zeros).netNewMrr).toBe(0);
  });
});

// ---------------------------------------------------------------------------
// 6. pipelineStats: totals, counts and derived sets line up with the investor list.
// ---------------------------------------------------------------------------

interface GeneratedPipeline {
  investors: Investor[];
  opts: { target?: number | null; today?: string; staleDays?: number; currency?: string };
}

function randomPipeline(rng: Rng): GeneratedPipeline {
  const todayDay = rng.int(0, 500);
  const today = rng.chance(0.85) ? isoDay(todayDay) : undefined;
  const count = rng.int(0, 40);
  const investors: Investor[] = [];
  for (let j = 0; j < count; j++) {
    const investor: Investor = {
      id: `inv-${j}`,
      name: `Investor ${j}`,
      stage: rng.pick(STAGES),
    };
    if (rng.chance(0.85)) investor.checkSize = rng.int(0, 5_000_000);
    if (rng.chance(0.75)) investor.lastContact = isoDay(todayDay - rng.int(0, 240));
    if (rng.chance(0.8)) investor.nextStepBy = isoDay(todayDay + rng.int(-80, 40));
    investors.push(investor);
  }

  let target: number | null | undefined;
  const roll = rng.next();
  if (roll < 0.25) target = undefined;
  else if (roll < 0.4) target = null;
  else if (roll < 0.5) target = 0;
  else target = rng.int(1, 20_000_000);

  const opts: GeneratedPipeline['opts'] = { target, today };
  if (rng.chance(0.5)) opts.staleDays = rng.int(1, 40);
  if (rng.chance(0.2)) opts.currency = 'EUR';
  return { investors, opts };
}

const checkSizeOf = (inv: Investor): number =>
  typeof inv.checkSize === 'number' && Number.isFinite(inv.checkSize) ? Math.max(0, inv.checkSize) : 0;

describe('fuzz: pipelineStats consistency', () => {
  it('matches counts, stage totals and active/stale/overdue sets', () => {
    const rng = makeRng(0x5eed_0006);
    for (let i = 0; i < 350; i++) {
      const { investors, opts } = randomPipeline(rng);
      const s = pipelineStats(investors, opts);
      const label = `case ${i} (${investors.length} investors)`;

      // Counts.
      expect(s.total).toBe(investors.length);
      expect(s.byStage.map((row) => row.stage)).toEqual([...STAGES]);
      expect(s.byStage.reduce((a, row) => a + row.count, 0)).toBe(investors.length);
      expect(s.active).toBe(investors.filter((inv) => ACTIVE_STAGES.includes(inv.stage)).length);

      // Money totals: every investor is counted once with a non-negative cheque,
      // and a committed dollar carries weight 1 while every other stage is >= 0.
      const totalCheque = investors.reduce((a, inv) => a + checkSizeOf(inv), 0);
      const committed = investors
        .filter((inv) => inv.stage === 'committed')
        .reduce((a, inv) => a + checkSizeOf(inv), 0);
      expect(s.byStage.reduce((a, row) => a + row.amount, 0)).toBe(totalCheque);
      expect(s.committed).toBe(committed);
      assert(Number.isFinite(s.weighted) && s.weighted >= 0, `${label}: weighted is not finite/non-negative`);
      // weighted includes committed dollars at probability 1; only rounding can dip below.
      assert(s.weighted >= s.committed - 1e-5, `${label}: weighted ${s.weighted} below committed ${s.committed}`);

      // Stale: only active conversations, only when `today` is supplied.
      const staleDays = opts.staleDays ?? 10;
      const expectedStaleIds = opts.today
        ? investors
            .filter(
              (inv) =>
                ACTIVE_STAGES.includes(inv.stage) &&
                (inv.lastContact === undefined || daysBetween(inv.lastContact, opts.today!) >= staleDays),
            )
            .map((inv) => inv.id)
        : [];
      expect(s.stale.map((inv) => inv.id)).toEqual(expectedStaleIds);
      for (const inv of s.stale) {
        assert(ACTIVE_STAGES.includes(inv.stage), `${label}: stale ${inv.id} is not an active conversation`);
      }

      // Overdue: documented as "Unfinished conversations whose next-step date has passed",
      // i.e. everything except passed (target and committed included), not just active stages.
      const expectedOverdueIds = opts.today
        ? investors
            .filter(
              (inv) =>
                inv.nextStepBy !== undefined &&
                inv.nextStepBy !== '' &&
                inv.stage !== 'passed' &&
                inv.nextStepBy < opts.today!,
            )
            .map((inv) => inv.id)
        : [];
      expect(s.overdue.map((inv) => inv.id)).toEqual(expectedOverdueIds);
      for (const inv of s.overdue) {
        assert(inv.stage !== 'passed', `${label}: passed investor ${inv.id} marked overdue`);
        assert(inv.nextStepBy !== undefined && inv.nextStepBy < opts.today!, `${label}: overdue ${inv.id} has no past date`);
      }

      // Target-derived fields.
      const target = opts.target;
      if (typeof target === 'number' && target > 0) {
        expect(s.target).toBe(target);
        expect(s.remaining).toBe(Math.max(0, target - s.committed));
        expect(s.committedPct).toBeCloseTo((s.committed / target) * 100, 9);
        expect(s.coveragePct).toBeCloseTo((s.weighted / target) * 100, 9);
        expect(Number.isFinite(s.committedPct)).toBe(true);
        expect(Number.isFinite(s.coveragePct)).toBe(true);
      } else {
        expect(s.target).toBeNull();
        expect(s.committedPct).toBeNull();
        expect(s.coveragePct).toBeNull();
        expect(s.remaining).toBeNull();
      }

      expect(s.insights.length).toBeGreaterThan(0);
      expect(s.insights.every((line) => typeof line === 'string')).toBe(true);
    }
  });

  it('returns clean zeros for an empty pipeline', () => {
    const withTarget = pipelineStats([], { target: 2_000_000, today: '2026-12-05' });
    expect(withTarget.total).toBe(0);
    expect(withTarget.active).toBe(0);
    expect(withTarget.committed).toBe(0);
    expect(withTarget.weighted).toBe(0);
    expect(withTarget.byStage.every((row) => row.count === 0 && row.amount === 0)).toBe(true);
    expect(withTarget.stale).toEqual([]);
    expect(withTarget.overdue).toEqual([]);
    expect(withTarget.target).toBe(2_000_000);
    expect(withTarget.committedPct).toBe(0);
    expect(withTarget.coveragePct).toBe(0);
    expect(withTarget.remaining).toBe(2_000_000);
    expect(withTarget.insights.join(' ')).toMatch(/empty/i);
    for (const value of [
      withTarget.total,
      withTarget.active,
      withTarget.committed,
      withTarget.weighted,
      withTarget.committedPct!,
      withTarget.coveragePct!,
      withTarget.remaining!,
    ]) {
      expect(Number.isFinite(value)).toBe(true);
    }

    const withoutTarget = pipelineStats([]);
    expect(withoutTarget.total).toBe(0);
    expect(withoutTarget.weighted).toBe(0);
    expect(withoutTarget.target).toBeNull();
    expect(withoutTarget.committedPct).toBeNull();
    expect(withoutTarget.coveragePct).toBeNull();
    expect(withoutTarget.remaining).toBeNull();
  });

  it('counts passed investors without adding pipeline value', () => {
    const s = pipelineStats(
      [
        { id: 'p1', name: 'Passed One', stage: 'passed', checkSize: 1_000_000, nextStepBy: '2020-01-01' },
        { id: 'p2', name: 'Passed Two', stage: 'passed' },
      ],
      { today: '2026-12-05' },
    );
    expect(s.total).toBe(2);
    expect(s.active).toBe(0);
    expect(s.committed).toBe(0);
    expect(s.weighted).toBe(0);
    expect(s.stale).toEqual([]);
    expect(s.overdue).toEqual([]);
    expect(s.byStage.find((row) => row.stage === 'passed')!.count).toBe(2);
  });
});
