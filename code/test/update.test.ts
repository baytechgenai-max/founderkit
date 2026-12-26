/**
 * The investor update: every figure, change and flag checked against numbers worked out by hand (in the
 * comments), plus a seeded sweep against an independent closed form for flat plans (cash-out month =
 * start + floor(cash / burn), runway = cash / burn), so the cash-out shift investors read is exact.
 */
import { describe, expect, it } from 'vitest';
import {
  addSentUpdate,
  buildInvestorUpdate,
  hasWords,
  NOTHING_TO_RECORD,
  samePeriod,
  updateBaseline,
  daysBetween,
  monthsBetween,
  followUpItems,
  periodLabel,
  sampleSentUpdate,
  sentLists,
  updateFigures,
  workingDraft,
  type SentUpdate,
  type UpdateFigures,
  type UpdateWorkspace,
} from '../src';

const base = (over: Partial<UpdateWorkspace> = {}): UpdateWorkspace => ({
  company: { name: 'Acme', currency: 'USD' },
  // Burn 80,000 + 20,000 = 100,000 a month, no revenue.
  runway: { cash: 1_250_000, monthlyPayroll: 80_000, monthlyOpex: 20_000, horizonMonths: 36 },
  metrics: { mrr: 0 },
  pipeline: {
    roundName: 'Seed',
    target: 2_000_000,
    investors: [
      { id: 'a', name: 'A', stage: 'committed', checkSize: 500_000 },
      { id: 'b', name: 'B', stage: 'meeting', checkSize: 300_000 },
    ],
  },
  ...over,
});

const figures = (over: Partial<UpdateFigures>): UpdateFigures => ({
  month: '2026-11',
  currency: 'USD',
  cash: 1_400_000,
  netBurn: 90_000,
  runwayMonths: 15.56,
  cashOut: '2028-02',
  status: 'default-dead',
  horizonMonths: 36,
  mrr: 0,
  growthPct: null,
  customers: null,
  burnMultiple: null,
  committed: 200_000,
  target: 2_000_000,
  roundName: 'Seed',
  ...over,
});

const sent = (date: string, f: Partial<UpdateFigures>, period = periodLabel(f.month ?? '2026-11')): SentUpdate => ({
  id: `u-${date}`,
  date,
  period,
  figures: figures(f),
  text: 'earlier text',
});

describe('calendar helpers', () => {
  it('labels months and counts months and days across year ends and leap days', () => {
    expect(periodLabel('2026-12')).toBe('December 2026');
    expect(periodLabel('2027-01')).toBe('January 2027');
    expect(periodLabel('Q4')).toBe('Q4');
    expect(monthsBetween('2028-02', '2027-12')).toBe(-2); // (2027*12+12) - (2028*12+2)
    expect(monthsBetween('2026-11', '2027-01')).toBe(2);
    expect(monthsBetween('2026-11', 'soon')).toBeNull();
    expect(daysBetween('2026-11-15', '2026-12-20')).toBe(35); // 15 left in November + 20
    expect(daysBetween('2028-02-28', '2028-03-01')).toBe(2); // 2028 is a leap year
    expect(daysBetween('2027-02-28', '2027-03-01')).toBe(1);
  });
});

