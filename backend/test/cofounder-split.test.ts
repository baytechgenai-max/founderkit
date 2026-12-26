/**
 * The cofounder_split tool's schema and text report (2026-12-26, round 39): a read-only tool that splits
 * founder equity among cofounders from weighted factor scores, with shared vesting (cliff months, total
 * months), the cliff date, a monthly vesting schedule and warnings. Read-only, no save field; the numbers are
 * the hand-checked ones of code/test/cofounder-split.test.ts.
 */
import { describe, expect, it } from 'vitest';
import { cofounderSplit, cofounderSplitMarkdown } from '@founderkit/core';
import { cofounderSplitReport } from '../src/summaries';
import { describeIssue, cofounderSplitSchema } from '../src/tools/schemas';

const bad = (args: Record<string, unknown>) => describeIssue(cofounderSplitSchema.safeParse(args).error!.issues[0]);
const ok = (args: Record<string, unknown>) => cofounderSplitSchema.safeParse(args).success;

// Ana 9/10/8, Ben 7/8/6, Cy 5/6/4 on role/commitment/idea, weights 40/35/25: 910 + 710 + 510 = 2130 points;
// 42.72% + 33.33% + 23.95% = 100.00% (Cy takes the leftover hundredth, largest remainder).
const weighted = {
  cofounders: [
    { name: 'Ana', title: 'CEO', scores: { role: 9, commitment: 10, idea: 8 } },
    { name: 'Ben', title: 'CTO', scores: { role: 7, commitment: 8, idea: 6 } },
    { name: 'Cy', title: 'Design', scores: { role: 5, commitment: 6, idea: 4 } },
  ],
  factorWeights: { role: 40, commitment: 35, idea: 25 },
  vesting: { startDate: '2026-01-01', cliffMonths: 12, totalMonths: 48 },
};

const pair = [
  { name: 'Ana', scores: { role: 3 } },
  { name: 'Ben', scores: { role: 1 } },
];

