import { describe, expect, it } from 'vitest';
import { computeCapTable, exitPayouts, type CapTableInput } from '../src/captable';
import { parseHoldersCsv, sniffDelimiter } from '../src/csv';
import { apportion, fmtMoney, fmtPct, fmtProgressPct, fmtSharePrice, fmtStakePct } from '../src/format';
import { pipelineStats, STAGES, type Investor } from '../src/pipeline';

/**
 * Optimize round 4: seeded hunts for nonsense in the cap table and exit split, the pipeline
 * and CSV import, each bug found pinned here (`logs/2026-12-12-optimize.md`, round 4).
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
const GARBAGE = /NaN|Infinity|undefined|\bnull\b|\[object|\de[+-]?\d|(^|[^\w.-])-[$€£¥₹]?0(?:\.0+)?(?![.\d])/;

// ---------------------------------------------------------------------------------------
// Cap table and exit
// ---------------------------------------------------------------------------------------

describe('cap table and exit at degenerate values', () => {
  it('refuses a cap table with options or a pool but no holder with shares', () => {
    // It used to compute "Option pool (unissued) 100%", and an exit paid no one.
    for (const input of [
      { holders: [{ name: 'Ada', kind: 'founder', shares: 0 }], optionPoolAvailable: 3 },
      { holders: [], optionsGranted: 1_000 },
      { holders: [{ name: 'Ada', shares: 0 }], optionsGranted: 10, optionPoolAvailable: 10 },
    ] as CapTableInput[]) {
      expect(() => computeCapTable(input)).toThrow('at least one holder with shares');
    }
  });

  it('pays out exactly the exit value, pro rata, over random extreme tables', () => {
    const rng = mulberry32(0x4_ca9);
    const money = (): number => pick(rng, [0.01, 1, 1e4, 1e6, 5e6, 1e9, 1e12, Math.round(rng() * 1e10) / 100]);
    const bad: string[] = [];
    let priced = 0;
    for (let i = 0; i < 3000; i++) {
      const input: CapTableInput = {
        holders: Array.from({ length: pick(rng, [1, 1, 2, 5, 200]) }, (_, j) => ({
          name: `H${j}`,
          kind: pick(rng, ['founder', 'investor', 'employee'] as const),
          shares: pick(rng, [0, 1, 7, 1e3, 4.5e6, 1e9, 1e13]),
        })),
        optionsGranted: pick(rng, [0, 0, 1e5, 1e13]),
        optionPoolAvailable: pick(rng, [0, 0, 1e5, 1e13]),
        safes: Array.from({ length: pick(rng, [0, 1, 3, 100]) }, (_, j) => ({
          investor: `S${j}`,
          amount: money(),
          kind: pick(rng, ['post-money', 'pre-money'] as const),
          cap: pick(rng, [0, money() * 100]),
          discountPct: pick(rng, [0, 20, 90]),
        })),
        round: rng() < 0.6 ? { preMoney: money(), investment: money(), targetPoolPct: pick(rng, [0, 10, 50]) } : null,
      };
      let r;
      try {
        r = computeCapTable(input);
      } catch {
        continue;
      }
      priced++;
      // Exit below the money invested, at zero, at one cent and at the bound.
      for (const exit of [0, 0.01, 1, 1e6, 1e12]) {
        const pays = exitPayouts(r, exit);
        const total = pays.reduce((a, p) => a + p.payout, 0);
        const pct = pays.reduce((a, p) => a + p.pct, 0);
        if (pays.length === 0 || Math.abs(total - exit) > 1e-9 * Math.max(1, exit) || Math.abs(pct - 100) > 1e-6) {
          bad.push(`case ${i}, exit ${exit}: paid ${total} over ${pays.length} rows (${pct}%)`);
        }
        if (pays.some((p) => !(p.payout >= 0) || !(p.pct >= 0))) bad.push(`case ${i}: negative or NaN payout`);
      }
      const after = r.rows.reduce((a, row) => a + row.pctAfter, 0);
      if (Math.abs(after - 100) > 1e-6) bad.push(`case ${i}: ownership adds to ${after}%`);
    }
    expect(priced).toBeGreaterThan(500);
    expect(bad.slice(0, 5)).toEqual([]);
  });

  it('rounds an ownership column so it adds up to 100% on screen', () => {
    expect(apportion([100 / 3, 100 / 3, 100 / 3])).toEqual([33.4, 33.3, 33.3]);
    // A tie goes to the earlier row, so the order of the table decides it, never chance.
    expect(apportion([0.04, 0.04, 99.92])).toEqual([0.1, 0, 99.9]);
    const rng = mulberry32(0xa990);
    const bad: string[] = [];
    for (let i = 0; i < 2000; i++) {
      const raw = Array.from({ length: 1 + Math.floor(rng() * 30) }, () => (rng() < 0.2 ? rng() * 0.2 : rng() * 1e7));
      const total = raw.reduce((a, b) => a + b, 0);
      const pcts = raw.map((x) => (x / total) * 100);
      const shown = apportion(pcts);
      const sum = Math.round(shown.reduce((a, b) => a + b, 0) * 10);
      if (sum !== 1000) bad.push(`case ${i}: shows ${sum / 10}%`);
      if (shown.some((s, j) => Math.abs(s - pcts[j]!) >= 0.1 + 1e-9)) bad.push(`case ${i}: a part moved by 0.1 or more`);
      if (shown.some((s) => Math.abs(s * 10 - Math.round(s * 10)) > 1e-6)) bad.push(`case ${i}: not one decimal`);
    }
    expect(bad.slice(0, 5)).toEqual([]);
    // Row-by-row rounding (the old display) missed 100% for these three equal holders.
    expect([100 / 3, 100 / 3, 100 / 3].map((p) => Number(fmtPct(p).slice(0, -1))).reduce((a, b) => a + b, 0)).toBeCloseTo(99.9, 9);
  });

  it('formats share prices and tiny stakes without exponents, "0.0000" or a false 0%', () => {
    expect(fmtSharePrice(1.23456, 'USD')).toBe('USD 1.2346');
    expect(fmtSharePrice(1e-15, 'USD')).toBe('under USD 0.0001');
    expect(fmtSharePrice(1e23, 'EUR')).toBe('over EUR 10¹⁸');
    expect(fmtSharePrice(123_456.7, 'USD')).toBe('USD 123,457');
    expect(fmtSharePrice(Number.NaN)).toBe('–');
    expect(fmtStakePct(0.0004)).toBe('<0.1%');
    expect(fmtStakePct(0)).toBe('0%');
    expect(fmtStakePct(12.34)).toBe('12.3%');
    for (const p of [1e-300, 1e-9, 0.004, 1, 9_999.99, 1e4, 1e9, 1e17, 1e18, 1e30, Number.MAX_VALUE]) {
      expect(GARBAGE.test(fmtSharePrice(p)), String(p)).toBe(false);
      expect(GARBAGE.test(fmtMoney(p)), String(p)).toBe(false);
      expect(GARBAGE.test(fmtMoney(-p)), String(-p)).toBe(false);
      expect(GARBAGE.test(fmtPct(p)), String(p)).toBe(false);
    }
  });
});

// ---------------------------------------------------------------------------------------
// Pipeline
// ---------------------------------------------------------------------------------------

describe('pipeline percentages and dates at the edges', () => {
  it('never prints "covers 100%" short of the target, nor Infinity or exponents for a tiny target', () => {
    expect(fmtProgressPct(99.6)).toBe('99%');
    expect(fmtProgressPct(100)).toBe('100%');
    expect(fmtProgressPct(100.4)).toBe('100%');
    expect(fmtProgressPct(999.4)).toBe('999%');
    expect(fmtProgressPct(1e21)).toBe('over 1,000%');
    expect(fmtProgressPct(Infinity)).toBe('over 1,000%');
    expect(fmtProgressPct(0)).toBe('0%');

    const rng = mulberry32(0x919e);
    const bad: string[] = [];
    for (let i = 0; i < 4000; i++) {
      const investors: Investor[] = Array.from({ length: pick(rng, [1, 3, 20, 300]) }, (_, j) => ({
        id: `i${j}`,
        name: `I${j}`,
        stage: pick(rng, STAGES),
        checkSize: pick(rng, [0, 0.004, 1, 1e4, 1e6, 1e12, Math.round(rng() * 1e8) / 100]),
      }));
      const target = pick(rng, [1e-300, 1e-9, 0.004, 0.01, 1, 1e6, 1e12]);
      const s = pipelineStats(investors, { target, today: '2026-12-12' });
      const text = s.insights.join('\n');
      if (GARBAGE.test(text)) bad.push(`case ${i}: ${text.match(GARBAGE)![0]} in ${text.slice(0, 160)}`);
      if (/covers 100%/.test(text) && /does not cover/.test(text)) bad.push(`case ${i}: covers 100% and does not cover`);
    }
    expect(bad.slice(0, 5)).toEqual([]);
  });

  it('says 99%, not 100%, for a weighted pipeline at 99.6% of the target', () => {
    // 1,992,000 in term sheets at 70% weight is 1,394,400 of a 1.4M target: 99.6%.
    const s = pipelineStats([{ id: 'a', name: 'A', stage: 'term-sheet', checkSize: 1_992_000 }], { target: 1_400_000, today: '2026-12-12' });
    expect(s.insights[0]).toContain('weighted pipeline covers 99%.');
    expect(s.insights[1]).toContain('does not cover the target yet');
  });

  it('judges stale and overdue by calendar day across month ends, leap days and DST Sundays', () => {
    const day = (iso: string): number => Date.UTC(+iso.slice(0, 4), +iso.slice(5, 7) - 1, +iso.slice(8, 10)) / 86_400_000;
    const dates = ['2026-01-31', '2026-02-28', '2028-02-28', '2028-02-29', '2028-03-01', '2026-03-01', '2026-03-08', '2026-03-29', '2026-04-30', '2026-10-25', '2026-11-01', '2026-12-31', '2027-01-01'];
    const bad: string[] = [];
    for (const today of dates) {
      for (const d of dates) {
        const inv: Investor = { id: 'x', name: 'X', stage: 'meeting', lastContact: d, nextStepBy: d };
        const s = pipelineStats([inv], { today, staleDays: 10 });
        const stale = day(today) - day(d) >= 10;
        const overdue = day(d) < day(today);
        if (s.stale.length === 1 !== stale) bad.push(`stale ${d} on ${today}`);
        if (s.overdue.length === 1 !== overdue) bad.push(`overdue ${d} on ${today}`);
      }
    }
    expect(bad).toEqual([]);
    // Exactly at the edge: 10 days across the 2028 leap day is stale, 9 is not.
    expect(pipelineStats([{ id: 'x', name: 'X', stage: 'meeting', lastContact: '2028-02-20' }], { today: '2028-03-01', staleDays: 10 }).stale).toHaveLength(1);
    expect(pipelineStats([{ id: 'x', name: 'X', stage: 'meeting', lastContact: '2028-02-21' }], { today: '2028-03-01', staleDays: 10 }).stale).toHaveLength(0);
  });
});

// ---------------------------------------------------------------------------------------
// CSV import
// ---------------------------------------------------------------------------------------

describe('CSV import across delimiters and locales', () => {
  it('reads semicolon and tab files by their delimiter', () => {
    // Before: split on commas, "Lin;7,175,132" became a holder "Lin;7" with 175 shares, no error.
    const semi = parseHoldersCsv('Name;Shares\nLin;7,175,132\n"Zoë, Inc.";1.234.567\n');
    expect(semi.errors).toEqual([]);
    expect(semi.holders.map((h) => [h.name, h.shares])).toEqual([
      ['Lin', 7_175_132],
      ['Zoë, Inc.', 1_234_567],
    ]);
    const tab = parseHoldersCsv('Name\tShares\tRole\r\nAda Lovelace\t4,500,000\tfounder\r\nZoë, Inc.\t$1,500\tinvestor\r\n');
    expect(tab.errors).toEqual([]);
    expect(tab.holders.map((h) => [h.name, h.shares, h.kind])).toEqual([
      ['Ada Lovelace', 4_500_000, 'founder'],
      ['Zoë, Inc.', 1_500, 'investor'],
    ]);
    expect(sniffDelimiter('# Exported; by Carta, 2026\n\nName,Shares\nA;B,1\n')).toBe(',');
    expect(sniffDelimiter('"a;b",1')).toBe(',');
    expect(sniffDelimiter('Name;Shares')).toBe(';');
  });

  it('refuses a share count that reads two ways, with its line number', () => {
    // Before: "10.000" (ten thousand in Germany) was read as 10 shares with no warning, and
    // "12.500" as 12.5, rounded to 13 with only a warning.
    const out = parseHoldersCsv('Name,Shares\nAda,10.000\nGrace,12.500\nLin,1.234.567\nBo,"1,500"\nMo,1\'234\'567\nJo,0.500\n');
    expect(out.holders.map((h) => [h.name, h.shares])).toEqual([
      ['Lin', 1_234_567],
      ['Bo', 1_500],
      ['Mo', 1_234_567],
      ['Jo', 1],
    ]);
    expect(out.errors).toEqual([
      'Line 2: "Ada" has an ambiguous share count ("10.000"): it could mean 10 or 10,000. Write the whole number without separators, for example 10000.',
      'Line 3: "Grace" has an ambiguous share count ("12.500"): it could mean 12.5 or 12,500. Write the whole number without separators, for example 12500.',
    ]);
    // "0.500" cannot be a thousands group: half a share, rounded with a warning as before.
    expect(out.warnings.join('\n')).toContain("Line 7: rounded Jo's 0.5 shares to 1.");
    // In a semicolon file the comma is the decimal mark, so "1,500" reads two ways too.
    const semi = parseHoldersCsv('Name;Shares\nBo;1,500\n');
    expect(semi.holders).toEqual([]);
    expect(semi.errors[0]).toMatch(/^Line 2: "Bo" has an ambiguous share count \("1,500"\)/);
  });

  it('names the line of a quote that never closes, and what was not imported', () => {
    // Before: "unterminated quoted field at the end of the CSV", with no line, while the rows
    // after the quote were silently swallowed into one field.
    const out = parseHoldersCsv('Name,Shares\nAda,100\n"Bo,200\nCy,300\n');
    expect(out.holders.map((h) => h.name)).toEqual(['Ada']);
    expect(out.errors).toEqual(['Line 3: unterminated quoted field (a " that never closes), so lines 3 to 4 were not imported.']);
    expect(parseHoldersCsv('Name,Shares\r\nAda,100\r\n"Bo,200').errors).toEqual([
      'Line 3: unterminated quoted field (a " that never closes), so line 3 was not imported.',
    ]);
  });

  it('never imports a wrong name or share count without an error or warning on that line (seeded fuzz)', () => {
    const rng = mulberry32(0xc5_0004);
    const group = (n: number, sep: string): string => String(n).replace(/\B(?=(\d{3})+(?!\d))/g, sep);
    const writers: Record<string, (n: number) => string> = {
      plain: String,
      en: (n) => group(n, ','),
      de: (n) => group(n, '.'),
      fr: (n) => group(n, ' '),
      nbsp: (n) => group(n, ' '),
      ch: (n) => group(n, "'"),
      dollar: (n) => `$${group(n, ',')}`,
      decimal: (n) => `${n}.00`,
    };
    const bad: string[] = [];
    for (let i = 0; i < 3000; i++) {
      const delim = pick(rng, [',', ';', '\t']);
      const eol = pick(rng, ['\n', '\r\n', '\r']);
      const write = writers[pick(rng, Object.keys(writers))]!;
      const rows = Array.from({ length: 1 + Math.floor(rng() * 6) }, (_, j) => ({
        name: `${pick(rng, ['Ada', 'Zoë, Inc.', 'O"Brien', 'Lin; Ltd', 'Grace'])} ${j}`,
        shares: pick(rng, [1, 999, 1_000, 1_500, 12_500, 100_000, 1_234_567, Math.floor(rng() * 1e8)]),
      }));
      const quote = (s: string): string => (s.includes(delim) || s.includes('"') || s.includes(',') || rng() < 0.3 ? `"${s.replace(/"/g, '""')}"` : s);
      const lines = rng() < 0.8 ? [['Name', 'Shares'].join(delim)] : [];
      for (const r of rows) {
        if (rng() < 0.15) lines.push('');
        lines.push([quote(r.name), quote(write(r.shares))].join(delim));
      }
      const text = `${rng() < 0.3 ? '﻿' : ''}${lines.join(eol)}${rng() < 0.5 ? eol : ''}`;
      const out = parseHoldersCsv(text);
      for (const h of out.holders) {
        const row = rows.find((r) => r.name === h.name);
        if (!row) bad.push(`case ${i}: invented holder "${h.name}" from ${JSON.stringify(text)}`);
        else if (row.shares !== h.shares) bad.push(`case ${i}: ${h.name} read as ${h.shares}, wrote ${row.shares} in ${JSON.stringify(text)}`);
      }
      if (out.holders.length + out.errors.length !== rows.length) bad.push(`case ${i}: ${rows.length} rows, ${out.holders.length} read, ${out.errors.length} errors`);
      if (out.errors.some((e) => !/^Line \d+: /.test(e))) bad.push(`case ${i}: an error without a line: ${out.errors.join(' | ')}`);
    }
    expect(bad.slice(0, 5)).toEqual([]);
  });
});