describe('figures (hand-computed)', () => {
  it('a flat plan: cash 1,250,000 at a burn of 100,000 runs 12.5 months and runs out in month 13 (December 2027)', () => {
    const f = updateFigures(base(), '2026-12', '2026-12-20');
    expect(f.cash).toBe(1_250_000);
    expect(f.netBurn).toBe(100_000);
    // Months 1-12 leave 50,000; month 13 needs 100,000: 12 + 50,000 / 100,000.
    expect(f.runwayMonths).toBe(12.5);
    // Month 13 counted from December 2026 is December 2027.
    expect(f.cashOut).toBe('2027-12');
    expect(f.status).toBe('default-dead');
    // Only the committed cheque counts: 500,000 of 2,000,000.
    expect(f.committed).toBe(500_000);
    expect(f.target).toBe(2_000_000);
    expect(f.growthPct).toBeNull();
    expect(f.customers).toBeNull();
    expect(f.burnMultiple).toBeNull();
  });

  it('metrics: net new MRR 6,000 + 1,000 - 1,500 - 500 = 5,000 on a start of 50,000 is 10% growth; burn 60,000 / (5,000 x 12) = 1.0x', () => {
    const ws = base({
      metrics: { mrr: 55_000, newMrr: 6_000, expansionMrr: 1_000, churnedMrr: 1_500, contractionMrr: 500, customers: 110, netBurn: 60_000 },
    });
    const f = updateFigures(ws, '2026-12');
    expect(f.mrr).toBe(55_000);
    expect(f.growthPct).toBeCloseTo(10, 12);
    expect(f.burnMultiple).toBeCloseTo(1, 12);
    expect(f.customers).toBe(110);
  });

  it('a plan that never runs out has no cash-out month', () => {
    const f = updateFigures(base({ runway: { cash: 1_000_000, monthlyRevenue: 200_000, grossMarginPct: 100, monthlyPayroll: 50_000 } }), '2026-12');
    expect(f.cashOut).toBeNull();
    expect(f.runwayMonths).toBeNull();
    expect(f.status).toBe('profitable');
    expect(f.netBurn).toBe(-150_000);
  });
});

