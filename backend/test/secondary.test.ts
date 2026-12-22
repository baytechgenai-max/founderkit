/**
 * Secondary sales in the tool schemas and the store (2026-12-23): accepted on the cap table for the model and
 * the view; stored only when set, so older files repair to the same JSON and keep their revisions.
 */
import { describe, expect, it } from 'vitest';
import { computeCapTable } from '@founderkit/core';
import { canonicalField, repairWorkspace } from '../src/store';
import { capTableShape, describeIssue, modelInput, sectionSchemas } from '../src/tools/schemas';

describe('secondary sales in the tool schemas', () => {
  const model = modelInput(capTableShape);
  const sale = { seller: 'f', shares: 1_000_000, atRoundPrice: true, buyer: { name: 'Early bird', kind: 'investor' as const } };

  it('accepts a secondary sale for the model and the view', () => {
    expect(model.safeParse({ secondaries: [sale] }).success).toBe(true);
    expect(model.safeParse({ secondaries: [{ seller: 'f', shares: 100, pricePerShare: 2 }] }).success).toBe(true);
    expect(model.safeParse({ secondaries: [{ seller: 'f', shares: 100, atRoundPrice: true, buyer: { name: 'X' } }] }).success).toBe(true);
    expect(sectionSchemas.capTable.safeParse({ secondaries: [sale] }).success).toBe(true);
    // The view may hold a row still being filled in.
    expect(sectionSchemas.capTable.safeParse({ secondaries: [{ seller: '', shares: 0 }] }).success).toBe(true);
  });

  it('refuses a sale with no price, both prices, no shares or a bad buyer kind, naming the field', () => {
    const bad = (row: unknown) => describeIssue(model.safeParse({ secondaries: [row] }).error!.issues[0]);
    expect(bad({ seller: 'f', shares: 100 })).toContain('secondaries.0.pricePerShare');
    expect(bad({ seller: 'f', shares: 100 })).toContain('Give pricePerShare (more than 0) or atRoundPrice: true');
    expect(bad({ seller: 'f', shares: 100, pricePerShare: 2, atRoundPrice: true })).toContain('not both');
    expect(bad({ seller: 'f', shares: 0, pricePerShare: 2 })).toContain('secondaries.0.shares');
    expect(bad({ seller: 'f', shares: 10, pricePerShare: 0 })).toContain('secondaries.0.pricePerShare');
    expect(bad({ seller: 'f', shares: 10, pricePerShare: 2, buyer: { kind: 'bank' } })).toContain('secondaries.0.buyer.kind');
    expect(bad({ seller: 'f', shares: 10, pricePerShare: 2, note: 'x' })).toContain('Unknown field note');
  });
});

describe('secondary sales in the store', () => {
  it('keeps secondaries only when there are some, so older files repair to the same JSON', () => {
    const before = { holders: [{ id: 'f', name: 'F', kind: 'founder', shares: 1_000_000 }], round: { preMoney: 1e6, investment: 2e5, targetPoolPct: 0 } };
    const ws = repairWorkspace({ capTable: before });
    expect(ws.capTable).toEqual(repairWorkspace({ capTable: before }).capTable);
    expect(ws.capTable).not.toHaveProperty('secondaries');
    expect(repairWorkspace({ capTable: { ...before, secondaries: [] } }).capTable).not.toHaveProperty('secondaries');
  });

  it('repairs a sale: whole shares, one price, buyer name and kind; junk dropped', () => {
    const ws = repairWorkspace({
      capTable: {
        holders: [{ id: 'f', name: 'F', kind: 'founder', shares: 1_000_000 }],
        secondaries: [
          { id: ' s1 ', seller: ' f ', shares: 1234.6, pricePerShare: 2.5, atRoundPrice: false, buyer: { name: ' Early bird ', kind: 'investor' } },
          { seller: 'seed', shares: 500, atRoundPrice: true, pricePerShare: 9, buyer: { name: '', kind: 'bank' } },
          { seller: '', shares: 0, pricePerShare: 0 },
          'junk',
          {},
        ],
      },
    });
    expect(ws.capTable.secondaries).toEqual([
      { id: 's1', seller: 'f', shares: 1235, pricePerShare: 2.5, buyer: { name: 'Early bird', kind: 'investor' } },
      { seller: 'seed', shares: 500, atRoundPrice: true },
      { seller: '', shares: 0 },
    ]);
    expect(canonicalField('capTable', 'secondaries', [{ seller: 'f', shares: 1, atRoundPrice: true }])).toContain('"atRoundPrice":true');
  });

  it('a repaired sale computes what the engine was given', () => {
    const ws = repairWorkspace({
      capTable: {
        holders: [
          { id: 'f', name: 'Founders', kind: 'founder', shares: 6_000_000 },
          { id: 'seed', name: 'Seed fund', kind: 'investor', shares: 3_000_000, preferred: { invested: 3_000_000, series: 'Seed' } },
        ],
        round: { name: 'Series A', investor: 'A fund', preMoney: 4_000_000, investment: 2_000_000 },
        secondaries: [{ seller: 'Founders', shares: 1_000_000, atRoundPrice: true, buyer: { name: 'Early bird' } }],
      },
    });
    const r = computeCapTable(ws.capTable);
    expect(r.secondarySales[0]).toMatchObject({ seller: 'f', buyerName: 'Early bird', buyerKind: 'investor', atRoundPrice: true });
    expect(r.secondarySales[0]!.proceeds).toBeCloseTo(4_000_000 / 9, 6);
    expect(r.rows.find((x) => x.id === 'f')!.sharesAfter).toBe(5_000_000);
    expect(r.rows.find((x) => x.id === 'secondary-1')!.sharesAfter).toBe(1_000_000);
  });
});
