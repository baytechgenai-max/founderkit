/**
 * Review 2026-12-13 (logs/2026-12-13-review.md): two known gaps from optimize round 5.
 *
 * 1. Zero-decimal currencies (yen, won): a stated amount below one unit showed cents, "¥0.40",
 *    an amount that does not exist in yen.
 * 2. CSV errors quoted an exponent cell as typed ("1e20") with no reading of it, and the
 *    rounding notes printed JavaScript's own exponents ("1e-7 shares").
 */
import { describe, expect, it } from 'vitest';
import { currencyDecimals, fmtAmount, fmtMoney, parseHoldersCsv, pipelineStats } from '../src/index';

describe('zero-decimal currencies (review 2026-12-13)', () => {
  it('knows which currencies have no minor unit, and falls back to 2 for unknown codes', () => {
    expect(currencyDecimals('JPY')).toBe(0);
    expect(currencyDecimals(' krw')).toBe(0);
    expect(currencyDecimals('USD')).toBe(2);
    expect(currencyDecimals('EUR')).toBe(2);
    // Three-decimal currencies still show at most cents' precision, as before.
    expect(currencyDecimals('BHD')).toBe(2);
    expect(currencyDecimals('XYZ12')).toBe(2);
    expect(currencyDecimals('')).toBe(2);
  });

  it('never shows a fraction of a yen or a won for a stated amount', () => {
    expect(fmtAmount(0.4, 'JPY')).toBe('<¥1');
    expect(fmtAmount(0.004, 'JPY')).toBe('<¥1');
    expect(fmtAmount(-0.4, 'JPY')).toBe('>-¥1');
    expect(fmtAmount(0.5, 'JPY')).toBe('¥1');
    expect(fmtAmount(0, 'JPY')).toBe('¥0');
    expect(fmtAmount(1_250_000, 'JPY')).toBe('¥1.25M');
    expect(fmtAmount(0.4, 'KRW')).toBe('<KRW 1');
    // Two-decimal currencies are unchanged.
    expect(fmtAmount(0.4, 'EUR')).toBe('€0.40');
    expect(fmtAmount(0.004)).toBe('<$0.01');
    // Seeded: no stated yen amount below one unit ever shows a decimal point.
    for (let i = 0; i < 400; i++) {
      const n = 10 ** (-12 * (i / 400));
      for (const c of ['JPY', 'jpy', 'KRW', 'VND', 'CLP']) expect(fmtAmount(n, c), `${n} ${c}`).not.toMatch(/\d\.\d/);
    }
    expect(fmtMoney(0.4, 'JPY')).toBe('¥0');
  });

  it('pipeline insights and tiles in yen say "<¥1", not "¥0.40"', () => {
    const s = pipelineStats([{ id: 'a', name: 'A', stage: 'committed', checkSize: 0.3 }], { target: 0.4, today: '2026-12-13', currency: 'JPY' });
    expect(s.insights[0]).toMatch(/^<¥1 committed of the <¥1 target/);
    expect(s.insights.join(' ')).not.toMatch(/¥0\.\d/);
  });
});

describe('CSV errors that quote an exponent (review 2026-12-13)', () => {
  it('quotes the cell and says what it reads as, and the limit in words', () => {
    const out = parseHoldersCsv('Name,Shares\nAda,100\nHuge,1e20\nBig,20000000000000\nHuger,1.5E30\n');
    expect(out.holders.map((h) => [h.name, h.shares])).toEqual([['Ada', 100]]);
    expect(out.errors).toEqual([
      'Line 3: "Huge" has too many shares: "1e20" reads as 100,000,000,000,000,000,000. The most a holder can have is 10,000,000,000,000 (10 trillion).',
      'Line 4: "Big" has too many shares: "20000000000000" reads as 20,000,000,000,000. The most a holder can have is 10,000,000,000,000 (10 trillion).',
      'Line 5: "Huger" has too many shares: "1.5E30" reads as a 31-digit number. The most a holder can have is 10,000,000,000,000 (10 trillion).',
    ]);
    for (const e of out.errors) expect(e.replace(/"[^"]*"/g, '')).not.toMatch(/\de[+-]?\d/i);
  });

  it('notes about rounding print the count as a plain number, never a JavaScript exponent', () => {
    const out = parseHoldersCsv('Name,Shares\nAda,100\nDust,1e-7\nHalf,2.5e0\nMid,1234.5\nSpeck,0.00004\n');
    expect(out.holders.map((h) => [h.name, h.shares])).toEqual([['Ada', 100], ['Half', 3], ['Mid', 1235]]);
    expect(out.warnings).toEqual([
      'Line 3: skipped "Dust" with under 0.000001 shares, which rounds to 0.',
      "Line 4: rounded Half's 2.5 shares to 3.",
      "Line 5: rounded Mid's 1,234.5 shares to 1,235.",
      'Line 6: skipped "Speck" with 0.00004 shares, which rounds to 0.',
    ]);
    for (const w of out.warnings) expect(w.replace(/"[^"]*"/g, '')).not.toMatch(/\de[+-]?\d/i);
  });
});
