import { afterEach, describe, expect, it } from 'vitest';
import { computeCapTable, exitPayouts, type CapTableInput, type Safe } from '../src/captable';
import { parseHoldersCsv } from '../src/csv';
import { pipelineStats, STAGES, type Investor, type Stage } from '../src/pipeline';
import { monthLabel, runwayScenarios, simulateRunway, type RunwayInput, type RunwayResult } from '../src/runway';

/**
 * Edge properties the other suites do not reach:
 * - dates: pipeline staleness and overdue next steps follow calendar days, whatever the
 *   machine's time zone and however a hand-edited file spells the date; month labels;
 * - runway scenarios: optimistic never worse than the plan, pessimistic never better, lean
 *   never worse;
 * - cap table with a round, a pool target and mixed SAFEs: percentages sum to 100, the new
 *   investor buys exactly investment / post-money, the pool lands on its target, and an exit
 *   is split without losing a cent;
 * - pipeline statistics do not depend on the order of the investors;
 * - CSV: BOM, CRLF/CR, quoted names with commas, quotes and newlines, Carta-style extra
 *   columns, grouped numbers and comment banners all read back exactly.
 *
 * Seeded with mulberry32; no Math.random, fixed case counts.
 */

type Rng = () => number;
function mulberry32(seed: number): Rng {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
}
const randInt = (rng: Rng, lo: number, hi: number): number => lo + Math.floor(rng() * (hi - lo + 1));
const uniform = (rng: Rng, lo: number, hi: number): number => lo + rng() * (hi - lo);
const pick = <T>(rng: Rng, xs: readonly T[]): T => xs[Math.floor(rng() * xs.length)]!;
const rel = (a: number, b: number): number =>
  a === b ? 0 : Math.abs(a - b) / Math.max(1e-300, Math.abs(a), Math.abs(b));
function shuffle<T>(rng: Rng, xs: readonly T[]): T[] {
  const out = [...xs];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [out[i], out[j]] = [out[j]!, out[i]!];
  }
  return out;
}

// ---------------------------------------------------------------------------------------
// Dates
// ---------------------------------------------------------------------------------------

const ZONES = ['UTC', 'America/New_York', 'Pacific/Auckland', 'Asia/Kolkata', 'America/St_Johns'] as const;
const originalTz = process.env.TZ;
afterEach(() => {
  if (originalTz === undefined) delete process.env.TZ;
  else process.env.TZ = originalTz;
});

const pad = (n: number): string => String(n).padStart(2, '0');
const daysInMonth = (y: number, m: number): number => new Date(Date.UTC(y, m, 0)).getUTCDate();
/** Calendar-day number of a date, independent of any time zone. */
const dayNumber = (y: number, m: number, d: number): number => Date.UTC(y, m - 1, d) / 86_400_000;

interface Day {
  y: number;
  m: number;
  d: number;
}
function randomDay(rng: Rng): Day {
  const y = randInt(rng, 2024, 2028);
  const m = randInt(rng, 1, 12);
  return { y, m, d: randInt(rng, 1, daysInMonth(y, m)) };
}
const iso = (t: Day): string => `${t.y}-${pad(t.m)}-${pad(t.d)}`;
/** The ways a hand-edited or older file spells a date that YYYY-MM-DD readers still recognise. */
function spell(rng: Rng, t: Day): string {
  switch (randInt(rng, 0, 3)) {
    case 0:
      return iso(t);
    case 1:
      return `${t.y}-${t.m}-${t.d}`; // unpadded
    case 2:
      return `${iso(t)}T${pad(randInt(rng, 0, 23))}:${pad(randInt(rng, 0, 59))}:00.000Z`;
    default:
      return `${iso(t)}T${pad(randInt(rng, 0, 23))}:30:00-05:00`;
  }
}
const addDays = (t: Day, n: number): Day => {
  const d = new Date(Date.UTC(t.y, t.m - 1, t.d + n));
  return { y: d.getUTCFullYear(), m: d.getUTCMonth() + 1, d: d.getUTCDate() };
};

