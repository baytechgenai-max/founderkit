/**
 * Convertible notes and pro rata rights in the store (2026-12-19): stored only when set, so older files keep their
 * revisions (the 0.1 file's revisions are pinned in migration.liquidation.test.ts), and hand edits repair safely.
 */
import { describe, expect, it } from 'vitest';
import { computeCapTable } from '@founderkit/core';
import { canonicalField, repairNote, repairRow, repairWorkspace } from '../src/store';

describe('notes and pro rata in the store', () => {
  it('keeps real dates and drops ones that are not on the calendar', () => {
    const ws = repairWorkspace({
      capTable: {
        holders: [{ name: 'F', kind: 'founder', shares: 1_000_000 }],
        notes: [
          { id: 'n1', investor: 'A', principal: 100_000, interestRatePct: 6, issueDate: '2025-01-01', maturityDate: '2026-02-30', cap: 4e6 },
          { investor: 'B', principal: 2e13, interestRatePct: 400, discountPct: 95, proRataPct: 250 },
          { principal: 5 },
        ],
        round: { preMoney: 1e7, investment: 2e6, closeDate: 'soon', proRataPct: 0 },
      },
    });
    const notes = ws.capTable.notes!;
    expect(notes).toHaveLength(2);
    expect(notes[0]).toEqual({ id: 'n1', investor: 'A', principal: 100_000, interestRatePct: 6, issueDate: '2025-01-01', cap: 4e6, discountPct: 0 });
    // Clamped to what the tools accept; the second gets a derived, stable id.
    expect(notes[1]).toMatchObject({ investor: 'B', principal: 1e12, interestRatePct: 100, discountPct: 90, proRataPct: 100 });
    expect(notes[1]!.id).toMatch(/^note-/);
    expect(repairWorkspace(ws).capTable.notes![1]!.id).toBe(notes[1]!.id);
    // Not a date, and a 0% pro rata: not stored at all.
    expect(ws.capTable.round).not.toHaveProperty('closeDate');
    expect(ws.capTable.round).not.toHaveProperty('proRataPct');
  });

  it('stores no notes key, no 0% pro rata and no empty dates, so an older file repairs to the same JSON', () => {
    const before = {
      holders: [{ id: 'h', name: 'F', kind: 'founder', shares: 1_000_000 }],
      optionsGranted: 0,
      optionPoolAvailable: 0,
      safes: [{ id: 's', investor: 'S', amount: 1e5, kind: 'post-money', cap: 5e6, discountPct: 0 }],
      round: null,
    };
    const ws = repairWorkspace({ capTable: { ...before, notes: [] } });
    expect(ws.capTable).toEqual(before);
    expect(repairRow('holders', { name: 'F', shares: 1, proRataPct: 0 })).not.toHaveProperty('proRataPct');
    expect(repairRow('safes', { investor: 'S', amount: 1, proRataPct: 50 })).toMatchObject({ proRataPct: 50 });
    // A list saved as a field (the view's notes editor) compares in saved form.
    expect(canonicalField('capTable', 'notes', [])).toBe('null');
    expect(canonicalField('capTable', 'notes', [{ id: 'n', investor: 'A', principal: 1, issueDate: '2026-02-30' }])).toBe(
      JSON.stringify([{ id: 'n', investor: 'A', principal: 1, interestRatePct: 0, cap: 0, discountPct: 0 }]),
    );
  });

  it('a repaired note computes what the engine was given', () => {
    const ws = repairWorkspace({
      capTable: {
        holders: [{ name: 'F', kind: 'founder', shares: 9_000_000 }],
        optionPoolAvailable: 1_000_000,
        notes: [{ investor: 'A', principal: 500_000, interestRatePct: 8, issueDate: '2025-01-01', cap: 5_000_000, discountPct: 20 }],
        round: { name: 'Seed', preMoney: 12_000_000, investment: 3_000_000, closeDate: '2026-01-01' },
      },
    });
    const r = computeCapTable(ws.capTable);
    expect(r.noteConversions[0]!.amount).toBe(540_000);
    expect(r.noteConversions[0]!.shares).toBeCloseTo(1_080_000, 6);
  });
});

