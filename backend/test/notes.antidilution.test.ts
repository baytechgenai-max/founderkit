/**
 * Anti-dilution and MFN on convertible notes in the tool schemas (2026-12-22): the model may send the four
 * anti-dilution types and a boolean mfn; anything else is refused naming the field.
 */
import { describe, expect, it } from 'vitest';
import { computeCapTable } from '@founderkit/core';
import { repairNote } from '../src/store';
import { capTableShape, describeIssue, modelInput, sectionSchemas } from '../src/tools/schemas';

describe('anti-dilution and MFN in the tool schemas', () => {
  const model = modelInput(capTableShape);
  const note = { investor: 'N', principal: 100_000 };

  it('accepts the four anti-dilution types and an mfn flag, for the model and the view', () => {
    for (const antiDilution of ['none', 'broad-based', 'narrow-based', 'full-ratchet']) {
      expect(model.safeParse({ notes: [{ ...note, antiDilution }] }).success, antiDilution).toBe(true);
    }
    expect(model.safeParse({ notes: [{ ...note, mfn: true }] }).success).toBe(true);
    expect(model.safeParse({ notes: [{ ...note, mfn: false }] }).success).toBe(true);
    expect(sectionSchemas.capTable.safeParse({ notes: [{ ...note, antiDilution: 'full-ratchet', mfn: true }] }).success).toBe(true);
  });

  it('refuses an unknown anti-dilution type and a non-boolean mfn, naming the field', () => {
    const bad = model.safeParse({ notes: [{ ...note, antiDilution: 'ratchet' }] });
    expect(bad.success).toBe(false);
    expect(describeIssue(bad.error!.issues[0])).toContain('notes.0.antiDilution');
    const badMfn = model.safeParse({ notes: [{ ...note, mfn: 'yes' }] });
    expect(badMfn.success).toBe(false);
    expect(describeIssue(badMfn.error!.issues[0])).toContain('notes.0.mfn');
  });

  it('the engine refuses what a hand edit could carry, and the store drops it on load', () => {
    expect(repairNote({ investor: 'N', principal: 1, antiDilution: 'ratchet', mfn: 'yes' })).not.toHaveProperty('antiDilution');
    expect(repairNote({ investor: 'N', principal: 1, antiDilution: 'ratchet', mfn: 'yes' })).not.toHaveProperty('mfn');
    expect(() =>
      computeCapTable({ holders: [{ name: 'F', kind: 'founder', shares: 1_000_000 }], notes: [{ investor: 'N', principal: 1, antiDilution: 'ratchet' as never }] }),
    ).toThrow('N: antiDilution must be one of none, broad-based, narrow-based, full-ratchet (got "ratchet").');
  });
});