describe('dates', () => {
  it('flags stale conversations and overdue next steps by calendar day, in every time zone and spelling', () => {
    const rng = mulberry32(0xda7e_5001);
    const cases = Array.from({ length: 400 }, (_, i) => {
      const today = randomDay(rng);
      const last = addDays(today, randInt(rng, -20, 3));
      const by = addDays(today, randInt(rng, -40, 5));
      return {
        today: iso(today),
        investor: {
          id: `i${i}`,
          name: `I${i}`,
          stage: pick(rng, ['contacted', 'meeting', 'diligence', 'term-sheet'] as const),
          lastContact: spell(rng, last),
          nextStepBy: spell(rng, by),
        } satisfies Investor,
        staleExpected: dayNumber(today.y, today.m, today.d) - dayNumber(last.y, last.m, last.d) >= 10,
        overdueExpected: dayNumber(by.y, by.m, by.d) < dayNumber(today.y, today.m, today.d),
      };
    });
    const bad: string[] = [];
    for (const zone of ZONES) {
      process.env.TZ = zone;
      for (const c of cases) {
        const s = pipelineStats([c.investor], { today: c.today, staleDays: 10 });
        const stale = s.stale.length === 1;
        const overdue = s.overdue.length === 1;
        if (stale !== c.staleExpected) bad.push(`${zone}: last ${c.investor.lastContact}, today ${c.today}: stale ${stale}`);
        if (overdue !== c.overdueExpected) bad.push(`${zone}: by ${c.investor.nextStepBy}, today ${c.today}: overdue ${overdue}`);
      }
    }
    expect(bad.slice(0, 8)).toEqual([]);
  });

  it('treats a contact dated after today as recent, and an unreadable date as no contact', () => {
    const base: Investor = { id: 'a', name: 'A', stage: 'meeting' };
    expect(pipelineStats([{ ...base, lastContact: '2026-12-20' }], { today: '2026-12-12' }).stale).toEqual([]);
    for (const lastContact of ['2026-13-01', 'last week', '', '12/01/2026']) {
      expect(pipelineStats([{ ...base, lastContact }], { today: '2026-12-12' }).stale, lastContact).toHaveLength(1);
    }
    // An unreadable deadline cannot be judged overdue; a passed or empty one is not either.
    for (const nextStepBy of ['2026-13-01', 'soon', '12/01/2026']) {
      expect(pipelineStats([{ ...base, nextStepBy }], { today: '2026-12-12' }).overdue, nextStepBy).toEqual([]);
    }
    expect(pipelineStats([{ ...base, stage: 'passed', nextStepBy: '2026-01-01' }], { today: '2026-12-12' }).overdue).toEqual([]);
    // Due today is not overdue yet.
    expect(pipelineStats([{ ...base, nextStepBy: '2026-12-12' }], { today: '2026-12-12' }).overdue).toEqual([]);
  });

  it('labels every projected month like a calendar does, across year ends', () => {
    const rng = mulberry32(0x1abe_1001);
    for (let i = 0; i < 500; i++) {
      const y = randInt(rng, 1999, 2099);
      const m = randInt(rng, 1, 12);
      const k = randInt(rng, 1, 120);
      const d = new Date(Date.UTC(y, m - 1 + k - 1, 1));
      expect(monthLabel(`${y}-${pad(m)}`, k)).toBe(`${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}`);
    }
    for (const bad of [undefined, '', '2026-13', '2026-00', '2026-1', '202612', 'garbage']) {
      expect(monthLabel(bad, 4), String(bad)).toBe('M4');
    }
  });
});

// ---------------------------------------------------------------------------------------
// Runway scenarios
// ---------------------------------------------------------------------------------------

