import { describe, expect, it } from 'vitest';
import { detectDelimiter, parseHoldersCsv } from '../src/csv';
import { fmtAmount } from '../src/format';
import { pipelineStats } from '../src/pipeline';

/**
 * Optimize round 5: the gaps round 4 left (`logs/2026-12-12-optimize.md`, round 5).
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
const pick = <T>(rng: Rng, xs: readonly T[]): T => xs[Math.floor(rng() * xs.length)]!;

describe('CSV delimiter from several rows', () => {
  it('reads a comma file whose header has a stray semicolon', () => {
    // Round 4 read the first row only and split it on ";": no header, every row an error.
    const out = parseHoldersCsv('Name,Shares,Notes; internal\nAda,4500000,\nLin; Ltd,7175132,lead\n');
    expect(out.errors).toEqual([]);
    expect(out.holders.map((h) => [h.name, h.shares])).toEqual([
      ['Ada', 4_500_000],
      ['Lin; Ltd', 7_175_132],
    ]);
  });

  it('reads a header-less comma file whose first row has an unquoted semicolon or tab', () => {
    for (const first of ['Lin; Ltd,7175132', 'Tab\tCo,7175132']) {
      const out = parseHoldersCsv(`${first}\nAda,4500000\nBo,1000\n`);
      expect(out.errors, first).toEqual([]);
      expect(out.holders.map((h) => h.shares), first).toEqual([7_175_132, 4_500_000, 1_000]);
    }
    // Tab files with US thousands still read as tabs (both split every row; only tabs give names).
    expect(parseHoldersCsv('Ada\t1,000\nBo\t2,500\n').holders.map((h) => [h.name, h.shares])).toEqual([
      ['Ada', 1_000],
      ['Bo', 2_500],
    ]);
    expect(detectDelimiter('Ada;1.234.567\nBo;250\n')).toEqual({ delimiter: ';', error: null });
  });

  it('refuses a file two delimiters read equally well, with the line', () => {
    const out = parseHoldersCsv('# export\n\nLin; Ltd,100\nBo; Co,200\n');
    expect(out.holders).toEqual([]);
    expect(out.errors).toEqual([
      `Line 3: can't tell whether this file is separated by commas or semicolons, so nothing was imported. Add a header row with "Name" and "Shares" columns, or put names that contain a comma, semicolon or tab in double quotes.`,
    ]);
    // The header row settles it.
    expect(parseHoldersCsv('Name,Shares\nLin; Ltd,100\nBo; Co,200\n').holders.map((h) => h.shares)).toEqual([100, 200]);
  });

  it('never imports a wrong row, and refuses only header-less files (seeded fuzz)', () => {
    // Names carry the other delimiters unquoted, rows are blank or delimiter-only, headers have
    // stray columns. Round 4 lost about 1 file in 10 here to "no readable share count" errors.
    const rng = mulberry32(0xd5_0005);
    const group = (n: number, sep: string): string => String(n).replace(/\B(?=(\d{3})+(?!\d))/g, sep);
    const writers = [String, (n: number) => group(n, ','), (n: number) => group(n, '.'), (n: number) => group(n, ' '), (n: number) => group(n, "'"), (n: number) => `$${group(n, ',')}`];
    const bad: string[] = [];
    let refused = 0;
    for (let i = 0; i < 3000; i++) {
      const delim = pick(rng, [',', ';', '\t']);
      const eol = pick(rng, ['\n', '\r\n', '\r']);
      const write = pick(rng, writers);
      const rows = Array.from({ length: 1 + Math.floor(rng() * 8) }, (_, j) => ({
        name: `${pick(rng, ['Ada', 'Zoë, Inc.', 'Lin; Ltd', 'Tab\tCo', 'Grace', 'A;B,C', 'Bo'])} ${j}`,
        shares: pick(rng, [1, 7, 999, 1_234_567, 7_175_132, 100_000_000, 1 + Math.floor(rng() * 1e8)]),
      }));
      const quote = (s: string): string =>
        s.includes(delim) || s.includes('"') || (rng() < 0.2 && /[,;\t]/.test(s)) ? `"${s.replace(/"/g, '""')}"` : s;
      const header = rng() < 0.6;
      const lines: string[] = [];
      if (header) lines.push(pick(rng, [['Name', 'Shares'], ['Name', 'Shares', 'Notes; internal'], ['Stockholder Name', 'Shares', 'Role, if any']]).map(quote).join(delim));
      for (const r of rows) {
        if (rng() < 0.1) lines.push(pick(rng, ['', delim, `${delim}${delim}`]));
        lines.push([quote(r.name), quote(write(r.shares))].join(delim));
      }
      const text = `${rng() < 0.3 ? '﻿' : ''}${lines.join(eol)}${rng() < 0.5 ? eol : ''}`;
      const out = parseHoldersCsv(text);
      const where = `case ${i} ${JSON.stringify(text)}`;
      for (const h of out.holders) {
        const row = rows.find((r) => r.name === h.name);
        if (!row || row.shares !== h.shares) bad.push(`${where}: imported ${h.name} = ${h.shares}`);
      }
      if (out.errors.some((e) => !/^Line \d+: /.test(e))) bad.push(`${where}: an error without a line`);
      if (out.holders.length === 0 && out.errors.length === 1 && /can't tell whether/.test(out.errors[0]!)) {
        refused++;
        if (header) bad.push(`${where}: refused despite a header`);
      } else if (out.holders.length + out.errors.length !== rows.length) {
        bad.push(`${where}: ${rows.length} rows, ${out.holders.length} read, ${out.errors.length} errors`);
      } else if (header && out.errors.some((e) => !/ambiguous share count/.test(e))) {
        // With a header, the only row errors left are numbers that read two ways ("12.345").
        bad.push(`${where}: ${out.errors[0]}`);
      }
    }
    expect(bad.slice(0, 5)).toEqual([]);
    expect(refused).toBeLessThan(60); // about 2% of header-less files: all rows read two ways
  });
});

describe('CSV share counts', () => {
  it('skips a share count that rounds to 0, and refuses one past 10^13', () => {
    const out = parseHoldersCsv('Name,Shares\nAda,100\nDust,0.3\nHuge,1e20\n');
    expect(out.holders.map((h) => [h.name, h.shares])).toEqual([['Ada', 100]]);
    expect(out.warnings).toEqual(['Line 3: skipped "Dust" with 0.3 shares, which rounds to 0.']);
    // Review 2026-12-13: the cell is still quoted, now with what it reads as.
    expect(out.errors).toEqual(['Line 4: "Huge" has too many shares: "1e20" reads as 100,000,000,000,000,000,000. The most a holder can have is 10,000,000,000,000 (10 trillion).']);
  });
});

describe('amounts below one currency unit', () => {
  it('formats a stated amount below one unit as cents or "<$0.01", never "$0"', () => {
    expect(fmtAmount(0.004)).toBe('<$0.01');
    expect(fmtAmount(0.4, 'EUR')).toBe('€0.40');
    expect(fmtAmount(0.005)).toBe('$0.01');
    expect(fmtAmount(-0.004)).toBe('>-$0.01');
    expect(fmtAmount(0)).toBe('$0');
    expect(fmtAmount(0.5)).toBe('$1');
    expect(fmtAmount(1_250_000)).toBe('$1.25M');
  });

  it('never says "of the $0 target" (seeded targets from 1e-300 to 1)', () => {
    const rng = mulberry32(0x7a_0005);
    for (let i = 0; i < 500; i++) {
      const target = i === 0 ? 0.004 : 10 ** (-300 * rng());
      const s = pipelineStats([{ id: 'a', name: 'A', stage: pick(rng, ['committed', 'meeting'] as const), checkSize: pick(rng, [0.001, 0.3, 1, 1e6]) }], { target, today: '2026-12-12' });
      const line = s.insights[0]!;
      expect(line, String(target)).not.toContain('of the $0 target');
      // A committed amount below one unit is not "$0" either; nothing committed still is.
      if (s.committed > 0) expect(line).not.toMatch(/^\$0 committed/);
      expect(line).toMatch(target < 0.005 ? /of the <\$0\.01 target/ : /of the \$\d/);
    }
  });
});