describe('changes since the last update (hand-computed)', () => {
  const prev = sent('2026-11-15', {});
  const u = buildInvestorUpdate(base(), { month: '2026-12', today: '2026-12-20', sent: [prev] });
  const row = (key: string) => u.rows.find((r) => r.key === key)!;

  it('cash -150,000 is -10.7% of 1,400,000; burn +10,000 is +11.1% of 90,000', () => {
    expect(row('cash')).toMatchObject({ now: '$1.25M', before: '$1.4M', change: '-$150K, -10.7%', tone: 'bad', delta: -150_000 });
    expect(row('netBurn')).toMatchObject({ now: '$100K/month', before: '$90K/month', change: '+$10K, +11.1%', tone: 'bad', delta: 10_000 });
  });

  it('cash-out February 2028 then, December 2027 now: 2 months earlier', () => {
    expect(row('runway')).toMatchObject({
      now: '12.5 months, cash out in December 2027',
      before: '15.6 months, cash out in February 2028',
      change: '2 months earlier',
      tone: 'bad',
      delta: -2,
    });
    expect(u.flags[0]).toEqual({
      tone: 'warn',
      text: expect.stringContaining('Cash-out moved 2 months earlier since your November 2026 update: February 2028 then, December 2027 now.'),
    });
  });

  it('committed 200,000 then 500,000 now: +$300K', () => {
    expect(row('committed')).toMatchObject({ label: 'Seed', now: '$500K committed of $2M (25%)', change: '+$300K committed', tone: 'good', delta: 300_000 });
  });

  it('counts 35 days and 1 month since, and compares with the most recent update only', () => {
    expect(u.daysSince).toBe(35);
    expect(u.monthsSince).toBe(1);
    const older = sent('2026-10-10', { month: '2026-10', cashOut: '2028-06', cash: 1_500_000 });
    const again = buildInvestorUpdate(base(), { month: '2026-12', today: '2026-12-20', sent: [older, prev] });
    expect(again.previous?.date).toBe('2026-11-15');
    expect(again.rows.find((r) => r.key === 'cash')!.delta).toBe(-150_000);
  });

  it('the same cash-out month a month later is on plan: no flag, "same cash-out month"', () => {
    const onPlan = buildInvestorUpdate(base(), { month: '2026-12', today: '2026-12-20', sent: [sent('2026-11-15', { cashOut: '2027-12', runwayMonths: 13.5 })] });
    expect(onPlan.rows.find((r) => r.key === 'runway')).toMatchObject({ change: 'same cash-out month', tone: 'neutral', delta: 0 });
    expect(onPlan.flags.filter((f) => f.tone === 'warn')).toEqual([]);
  });

  it('metrics changes: MRR +5,000 (+10.0%), growth +2.0 points, 10 more customers, burn multiple -0.25x', () => {
    const ws = base({
      metrics: { mrr: 55_000, newMrr: 6_000, expansionMrr: 1_000, churnedMrr: 1_500, contractionMrr: 500, customers: 110, netBurn: 60_000 },
    });
    const m = buildInvestorUpdate(ws, {
      month: '2026-12',
      today: '2026-12-20',
      sent: [sent('2026-11-15', { mrr: 50_000, growthPct: 8, customers: 100, burnMultiple: 1.25 })],
    });
    const r = (key: string) => m.rows.find((x) => x.key === key)!;
    expect(r('mrr')).toMatchObject({ now: '$55K', before: '$50K', change: '+$5,000, +10.0%', tone: 'good', delta: 5_000 });
    expect(r('growth')).toMatchObject({ now: '10%', before: '8%', change: '+2.0 points', tone: 'good' });
    expect(r('customers')).toMatchObject({ now: '110', before: '100', change: '+10', tone: 'good', delta: 10 });
    expect(r('burnMultiple')).toMatchObject({ now: '1.00x', before: '1.25x', change: '-0.25x', tone: 'good' });
    expect(m.text).toContain('- MRR: $55K (+$5,000, +10.0%)');
  });

  it('caps nonsense ratios in the rows and the text at 1,000: over 1,000%, over 1,000x, over 1,000 points', () => {
    // New MRR 999.99 on a start of 0.01: growth 9,999,900%; burn 1e12 / (999.99 x 12) = 8.33e7x.
    // Cash went from 20 cents to a trillion: +$1T, over 1,000%.
    const ws = base({
      runway: { cash: 1e12, monthlyPayroll: 0, monthlyOpex: 0, horizonMonths: 36 },
      metrics: { mrr: 1_000, newMrr: 999.99, churnedMrr: 0, netBurn: 1e12 },
    });
    const m = buildInvestorUpdate(ws, {
      month: '2026-12',
      today: '2026-12-20',
      sent: [sent('2026-11-15', { cash: 0.2, mrr: 1_000, growthPct: 1, burnMultiple: 1 })],
    });
    const r = (key: string) => m.rows.find((x) => x.key === key)!;
    expect(r('growth')).toMatchObject({ now: 'over 1,000%', before: '1%', change: 'over 1,000 points', tone: 'good' });
    expect(r('burnMultiple')).toMatchObject({ now: 'over 1,000x', before: '1.00x', change: 'over 1,000x', tone: 'bad' });
    expect(r('cash').change).toBe('+$1T, over 1,000%');
    expect(m.text).toContain('- MoM MRR growth: over 1,000% (over 1,000 points)');
    expect(m.text).toContain('- Burn multiple: over 1,000x (over 1,000x)');
    expect(m.text).not.toMatch(/\d{7,}|\d[eE][+-]?\d/);

    // The other way: last month's growth and burn multiple were past 1,000 and this month's are not.
    const down = buildInvestorUpdate(
      base({ metrics: { mrr: 55_000, newMrr: 6_000, churnedMrr: 1_000, netBurn: 100_000 } }),
      { month: '2026-12', today: '2026-12-20', sent: [sent('2026-11-15', { mrr: 55_000, growthPct: 5e12, burnMultiple: 5e12 })] },
    );
    const d = (key: string) => down.rows.find((x) => x.key === key)!;
    expect(d('growth')).toMatchObject({ now: '10%', before: 'over 1,000%', change: 'below -1,000 points' });
    expect(d('burnMultiple')).toMatchObject({ now: '1.67x', before: 'over 1,000x', change: 'below -1,000x' });
  });

  it('MRR that fell 60,000 to 55,000 is flagged: $5,000, -8.3%', () => {
    const m = buildInvestorUpdate(base({ metrics: { mrr: 55_000 } }), { month: '2026-12', today: '2026-12-20', sent: [sent('2026-11-15', { mrr: 60_000 })] });
    expect(m.flags.map((f) => f.text)).toContainEqual(expect.stringContaining('MRR fell by $5,000, -8.3% since your November 2026 update.'));
    expect(m.rows.find((r) => r.key === 'mrr')).toMatchObject({ change: '-$5,000, -8.3%', tone: 'bad' });
  });

  it('a cash-out that appears, or goes away, is said in words', () => {
    const appears = buildInvestorUpdate(base(), { month: '2026-12', sent: [sent('2026-11-15', { cashOut: null, runwayMonths: null, status: 'default-alive' })] });
    expect(appears.rows.find((r) => r.key === 'runway')).toMatchObject({ before: 'default alive, breakeven before the cash runs out', change: 'no cash-out in the last update', tone: 'bad' });
    expect(appears.flags[0]!.text).toContain('showed no cash-out on the plan; now cash runs out in December 2027 (12.5 months)');
    const goes = buildInvestorUpdate(base({ runway: { cash: 1_000_000, monthlyRevenue: 200_000, grossMarginPct: 100, monthlyPayroll: 50_000 } }), {
      month: '2026-12',
      sent: [sent('2026-11-15', {})],
    });
    expect(goes.rows.find((r) => r.key === 'runway')).toMatchObject({ now: 'profitable', change: 'no longer runs out', tone: 'good' });
    expect(goes.flags[0]).toMatchObject({ tone: 'good', text: expect.stringContaining('your November 2026 update said February 2028') });
  });

  it('money is not compared across a currency change', () => {
    const m = buildInvestorUpdate(base({ company: { name: 'Acme', currency: 'EUR' } }), { month: '2026-12', sent: [sent('2026-11-15', {})] });
    expect(m.rows.find((r) => r.key === 'cash')).toMatchObject({ now: '€1.25M', before: '$1.4M', change: null, delta: null });
    expect(m.flags.map((f) => f.text)).toContainEqual(expect.stringContaining('was in USD, this one is in EUR'));
  });

  it('flags under 6 months of runway, a long gap since the last update, and nothing to compare on the first update', () => {
    const short = buildInvestorUpdate(base({ runway: { cash: 450_000, monthlyPayroll: 100_000 } }), { month: '2026-12', today: '2027-02-01', sent: [sent('2026-11-15', {})] });
    // 450,000 / 100,000 = 4.5 months; 2026-11-15 to 2027-02-01 is 15 + 31 + 31 + 1 = 78 days.
    expect(short.flags.map((f) => f.text)).toEqual(
      expect.arrayContaining([expect.stringContaining('Under 6 months of runway (4.5)'), expect.stringContaining('went out 78 days ago (2026-11-15)')]),
    );
    const first = buildInvestorUpdate(base(), { month: '2026-12', sent: [] });
    expect(first.previous).toBeNull();
    expect(first.rows.every((r) => r.before === null && r.change === null)).toBe(true);
    expect(first.flags).toEqual([{ tone: 'info', text: expect.stringContaining('No update recorded yet') }]);
    // Only this month's update is recorded (stranger QA, round 8): it is not a baseline, but "no update
    // recorded yet" would contradict the note right above it that says it is.
    const onlyThisMonth = buildInvestorUpdate(base(), { month: '2026-12', sent: [sent('2026-12-05', { month: '2026-12' })] });
    expect(onlyThisMonth.previous).toBeNull();
    expect(onlyThisMonth.replaces?.period).toBe('December 2026');
    expect(onlyThisMonth.flags.map((f) => f.text)).toEqual([expect.stringContaining('You already recorded your December 2026 update on 2026-12-05')]);
    expect(onlyThisMonth.flags.map((f) => f.text).join(' ')).not.toContain('No update recorded yet');
  });
});