function randomPlan(rng: Rng): RunwayInput {
  return {
    cash: Math.round(uniform(rng, 0, 3e6)),
    monthlyRevenue: rng() < 0.2 ? 0 : Math.round(uniform(rng, 0, 2e5)),
    revenueGrowthPct: pick(rng, [0, uniform(rng, -30, 0), uniform(rng, 0, 30), uniform(rng, 200, 450)]),
    grossMarginPct: uniform(rng, 20, 100),
    monthlyPayroll: Math.round(uniform(rng, 0, 3e5)),
    monthlyOpex: Math.round(uniform(rng, 0, 1e5)),
    opexGrowthPct: uniform(rng, -5, 10),
    hires: Array.from({ length: randInt(rng, 0, 4) }, () => ({ month: randInt(rng, 1, 36), monthlyCost: Math.round(uniform(rng, 5e3, 2e4)) })),
    raises: rng() < 0.4 ? [{ month: randInt(rng, 1, 36), amount: Math.round(uniform(rng, 1e5, 5e6)) }] : [],
    oneOffs: rng() < 0.5 ? [{ month: randInt(rng, 1, 36), amount: Math.round(uniform(rng, 1e3, 1e5)) }] : [],
    horizonMonths: pick(rng, [12, 24, 36, 60]),
    startMonth: '2026-12',
  };
}

/** a is at least as good a plan as b: cash never lower in any month (to the cent) and runway never shorter. */
function noWorse(a: RunwayResult, b: RunwayResult): string | null {
  for (let i = 0; i < a.months.length; i++) {
    if (a.months[i]!.cashEnd < b.months[i]!.cashEnd - 0.01 - 1e-9 * Math.abs(b.months[i]!.cashEnd)) {
      return `month ${i + 1}: ${a.months[i]!.cashEnd} < ${b.months[i]!.cashEnd}`;
    }
  }
  const ra = a.runwayMonths ?? Infinity;
  const rb = b.runwayMonths ?? Infinity;
  if (ra < rb - 0.01) return `runway ${ra} < ${rb}`;
  return null;
}

describe('runway scenarios', () => {
  it('optimistic is never worse than the plan, pessimistic never better, lean never worse', () => {
    const rng = mulberry32(0x5ce0_a210);
    const bad: string[] = [];
    for (let i = 0; i < 400; i++) {
      const plan = randomPlan(rng);
      const [base, optimistic, pessimistic, lean] = runwayScenarios(plan).map((s) => s.result) as [RunwayResult, RunwayResult, RunwayResult, RunwayResult];
      const checks: Array<[string, string | null]> = [
        ['optimistic vs base', noWorse(optimistic, base)],
        ['base vs pessimistic', noWorse(base, pessimistic)],
        ['lean vs base', noWorse(lean, base)],
      ];
      for (const [what, why] of checks) if (why) bad.push(`case ${i} (growth ${plan.revenueGrowthPct}): ${what}: ${why}`);
      // The base scenario is the plan itself.
      expect(base.months).toEqual(simulateRunway(plan).months);
    }
    expect(bad.slice(0, 5)).toEqual([]);
  });
});

// ---------------------------------------------------------------------------------------
// Cap table: round + pool + mixed SAFEs
// ---------------------------------------------------------------------------------------

function randomCapTable(rng: Rng): CapTableInput {
  const holders = Array.from({ length: randInt(rng, 1, 8) }, (_, i) => ({
    id: `h${i}`,
    name: `H${i}`,
    kind: i < 2 ? ('founder' as const) : pick(rng, ['employee', 'advisor', 'investor', 'other'] as const),
    shares: randInt(rng, 1e4, 5e6),
  }));
  const safes: Safe[] = Array.from({ length: randInt(rng, 0, 5) }, (_, i) => ({
    id: `s${i}`,
    investor: `S${i}`,
    amount: Math.round(uniform(rng, 5e4, 1e6)),
    kind: rng() < 0.5 ? 'pre-money' : 'post-money',
    ...(rng() < 0.8 ? { cap: Math.round(uniform(rng, 5e6, 4e7)) } : {}),
    ...(rng() < 0.5 ? { discountPct: pick(rng, [10, 15, 20, 25]) } : {}),
  }));
  return {
    holders,
    optionsGranted: rng() < 0.5 ? randInt(rng, 0, 1e6) : 0,
    optionPoolAvailable: rng() < 0.7 ? randInt(rng, 0, 2e6) : 0,
    safes,
    round:
      rng() < 0.85
        ? { name: 'A', preMoney: Math.round(uniform(rng, 8e6, 1e8)), investment: Math.round(uniform(rng, 1e6, 3e7)), targetPoolPct: pick(rng, [0, 5, 10, 12, 15, 20]) }
        : null,
  };
}

