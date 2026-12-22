/**
 * Pay-to-play in the tool schemas and the store (2026-12-22): accepted on the priced round and on later rounds;
 * stored only when set, so older files repair to the same JSON and keep their revisions.
 */
import { describe, expect, it } from 'vitest';
import { computeRoundPath } from '@founderkit/core';
import { canonicalField, repairWorkspace } from '../src/store';
import { capTableShape, describeIssue, modelInput, sectionSchemas } from '../src/tools/schemas';

describe('pay-to-play in the tool schemas', () => {
  const model = modelInput(capTableShape);
  const base = { preMoney: 4_000_000, investment: 2_000_000 };

  it('accepts pay-to-play on the round and on later rounds, for the model and the view', () => {
    for (const payToPlay of [{}, { participating: ['seed'] }, { appliesTo: ['Seed'], convertTo: 'common' as const }, { convertTo: { name: 'Shadow', multiple: 0.5 } }]) {
      expect(model.safeParse({ round: { ...base, payToPlay } }).success, JSON.stringify(payToPlay)).toBe(true);
      expect(model.safeParse({ round: base, laterRounds: [{ ...base, name: 'Series A', payToPlay }] }).success).toBe(true);
      expect(sectionSchemas.capTable.safeParse({ round: { ...base, payToPlay }, laterRounds: [{ ...base, payToPlay }] }).success).toBe(true);
    }
  });

  it('refuses an unknown convertTo and a non-object provision, naming the field', () => {
    const bad = model.safeParse({ round: { ...base, payToPlay: { convertTo: 'shadow' } } });
    expect(bad.success).toBe(false);
    expect(describeIssue(bad.error!.issues[0])).toContain('round.payToPlay.convertTo');
    const bad2 = model.safeParse({ round: { ...base, payToPlay: 'yes' } });
    expect(bad2.success).toBe(false);
    expect(describeIssue(bad2.error!.issues[0])).toContain('round.payToPlay');
  });
});

describe('pay-to-play in the store', () => {
  it('keeps the provision only when set, so older files repair to the same JSON', () => {
    const before = { holders: [{ id: 'f', name: 'F', kind: 'founder', shares: 1_000_000 }], round: { preMoney: 1e6, investment: 2e5, targetPoolPct: 0 } };
    const ws = repairWorkspace({ capTable: before });
    expect(ws.capTable.round).toEqual(before.round);
    expect(ws.capTable.round).not.toHaveProperty('payToPlay');
  });

  it('repairs a provision: ids deduplicated and trimmed, lesser terms kept, junk dropped', () => {
    const ws = repairWorkspace({
      capTable: {
        holders: [{ id: 'f', name: 'F', kind: 'founder', shares: 1_000_000 }],
        round: { preMoney: 1e6, investment: 2e5, payToPlay: { participating: [' a ', 'a', 3, ''], appliesTo: ['seed'], convertTo: { name: 'Shadow', multiple: 0.5, seniority: 99 } } },
        laterRounds: [{ preMoney: 1e6, investment: 2e5, name: 'A', payToPlay: { convertTo: 'common' } }, { preMoney: 1e6, investment: 2e5, name: 'B', payToPlay: 'yes' }],
      },
    });
    expect(ws.capTable.round!.payToPlay).toEqual({ participating: ['a'], appliesTo: ['seed'], convertTo: { name: 'Shadow', multiple: 0.5, seniority: 20 } });
    expect(ws.capTable.laterRounds![0]!.payToPlay).toEqual({});
    expect(ws.capTable.laterRounds![1]).not.toHaveProperty('payToPlay');
    expect(canonicalField('capTable', 'laterRounds', [{ preMoney: 1, investment: 1, payToPlay: {} }])).toContain('"payToPlay":{}');
    // An empty provision means nobody participates: it is kept, not dropped.
    const empty = repairWorkspace({ capTable: { holders: [{ id: 'f', name: 'F', kind: 'founder', shares: 1 }], round: { preMoney: 1e6, investment: 2e5, payToPlay: {} } } });
    expect(empty.capTable.round!.payToPlay).toEqual({});
  });

  it('a repaired provision computes what the engine was given', () => {
    const ws = repairWorkspace({
      capTable: {
        holders: [
          { id: 'f', name: 'Founders', kind: 'founder', shares: 6_000_000 },
          { id: 'seed', name: 'Seed fund', kind: 'investor', shares: 3_000_000, preferred: { invested: 3_000_000, series: 'Seed' } },
        ],
        round: { name: 'Series A', preMoney: 4_000_000, investment: 2_000_000, payToPlay: { convertTo: 'common' } },
      },
    });
    const path = computeRoundPath(ws.capTable);
    expect(path.payToPlay[0]!.holders[0]).toMatchObject({ id: 'seed', action: 'converted', convertedTo: 'common' });
    expect(path.payToPlay[0]!.totalPreference).toBeCloseTo(2_000_000, 6);
    expect(path.payToPlay[0]!.totalPreferenceWithout).toBeCloseTo(5_000_000, 6);
  });
});