describe('the text', () => {
  it('has the subject, the numbers with their changes, the words given (trimmed), and no empty sections', () => {
    const u = buildInvestorUpdate(base(), {
      month: '2026-12',
      today: '2026-12-20',
      narrative: { highlights: ['  Closed   Globex, our largest customer ', ''], asks: ['Intros to fintech CFOs'], signoff: 'Maya' },
      sent: [sent('2026-11-15', {})],
    });
    expect(u.subject).toBe('Acme investor update, December 2026');
    expect(u.missing).toEqual(['lowlights', 'goals']);
    expect(u.text).toBe(
      [
        'Subject: Acme investor update, December 2026',
        '',
        'Hi all,',
        '',
        'Key numbers (change since our November 2026 update):',
        '- Cash in bank: $1.25M (-$150K, -10.7%)',
        '- Net burn: $100K/month (+$10K, +11.1%)',
        '- Runway: 12.5 months, cash out in December 2027 (2 months earlier)',
        '- MRR: $0',
        '- Seed: $500K committed of $2M (25%) (+$300K committed)',
        '',
        'Highlights:',
        '- Closed Globex, our largest customer',
        '',
        'Asks:',
        '- Intros to fintech CFOs',
        '',
        'Thank you,',
        'Maya',
      ].join('\n'),
    );
  });

  it('uses the period label given, and the company name as the sign-off by default', () => {
    const u = buildInvestorUpdate(base(), { month: '2026-12', narrative: { period: 'Q4 2026' } });
    expect(u.subject).toBe('Acme investor update, Q4 2026');
    expect(u.text.endsWith('Thank you,\nAcme')).toBe(true);
    expect(u.missing).toEqual(['highlights', 'lowlights', 'goals', 'asks']);
  });
});

