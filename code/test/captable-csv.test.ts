/**
 * Cap table CSV export and round-trip import (2026-12-23, round 30): the holders CSV exported from the cap table
 * (shareholders and option grants, with ids, strike, exercised and vesting) reads back into the same holders and
 * option grants; names with commas and quotes are quoted; CRLF, a BOM and trailing blank lines are accepted; unknown
 * headers and bad numbers are refused with the line number and nothing is imported.
 */
import { describe, expect, it } from 'vitest';
import {
  CAPTABLE_CSV_COLUMNS,
  CAPTABLE_CSV_HEADER,
  exportCapTableCsv,
  isCapTableCsv,
  parseCapTableCsv,
} from '../src/captable-csv';
import type { Holder, OptionGrant } from '../src/captable';

const holders: Holder[] = [
  { id: 'h-ada', name: 'Ada, "The CEO" Lovelace', kind: 'founder', shares: 4_500_000 },
  { id: 'h-nw', name: 'Northwind Ventures, LP', kind: 'investor', shares: 1_250_000 },
  { id: 'h-grace', name: 'Grace', kind: 'employee', shares: 250_000 },
];
const optionGrants: OptionGrant[] = [
  { id: 'grant-alice', holder: 'Alice "Ace" Chen', shares: 1_000_000, strikePrice: 0.1, exercised: 250_000, kind: 'employee', grantDate: '2025-01-01', totalMonths: 48, cliffMonths: 12 },
  { id: 'grant-bob', holder: 'Bob, Advisor', shares: 50_000, strikePrice: 0, kind: 'advisor', afterRound: true },
  { id: 'grant-carol', holder: 'Carol', shares: 10_000, strikePrice: 2.5, exercised: 10_000 },
];
const capTable = { holders, optionGrants };

/** One CSV row in the documented column order, padded to the 12 columns. */
const row = (...cells: string[]): string => [...cells, ...Array(Math.max(0, 12 - cells.length)).fill('')].join(',');

describe('cap table CSV export', () => {
  it('writes the header in its stable column order, then holders, then option grants, quoting commas and quotes', () => {
    const out = exportCapTableCsv({ company: { name: 'Acme Robotics' }, capTable }, { asOf: '2026-12-23' });
    expect(CAPTABLE_CSV_HEADER).toBe('type,id,name,kind,shares,holder,strikePrice,exercised,grantDate,totalMonths,cliffMonths,afterRound');
    expect(out.text).toBe(
      [
        CAPTABLE_CSV_HEADER,
        row('holder', 'h-ada', '"Ada, ""The CEO"" Lovelace"', 'founder', '4500000'),
        row('holder', 'h-nw', '"Northwind Ventures, LP"', 'investor', '1250000'),
        row('holder', 'h-grace', 'Grace', 'employee', '250000'),
        row('optionGrant', 'grant-alice', '', 'employee', '1000000', '"Alice ""Ace"" Chen"', '0.1', '250000', '2025-01-01', '48', '12'),
        row('optionGrant', 'grant-bob', '', 'advisor', '50000', '"Bob, Advisor"', '0', '0', '', '', '', 'true'),
        row('optionGrant', 'grant-carol', '', '', '10000', 'Carol', '2.5', '10000'),
      ].join('\n') + '\n',
    );
    expect(out.text).toContain('"Ada, ""The CEO"" Lovelace"');
    expect(out.text).toContain('"Alice ""Ace"" Chen"');
    // The cap table state itself is accepted as well as a workspace-like source.
    expect(exportCapTableCsv(capTable, { asOf: '2026-12-23' }).text).toBe(out.text);
    expect(exportCapTableCsv(capTable, { asOf: '2026-12-23' }).fileName).toBe('company-2026-12-23.cap-table.csv');
    expect(out.fileName).toBe('acme-robotics-2026-12-23.cap-table.csv');
    expect(out.counts).toEqual({ holders: 3, optionGrants: 3, shares: 6_000_000, options: 1_060_000 });
  });

  it('writes just the header for an empty cap table, and leaves absent kind and vesting cells blank', () => {
    const empty = exportCapTableCsv({ capTable: {} }, { asOf: '2026-01-02' });
    expect(empty.text).toBe(`${CAPTABLE_CSV_HEADER}\n`);
    expect(empty.counts).toEqual({ holders: 0, optionGrants: 0, shares: 0, options: 0 });
    expect(empty.fileName).toBe('company-2026-01-02.cap-table.csv');
    const defaults = exportCapTableCsv({ capTable: { holders: [{ name: 'Plain Holder', shares: 10 }], optionGrants: [{ holder: 'Eve', shares: 20, strikePrice: 1 }] } }, { asOf: '2026-01-02' });
    expect(defaults.text.split('\n')[1]).toBe(row('holder', '', 'Plain Holder', 'other', '10'));
    expect(defaults.text.split('\n')[2]).toBe(row('optionGrant', '', '', '', '20', 'Eve', '1', '0'));
  });

  it('quotes a name with a newline or leading or trailing spaces', () => {
    const out = exportCapTableCsv({ capTable: { holders: [{ name: 'Line\nBreak', kind: 'founder', shares: 1 }, { name: ' Pad ', kind: 'other', shares: 2 }] } }, { asOf: '2026-01-02' });
    expect(out.text).toContain('"Line\nBreak"');
    expect(out.text).toContain('" Pad "');
    const back = parseCapTableCsv(out.text);
    expect(back.errors).toEqual([]);
    expect(back.holders.map((h) => h.name)).toEqual(['Line\nBreak', ' Pad ']);
  });
});

