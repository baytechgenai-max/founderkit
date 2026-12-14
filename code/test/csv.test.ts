import { describe, expect, it } from 'vitest';
import { MAX_IMPORT_ROWS, parseHoldersCsv } from '../src/csv';

describe('parseHoldersCsv', () => {
  it('reads a Name/Shares header (case and spacing insensitive)', () => {
    const out = parseHoldersCsv('  name , SHARES \nAda,1000\nGrace,2000\n');
    expect(out.errors).toEqual([]);
    expect(out.holders).toEqual([
      { name: 'Ada', kind: 'other', shares: 1000 },
      { name: 'Grace', kind: 'other', shares: 2000 },
    ]);
  });

  it('reads a Carta-style stockholder export with extra columns', () => {
    const csv = [
      'Stockholder Name,Type,Certificate Number,Shares Held',
      'Ada Lovelace,Common Stock,C-1,4500000',
      '"Northwind Ventures, LP",Preferred Stock,C-2,1250000',
    ].join('\r\n');
    const out = parseHoldersCsv(csv);
    expect(out.errors).toEqual([]);
    expect(out.holders.map((h) => [h.name, h.shares])).toEqual([
      ['Ada Lovelace', 4_500_000],
      ['Northwind Ventures, LP', 1_250_000],
    ]);
  });

  // key_decisions/2026-12-12-optimize-calls.md, call 3.
  it('accepts "Stakeholder Name" (and "Stakeholder") for the holder column, but never "Stakeholder ID"', () => {
    for (const nameHeader of ['Stakeholder Name', 'stakeholder', ' STAKEHOLDER  NAME ']) {
      const out = parseHoldersCsv(`Stakeholder ID,${nameHeader},Share Class,Shares\nSH-1,Ada Lovelace,Common,4500000\nSH-2,"Northwind Ventures, LP",Preferred,1250000\n`);
      expect(out.errors, nameHeader).toEqual([]);
      expect(out.holders.map((h) => [h.name, h.shares]), nameHeader).toEqual([
        ['Ada Lovelace', 4_500_000],
        ['Northwind Ventures, LP', 1_250_000],
      ]);
    }
    // An ID column is not a name column: the header is not recognized (line 1 is reported),
    // so the file falls back to the headerless name-then-shares reading, as before.
    const idOnly = parseHoldersCsv('Stakeholder ID,Shares\nSH-1,100\n');
    expect(idOnly.errors[0]).toMatch(/^Line 1: "Stakeholder ID" has no readable share count/);
  });

  it('finds the name and shares columns under every accepted header, in any case, order and with extra columns', () => {
    const names = ['Name', 'Stockholder', 'Stockholder Name', 'Stakeholder', 'Stakeholder Name', 'Shareholder', 'Shareholder Name', 'Holder', 'Holder Name'];
    const shares = ['Shares', 'Share Count', 'Number of Shares', 'Shares Held', 'Quantity', 'Stock'];
    const casings = [(h: string) => h, (h: string) => h.toUpperCase(), (h: string) => `  ${h.toLowerCase().replace(/ /g, '   ')} `];
    const bad: string[] = [];
    for (const n of names) {
      for (const sh of shares) {
        for (const [ci, casing] of casings.entries()) {
          // Shares before the name, with Carta-style columns around both.
          const csv = [
            ['Stakeholder ID', casing(sh), 'Share Class', casing(n), 'Issue Date'].join(','),
            'SH-1,"4,500,000",Common,Ada Lovelace,2024-01-02',
            'SH-2,1250000,Preferred,"Northwind Ventures, LP",2025-03-04',
          ].join('\n');
          const out = parseHoldersCsv(csv);
          const got = JSON.stringify(out.holders.map((h) => [h.name, h.shares]));
          const want = JSON.stringify([['Ada Lovelace', 4_500_000], ['Northwind Ventures, LP', 1_250_000]]);
          if (out.errors.length || got !== want) bad.push(`${n} / ${sh} (casing ${ci}): ${got} ${out.errors.join(' | ')}`);
        }
      }
    }
    expect(bad).toEqual([]);
  });

  it('accepts a file saved from Excel with a BOM and CRLF', () => {
    const out = parseHoldersCsv('﻿Name,Shares\r\nAda,100\r\n\r\nGrace,200\r\n');
    expect(out.errors).toEqual([]);
    expect(out.holders).toHaveLength(2);
  });

  it('works without a header row (name, shares, optional role)', () => {
    const out = parseHoldersCsv('Ada Lovelace,4500000,founder\nGrace Hopper,3500000,co-founder\n');
    expect(out.holders).toEqual([
      { name: 'Ada Lovelace', kind: 'founder', shares: 4_500_000 },
      { name: 'Grace Hopper', kind: 'founder', shares: 3_500_000 },
    ]);
  });

  it('maps role aliases and warns about unknown roles', () => {
    const out = parseHoldersCsv('Name,Shares,Role\nAda,10,cofounder\nGrace,20,VC\nAlan,30,wizard\n');
    expect(out.holders.map((h) => h.kind)).toEqual(['founder', 'investor', 'other']);
    expect(out.warnings.join('\n')).toContain('unknown role "wizard"');
  });

  it('reads share counts with thousands separators and a currency sign', () => {
    const out = parseHoldersCsv('Name,Shares\nAda,"$1,000,000"\nGrace,"2 500"\n');
    expect(out.errors).toEqual([]);
    expect(out.holders.map((h) => h.shares)).toEqual([1_000_000, 2500]);
  });

  it('rounds fractional shares and says so', () => {
    const out = parseHoldersCsv('Name,Shares\nAda,100.4\n');
    expect(out.holders[0]!.shares).toBe(100);
    expect(out.warnings.join('\n')).toContain('rounded');
  });

  it('skips zero-share rows with a warning instead of importing them', () => {
    const out = parseHoldersCsv('Name,Shares\nAda,0\nGrace,10\n');
    expect(out.holders.map((h) => h.name)).toEqual(['Grace']);
    expect(out.warnings.join('\n')).toContain('skipped "Ada" with 0 shares');
  });

  it('reports bad rows with their line numbers and keeps good rows', () => {
    const csv = 'Name,Shares\nAda,100\n,200\nGrace,not-a-number\nAlan,300\n';
    const out = parseHoldersCsv(csv);
    expect(out.holders.map((h) => h.name)).toEqual(['Ada', 'Alan']);
    expect(out.errors).toContain('Line 3: missing a name.');
    expect(out.errors.join('\n')).toContain('Line 4: "Grace" has no readable share count');
  });

  it('keeps line numbers right across comments, blank lines and quoted embedded newlines', () => {
    const csv = '# exported from the spreadsheet\n\nName,Shares\n"Ada\nLovelace",100\n,200\n';
    const out = parseHoldersCsv(csv);
    expect(out.holders).toEqual([{ name: 'Ada\nLovelace', kind: 'other', shares: 100 }]);
    expect(out.errors).toContain('Line 6: missing a name.');
  });

  it('warns about duplicate names but keeps both rows', () => {
    const out = parseHoldersCsv('Name,Shares\nAda,100\nada,200\n');
    expect(out.holders).toHaveLength(2);
    expect(out.warnings.join('\n')).toContain('also appears on line 2');
  });

  it('rejects a header with a name column but no shares column', () => {
    const out = parseHoldersCsv('Name,Email\nAda,ada@example.com\n');
    expect(out.holders).toHaveLength(0);
    expect(out.errors.join('\n')).toContain('no shares column');
  });

  it('rejects an empty file and an unterminated quote', () => {
    expect(parseHoldersCsv('').errors[0]).toBe('The CSV has no rows.');
    const broken = parseHoldersCsv('Name,Shares\n"Ada,100\n');
    expect(broken.errors.join('\n')).toContain('unterminated quoted field');
  });

  it('stops at maxRows instead of truncating silently', () => {
    const lines = ['Name,Shares'];
    for (let i = 0; i < 5; i += 1) lines.push(`Holder ${i},${i + 1}`);
    const out = parseHoldersCsv(lines.join('\n'), { maxRows: 3 });
    expect(out.holders).toHaveLength(3);
    expect(out.errors.join('\n')).toContain('Stopped at 3 shareholders');
  });

  it('has a documented default row limit', () => {
    expect(MAX_IMPORT_ROWS).toBe(1000);
  });
});
