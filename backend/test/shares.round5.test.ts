/**
 * Optimize round 5: share counts are whole numbers (call 9). The tools' schemas refuse a
 * fraction with the field's path, and a hand-edited fraction in the file is rounded on load,
 * as CSV import rounds. A cap table of 0.001 shares priced its round at "over USD 10¹⁸".
 */
import { describe, expect, it } from 'vitest';
import { computeCapTable, fmtSharePrice } from '@founderkit/core';
import { repairWorkspace } from '../src/store';
import { capTableShape, describeIssue, modelInput, rowSchemas, sectionSchemas } from '../src/tools/schemas';

const WHOLE = 'Use a whole number of shares (0 or more).';

describe('share counts are whole numbers', () => {
  it('refuses a fractional share count in every tool schema, naming the field', () => {
    const model = modelInput(capTableShape);
    const cases: Array<[string, { safeParse: (v: unknown) => any }, unknown]> = [
      ['holders.0.shares', model, { holders: [{ name: 'Solo', shares: 0.001 }] }],
      ['optionsGranted', model, { optionsGranted: 1.5 }],
      ['optionPoolAvailable', sectionSchemas.capTable, { optionPoolAvailable: 0.25 }],
      ['shares', rowSchemas.holders, { name: 'Solo', shares: 2.5 }],
    ];
    for (const [path, schema, input] of cases) {
      const parsed = schema.safeParse(input);
      expect(parsed.success, path).toBe(false);
      expect(describeIssue(parsed.error.issues[0]), path).toBe(`${path}: ${WHOLE}`);
    }
    for (const shares of [0, 1, 4_500_000, 1e13]) {
      expect(model.safeParse({ holders: [{ name: 'Solo', shares }], optionsGranted: shares }).success, String(shares)).toBe(true);
    }
  });

  it('rounds a hand-edited fraction on load, so no stored table prices past 10^18', () => {
    const ws = repairWorkspace({
      capTable: {
        holders: [
          { name: 'Dust', shares: 0.001 },
          { name: 'Half', shares: 2.5 },
        ],
        optionsGranted: 1.4,
        optionPoolAvailable: 0.6,
        round: { preMoney: 1e12, investment: 1e6 },
      },
    });
    expect(ws.capTable.holders!.map((h) => h.shares)).toEqual([0, 3]);
    expect([ws.capTable.optionsGranted, ws.capTable.optionPoolAvailable]).toEqual([1, 1]);
    // Repair stays a fixed point.
    expect(repairWorkspace(JSON.parse(JSON.stringify(ws))).capTable).toEqual(ws.capTable);
    const price = computeCapTable(ws.capTable).pricePerShare!;
    expect(fmtSharePrice(price)).not.toMatch(/over/);
    // Before: 0.001 shares alone priced the round at "over USD 10¹⁸".
    expect(() => computeCapTable(repairWorkspace({ capTable: { holders: [{ name: 'Dust', shares: 0.001 }], round: { preMoney: 1e12, investment: 1 } } }).capTable)).toThrow(
      'at least one holder with shares',
    );
  });
});