describe('cofounder_split fields in the tool schema', () => {
  it('accepts 2 cofounders with titles, scores, factorWeights and vesting', () => {
    expect(ok(weighted)).toBe(true);
    expect(ok({ cofounders: pair })).toBe(true);
    expect(ok({ cofounders: [{ name: 'Ana', scores: {} }, { name: 'Ben', scores: { capital: 10 } }] })).toBe(true);
    expect(ok({ cofounders: pair, vesting: {} })).toBe(true);
    expect(ok({ cofounders: pair, vesting: { cliffMonths: 0 } })).toBe(true);
    expect(ok({ cofounders: pair, vesting: { totalMonths: 120 } })).toBe(true);
    expect(ok({ cofounders: pair, factorWeights: { role: 1000, idea: 0 } })).toBe(true);
    expect(ok({ cofounders: Array.from({ length: 12 }, (_, i) => ({ name: `P${i + 1}`, scores: { role: 1 } })) })).toBe(true);
  });

  it('has no save field: unknown fields are refused naming the valid ones', () => {
    expect(bad({ ...weighted, save: false })).toBe('Unknown field save. Valid fields: cofounders, factorWeights, vesting.');
    expect(bad({ ...weighted, asOf: '2026-12-26' })).toBe('Unknown field asOf. Valid fields: cofounders, factorWeights, vesting.');
    expect(bad({ cofounders: [{ name: 'Ana', weight: 5, scores: { role: 1 } }, { name: 'Ben', scores: { role: 1 } }] })).toBe(
      'cofounders.0: Unknown field weight. Valid fields: name, title, scores.',
    );
    expect(bad({ cofounders: [{ name: 'Ana', scores: { role: 1, passion: 5 } }, { name: 'Ben', scores: { role: 1 } }] })).toBe(
      'cofounders.0.scores: Unknown field passion. Valid fields: role, commitment, idea, capital.',
    );
    expect(bad({ cofounders: pair, factorWeights: { role: 1, network: 1 } })).toBe('factorWeights: Unknown field network. Valid fields: role, commitment, idea, capital.');
    expect(bad({ cofounders: pair, vesting: { startDate: '2026-01-01', months: 12 } })).toBe('vesting: Unknown field months. Valid fields: startDate, cliffMonths, totalMonths.');
  });

  it('refuses a missing, short or long cofounder list', () => {
    expect(bad({})).toBe('cofounders: Invalid input: expected array, received undefined');
    expect(bad({ cofounders: [] })).toBe('cofounders: Give at least 2 cofounders.');
    expect(bad({ cofounders: [pair[0]] })).toBe('cofounders: Give at least 2 cofounders.');
    expect(bad({ cofounders: Array.from({ length: 13 }, (_, i) => ({ name: `P${i + 1}`, scores: { role: 1 } })) })).toBe('cofounders: At most 12 cofounders can be split at once.');
    expect(bad({ cofounders: 'Ana' })).toBe('cofounders: Invalid input: expected array, received string');
  });

  it('refuses bad cofounder fields and names the path', () => {
    expect(bad({ cofounders: [{ name: '', scores: { role: 1 } }, pair[1]] })).toBe('cofounders.0.name: A name is needed.');
    expect(bad({ cofounders: [{ name: '   ', scores: { role: 1 } }, pair[1]] })).toBe('cofounders.0.name: A name is needed.');
    expect(bad({ cofounders: [{ name: 'x'.repeat(81), scores: { role: 1 } }, pair[1]] })).toBe('cofounders.0.name: A name must be at most 80 characters.');
    expect(bad({ cofounders: [{ name: 'Ana' }, pair[1]] })).toBe('cofounders.0.scores: Invalid input: expected object, received undefined');
    expect(bad({ cofounders: [{ name: 'Ana', title: '', scores: { role: 1 } }, pair[1]] })).toBe('cofounders.0.title: title must not be empty');
    expect(bad({ cofounders: [{ name: 'Ana', title: '   ', scores: { role: 1 } }, pair[1]] })).toBe('cofounders.0.title: title must not be blank');
    expect(bad({ cofounders: [{ name: 'Ana', title: 'x'.repeat(61), scores: { role: 1 } }, pair[1]] })).toBe('cofounders.0.title: title must be at most 60 characters');
    expect(bad({ cofounders: [{ name: 'Ana', scores: { role: -1 } }, pair[1]] })).toBe('cofounders.0.scores.role: A score must be 0 or more');
    expect(bad({ cofounders: [{ name: 'Ana', scores: { role: 10.5 } }, pair[1]] })).toBe('cofounders.0.scores.role: A score must be at most 10');
    expect(bad({ cofounders: [{ name: 'Ana', scores: { idea: '8' } }, pair[1]] })).toBe('cofounders.0.scores.idea: Invalid input: expected number, received string');
  });

  it('refuses duplicate names, bad weights and a split with nothing to divide', () => {
    expect(bad({ cofounders: [{ name: 'Ana', scores: { role: 1 } }, { name: ' ana ', scores: { role: 1 } }] })).toBe('cofounders.1.name: Cofounder names must be unique: "ana" appears twice.');
    expect(bad({ cofounders: pair, factorWeights: { role: -1 } })).toBe('factorWeights.role: A factor weight must be 0 or more');
    expect(bad({ cofounders: pair, factorWeights: { role: 1001 } })).toBe('factorWeights.role: A factor weight must be at most 1000');
    expect(bad({ cofounders: pair, factorWeights: { role: 0, idea: 0 } })).toBe('factorWeights: factorWeights must give at least one factor a weight more than 0.');
    expect(bad({ cofounders: [{ name: 'Ana', scores: {} }, { name: 'Ben', scores: {} }] })).toBe(
      'cofounders: At least one cofounder needs a score for a factor (role, commitment, idea, capital).',
    );
    // Weight only on a factor nobody scored: the role scores are not weighted, so there are no points.
    expect(bad({ cofounders: pair, factorWeights: { idea: 1 } })).toBe('cofounders: At least one cofounder needs a positive score for a weighted factor.');
  });

  it('refuses bad vesting terms and dates', () => {
    expect(bad({ cofounders: pair, vesting: { startDate: '2026-02-30' } })).toBe('vesting.startDate: Not a calendar date');
    expect(bad({ cofounders: pair, vesting: { startDate: '2026-2-1' } })).toBe('vesting.startDate: Use YYYY-MM-DD');
    expect(bad({ cofounders: pair, vesting: { startDate: '2200-01-01' } })).toBe('vesting.startDate: Use a date from 1970-01-01 to 2100-12-31 (check the year)');
    expect(bad({ cofounders: pair, vesting: { cliffMonths: -1 } })).toBe('vesting.cliffMonths: cliffMonths must be 0 or more');
    expect(bad({ cofounders: pair, vesting: { cliffMonths: 1.5 } })).toBe('vesting.cliffMonths: cliffMonths must be a whole number');
    expect(bad({ cofounders: pair, vesting: { cliffMonths: 121 } })).toBe('vesting.cliffMonths: cliffMonths must be at most 120');
    expect(bad({ cofounders: pair, vesting: { totalMonths: 0 } })).toBe('vesting.totalMonths: totalMonths must be at least 1');
    expect(bad({ cofounders: pair, vesting: { totalMonths: 121 } })).toBe('vesting.totalMonths: totalMonths must be at most 120');
    expect(bad({ cofounders: pair, vesting: { totalMonths: 6.5 } })).toBe('vesting.totalMonths: totalMonths must be a whole number');
    expect(bad({ cofounders: pair, vesting: { cliffMonths: 18, totalMonths: 12 } })).toBe('vesting.cliffMonths: cliffMonths (18) cannot be more than totalMonths (12).');
  });

  it('keeps the field descriptions and bounds in the JSON schema the model sees', () => {
    const std = cofounderSplitSchema['~standard'] as unknown as { jsonSchema: { input: (o: { target: string }) => any } };
    const json = std.jsonSchema.input({ target: 'draft-2020-12' });
    expect(json.type).toBe('object');
    expect(json.additionalProperties).toBe(false);
    expect(json.required).toEqual(['cofounders']);
    expect(json.properties.cofounders.type).toBe('array');
    expect(json.properties.cofounders.minItems).toBe(2);
    expect(json.properties.cofounders.maxItems).toBe(12);
    expect(json.properties.cofounders.items.additionalProperties).toBe(false);
    expect(json.properties.cofounders.items.required).toEqual(['name', 'scores']);
    expect(json.properties.cofounders.items.properties.name.maxLength).toBe(80);
    expect(json.properties.cofounders.items.properties.title.maxLength).toBe(60);
    expect(json.properties.cofounders.items.properties.scores.additionalProperties).toBe(false);
    expect(json.properties.cofounders.items.properties.scores.properties.role.maximum).toBe(10);
    expect(json.properties.cofounders.items.properties.scores.properties.commitment.maximum).toBe(10);
    expect(json.properties.cofounders.items.properties.scores.properties.idea.maximum).toBe(10);
    expect(json.properties.cofounders.items.properties.scores.properties.capital.maximum).toBe(10);
    expect(json.properties.factorWeights.additionalProperties).toBe(false);
    expect(json.properties.factorWeights.properties.role.maximum).toBe(1000);
    expect(json.properties.vesting.additionalProperties).toBe(false);
    expect(json.properties.vesting.properties.cliffMonths.maximum).toBe(120);
    expect(json.properties.vesting.properties.totalMonths.maximum).toBe(120);
    expect(json.properties.vesting.properties.startDate.maxLength).toBe(10);
    expect(json.properties.save).toBeUndefined();
    for (const f of ['factorWeights', 'vesting']) expect(json.required).not.toContain(f);
  });
});