describe('cap table with a round, a pool target and mixed SAFEs', () => {
  it('sums to 100%, prices the new investor at investment / post-money, lands the pool on target and splits an exit exactly', () => {
    const rng = mulberry32(0xca97_ab1e);
    const bad: string[] = [];
    let priced = 0;
    for (let i = 0; i < 600; i++) {
      const input = randomCapTable(rng);
      let r;
      try {
        r = computeCapTable(input);
      } catch {
        continue; // refused terms are covered by captable.safes.prop.test.ts
      }
      priced += 1;
      const total = r.rows.reduce((a, row) => a + row.pctAfter, 0);
      if (Math.abs(total - 100) > 1e-9) bad.push(`case ${i}: percentages sum to ${total}`);
      const shares = r.rows.reduce((a, row) => a + row.sharesAfter, 0);
      if (rel(shares, r.totalAfter) > 1e-12) bad.push(`case ${i}: rows hold ${shares} of ${r.totalAfter} shares`);
      if (input.round) {
        const { preMoney, investment, targetPoolPct = 0 } = input.round;
        const price = r.pricePerShare!;
        if (rel(price * r.newInvestorShares, investment) > 1e-9) bad.push(`case ${i}: new shares x price ${price * r.newInvestorShares} != ${investment}`);
        const investorRow = r.rows.find((row) => row.kind === 'new-investor')!;
        const expectedPct = (investment / (preMoney + investment)) * 100;
        if (rel(investorRow.pctAfter, expectedPct) > 1e-9) bad.push(`case ${i}: new investor ${investorRow.pctAfter}% != ${expectedPct}%`);
        if (rel(price * r.totalAfter, preMoney + investment) > 1e-9) bad.push(`case ${i}: price x shares ${price * r.totalAfter} != post-money`);
        const pool = r.rows.find((row) => row.kind === 'pool');
        const poolPct = pool ? pool.pctAfter : 0;
        if (r.poolTopUp > 0 && Math.abs(poolPct - targetPoolPct) > 1e-7) bad.push(`case ${i}: pool ${poolPct}% after a top-up, target ${targetPoolPct}%`);
        if (r.poolTopUp === 0 && targetPoolPct > 0 && poolPct < targetPoolPct - 1e-7) bad.push(`case ${i}: pool ${poolPct}% under target ${targetPoolPct}% with no top-up`);
        // No SAFE pays more per share than the new money.
        for (const c of r.safeConversions) {
          if (c.price !== null && c.price > price * (1 + 1e-9)) bad.push(`case ${i}: ${c.investor} pays ${c.price} > round ${price}`);
        }
      }
      const exit = uniform(rng, 0, 5e8);
      const payouts = exitPayouts(r, exit);
      const paid = payouts.reduce((a, p) => a + p.payout, 0);
      if (payouts.some((p) => !(p.payout >= 0))) bad.push(`case ${i}: a negative or NaN payout`);
      if (Math.abs(paid - exit) > 1e-6 * Math.max(1, exit)) bad.push(`case ${i}: exit ${exit} paid out as ${paid}`);
      const pctSum = payouts.reduce((a, p) => a + p.pct, 0);
      if (payouts.length > 0 && Math.abs(pctSum - 100) > 1e-9) bad.push(`case ${i}: payout percentages sum to ${pctSum}`);
    }
    expect(bad.slice(0, 5)).toEqual([]);
    expect(priced).toBeGreaterThan(450);
  });
});