describe('cap table CSV round-trip import', () => {
  it('reproduces the same holders and option grants, with ids, exercised, afterRound and the vesting fields', () => {
    const { text } = exportCapTableCsv({ capTable }, { asOf: '2026-12-23' });
    const back = parseCapTableCsv(text);
    expect(back.errors).toEqual([]);
    expect(back.ok).toBe(true);
    expect(back.holders).toEqual(holders);
    expect(back.optionGrants).toEqual(optionGrants);
  });

  it('accepts CRLF line endings, a UTF-8 BOM and trailing blank lines', () => {
    const { text } = exportCapTableCsv({ capTable }, { asOf: '2026-12-23' });
    const windows = `\uFEFF${text.replace(/\n/g, '\r\n')}\r\n\r\n`;
    const back = parseCapTableCsv(windows);
    expect(back.errors).toEqual([]);
    expect(back.holders).toEqual(holders);
    expect(back.optionGrants).toEqual(optionGrants);
  });

  it('accepts the known columns in another order, optional columns left out, and a header-only file', () => {
    const minimal = parseCapTableCsv('type,name,shares\nholder,"O\'Brien & Co, Ltd.",100\n');
    expect(minimal.errors).toEqual([]);
    expect(minimal.holders).toEqual([{ name: "O'Brien & Co, Ltd.", kind: 'other', shares: 100 }]);
    expect(minimal.optionGrants).toEqual([]);

    const grants = parseCapTableCsv('shares,type,strikePrice,holder\n1000,optionGrant,0.25,Alice\n');
    expect(grants.errors).toEqual([]);
    expect(grants.holders).toEqual([]);
    expect(grants.optionGrants).toEqual([{ holder: 'Alice', shares: 1000, strikePrice: 0.25 }]);

    const headerOnly = parseCapTableCsv(`${CAPTABLE_CSV_HEADER}\n`);
    expect(headerOnly.errors).toEqual([]);
    expect(headerOnly.ok).toBe(true);
    expect(headerOnly.holders).toEqual([]);
    expect(headerOnly.optionGrants).toEqual([]);
  });

  it('accepts kind and afterRound in any case, a 0 exercised or cliff as absent, and a blank holder kind as other', () => {
    const text = [
      CAPTABLE_CSV_HEADER,
      row('holder', '', 'A', '', '100'),
      row('optionGrant', '', '', 'Founder', '100', 'Alice', '0.5', '0', '2025-06-01', '24', '0', 'FALSE'),
    ].join('\n');
    const back = parseCapTableCsv(text);
    expect(back.errors).toEqual([]);
    expect(back.holders).toEqual([{ name: 'A', kind: 'other', shares: 100 }]);
    expect(back.optionGrants).toEqual([{ holder: 'Alice', shares: 100, strikePrice: 0.5, kind: 'founder', grantDate: '2025-06-01', totalMonths: 24 }]);
  });
});