describe('last update\'s goals and asks (follow-up)', () => {
  const withLists = (over: Partial<SentUpdate> = {}): SentUpdate => ({
    ...sent('2026-11-15', {}),
    goals: ['Hire an account executive by January.', 'Ship SSO'],
    asks: ['Intros to heads of finance'],
    ...over,
  });

  it('lists every goal then every ask, open until the founder says what happened; only answered ones go into the text', () => {
    const u = buildInvestorUpdate(base(), {
      month: '2026-12',
      today: '2026-12-20',
      narrative: {
        followUp: [
          { kind: 'goal', number: 2, status: 'done' },
          { kind: 'ask', number: 1, status: 'done', note: '  2 intros   came in, thank you ' },
        ],
        goals: ['Close the AE hire'],
      },
      sent: [withLists()],
    });
    expect(u.followUp.map((f) => [f.kind, f.number, f.status, f.label, f.note])).toEqual([
      ['goal', 1, null, null, ''],
      ['goal', 2, 'done', 'done', ''],
      ['ask', 1, 'done', 'answered', '2 intros came in, thank you'],
    ]);
    expect(u.text).toContain(
      ['Goals from our November 2026 update:', '- Ship SSO: done', '', 'Asks from our November 2026 update:', '- Intros to heads of finance: answered. 2 intros came in, thank you', ''].join('\n'),
    );
    // The open goal is not in the text; investors would notice, so it is flagged after the warnings about the numbers.
    expect(u.text).not.toContain('Hire an account executive');
    expect(u.text).toContain('Goals for next month:\n- Close the AE hire');
    const warns = u.flags.filter((f) => f.tone === 'warn').map((f) => f.text);
    expect(warns).toEqual([
      expect.stringContaining('Cash-out moved 2 months earlier'),
      '1 goal from your November 2026 update has no status yet: Hire an account executive by January. Investors remember what you said you would do and what you asked for; say what became of each.',
    ]);
  });

  it('once every item has a status, the flag goes and the text reports all of them, in the labels of each kind', () => {
    const statuses = ['done', 'partly', 'not-done', 'dropped'] as const;
    const goal = statuses.map((st) => buildInvestorUpdate(base(), { month: '2026-12', narrative: { followUp: [{ kind: 'goal', number: 1, status: st }, { kind: 'goal', number: 2, status: 'done' }, { kind: 'ask', number: 1, status: st }] }, sent: [withLists()] }));
    expect(goal.map((u) => u.followUp.map((f) => f.label))).toEqual([
      ['done', 'done', 'answered'],
      ['partly done', 'done', 'partly answered'],
      ['not done', 'done', 'no answer yet'],
      ['dropped', 'done', 'no longer needed'],
    ]);
    for (const u of goal) {
      expect(u.flags.some((f) => f.text.includes('no status yet'))).toBe(false);
      expect(u.text).toContain('- Hire an account executive by January: ');
    }
  });

  it('ignores follow-ups for items that do not exist, bad statuses, and keeps the last of duplicates', () => {
    const items = followUpItems({ goals: ['A'], asks: [] }, [
      { kind: 'goal', number: 1, status: 'done', note: 'first' },
      { kind: 'goal', number: 1, status: 'partly', note: 'second' },
      { kind: 'goal', number: 2, status: 'done' },
      { kind: 'ask', number: 1, status: 'done' },
      { kind: 'goal', number: 1, status: 'maybe' as never },
    ]);
    expect(items).toEqual([{ kind: 'goal', number: 1, text: 'A', status: 'partly', label: 'partly done', note: 'second' }]);
    expect(followUpItems(null, [{ kind: 'goal', number: 1, status: 'done' }])).toEqual([]);
  });

  it('says nothing about follow-ups when the last update had no goals or asks (older records), or there is none', () => {
    const u = buildInvestorUpdate(base(), { month: '2026-12', narrative: { followUp: [{ kind: 'goal', number: 1, status: 'done' }] }, sent: [sent('2026-11-15', {})] });
    expect(u.followUp).toEqual([]);
    expect(u.text).not.toContain('from our November 2026 update:');
    expect(u.flags.some((f) => f.text.includes('no status yet'))).toBe(false);
    expect(buildInvestorUpdate(base(), { month: '2026-12' }).followUp).toEqual([]);
  });

  it('several open items are named in one sentence, at most three', () => {
    const u = buildInvestorUpdate(base(), { month: '2026-12', sent: [withLists({ goals: ['G1', 'G2', 'G3'], asks: ['A1', 'A2'] })] });
    expect(u.flags.find((f) => f.text.includes('no status yet'))?.text).toBe(
      '3 goals and 2 asks from your November 2026 update have no status yet: G1; G2; G3; and 2 more. Investors remember what you said you would do and what you asked for; say what became of each.',
    );
  });

  it('keeps the goals and asks with what is sent, and the sample\'s November update carries its own', () => {
    expect(sentLists({ goals: [' Ship SSO ', ''], asks: [] })).toEqual({ goals: ['Ship SSO'], words: { goals: ['Ship SSO'] } });
    expect(sentLists(null)).toEqual({});
    const s = sampleSentUpdate(
      { name: 'Acme', currency: 'USD' },
      'Seed',
      { runway: base().runway, metrics: { mrr: 0 }, pipeline: { target: null, committed: 0 }, narrative: { goals: ['Ship SSO'], asks: ['Intros'] } },
      new Date(2026, 11, 20),
    );
    expect(s).toMatchObject({ period: 'November 2026', goals: ['Ship SSO'], asks: ['Intros'], sample: true });
    expect(s.text).toContain('Goals for next month:\n- Ship SSO');
  });
});