describe('one SAFE\'s terms', () => {
  it('a higher cap never buys more shares, a bigger discount never fewer, and neither moves the new investor', () => {
    const rng = mulberry32(0x5afe_c4b5);
    const bad: string[] = [];
    let compared = 0;
    for (let i = 0; i < 400; i++) {
      const input = randomCapTable(rng);
      if (!input.safes || input.safes.length === 0) continue;
      const k = randInt(rng, 0, input.safes.length - 1);
      const s = input.safes[k]!;
      const variants: Array<[string, Safe, 'fewer' | 'more']> = [];
      if (s.cap) variants.push(['cap x1.5', { ...s, cap: s.cap * 1.5 }, 'fewer']);
      variants.push(['discount +10', { ...s, discountPct: (s.discountPct ?? 0) + 10 }, 'more']);
      let before;
      try {
        before = computeCapTable(input);
      } catch {
        continue;
      }
      for (const [what, changed, expectWay] of variants) {
        let after;
        try {
          after = computeCapTable({ ...input, safes: input.safes.map((x, j) => (j === k ? changed : x)) });
        } catch {
          continue;
        }
        compared += 1;
        const a = before.safeConversions[k]!.shares;
        const b = after.safeConversions[k]!.shares;
        const tol = 1e-9 * Math.max(1, a);
        if (expectWay === 'fewer' ? b > a + tol : b < a - tol) bad.push(`case ${i} ${what}: ${a} -> ${b} shares`);
        if (input.round) {
          const pa = before.rows.find((r) => r.kind === 'new-investor')!.pctAfter;
          const pb = after.rows.find((r) => r.kind === 'new-investor')!.pctAfter;
          if (Math.abs(pa - pb) > 1e-9) bad.push(`case ${i} ${what}: new investor ${pa}% -> ${pb}%`);
        }
      }
    }
    expect(bad.slice(0, 5)).toEqual([]);
    expect(compared).toBeGreaterThan(300);
  });
});

// ---------------------------------------------------------------------------------------
// Pipeline order invariance
// ---------------------------------------------------------------------------------------

describe('pipeline statistics', () => {
  it('do not depend on investor order, count every investor once and keep committed <= weighted coverage inputs', () => {
    const rng = mulberry32(0x0bde_7001);
    for (let i = 0; i < 200; i++) {
      const investors: Investor[] = Array.from({ length: randInt(rng, 0, 60) }, (_, k) => ({
        id: `i${k % 40}`, // some duplicate ids: each row still counts
        name: `I${k}`,
        stage: (rng() < 0.05 ? 'bogus' : pick(rng, STAGES)) as Stage,
        ...(rng() < 0.85 ? { checkSize: Math.round(uniform(rng, 0, 2e6)) } : {}),
        ...(rng() < 0.7 ? { lastContact: `2026-${pad(randInt(rng, 10, 12))}-${pad(randInt(rng, 1, 28))}` } : {}),
        ...(rng() < 0.5 ? { nextStepBy: `2026-12-${pad(randInt(rng, 1, 28))}` } : {}),
      }));
      const opts = { target: rng() < 0.8 ? Math.round(uniform(rng, 5e5, 2e7)) : null, today: '2026-12-12' };
      const a = pipelineStats(investors, opts);
      const b = pipelineStats(shuffle(rng, investors), opts);
      expect(a.byStage.reduce((n, s) => n + s.count, 0)).toBe(investors.length);
      expect(a.total).toBe(investors.length);
      expect(b.byStage.map((s) => s.count)).toEqual(a.byStage.map((s) => s.count));
      for (let s = 0; s < a.byStage.length; s++) expect(rel(b.byStage[s]!.amount, a.byStage[s]!.amount)).toBeLessThan(1e-12);
      expect(rel(b.committed, a.committed)).toBeLessThan(1e-12);
      expect(rel(b.weighted, a.weighted)).toBeLessThan(1e-12);
      expect(b.active).toBe(a.active);
      const names = (xs: Investor[]) => xs.map((x) => x.name).sort();
      expect(names(b.stale)).toEqual(names(a.stale));
      expect(names(b.overdue)).toEqual(names(a.overdue));
      if (a.target !== null) expect(a.remaining).toBeCloseTo(Math.max(0, a.target - a.committed), 6);
    }
  });
});

// ---------------------------------------------------------------------------------------
// CSV round trips
// ---------------------------------------------------------------------------------------

