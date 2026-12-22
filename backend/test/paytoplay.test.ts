/**
 * Pay-to-play in the tool schemas and the store (2026-12-22): accepted on the priced round and on later rounds;
 * stored only when set, so older files repair to the same JSON and keep their revisions.
 */
import { describe, expect, it } from 'vitest';
import { computeRoundPath } from '@founderkit/core';
import { canonicalField, repairWorkspace } from '../src/store';
import { capTableShape, describeIssue, modelInput, offersField, sectionSchemas } from '../src/tools/schemas';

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

  it('the tool schema describes the notes\' compounding (simple or annual) and pay-to-play on the round', () => {
    const shape = modelInput(capTableShape).shape;
    expect(shape.notes.description).toContain('simple by default, or compounded once per full 365 days with compounding: "annual"');
    expect(shape.round.description).toContain('Pass null to remove it');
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

describe('pay-to-play on a term sheet (2026-12-23, round 22)', () => {
  const model = modelInput({ offers: offersField(true) });
  const offer = { name: 'P2P', preMoney: 6_000_000, investment: 2_000_000 };

  it('the compare_term_sheets offer schema accepts a pay-to-play provision, for the model and the view', () => {
    for (const payToPlay of [{}, { participating: ['seed'] }, { appliesTo: ['Seed'], convertTo: 'common' as const }, { convertTo: { name: 'Shadow', multiple: 0.5 } }]) {
      expect(model.safeParse({ offers: [offer, { ...offer, name: 'B', payToPlay }] }).success, JSON.stringify(payToPlay)).toBe(true);
      expect(sectionSchemas.capTable.safeParse({ offers: [{ ...offer, payToPlay }] }).success).toBe(true);
    }
    // Omitted means none, as before.
    expect(model.safeParse({ offers: [offer, { ...offer, name: 'B' }] }).success).toBe(true);
  });

  it('the tool schema describes the notes\' compounding (simple or annual) and pay-to-play on the round', () => {
    const shape = modelInput(capTableShape).shape;
    expect(shape.notes.description).toContain('simple by default, or compounded once per full 365 days with compounding: "annual"');
    expect(shape.round.description).toContain('Pass null to remove it');
  });

  it('refuses an unknown convertTo and a non-object provision, naming the field', () => {
    const bad = model.safeParse({ offers: [offer, { ...offer, name: 'B', payToPlay: { convertTo: 'shadow' } }] });
    expect(bad.success).toBe(false);
    expect(describeIssue(bad.error!.issues[0])).toContain('offers.1.payToPlay.convertTo');
    const bad2 = model.safeParse({ offers: [offer, { ...offer, name: 'B', payToPlay: 'yes' }] });
    expect(bad2.success).toBe(false);
    expect(describeIssue(bad2.error!.issues[0])).toContain('offers.1.payToPlay');
  });

  it('the store keeps an offer\'s provision (an empty one too), repairs it, and leaves offers without it unchanged', () => {
    const ws = repairWorkspace({
      capTable: {
        holders: [],
        offers: [
          { name: 'Clean', preMoney: 6e6, investment: 2e6, targetPoolPct: 0 },
          { name: 'P2P', preMoney: 6e6, investment: 2e6, payToPlay: {} },
          { name: 'Shadow', preMoney: 6e6, investment: 2e6, payToPlay: { participating: [' a ', 'a'], convertTo: { name: 'Shadow', multiple: 0.5, seniority: 99 } } },
          { name: 'Junk', preMoney: 6e6, investment: 2e6, payToPlay: 'yes' },
        ],
      },
    });
    expect(ws.capTable.offers![0]).not.toHaveProperty('payToPlay');
    expect(ws.capTable.offers![1]!.payToPlay).toEqual({});
    expect(ws.capTable.offers![2]!.payToPlay).toEqual({ participating: ['a'], convertTo: { name: 'Shadow', multiple: 0.5, seniority: 20 } });
    expect(ws.capTable.offers![3]).not.toHaveProperty('payToPlay');
    expect(canonicalField('capTable', 'offers', [{ preMoney: 1, investment: 1, payToPlay: {} }])).toContain('"payToPlay":{}');
  });
});
