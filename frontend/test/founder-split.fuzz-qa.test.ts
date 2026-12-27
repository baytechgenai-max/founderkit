/**
 * QA hardening, round 42 (2026-12-27): a seeded fuzz of `cofounderSplit` results against the Founder split panel's
 * strict reader (`founderSplitFromPayload` in frontend/src/ui/founder-split.ts).
 *
 * Every valid result the core emits must be drawn (no valid split may be rejected), across hostile names and titles
 * (tabs, newlines, repeated spaces, CJK, 80 characters), fractional and tiny scores, weights from 1e-300 to 1,000,
 * and vesting edges (1 to 120 months, every cliff position, month-end and leap-day start dates). A single-field
 * corruption of a valid payload (a total that is not the rows' sum, a factor share that is not its weight's share,
 * a zero or negative or non-numeric weight, a date that is not a real calendar date, a schedule that does not add up,
 * a basis-point sum that is not 10,000) must be refused, and junk payloads must return null without throwing.
 */
import { describe, expect, it } from 'vitest';
import { COFOUNDER_FACTORS, cofounderSplit, cofounderSplitMarkdown, type CofounderSplitInput, type CofounderSplitResult } from '@founderkit/core';
import { founderSplitFromPayload } from '../src/ui/founder-split';

/** A small deterministic PRNG (mulberry32), so a failure reproduces from its seed. */
function seeded(seed: number): () => number {
  let a = seed;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function makeGenerator(seed: number) {
  const rnd = seeded(seed);
  const int = (lo: number, hi: number): number => lo + Math.floor(rnd() * (hi - lo + 1));
  const pick = <T,>(xs: readonly T[]): T => xs[Math.floor(rnd() * xs.length)]!;
  const NAMES = ['Ana', 'Bo', 'Cy', 'Dee', 'Élodie', 'Ana  Maria', 'Ana\tMaria', 'Ana\r\nMaria', 'Zed|Pipe', 'A & B <c>', '日本語 太郎', 'x'.repeat(80), '  spaced   out  ', 'Zoë 🌱'];
  const TITLES = [undefined, 'CEO', 'CTO & co', 'Advisor\tx', 'a'.repeat(60), 'ẞtraße'];
  const WEIGHTS = () => pick([1, 1000, rnd() * 1000, 1e-9, 1e-7, 0.000001, 0.5, 1000 - 1e-12, 1e-300, 5e-324, 999.999999999, 3.3333333]);
  const SCORES = () => pick([0, 10, rnd() * 10, 1e-9 * rnd(), 0.00001, 0.00002, 10 - rnd(), 7.5]);
  const STARTS = ['1970-01-01', '2024-02-29', '2025-03-31', '2026-01-31', '2026-12-27', '2100-12-31'];
  const MONTHS = [1, 2, 11, 12, 13, 24, 36, 48, 119, 120];

  const validInput = (): CofounderSplitInput => {
    const n = int(2, 12);
    const seen = new Set<string>();
    const cofounders = [];
    for (let k = 0; k < n; k++) {
      let name = pick(NAMES);
      while (seen.has(name.replace(/\s+/g, ' ').trim().toLowerCase())) name = `${name} ${k}`;
      seen.add(name.replace(/\s+/g, ' ').trim().toLowerCase());
      const scores: Record<string, number> = {};
      for (const f of COFOUNDER_FACTORS) if (rnd() < 0.8) scores[f] = SCORES();
      const title = pick(TITLES);
      cofounders.push({ name, ...(title !== undefined ? { title } : {}), scores });
    }
    let factorWeights: Partial<Record<(typeof COFOUNDER_FACTORS)[number], number>> | undefined;
    if (int(0, 5) !== 0) {
      factorWeights = {};
      for (const f of COFOUNDER_FACTORS) if (rnd() < 0.7) factorWeights[f] = WEIGHTS();
    }
    const totalMonths = pick(MONTHS);
    const cliffMonths = pick([0, 1, Math.min(totalMonths, 12), totalMonths]);
    return { cofounders, ...(factorWeights ? { factorWeights } : {}), vesting: { startDate: pick(STARTS), cliffMonths, totalMonths } };
  };
  return { rnd, int, pick, validInput };
}

const withMarkdown = (r: CofounderSplitResult): Record<string, unknown> => ({ ...r, markdown: cofounderSplitMarkdown(r) });
const clone = <T,>(v: T): T => JSON.parse(JSON.stringify(v)) as T;

describe('round 42: the Founder split panel reads every valid cofounder_split result the core emits', () => {
  it('a seeded 600-split fuzz: every valid result is accepted, with the core\'s numbers', () => {
    const gen = makeGenerator(0x42f0);
    let valid = 0;
    for (let i = 0; i < 600; i++) {
      const input = gen.validInput();
      let split: CofounderSplitResult;
      try {
        split = cofounderSplit(input, { today: '2026-12-27' });
      } catch {
        continue; // a random input with no positive weighted score is refused by the core, as it should be
      }
      valid++;
      const payload = withMarkdown(split);
      const read = founderSplitFromPayload(payload);
      expect(read, `seed split ${i}: ${JSON.stringify({ totalPoints: split.totalPoints, factorWeights: split.factorWeights })}`).not.toBeNull();
      expect(read).toEqual({ ...split, markdown: payload.markdown });
    }
    expect(valid).toBeGreaterThan(450);
  });

  it('names and titles with tabs, CRLF and repeated spaces stay single-line in the core\'s result', () => {
    const r = cofounderSplit(
      {
        cofounders: [
          { name: 'Ana\r\n\tBen', title: 'CEO\t&\r\nCTO', scores: { role: 10 } },
          { name: '  Cy   Dee  ', scores: { role: 5 } },
        ],
        vesting: { startDate: '2026-01-01' },
      },
      { today: '2026-12-27' },
    );
    expect(r.cofounders.map((c) => c.name)).toEqual(['Ana Ben', 'Cy Dee']);
    expect(r.cofounders[0]!.title).toBe('CEO & CTO');
    expect(founderSplitFromPayload(withMarkdown(r))).not.toBeNull();
    // Duplicates are compared after collapsing: the tabbed name is the same name.
    expect(() => cofounderSplit({ cofounders: [{ name: 'Ana\tBen', scores: { role: 1 } }, { name: 'Ana  Ben', scores: { role: 1 } }] })).toThrow('Cofounder names must be unique: "Ana Ben" appears twice.');
  });

  it('the core refuses negative, NaN, infinite and non-numeric weights and scores', () => {
    const two = [{ name: 'Ann', scores: { role: 10 } }, { name: 'Bo', scores: { role: 5 } }];
    for (const bad of [-1, -1e-9, NaN, Infinity, -Infinity, '5', null, {}]) {
      expect(() => cofounderSplit({ cofounders: two, factorWeights: { role: bad as never } })).toThrow(/factorWeights\.role must be a number from 0 to 1000/);
      expect(() => cofounderSplit({ cofounders: [{ name: 'Ann', scores: { role: bad as never } }, { name: 'Bo', scores: { role: 5 } }] })).toThrow(/cofounders\[0\]\.scores\.role must be a number from 0 to 10/);
    }
    // A weight may be 0 (the factor does not count) but some factor must weigh more than 0.
    expect(() => cofounderSplit({ cofounders: two, factorWeights: { role: 0 } })).toThrow('factorWeights must give at least one factor a weight more than 0.');
  });
});

describe('round 42: the Founder split panel refuses a corrupted cofounder_split result', () => {
  // Ana 9/10/8, Ben 7/8/6, Cy 5/6/4 on 40/35/25: 910 / 710 / 510 points, 2,130 in all, 42.72% / 33.33% / 23.95%.
  const baseSplit = cofounderSplit({
    cofounders: [
      { name: 'Ana', title: 'CEO', scores: { role: 9, commitment: 10, idea: 8 } },
      { name: 'Ben', title: 'CTO', scores: { role: 7, commitment: 8, idea: 6 } },
      { name: 'Cy', title: 'Design', scores: { role: 5, commitment: 6, idea: 4 } },
    ],
    factorWeights: { role: 40, commitment: 35, idea: 25 },
    vesting: { startDate: '2026-01-01', cliffMonths: 12, totalMonths: 48 },
  });

  /** Each corruption names one field; all must make the payload invalid (null). */
  const corruptions: Array<[string, (p: any) => void]> = [
    ['totalPoints + 1', (p) => void (p.totalPoints += 1)],
    ['totalPoints - 1', (p) => void (p.totalPoints -= 1)],
    ['totalPoints NaN', (p) => void (p.totalPoints = NaN)],
    ['totalPoints a string', (p) => void (p.totalPoints = '2130')],
    ['a factor share + 0.01', (p) => void (p.factorWeights[0].weightPct += 0.01)],
    ['a factor share - 0.01', (p) => void (p.factorWeights[0].weightPct -= 0.01)],
    ['a factor weight 0', (p) => void (p.factorWeights[0].weight = 0)],
    ['a factor weight negative', (p) => void (p.factorWeights[0].weight = -1)],
    ['a factor weight NaN', (p) => void (p.factorWeights[0].weight = NaN)],
    ['a factor weight Infinity', (p) => void (p.factorWeights[0].weight = Infinity)],
    ['a factor weight string', (p) => void (p.factorWeights[0].weight = '40')],
    ['a factor share over 100', (p) => void (p.factorWeights[0].weightPct = 101)],
    ['a factor share negative', (p) => void (p.factorWeights[0].weightPct = -1)],
    ['an unknown factor', (p) => void (p.factorWeights[0].factor = 'luck')],
    ['a repeated factor', (p) => void (p.factorWeights[1].factor = p.factorWeights[0].factor)],
    ['no factor weights', (p) => void (p.factorWeights = [])],
    ['a basis point moved', (p) => {
      p.cofounders[0].basisPoints -= 1;
      p.cofounders[0].percentage = p.cofounders[0].basisPoints / 100;
    }],
    ['a percentage that disagrees with its basis points', (p) => void (p.cofounders[0].percentage += 0.01)],
    ['a share over 100%', (p) => {
      p.cofounders[0].percentage = 100;
      p.cofounders[0].basisPoints = 10000;
    }],
    ['a negative points value', (p) => void (p.cofounders[0].points = -1)],
    ['an empty cofounder name', (p) => void (p.cofounders[0].name = '')],
    ['a numeric title', (p) => void (p.cofounders[0].title = 5)],
    ['a score over 10', (p) => void (p.cofounders[0].scores.role = 10.1)],
    ['a negative score', (p) => void (p.cofounders[0].scores.role = -0.1)],
    ['a missing score factor', (p) => void delete p.cofounders[0].scores.idea],
    ['an extra score factor', (p) => void (p.cofounders[0].scores.luck = 5)],
    ['basisPoints a fraction', (p) => void (p.cofounders[0].basisPoints = 4271.5)],
    ['start date 2026-02-30', (p) => void (p.vesting.startDate = '2026-02-30')],
    ['start date 2026-02-29 (not a leap year)', (p) => void (p.vesting.startDate = '2026-02-29')],
    ['start date month 13', (p) => void (p.vesting.startDate = '2026-13-01')],
    ['cliff date 2027-02-30', (p) => void (p.vesting.cliffDate = '2027-02-30')],
    ['first vest date "yesterday"', (p) => void (p.vesting.firstVestDate = 'yesterday')],
    ['fully vested date 2026-04-31', (p) => void (p.vesting.fullyVestedDate = '2030-04-31')],
    ['a cliff date with no cliff', (p) => {
      p.vesting.cliffMonths = 0;
      p.vesting.cliffDate = '2027-01-01';
    }],
    ['a cliff longer than the period', (p) => void (p.vesting.cliffMonths = 49)],
    ['a schedule date that is not a real date', (p) => void (p.schedule[3].date = '2026-11-31')],
    ['a schedule month out of order', (p) => void (p.schedule[3].month = 5)],
    ['a schedule one month short', (p) => void p.schedule.pop()],
    ['a schedule vested total that does not add up', (p) => void (p.schedule[20].totalVestedPct += 0.01)],
    ['a schedule row with a wrong name', (p) => void (p.schedule[20].cofounders[1].name = 'Zed')],
    ['a schedule vestedMonths over the period', (p) => void (p.schedule[20].vestedMonths = 49)],
    ['a schedule vestedFraction over 1', (p) => void (p.schedule[47].vestedFraction = 1.01)],
    ['a schedule vestedPct over 100', (p) => void (p.schedule[47].cofounders[0].vestedPct = 100.01)],
    ['an empty markdown', (p) => void (p.markdown = '')],
    ['a numeric markdown', (p) => void (p.markdown = 5)],
    ['warnings that are not text', (p) => void p.warnings.push(7)],
    ['warnings that are not a list', (p) => void (p.warnings = 'none')],
    ['one cofounder', (p) => {
      p.cofounders = [p.cofounders[0]];
      p.schedule = p.schedule.map((m: any) => ({ ...m, cofounders: [m.cofounders[0]] }));
    }],
  ];

  it('every single-field corruption is refused', () => {
    expect(founderSplitFromPayload(withMarkdown(baseSplit))).not.toBeNull();
    for (const [label, corrupt] of corruptions) {
      const payload = clone(withMarkdown(baseSplit));
      corrupt(payload);
      expect(founderSplitFromPayload(payload), label).toBeNull();
    }
  });

  it('junk payloads return null without throwing', () => {
    const gen = makeGenerator(0x4242);
    const junk: unknown[] = [null, undefined, 0, 1, 'cofounder_split', true, [], [1, 2, 3], () => undefined, Symbol('x')];
    for (let i = 0; i < 500; i++) {
      const n = gen.int(0, 4);
      let v: unknown = gen.pick([null, 0, 'x', true, [], {}]);
      for (let k = 0; k < n; k++) {
        v = gen.pick([null, 0, -1, 1e309, 'x', true, [v], { a: v, cofounders: v, schedule: v, vesting: v }]);
      }
      junk.push(v);
    }
    for (const value of junk) expect(() => founderSplitFromPayload(value)).not.toThrow();
    for (const value of junk) expect(founderSplitFromPayload(value)).toBeNull();
  });
});