describe('dates the engine refuses are dropped on load (QA 2026-12-19, B2 and B4)', () => {
  it('drops a year outside 1970 to 2100 and a maturity before the issue date, so the cap table still computes', () => {
    const ws = repairWorkspace({
      capTable: {
        holders: [{ id: 'f', name: 'F', kind: 'founder', shares: 1_000_000 }],
        notes: [
          { id: 'a', investor: 'A', principal: 100_000, interestRatePct: 8, issueDate: '0202-01-01', maturityDate: '2026-01-01' },
          { id: 'b', investor: 'B', principal: 100_000, interestRatePct: 8, issueDate: '2025-06-01', maturityDate: '2024-01-01' },
          { id: 'c', investor: 'C', principal: 100_000, interestRatePct: 8, issueDate: '1970-01-01', maturityDate: '2100-12-31' },
        ],
        round: { preMoney: 1e7, investment: 2e6, closeDate: '2202-01-01' },
      },
    });
    const [a, b, c] = ws.capTable.notes!;
    expect(a).not.toHaveProperty('issueDate');
    expect(a!.maturityDate).toBe('2026-01-01');
    expect(b!.issueDate).toBe('2025-06-01');
    expect(b).not.toHaveProperty('maturityDate');
    expect(c).toMatchObject({ issueDate: '1970-01-01', maturityDate: '2100-12-31' });
    expect(ws.capTable.round).not.toHaveProperty('closeDate');
    expect(() => computeCapTable(ws.capTable)).not.toThrow();
  });
});

describe('anti-dilution and MFN in the store (2026-12-22)', () => {
  const before = {
    holders: [{ id: 'h', name: 'F', kind: 'founder', shares: 1_000_000 }],
    optionsGranted: 0,
    optionPoolAvailable: 0,
    safes: [],
    notes: [{ id: 'n', investor: 'A', principal: 100_000, interestRatePct: 0, cap: 5_000_000, discountPct: 0 }],
    round: null,
  };

  it("stores antiDilution only when it is not 'none' and mfn only when true, so older files keep their revisions", () => {
    const plain = repairWorkspace({ capTable: { ...before, notes: [{ ...before.notes[0], antiDilution: 'none', mfn: false }] } });
    expect(plain.capTable).toEqual(before);
    const kept = repairWorkspace({ capTable: { ...before, notes: [{ ...before.notes[0], antiDilution: 'broad-based', mfn: true }] } });
    expect(kept.capTable.notes![0]).toMatchObject({ antiDilution: 'broad-based', mfn: true });
    // An unknown type or a non-boolean mfn from a hand edit is dropped (the defaults), not kept.
    const bad = repairWorkspace({ capTable: { ...before, notes: [{ ...before.notes[0], antiDilution: 'weighted', mfn: 'yes' }] } });
    expect(bad.capTable.notes![0]).not.toHaveProperty('antiDilution');
    expect(bad.capTable.notes![0]).not.toHaveProperty('mfn');
    // Saved form for field-level saves: the defaults are not written.
    expect(canonicalField('capTable', 'notes', [{ id: 'n', investor: 'A', principal: 1, antiDilution: 'none', mfn: false }])).toBe(
      JSON.stringify([{ id: 'n', investor: 'A', principal: 1, interestRatePct: 0, cap: 0, discountPct: 0 }]),
    );
    expect(canonicalField('capTable', 'notes', [{ id: 'n', investor: 'A', principal: 1, antiDilution: 'full-ratchet', mfn: true }])).toBe(
      JSON.stringify([{ id: 'n', investor: 'A', principal: 1, interestRatePct: 0, cap: 0, discountPct: 0, antiDilution: 'full-ratchet', mfn: true }]),
    );
  });

  it('a repaired note with anti-dilution and MFN computes what the engine was given', () => {
    const ws = repairWorkspace({
      capTable: {
        holders: [{ name: 'F', kind: 'founder', shares: 9_000_000 }],
        notes: [{ investor: 'A', principal: 500_000, cap: 10_000_000, issueDate: '2025-01-01', antiDilution: 'full-ratchet', mfn: true }],
        round: { name: 'Seed', preMoney: 12_000_000, investment: 3_000_000 },
      },
    });
    const r = computeCapTable(ws.capTable);
    expect(r.noteConversions[0]).toMatchObject({ antiDilution: 'full-ratchet', mfn: true, mfnApplied: false });
    expect(r.warnings.some((w) => w.includes('no later note is in the list, so MFN changes nothing'))).toBe(true);
  });
});

describe('notes: compounding (round 21)', () => {
  it('stores compounding only when annual; simple and invalid are not stored', () => {
    expect(repairNote({ investor: 'N', principal: 1, compounding: 'simple' })).not.toHaveProperty('compounding');
    expect(repairNote({ investor: 'N', principal: 1, compounding: 'monthly' })).not.toHaveProperty('compounding');
    expect(repairNote({ investor: 'N', principal: 1, compounding: 'annual' })?.compounding).toBe('annual');
  });
});