describe('cap table CSV import refuses bad input with the line number and imports nothing', () => {
  it('refuses an empty file and a file with no header', () => {
    for (const text of ['', '   \n\n']) {
      const out = parseCapTableCsv(text);
      expect(out.ok).toBe(false);
      expect(out.errors).toEqual(['Line 1: the CSV has no header row.']);
      expect(out.holders).toEqual([]);
      expect(out.optionGrants).toEqual([]);
    }
  });

  it('refuses unknown, duplicate and missing headers, on the header line', () => {
    const unknown = parseCapTableCsv('type,name,shares,valuation\nholder,A,10,5\n');
    expect(unknown.ok).toBe(false);
    expect(unknown.errors).toHaveLength(1);
    expect(unknown.errors[0]).toMatch(/^Line 1: unknown column "valuation"/);
    expect(unknown.errors[0]).toContain('type, id, name, kind, shares, holder, strikePrice, exercised, grantDate, totalMonths, cliffMonths, afterRound');

    const duplicate = parseCapTableCsv('type,name,shares,shares\nholder,A,10,10\n');
    expect(duplicate.ok).toBe(false);
    expect(duplicate.errors[0]).toMatch(/^Line 1: the column "shares" appears twice/);

    const noType = parseCapTableCsv('id,name,shares\nh1,A,10\n');
    expect(noType.ok).toBe(false);
    expect(noType.errors[0]).toMatch(/^Line 1: the header needs a "type" column/);

    const noShares = parseCapTableCsv('type,name\nholder,A\n');
    expect(noShares.ok).toBe(false);
    expect(noShares.errors[0]).toMatch(/^Line 1: the header needs a "shares" column/);
  });

  it('reports every bad row with its line number and returns no rows at all', () => {
    const lines = [
      CAPTABLE_CSV_HEADER,
      row('holder', 'h1', 'A', 'founder', '100'), // line 2: good
      row('holder', 'h2', 'B', 'founder', 'abc'), // line 3: shares not a number
      row('holder', 'h3', 'C', 'founder', '100', '', '', '0'), // line 4: holder row sets exercised
      row('holder', 'h4', 'D', 'boss', '100'), // line 5: unknown kind
      row('optionGrant', 'g1', '', 'employee', '100', '', '0.1'), // line 6: no holder
      row('optionGrant', 'g2', '', 'employee', '100', 'Alice', 'abc', '0'), // line 7: strikePrice not a number
      row('optionGrant', 'g3', '', 'employee', '100', 'Alice', '0.1', '200'), // line 8: exercised above shares
      row('optionGrant', 'g4', '', 'employee', '100', 'Alice', '0.1', '0', '', '48', '12'), // line 9: grantDate needed
      row('optionGrant', 'g5', '', 'employee', '100', 'Alice', '0.1', '0', '2025-01-01', '12', '24'), // line 10: cliff above totalMonths
      row('optionGrant', 'g6', '', 'employee', '100', 'Alice', '0.1', '0', '2025-02-30', '12', '0'), // line 11: not a real date
      row('optionGrant', 'g7', '', 'employee', '100', 'Alice', '0.1', '0', '', '', '', 'maybe'), // line 12: afterRound
      row('optionGrant', 'g8', '', 'employee', '0', 'Alice', '0.1', '0'), // line 13: zero shares
      row('fund', 'x'), // line 14: unknown type
      row('holder', 'h9', 'E', 'founder', '100', '', '', '', '', '', '', '', 'extra'), // line 15: too many fields
    ];
    expect(lines[14]!.split(',').length).toBe(13);
    const out = parseCapTableCsv(lines.join('\n'));
    expect(out.ok).toBe(false);
    expect(out.holders).toEqual([]);
    expect(out.optionGrants).toEqual([]);
    const expectLine = (n: number, re: RegExp) => {
      const hit = out.errors.find((e) => e.startsWith(`Line ${n}: `));
      expect(hit, `line ${n} in ${JSON.stringify(out.errors)}`).toBeDefined();
      expect(hit).toMatch(re);
    };
    expect(out.errors.some((e) => e.startsWith('Line 2:'))).toBe(false);
    expectLine(3, /shares "abc" is not a whole number/);
    expectLine(4, /a holder row cannot set exercised/);
    expectLine(5, /kind "boss" is not one of founder, investor, employee, advisor, other/);
    expectLine(6, /an optionGrant needs a holder/);
    expectLine(7, /strikePrice "abc" is not a number/);
    expectLine(8, /exercised \(200\) cannot be more than shares \(100\)/);
    expectLine(9, /grantDate is needed when totalMonths is set/);
    expectLine(10, /cliffMonths \(24\) cannot be more than totalMonths \(12\)/);
    expectLine(11, /grantDate "2025-02-30" is not a calendar date/);
    expectLine(12, /afterRound "maybe" is not true or false/);
    expectLine(13, /option grant shares must be more than 0/);
    expectLine(14, /type "fund" is not "holder" or "optionGrant"/);
    expectLine(15, /has 13 fields; the header has 12/);
  });

  it('gives the right line even after a blank line and a CRLF row', () => {
    const good = row('holder', '', 'A', 'founder', '10');
    const bad = row('holder', '', 'B', 'founder', 'ten');
    const text = `${CAPTABLE_CSV_HEADER}\r\n${good}\r\n\r\n${bad}\r\n`;
    const out = parseCapTableCsv(text);
    expect(out.ok).toBe(false);
    expect(out.errors).toEqual(['Line 4: shares "ten" is not a whole number.']);
  });

  it('refuses duplicate ids, long names and ids, bad dates and negative or out-of-range numbers', () => {
    const lines = [
      CAPTABLE_CSV_HEADER,
      row('holder', 'dup', 'A', 'founder', '10'),
      row('holder', 'dup', 'B', 'founder', '10'), // line 3: duplicate holder id
      row('holder', 'h3', 'x'.repeat(81), 'founder', '10'), // line 4: name too long
      row('holder', 'i'.repeat(61), 'D', 'founder', '10'), // line 5: id too long
      row('holder', 'h5', 'E', 'founder', '10000000000001'), // line 6: shares above 10^13
      row('optionGrant', 'g1', '', 'employee', '100', 'Alice', '-1', '0'), // line 7: negative strike
      row('optionGrant', 'g2', '', 'employee', '100', 'Alice', '0.1', '0', '1969-12-31', '12', '0'), // line 8: date too early
      row('optionGrant', 'g3', '', 'employee', '100', 'Alice', '0.1', '0', '2025-01-01', '601', '0'), // line 9: totalMonths too high
      row('optionGrant', 'g4', '', 'employee', '100', 'Alice', '0.1', '0', '', '12', '12'), // line 10: grantDate still needed
      row('optionGrant', 'g5', '', 'employee', '100', 'Alice', '0.1', '0'), // line 11: good
      row('optionGrant', 'g5', '', 'employee', '100', 'Alice', '0.1', '0'), // line 12: duplicate grant id
    ];
    const out = parseCapTableCsv(lines.join('\n'));
    expect(out.ok).toBe(false);
    const at = (n: number) => out.errors.find((e) => e.startsWith(`Line ${n}: `)) ?? '';
    expect(at(3)).toMatch(/duplicate holder id "dup" \(first on line 2\)/);
    expect(at(4)).toMatch(/the name is longer than 80 characters/);
    expect(at(5)).toMatch(/the id is longer than 60 characters/);
    expect(at(6)).toMatch(/shares .* cannot be more than 10,000,000,000,000/);
    expect(at(7)).toMatch(/strikePrice "-1" cannot be negative/);
    expect(at(8)).toMatch(/grantDate "1969-12-31" is outside 1970-01-01 to 2100-12-31/);
    expect(at(9)).toMatch(/totalMonths must be a whole number of months from 0 to 600/);
    expect(at(10)).toMatch(/grantDate is needed when totalMonths is set/);
    expect(at(12)).toMatch(/duplicate optionGrant id "g5" \(first on line 11\)/);
  });

  it('refuses a blank name, an option grant row with a name, and more rows than a cap table holds', () => {
    const blankName = parseCapTableCsv(`${CAPTABLE_CSV_HEADER}\n${row('holder', '', '', 'founder', '10')}\n`);
    expect(blankName.ok).toBe(false);
    expect(blankName.errors[0]).toMatch(/^Line 2: a holder needs a name/);

    const grantWithName = parseCapTableCsv(`${CAPTABLE_CSV_HEADER}\n${row('optionGrant', 'g1', 'Alice', 'employee', '10', 'Alice', '0', '0')}\n`);
    expect(grantWithName.ok).toBe(false);
    expect(grantWithName.errors[0]).toMatch(/^Line 2: an optionGrant row cannot set name/);

    const many = [CAPTABLE_CSV_HEADER, ...Array.from({ length: 1001 }, (_, i) => row('holder', `h${i}`, `H${i}`, 'other', '1'))].join('\n');
    const holdersOut = parseCapTableCsv(many);
    expect(holdersOut.ok).toBe(false);
    expect(holdersOut.errors.find((e) => e.startsWith('Line 1002:'))).toMatch(/more than 1000 holders/);

    const grantsMany = [CAPTABLE_CSV_HEADER, ...Array.from({ length: 201 }, (_, i) => row('optionGrant', `g${i}`, '', 'employee', '10', `P${i}`, '0', '0'))].join('\n');
    const grantsOut = parseCapTableCsv(grantsMany);
    expect(grantsOut.ok).toBe(false);
    expect(grantsOut.errors.find((e) => e.startsWith('Line 202:'))).toMatch(/more than 200 option grants/);
  });

  it('reports an unterminated quoted field with its line', () => {
    const out = parseCapTableCsv(`${CAPTABLE_CSV_HEADER}\nholder,h1,"Ada, founder,founder,10,,,,,,,\n`);
    expect(out.ok).toBe(false);
    expect(out.errors[0]).toMatch(/^Line 2: unterminated quoted field/);
  });
});