const NAME_PARTS = ['Ada', 'Lovelace', 'Zoë', 'O\'Brien', 'Acme, Inc.', 'The "Big" Fund', 'Jürgen', '李', 'Line\nBreak', '  padded  ', '#1 Fund'];

/** Quotes a field when it must be (or sometimes when it need not be). */
function field(rng: Rng, s: string): string {
  const needs = /[",\n\r]/.test(s) || s !== s.trim() || s.startsWith('#');
  return needs || rng() < 0.2 ? `"${s.replace(/"/g, '""')}"` : s;
}
function spellShares(rng: Rng, n: number): string {
  switch (randInt(rng, 0, 3)) {
    case 0:
      return String(n);
    case 1:
      return n.toLocaleString('en-US');
    case 2:
      return `$${n.toLocaleString('en-US')}`;
    default:
      return n.toLocaleString('en-US').replace(/,/g, ' ');
  }
}

describe('CSV round trips', () => {
  it('reads back every holder exactly through BOMs, line endings, quoting, extra columns and comment banners', () => {
    const rng = mulberry32(0xc5f0_0d01);
    const bad: string[] = [];
    for (let i = 0; i < 300; i++) {
      const holders = Array.from({ length: randInt(rng, 1, 12) }, (_, k) => ({
        name: `${pick(rng, NAME_PARTS)}${k}`,
        shares: randInt(rng, 1, 5e7),
      }));
      const eol = pick(rng, ['\n', '\r\n', '\r']);
      const carta = rng() < 0.5;
      const header = carta ? ['Stakeholder ID', 'Stockholder Name', 'Certificate', 'Share Count', 'Issue Date'] : [pick(rng, ['Name', 'name', 'Shareholder']), pick(rng, ['Shares', 'Number of shares', 'Quantity'])];
      const nameAt = carta ? 1 : 0;
      const sharesAt = carta ? 3 : 1;
      const lines: string[] = [];
      if (rng() < 0.4) lines.push(pick(rng, ['# Exported from the ledger', '# Exported from Carta, 2026-12-01, all classes', '# note: "draft", do not share']));
      if (rng() < 0.3) lines.push('');
      lines.push(header.join(','));
      for (const h of holders) {
        const cells = header.map((_, c) => (c === nameAt ? field(rng, h.name) : c === sharesAt ? field(rng, spellShares(rng, h.shares)) : field(rng, `x${c}`)));
        lines.push(cells.join(','));
      }
      let text = lines.join(eol);
      if (rng() < 0.5) text += eol + (rng() < 0.5 ? eol : '');
      if (rng() < 0.3) text = `﻿${text}`;
      const r = parseHoldersCsv(text);
      const got = r.holders.map((h) => `${h.name}=${h.shares}`);
      const want = holders.map((h) => `${h.name.trim()}=${h.shares}`);
      if (r.errors.length > 0 || JSON.stringify(got) !== JSON.stringify(want)) {
        bad.push(`case ${i}: ${JSON.stringify(text).slice(0, 160)} -> errors ${JSON.stringify(r.errors)}, got ${JSON.stringify(got).slice(0, 120)}`);
      }
    }
    expect(bad.slice(0, 4)).toEqual([]);
  });

  it('reports the line a bad row starts on, counting quoted line breaks and comment banners', () => {
    const csv = '# Exported, 2026-12-01\r\nName,Shares\r\n"Ada\r\nLovelace",100\r\nBob,lots\r\n';
    const r = parseHoldersCsv(csv);
    expect(r.holders).toEqual([{ name: 'Ada\r\nLovelace', kind: 'other', shares: 100 }]);
    expect(r.errors).toEqual(['Line 5: "Bob" has no readable share count ("lots").']);
  });

  it('keeps a body row whose name starts with # (only a leading banner is a comment)', () => {
    const r = parseHoldersCsv('Name,Shares\n#1 Fund,500\nAda,100\n');
    expect(r.holders.map((h) => h.name)).toEqual(['#1 Fund', 'Ada']);
    expect(r.errors).toEqual([]);
  });
});