describe('cofounder_split report: the weighted split and its text', () => {
  const report = cofounderSplitReport(weighted);
  const text = report.lines.join('\n');

  it('splits 910/710/510 points into 42.72%, 33.33% and 23.95%, adding up to exactly 100', () => {
    expect(report.totalPoints).toBe(2130);
    expect(report.cofounders.map((c) => c.percentage)).toEqual([42.72, 33.33, 23.95]);
    expect(report.cofounders.map((c) => c.basisPoints)).toEqual([4272, 3333, 2395]);
    expect(report.cofounders.reduce((s, c) => s + c.basisPoints, 0)).toBe(10000);
    expect(report.cofounders[0]).toEqual({
      name: 'Ana',
      title: 'CEO',
      scores: { role: 9, commitment: 10, idea: 8, capital: 0 },
      points: 910,
      percentage: 42.72,
      basisPoints: 4272,
    });
    expect(report.factorWeights).toEqual([
      { factor: 'role', weight: 40, weightPct: 40 },
      { factor: 'commitment', weight: 35, weightPct: 35 },
      { factor: 'idea', weight: 25, weightPct: 25 },
    ]);
  });

  it('writes the heading, the split table, the weights and the rounding note', () => {
    expect(report.lines[0]).toBe('Cofounder equity split (planning model, not legal or tax advice):');
    expect(text).toMatch(/ {2}Cofounder +Title +Role +Commitment +Idea +Points +Share/);
    expect(text).toMatch(/ {2}Ana +CEO +9 +10 +8 +910 +42\.72%/);
    expect(text).toMatch(/ {2}Ben +CTO +7 +8 +6 +710 +33\.33%/);
    expect(text).toMatch(/ {2}Cy +Design +5 +6 +4 +510 +23\.95%/);
    expect(text).toMatch(/ {2}Total +2,130 +100\.00%/);
    expect(text).toContain('Factor weights: role 40%, commitment 35%, idea 25% (relative; points = weight x score, scores 0 to 10; a missing score counts as 0).');
    expect(text).toContain('Rounding: shares are rounded to 0.01% by largest remainder (ties go to the earlier cofounder), so they add up to exactly 100.00%.');
    expect(text).not.toContain('Warnings:');
  });

  it('carries the same split as a Markdown document (the panel\'s Copy Markdown and Download .md)', () => {
    expect(report.markdown).toBe(cofounderSplitMarkdown(cofounderSplit(weighted)));
    expect(report.markdown.startsWith('# Cofounder equity split\n')).toBe(true);
    expect(report.markdown).toContain('| Ana | CEO | 9 | 10 | 8 | 910 | 42.72% |');
    expect(report.markdown).toContain('| **Total** |  |  |  |  | 2,130 | **100.00%** |');
    expect(report.markdown).toContain('| Role | 40 | 40% |');
    expect(report.markdown).toContain('| 12 | 2027-01-01 | 10.68% | 8.3325% | 5.9875% | 25% |');
    expect(report.markdown).toContain('| 48 | 2030-01-01 | 42.72% | 33.33% | 23.95% | 100% |');
    expect(report.markdown).not.toContain('## Warnings');
    // The plain-text report the model reads is unchanged: still the aligned table, not Markdown.
    expect(text.startsWith('Cofounder equity split (planning model, not legal or tax advice):')).toBe(true);
    expect(text).not.toContain('# Cofounder equity split');
    // A split with warnings carries them under ## Warnings in the Markdown too.
    const warned = cofounderSplitReport({ cofounders: [{ name: 'Ana', scores: { role: 8 } }, { name: 'Ben', scores: { role: 8 } }], vesting: { startDate: '2026-01-01' } });
    expect(warned.markdown).toContain('## Warnings\n\n- 50/50 split: equal partners can deadlock; agree a tie-breaker in your founders\' agreement.');
  });

  it('writes the vesting terms, the cliff date and the monthly schedule', () => {
    expect(report.vesting).toEqual({
      startDate: '2026-01-01',
      cliffMonths: 12,
      totalMonths: 48,
      cliffDate: '2027-01-01',
      firstVestDate: '2027-01-01',
      fullyVestedDate: '2030-01-01',
    });
    expect(text).toContain(
      'Vesting: 48 months in total with a 12-month cliff, starting 2026-01-01; cliff date 2027-01-01; fully vested 2030-01-01. Nothing vests before the cliff; at the cliff 12/48 of each grant vests, then 1/48 each month.',
    );
    expect(text).toContain('Monthly vesting schedule (cumulative % of the company vested):');
    expect(text).toMatch(/ {2}Month +Date +Ana +Ben +Cy +Total/);
    expect(text).toMatch(/ {2}1 +2026-02-01 +0% +0% +0% +0%/);
    expect(text).toMatch(/ {2}11 +2026-12-01 +0% +0% +0% +0%/);
    expect(text).toMatch(/ {2}12 +2027-01-01 +10\.68% +8\.3325% +5\.9875% +25%/);
    expect(text).toMatch(/ {2}13 +2027-02-01 +11\.57% +9\.0269% +6\.4865% +27\.0834%/);
    expect(text).toMatch(/ {2}24 +2028-01-01 +21\.36% +16\.665% +11\.975% +50%/);
    expect(text).toMatch(/ {2}48 +2030-01-01 +42\.72% +33\.33% +23\.95% +100%/);
    expect(report.schedule).toHaveLength(48);
  });
});