describe('isCapTableCsv', () => {
  it('recognises the round-trip header and not a plain Name/Shares or Carta export', () => {
    expect(isCapTableCsv(exportCapTableCsv({ capTable }, { asOf: '2026-12-23' }).text)).toBe(true);
    expect(isCapTableCsv(`${CAPTABLE_CSV_HEADER}\n`)).toBe(true);
    expect(isCapTableCsv('type,shares,holder,strikePrice\noptionGrant,10,Alice,0\n')).toBe(true);
    expect(isCapTableCsv('Name,Shares,Role\nAda,10,founder\n')).toBe(false);
    expect(isCapTableCsv('Stockholder Name,Type,Certificate Number,Shares Held\nAda,Common,C-1,10\n')).toBe(false);
    expect(isCapTableCsv('')).toBe(false);
  });
});

describe('the documented columns', () => {
  it('lists every column once, in the order the README documents', () => {
    expect([...CAPTABLE_CSV_COLUMNS]).toEqual(['type', 'id', 'name', 'kind', 'shares', 'holder', 'strikePrice', 'exercised', 'grantDate', 'totalMonths', 'cliffMonths', 'afterRound']);
    expect(new Set(CAPTABLE_CSV_COLUMNS).size).toBe(CAPTABLE_CSV_COLUMNS.length);
  });
});
