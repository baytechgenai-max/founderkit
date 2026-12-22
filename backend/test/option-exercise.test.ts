/**
 * Option grants and exercise in the tool schemas and the store (2026-12-23): accepted on the cap table for the model
 * and the view; stored only when set, so older files repair to the same JSON and keep their revisions.
 */
import { describe, expect, it } from 'vitest';
import { computeCapTable } from '@founderkit/core';
import { canonicalField, repairWorkspace } from '../src/store';
import { capTableShape, describeIssue, modelInput, sectionSchemas } from '../src/tools/schemas';

describe('option grants in the tool schemas', () => {
  const model = modelInput(capTableShape);
  const grant = { holder: 'Alice', shares: 1_000_000, strikePrice: 0.1, exercised: 400_000 };

  it('accepts an option grant for the model and the view', () => {
    expect(model.safeParse({ optionGrants: [grant] }).success).toBe(true);
    expect(model.safeParse({ optionGrants: [{ holder: 'Alice', shares: 100, strikePrice: 0 }] }).success).toBe(true);
    expect(model.safeParse({ optionGrants: [{ holder: 'Alice', shares: 100, strikePrice: 1.5, exercised: 100, kind: 'founder' }] }).success).toBe(true);
    expect(model.safeParse({ optionGrants: [] }).success).toBe(true);
    expect(sectionSchemas.capTable.safeParse({ optionGrants: [grant] }).success).toBe(true);
    // The view may hold a row still being filled in: no holder yet, 0 shares, exercised above shares.
    expect(sectionSchemas.capTable.safeParse({ optionGrants: [{ holder: '', shares: 0, strikePrice: 0 }] }).success).toBe(true);
    expect(sectionSchemas.capTable.safeParse({ optionGrants: [{ holder: 'A', shares: 100, strikePrice: 0.1, exercised: 200 }] }).success).toBe(true);
  });

  it('refuses a grant with no holder, no shares, a negative strike, too many exercised or a bad kind, naming the field', () => {
    const bad = (row: unknown) => describeIssue(model.safeParse({ optionGrants: [row] }).error!.issues[0]);
    expect(bad({ holder: '', shares: 100, strikePrice: 0.1 })).toContain('optionGrants.0.holder');
    expect(bad({ holder: 'Alice', shares: 0, strikePrice: 0.1 })).toContain('optionGrants.0.shares');
    expect(bad({ holder: 'Alice', shares: 10, strikePrice: -1 })).toContain('optionGrants.0.strikePrice');
    expect(bad({ holder: 'Alice', shares: 100, strikePrice: 0.1, exercised: 101 })).toContain('optionGrants.0.exercised');
    expect(bad({ holder: 'Alice', shares: 100, strikePrice: 0.1, exercised: 101 })).toContain('exercised cannot be more than shares');
    expect(bad({ holder: 'Alice', shares: 100, strikePrice: 0.1, kind: 'bank' })).toContain('optionGrants.0.kind');
    expect(bad({ holder: 'Alice', shares: 100, strikePrice: 0.1, note: 'x' })).toContain('Unknown field note');
  });
});

describe('option grants in the store', () => {
  it('keeps optionGrants only when there are some, so older files repair to the same JSON', () => {
    const before = { holders: [{ id: 'f', name: 'F', kind: 'founder', shares: 1_000_000 }], round: { preMoney: 1e6, investment: 2e5, targetPoolPct: 0 } };
    const ws = repairWorkspace({ capTable: before });
    expect(ws.capTable).toEqual(repairWorkspace({ capTable: before }).capTable);
    expect(ws.capTable).not.toHaveProperty('optionGrants');
    expect(repairWorkspace({ capTable: { ...before, optionGrants: [] } }).capTable).not.toHaveProperty('optionGrants');
  });

  it('repairs a grant: holder, whole shares, strike, exercised when above 0, kind when valid; ids kept or derived; junk dropped', () => {
    const ws = repairWorkspace({
      capTable: {
        holders: [{ id: 'f', name: 'F', kind: 'founder', shares: 1_000_000 }],
        optionGrants: [
          { id: ' g1 ', holder: ' Alice ', shares: 1234.6, strikePrice: 0.1, exercised: 0, kind: 'founder' },
          { holder: 'Bob', shares: 500, strikePrice: -3, exercised: 200.4, kind: 'bank' },
          { holder: 'Zero', shares: 0, strikePrice: 1 },
          'junk',
          {},
        ],
      },
    });
    const grants = ws.capTable.optionGrants!;
    expect(grants).toHaveLength(3);
    expect(grants[0]).toEqual({ id: 'g1', holder: 'Alice', shares: 1235, strikePrice: 0.1, kind: 'founder' });
    // A missing id is derived from the row (stable on every load); a negative strike is clamped to 0; a bad kind dropped.
    expect(grants[1]).toMatchObject({ holder: 'Bob', shares: 500, strikePrice: 0, exercised: 200 });
    expect(grants[1]!.id).toMatch(/^grant-/);
    expect(grants[1]).not.toHaveProperty('kind');
    expect(grants[2]).toMatchObject({ holder: 'Zero', shares: 0, strikePrice: 1 });
    expect(canonicalField('capTable', 'optionGrants', [{ holder: 'A', shares: 1, strikePrice: 0.1, exercised: 1 }])).toContain('"exercised":1');
  });

  it('a repaired grant computes what the engine was given', () => {
    const ws = repairWorkspace({
      capTable: {
        holders: [{ id: 'f', name: 'Founders', kind: 'founder', shares: 8_000_000 }],
        optionPoolAvailable: 1_000_000,
        optionGrants: [{ id: 'g1', holder: 'Alice', shares: 1_000_000, strikePrice: 0.1, exercised: 400_000 }],
      },
    });
    const r = computeCapTable(ws.capTable);
    expect(r.optionCash).toBe(40_000);
    expect(r.rows.find((x) => x.id === 'exercise:g1')).toMatchObject({ name: 'Alice', sharesAfter: 400_000 });
    expect(r.rows.find((x) => x.id === 'options-granted')).toMatchObject({ sharesAfter: 600_000 });
  });
});
