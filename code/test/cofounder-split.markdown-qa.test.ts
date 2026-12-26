/**
 * QA hardening, round 41 (2026-12-27): the Markdown document is as honest about tiny positive factor weights as the
 * text report and the warning are (round 40).
 *
 * Round 40 made the plain-text report print a positive factor weight whose share rounds to 0.00% as "<0.01%" and
 * the unscored-factor warning print a weight below 6 decimals as "<0.000001". The Markdown document written by
 * `cofounderSplitMarkdown` (structuredContent.markdown, the view's Copy Markdown / Download .md) still printed
 * `| Commitment | 0 | 0% |` for a weight of 1e-9 — saying the factor has no weight, against the text report.
 */
import { describe, expect, it } from 'vitest';
import { cofounderSplit, cofounderSplitMarkdown } from '../src/cofounder-split';

const err = (fn: () => unknown): string => {
  try {
    fn();
  } catch (e) {
    return (e as Error).message;
  }
  return 'no error';
};

const weightsTable = (md: string): string => md.split('## Factor weights\n\n')[1]!.split('\n\nWeights are relative')[0]!;

describe('round 41: the Markdown names tiny positive factor weights honestly', () => {
  it('a positive weight too small for 6 decimals reads "<0.000001" and its share "<0.01%", not weight 0 and 0%', () => {
    const r = cofounderSplit(
      {
        cofounders: [{ name: 'Ana', scores: { role: 10 } }, { name: 'Ben', scores: { role: 5 } }],
        // commitment has a weight of 1e-9 but nobody scored it: its relative weight rounds to 0.00%.
        factorWeights: { role: 1000, commitment: 1e-9 },
      },
      { today: '2026-12-27' },
    );
    expect(r.factorWeights).toEqual([
      { factor: 'role', weight: 1000, weightPct: 100 },
      { factor: 'commitment', weight: 1e-9, weightPct: 0 },
    ]);
    expect(weightsTable(cofounderSplitMarkdown(r))).toBe('| Factor | Weight | Share of total weight |\n|---|---:|---:|\n| Role | 1,000 | 100% |\n| Commitment | <0.000001 | <0.01% |');
    // The text report and the warning say the same thing (round 40), so all three outputs agree.
    expect(r.warnings).toContain('Factor "commitment" has weight <0.000001, but no cofounder scored it; it does not affect the split.');
  });

  it('a small positive weight that rounds to 0% of the total still prints its weight and "<0.01%"', () => {
    const r = cofounderSplit(
      {
        cofounders: [{ name: 'Ann', scores: { role: 10 } }, { name: 'Bo', scores: { role: 10 } }],
        factorWeights: { role: 1000, idea: 0.001 },
        vesting: { startDate: '2026-01-01' },
      },
      { today: '2026-12-27' },
    );
    expect(r.factorWeights.map((f) => f.weightPct)).toEqual([100, 0]);
    expect(weightsTable(cofounderSplitMarkdown(r))).toBe('| Factor | Weight | Share of total weight |\n|---|---:|---:|\n| Role | 1,000 | 100% |\n| Idea | 0.001 | <0.01% |');
  });

  it('a positive weight that is tiny but shows at 6 decimals keeps its number (not "<0.000001")', () => {
    const r = cofounderSplit(
      {
        cofounders: [{ name: 'Ann', scores: { role: 10, idea: 10 } }, { name: 'Bo', scores: { role: 10, idea: 0 } }],
        factorWeights: { role: 1, idea: 0.000001 },
        vesting: { startDate: '2026-01-01' },
      },
      { today: '2026-12-27' },
    );
    // idea's weight is 1e-6: 0.000001 / 1.000001 = 0.0000999...% -> rounds to 0.00%, so "<0.01%" for the share,
    // but the weight itself is exactly 0.000001 and prints as that.
    expect(weightsTable(cofounderSplitMarkdown(r))).toBe('| Factor | Weight | Share of total weight |\n|---|---:|---:|\n| Role | 1 | 100% |\n| Idea | 0.000001 | <0.01% |');
  });

  it('ordinary weights are unchanged: whole numbers grouped, fractions without trailing zeros', () => {
    const r = cofounderSplit(
      {
        cofounders: [{ name: 'Ann', scores: { role: 10, commitment: 10, idea: 10 } }, { name: 'Bo', scores: { role: 5, commitment: 5, idea: 5 } }],
        factorWeights: { role: 40, commitment: 35.5, idea: 24.5 },
        vesting: { startDate: '2026-01-01' },
      },
      { today: '2026-12-27' },
    );
    expect(weightsTable(cofounderSplitMarkdown(r))).toBe('| Factor | Weight | Share of total weight |\n|---|---:|---:|\n| Role | 40 | 40% |\n| Commitment | 35.5 | 35.5% |\n| Idea | 24.5 | 24.5% |');
  });
});