describe('independent closed form: flat plans (seeded sweep)', () => {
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
  /** YYYY-MM plus n months, written without the engine's helpers. */
  const addMonths = (ym: string, n: number): string => {
    const total = Number(ym.slice(0, 4)) * 12 + Number(ym.slice(5, 7)) - 1 + n;
    return `${Math.floor(total / 12)}-${String((total % 12) + 1).padStart(2, '0')}`;
  };

  it('cash-out month, runway and the shift between two updates agree on 300 random flat plans', () => {
    const rng = mulberry32(0x0b5e_2026);
    let shifted = 0;
    for (let i = 0; i < 300; i++) {
      const start = addMonths('2024-01', Math.floor(rng() * 60));
      const next = addMonths(start, 1 + Math.floor(rng() * 3));
      const burnA = 10_000 + Math.floor(rng() * 200) * 1_000;
      const burnB = 10_000 + Math.floor(rng() * 200) * 1_000;
      const cashA = Math.floor(rng() * 40) * burnA + Math.floor(rng() * burnA); // up to ~40 months
      const cashB = Math.floor(rng() * 40) * burnB + Math.floor(rng() * burnB);
      const ws = (cash: number, burn: number): UpdateWorkspace => base({ runway: { cash, monthlyPayroll: burn, horizonMonths: 120 } });
      const a = updateFigures(ws(cashA, burnA), start);
      const b = updateFigures(ws(cashB, burnB), next);
      // Independent: cash lasts cash / burn months; it runs out in month floor(cash / burn) + 1.
      const expectOut = (cash: number, burn: number, from: string) => (cash / burn < 120 ? addMonths(from, Math.floor(cash / burn)) : null);
      expect(a.cashOut, `case ${i} a`).toBe(expectOut(cashA, burnA, start));
      expect(b.cashOut, `case ${i} b`).toBe(expectOut(cashB, burnB, next));
      expect(a.runwayMonths, `case ${i} runway`).toBe(Math.round((cashA / burnA) * 100) / 100);
      const u = buildInvestorUpdate(ws(cashB, burnB), { month: next, sent: [{ id: 'p', date: `${start}-10`, period: start, figures: a, text: '' }] });
      const total = (ym: string) => Number(ym.slice(0, 4)) * 12 + Number(ym.slice(5, 7));
      const shift = total(expectOut(cashB, burnB, next)!) - total(expectOut(cashA, burnA, start)!);
      const runway = u.rows.find((r) => r.key === 'runway')!;
      expect(runway.delta, `case ${i} shift`).toBe(shift);
      if (shift !== 0) shifted++;
      const cash = u.rows.find((r) => r.key === 'cash')!;
      expect(cash.delta).toBe(cashB - cashA);
      const earlier = u.flags.some((f) => f.text.startsWith(`Cash-out moved ${Math.abs(shift)} month${Math.abs(shift) === 1 ? '' : 's'} earlier`));
      expect(earlier, `case ${i} flag`).toBe(shift < 0);
    }
    expect(shifted).toBeGreaterThan(250);
  });
});

