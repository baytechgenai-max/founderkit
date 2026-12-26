/**
 * QA hardening, round 40 (2026-12-27): the cofounder_split text report is honest about tiny values.
 *
 * A positive factor weight can round to 0.00% of the total and a positive points total to 0 at 4 decimals;
 * the report now prints "<0.01%" / "<0.000001" there and says the share rounds to 0.00% rather than "no points".
 * The Points column also adds up to its Total row (the total is the sum of the rounded points).
 */
import { describe, expect, it } from 'vitest';
import { cofounderSplitReport } from '../src/summaries';

const opts = { today: '2026-12-27' };

describe('round 40: cofounder_split report with tiny weights and fractional points', () => {
  it('a tiny positive weight reads "<0.01%" in the weights line and "<0.000001" in its warning, not 0', () => {
    const r = cofounderSplitReport(
      {
        cofounders: [{ name: 'Ana', scores: { role: 10 } }, { name: 'Ben', scores: { role: 5 } }],
        // commitment has a weight of 1e-9 but nobody scored it: its relative weight rounds to 0.00%.
        factorWeights: { role: 1000, commitment: 1e-9 },
      },
      opts,
    );
    const text = r.lines.join('\n');
    expect(text).toContain('Factor weights: role 100%, commitment <0.01% (relative;');
    expect(text).toContain('Factor "commitment" has weight <0.000001, but no cofounder scored it; it does not affect the split.');
    expect(text).not.toContain('commitment 0%');
  });

  it('a cofounder whose points are positive but round to 0.00% is warned honestly, not "no points"', () => {
    const r = cofounderSplitReport(
      {
        cofounders: [
          { name: 'Ana', scores: { role: 10 } },
          { name: 'Ben', scores: { role: 0.00008 } },
          { name: 'Cy', scores: { role: 5 } },
        ],
      },
      opts,
    );
    const text = r.lines.join('\n');
    expect(text).toContain('Ben gets 0%: their points are positive, but their share is under 0.01% and rounds to 0.00%.');
    expect(text).not.toContain('no points from the weighted factors');
  });

  it('a name with a newline stays one row of the text table and one line of warnings (round 41)', () => {
    // A name or title with a newline used to break the aligned table into two rows and split the warning line.
    const r = cofounderSplitReport(
      {
        cofounders: [
          { name: 'Ana\nBen', title: 'CEO\nCTO', scores: { role: 10 } },
          { name: 'Cy', scores: { role: 0 } },
        ],
        vesting: { startDate: '2026-01-01', cliffMonths: 0, totalMonths: 12 },
      },
      opts,
    );
    const lines = r.lines;
    const tableLines = lines.filter((l) => /^ {2}(Cofounder|Ana|Cy|Total)/.test(l));
    // Header, Ana Ben, Cy, Total: one line each, nothing split across lines.
    expect(tableLines).toHaveLength(4);
    expect(tableLines[1]).toContain('Ana Ben');
    expect(tableLines[1]).toContain('CEO CTO');
    expect(lines.some((l) => l.startsWith('Ben'))).toBe(false);
    const cyWarn = lines.find((l) => l.includes('Cy gets 0%'));
    expect(cyWarn).toBe('- Cy gets 0%: no points from the weighted factors.');
    // The Markdown carries the same names.
    expect(r.markdown).toContain('| Ana Ben | CEO CTO | 10 | 10 | 100.00% |');
  });

  it('the Points column adds up to the Total row', () => {
    const r = cofounderSplitReport(
      {
        cofounders: [
          { name: 'Ana', scores: { role: 0.33333 } },
          { name: 'Ben', scores: { role: 0.33333 } },
          { name: 'Cy', scores: { role: 0.33333 } },
        ],
      },
      opts,
    );
    expect(r.totalPoints).toBe(0.9999);
    const totalRow = r.lines.find((l) => /^\s+Total\s/.test(l))!;
    expect(totalRow).toMatch(/0\.9999\s+100\.00%\s*$/);
    expect(totalRow).not.toMatch(/\s1\s+100\.00%/);
  });
});