describe('round 41: names and titles are single-line text in every output (text report, Markdown, panel)', () => {
  it('collapses newlines, tabs and repeated spaces in names and titles, so no table row is split in two', () => {
    const r = cofounderSplit(
      {
        cofounders: [
          { name: 'Ana\n\nBen', title: 'CEO\t&\nCTO', scores: { role: 10 } },
          { name: '  Cy   Dee  ', scores: { role: 5 } },
        ],
        vesting: { startDate: '2026-01-01', cliffMonths: 0, totalMonths: 12 },
      },
      { today: '2026-12-27' },
    );
    expect(r.cofounders.map((c) => c.name)).toEqual(['Ana Ben', 'Cy Dee']);
    expect(r.cofounders[0]!.title).toBe('CEO & CTO');
    // The schedule and the Markdown use the same normalized names.
    expect(r.schedule[11]!.cofounders.map((c) => c.name)).toEqual(['Ana Ben', 'Cy Dee']);
    const md = cofounderSplitMarkdown(r);
    expect(md).toContain('| Ana Ben | CEO &amp; CTO | 10 | 10 | 66.67% |');
    expect(md).toContain('| Cy Dee | – | 5 | 5 | 33.33% |');
    expect(md).toContain('| Month | Date | Ana Ben | Cy Dee | Total |');
    // No row of the Markdown table runs onto a second line.
    for (const line of md.split('\n').filter((l) => l.length > 0)) expect(line).not.toMatch(/\t/);
  });

  it('compares duplicate names after collapsing spaces: "Ana Ben" and "Ana   Ben" are one name', () => {
    expect(err(() => cofounderSplit({ cofounders: [{ name: 'Ana Ben', scores: { role: 1 } }, { name: 'Ana   Ben', scores: { role: 1 } }] }))).toBe(
      'Cofounder names must be unique: "Ana Ben" appears twice.',
    );
  });

  it('length limits apply to the collapsed text: 80 characters is fine, 81 is refused', () => {
    const name = (n: number) => 'a'.repeat(n);
    expect(cofounderSplit({ cofounders: [{ name: `${'a'.repeat(79)}\n`, scores: { role: 1 } }, { name: 'B', scores: { role: 1 } }] }).cofounders[0]!.name).toBe(name(79));
    expect(err(() => cofounderSplit({ cofounders: [{ name: name(81), scores: { role: 1 } }, { name: 'B', scores: { role: 1 } }] }))).toBe('cofounders[0].name must be a name (1 to 80 characters).');
    expect(err(() => cofounderSplit({ cofounders: [{ name: '   \n\t ', scores: { role: 1 } }, { name: 'B', scores: { role: 1 } }] }))).toBe('cofounders[0].name must be a name (1 to 80 characters).');
    expect(err(() => cofounderSplit({ cofounders: [{ name: 'A', title: 'a'.repeat(61), scores: { role: 1 } }, { name: 'B', scores: { role: 1 } }] }))).toBe('cofounders[0].title must be 1 to 60 characters (a role or title such as "CEO").');
  });
});