describe('cofounder_split report: defaults, no cliff and warnings', () => {
  it('defaults to a 12-month cliff, 48 months and today (the today option)', () => {
    const report = cofounderSplitReport({ cofounders: pair }, { today: '2026-12-26' });
    expect(report.vesting).toEqual({
      startDate: '2026-12-26',
      cliffMonths: 12,
      totalMonths: 48,
      cliffDate: '2027-12-26',
      firstVestDate: '2027-12-26',
      fullyVestedDate: '2030-12-26',
    });
    // 3 to 1: 75% and 25%; equal weights across the one scored factor (role).
    expect(report.cofounders.map((c) => c.percentage)).toEqual([75, 25]);
    expect(report.factorWeights).toEqual([{ factor: 'role', weight: 1, weightPct: 100 }]);
    const text = report.lines.join('\n');
    // Every share shows two decimals, even a round 75% or 25%: the column adds up to 100.00%.
    expect(text).toMatch(/ {2}Ana +– +3 +3 +75\.00%/);
    expect(text).toMatch(/ {2}Ben +– +1 +1 +25\.00%/);
    expect(text).toMatch(/ {2}Total +4 +100\.00%/);
    expect(text).toContain('Factor weights: role 100% (relative;');
    expect(text).toContain('starting 2026-12-26; cliff date 2027-12-26; fully vested 2030-12-26.');
    expect(report.warnings).toEqual([]);
  });

  it('no cliff: says when the first vest is and vests 1/total each month', () => {
    const report = cofounderSplitReport({ cofounders: pair, vesting: { startDate: '2026-01-31', cliffMonths: 0, totalMonths: 24 } });
    expect(report.vesting.cliffDate).toBeNull();
    expect(report.vesting.firstVestDate).toBe('2026-02-28');
    const text = report.lines.join('\n');
    expect(text).toContain('Vesting: 24 months in total with no cliff, starting 2026-01-31; first vest 2026-02-28; fully vested 2028-01-31. 1/24 of each grant vests each month.');
    expect(text).toMatch(/ {2}1 +2026-02-28 +3\.125% +1\.0417% +4\.1667%/);
    expect(text).toMatch(/ {2}24 +2028-01-31 +75% +25% +100%/);
    expect(text).toContain('Warnings:\n- No cliff: equity starts vesting in month 1; a 12-month cliff is the common default.');
  });

  it('prints the warnings for a 0% cofounder, a dominant stake and a small stake', () => {
    const report = cofounderSplitReport({
      cofounders: [
        { name: 'Ana', scores: { role: 10 } },
        { name: 'Ben', scores: { role: 0.4 } },
        { name: 'Cy', scores: { role: 0 } },
      ],
      vesting: { startDate: '2026-01-01' },
    });
    expect(report.cofounders.map((c) => c.percentage)).toEqual([96.15, 3.85, 0]);
    const text = report.lines.join('\n');
    expect(text).toContain(
      'Warnings:\n- Ana holds 96.15%: the other cofounders together hold 3.85% (under 15%); check the split reflects what each will contribute.\n- Ben holds 3.85%: under 5% is a small founder stake; consider whether they are a cofounder or an early employee with options.\n- Cy gets 0%: no points from the weighted factors.',
    );
  });

  it('prints the score warnings for an unused weight, an ignored score and a missing score', () => {
    const report = cofounderSplitReport({
      cofounders: [
        { name: 'Ana', scores: { role: 10, idea: 4 } },
        { name: 'Ben', scores: { role: 6 } },
      ],
      factorWeights: { role: 60, commitment: 40 },
      vesting: { startDate: '2026-01-01' },
    });
    const text = report.lines.join('\n');
    expect(text).toContain('Factor weights: role 60%, commitment 40% (relative;');
    expect(text).toContain(
      'Warnings:\n- Factor "commitment" has weight 40, but no cofounder scored it; it does not affect the split.\n- Some cofounders scored "idea", but factorWeights gives it no weight; those scores are ignored.',
    );
  });

  it('prints a 50/50 warning and a missing-score warning', () => {
    const equal = cofounderSplitReport({ cofounders: [{ name: 'Ana', scores: { role: 8 } }, { name: 'Ben', scores: { role: 8 } }], vesting: { startDate: '2026-01-01' } });
    expect(equal.warnings).toEqual(["50/50 split: equal partners can deadlock; agree a tie-breaker in your founders' agreement."]);
    const missing = cofounderSplitReport({ cofounders: [{ name: 'Ana', scores: { role: 10, commitment: 10 } }, { name: 'Ben', scores: { role: 6 } }], vesting: { startDate: '2026-01-01' } });
    expect(missing.warnings).toEqual(['No commitment score for Ben (counted as 0).']);
  });

  it('throws a clear error for bad input (the tool turns it into isError)', () => {
    expect(() => cofounderSplitReport({ cofounders: [pair[0] as never] })).toThrow('Give at least 2 cofounders (got 1).');
    expect(() => cofounderSplitReport({ cofounders: pair, vesting: { cliffMonths: 49 } })).toThrow('vesting.cliffMonths (49) cannot be more than vesting.totalMonths (48).');
  });
});