// Round 6e (stranger QA): an empty December update recorded before the founder's answer became the baseline,
// so the next December draft compared December with itself ("no change" everywhere) and lost November's goals.
describe('one update per period: never compared with itself', () => {
  it('hasWords: only highlights, lowlights, goals or asks count; blanks, a period, a signoff or follow-ups do not', () => {
    expect(hasWords(null)).toBe(false);
    expect(hasWords({})).toBe(false);
    expect(hasWords({ period: 'December 2026', signoff: 'Ann', highlights: ['  ', ''], followUp: [{ kind: 'goal', number: 1, status: 'done' }] })).toBe(false);
    expect(hasWords({ asks: ['Intros to CFOs'] })).toBe(true);
    expect(hasWords({ lowlights: [' A pilot churned '] })).toBe(true);
    expect(NOTHING_TO_RECORD).toMatch(/highlights, lowlights, goals for next month or asks/);
  });

  it('samePeriod ignores case and spacing', () => {
    expect(samePeriod(' december  2026', 'December 2026')).toBe(true);
    expect(samePeriod('November 2026', 'December 2026')).toBe(false);
  });

  it('the baseline skips an update already recorded for the same period', () => {
    const nov = { ...sent('2026-11-20', { month: '2026-11' }), goals: ['Ship SSO'] };
    const dec = sent('2026-12-20', { month: '2026-12', cash: 1_250_000 });
    expect(updateBaseline([nov, dec], 'December 2026')).toBe(nov);
    expect(updateBaseline([nov, dec], 'January 2027')).toBe(dec);
    expect(updateBaseline([dec], 'December 2026')).toBeNull();

    // The December draft with an (empty) December update on file: compared with November, November's
    // goal is asked about again, and the draft says recording it replaces the December one.
    const u = buildInvestorUpdate(base(), { month: '2026-12', today: '2026-12-20', sent: [nov, dec] });
    expect(u.previous).toBe(nov);
    expect(u.replaces).toBe(dec);
    // 1,250,000 now against November's 1,400,000: not "no change".
    expect(u.rows.find((r) => r.key === 'cash')?.change).toBe('-$150K, -10.7%');
    expect(u.followUp.map((f) => f.text)).toEqual(['Ship SSO']);
    expect(u.flags.map((f) => f.text)).toContain(
      'You already recorded your December 2026 update on 2026-12-20. Recording this one replaces it; it is compared with your November 2026 update.',
    );
    // A renamed period is a different update: compared with the December one.
    const q = buildInvestorUpdate(base(), { month: '2026-12', today: '2026-12-20', sent: [nov, dec], narrative: { period: 'Q4 2026' } });
    expect(q.previous).toBe(dec);
    expect(q.replaces).toBeNull();
  });

  it('with no draft, a draft for a month already recorded starts from its words and follow-up statuses', () => {
    const nov = { ...sent('2026-11-20', { month: '2026-11' }), goals: ['Ship SSO', 'Hire an AE'] };
    const words = { highlights: ['Closed Globex'], goals: ['Roll out Globex'], followUp: [{ kind: 'goal' as const, number: 1, status: 'done' as const }], signoff: 'Ann' };
    const dec = { ...sent('2026-12-20', { month: '2026-12' }), ...sentLists(words) };
    expect(dec.words).toEqual(words);
    const u = buildInvestorUpdate(base(), { month: '2026-12', today: '2026-12-21', sent: [nov, dec] });
    expect(u.startedFrom).toBe(dec);
    expect(u.followUp.map((f) => f.status)).toEqual(['done', null]);
    expect(u.text).toContain('Highlights:\n- Closed Globex');
    expect(u.text).toContain('Goals from our November 2026 update:\n- Ship SSO: done');
    expect(u.text.endsWith('Thank you,\nAnn')).toBe(true);
    expect(u.missing).toEqual(['lowlights', 'asks']);
    expect(workingDraft({ draft: null, sent: [nov, dec] }, '2026-12')).toEqual(words);
    // A saved draft wins; another month, or the sample's update, does not start from a recorded one.
    expect(buildInvestorUpdate(base(), { month: '2026-12', sent: [nov, dec], narrative: { lowlights: ['x'] } }).startedFrom).toBeNull();
    expect(workingDraft({ draft: { lowlights: ['x'] }, sent: [nov, dec] }, '2026-12')).toEqual({ lowlights: ['x'] });
    expect(workingDraft({ draft: null, sent: [nov, dec] }, '2027-01')).toBeNull();
    expect(workingDraft({ draft: null, sent: [{ ...dec, sample: true }] }, '2026-12')).toBeNull();
    // An update recorded before words were kept starts from its goals and asks.
    expect(workingDraft({ draft: null, sent: [{ ...sent('2026-12-20', { month: '2026-12' }), goals: ['Ship SSO'] }] }, '2026-12')).toEqual({ goals: ['Ship SSO'] });
  });

  it('addSentUpdate replaces an update of the same period and keeps the others in order', () => {
    const nov = sent('2026-11-20', { month: '2026-11' });
    const dec1 = sent('2026-12-03', { month: '2026-12' });
    const dec2 = { ...sent('2026-12-20', { month: '2026-12' }), period: 'december 2026' };
    const r = addSentUpdate([nov, dec1], dec2);
    expect(r.sent).toEqual([nov, dec2]);
    expect(r.replaced).toBe(dec1);
    const first = addSentUpdate([nov], dec1);
    expect(first.sent).toEqual([nov, dec1]);
    expect(first.replaced).toBeNull();
  });
});
