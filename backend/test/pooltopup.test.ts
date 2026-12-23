/**
 * Option pool top-up before a priced round in the tool schemas, the store and the assistant's text
 * (2026-12-23, round 30): `round.poolTopUp` as `{ shares }` or `{ percentOfPost }` (0 to 50), not both.
 */
import { describe, expect, it } from 'vitest';
import { canonicalField, repairWorkspace } from '../src/store';
import { exitLines, summarize } from '../src/summaries';
import { capTableShape, describeIssue, modelInput, sectionSchemas } from '../src/tools/schemas';
import type { Workspace } from '../src/store';

const ws = (capTable: Workspace['capTable']): Workspace =>
  ({
    company: { name: 'Co', currency: 'USD' },
    runway: { cash: 0 },
    capTable,
    metrics: {},
    pipeline: { investors: [] },
    updates: { draft: null, sent: [] },
  }) as unknown as Workspace;

// Founder 6M, Seed fund 2M preferred ($2M, 1x non-participating); Series A $3M at $12M pre, 1,000,000 share pool top-up.
const company = {
  holders: [
    { id: 'founder', name: 'Founder', kind: 'founder' as const, shares: 6_000_000 },
    { id: 'seed', name: 'Seed fund', kind: 'investor' as const, shares: 2_000_000, preferred: { invested: 2_000_000, series: 'Seed' } },
  ],
  optionPoolAvailable: 0,
};
const round = { name: 'Series A', investor: 'A fund', preMoney: 12_000_000, investment: 3_000_000, poolTopUp: { shares: 1_000_000 } };
const capTable = { ...company, round };

describe('pool top-up in the tool schemas', () => {
  const model = modelInput(capTableShape);

  it('accepts poolTopUp shares or percentOfPost on the round and on later rounds', () => {
    expect(model.safeParse({ round }).success).toBe(true);
    expect(model.safeParse({ round: { ...round, poolTopUp: { percentOfPost: 10 } } }).success).toBe(true);
    expect(model.safeParse({ round: { ...round, poolTopUp: { shares: 0 } } }).success).toBe(true);
    expect(model.safeParse({ round: { ...round, poolTopUp: { percentOfPost: 50 } } }).success).toBe(true);
    expect(model.safeParse({ round: { ...round, targetPoolPct: 0 } }).success).toBe(true);
    expect(model.safeParse({ round, laterRounds: [{ preMoney: 24_000_000, investment: 6_000_000, poolTopUp: { shares: 500_000 } }] }).success).toBe(true);
    expect(model.safeParse({ round, laterRounds: [{ preMoney: 24_000_000, investment: 6_000_000, poolTopUp: { percentOfPost: 15 } }] }).success).toBe(true);
    // Absent: the round is as before.
    const { poolTopUp: _drop, ...plain } = round;
    expect(model.safeParse({ round: plain }).success).toBe(true);
    // The view's lenient schema takes a row while it is being edited.
    expect(sectionSchemas.capTable.safeParse({ round: { ...round, poolTopUp: {} } }).success).toBe(true);
    expect(sectionSchemas.capTable.safeParse({ round }).success).toBe(true);
  });

  it('refuses negative, out of range, both forms, neither, and poolTopUp with targetPoolPct', () => {
    const bad = (poolTopUp: unknown, extra: Record<string, unknown> = {}) =>
      describeIssue(model.safeParse({ round: { ...round, poolTopUp, ...extra } }).error!.issues[0]);
    expect(bad({ shares: -1 })).toContain('round.poolTopUp.shares');
    expect(bad({ shares: 1.5 })).toContain('round.poolTopUp.shares');
    expect(bad({ percentOfPost: -1 })).toContain('round.poolTopUp.percentOfPost');
    expect(bad({ percentOfPost: -1 })).toContain('percentOfPost must be 0 or more');
    expect(bad({ percentOfPost: 50.01 })).toContain('round.poolTopUp.percentOfPost');
    expect(bad({ percentOfPost: 50.01 })).toContain('percentOfPost cannot be more than 50');
    expect(bad({ shares: 100, percentOfPost: 10 })).toContain('round.poolTopUp.percentOfPost');
    expect(bad({ shares: 100, percentOfPost: 10 })).toContain('Give poolTopUp shares or percentOfPost, not both');
    expect(bad({})).toContain('round.poolTopUp.shares');
    expect(bad({})).toContain('poolTopUp needs shares or percentOfPost');
    expect(bad({ shares: 100 }, { targetPoolPct: 10 })).toContain('Give either poolTopUp or targetPoolPct, not both');
    // Unknown keys are refused as everywhere else.
    expect(bad({ shares: 100, pct: 5 })).toContain('Unknown field');
  });
});

describe('pool top-up in the store', () => {
  it('keeps a valid poolTopUp, whole shares or a percent 0 to 50; drops junk', () => {
    const repaired = repairWorkspace({ capTable: { ...company, round } });
    expect(repaired.capTable.round!.poolTopUp).toEqual({ shares: 1_000_000 });
    expect(repaired.capTable.round!.targetPoolPct).toBe(0);
    const pct = repairWorkspace({ capTable: { ...company, round: { ...round, poolTopUp: { percentOfPost: 10 } } } });
    expect(pct.capTable.round!.poolTopUp).toEqual({ percentOfPost: 10 });
    const clamped = repairWorkspace({ capTable: { ...company, round: { ...round, poolTopUp: { percentOfPost: 90 } } } });
    expect(clamped.capTable.round!.poolTopUp).toEqual({ percentOfPost: 50 });
    const both = repairWorkspace({ capTable: { ...company, round: { ...round, poolTopUp: { shares: 1000.6, percentOfPost: 10 } } } });
    expect(both.capTable.round!.poolTopUp).toEqual({ shares: 1001 });
    const junk = repairWorkspace({ capTable: { ...company, round: { ...round, poolTopUp: { shares: 'lots' } } } });
    expect(junk.capTable.round).not.toHaveProperty('poolTopUp');
    const notObject = repairWorkspace({ capTable: { ...company, round: { ...round, poolTopUp: 5 } } });
    expect(notObject.capTable.round).not.toHaveProperty('poolTopUp');
    // A later round keeps its poolTopUp too.
    const later = repairWorkspace({ capTable: { ...company, round, laterRounds: [{ preMoney: 24_000_000, investment: 6_000_000, poolTopUp: { shares: 500_000 } }] } });
    expect(later.capTable.laterRounds![0]!.poolTopUp).toEqual({ shares: 500_000 });
    expect(canonicalField('capTable', 'round', repaired.capTable.round)).toContain('"poolTopUp":{"shares":1000000}');
  });
});

describe('pool top-up in the assistant text', () => {
  it('summarize shows the pool row, its percent and the top-up insight', () => {
    const text = summarize('captable', ws(capTable), '2026-07-01', 'w.json');
    // Founder 53.3%, A fund 20%, Seed 17.8%, pool 8.9%.
    expect(text).toContain('Cap table after Series A: Founder 53.3%, A fund (Series A) 20%, Seed fund 17.8%, Option pool (unissued) 8.9%.');
    expect(text).toContain(
      '- The option pool top-up adds 8.9% of dilution that lands on existing holders, not the new investor. The new pool shares total 1,000,000; the unissued option pool after the round is 1,000,000 shares (8.9% of the post-round fully diluted cap table, from 0 before).',
    );
    // percentOfPost 10: Founder 52.5%, A fund 20%, Seed 17.5%, pool 10%.
    const pct = summarize('captable', ws({ ...company, round: { ...round, poolTopUp: { percentOfPost: 10 } } }), '2026-07-01', 'w.json');
    expect(pct).toContain('Cap table after Series A: Founder 52.5%, A fund (Series A) 20%, Seed fund 17.5%, Option pool (unissued) 10%.');
    expect(pct).toContain('The new pool shares total 1,142,857; the unissued option pool after the round is 1,142,857 shares (10% of the post-round fully diluted cap table, from 0 before).');
  });

  it('exitLines splits the exit the same way for a poolTopUp round; the unissued pool is not paid', () => {
    const lines = exitLines(ws(capTable), 15_000_000).join('\n');
    // All three convert at $15M: p = 15M / 10.25M; Founder 6M x p = $8.78M, A fund 2.25M x p = $3.29M, Seed 2M x p = $2.93M.
    expect(lines).toContain('Exit at $15M through the liquidation waterfall: Founder $8.78M (common), A fund (Series A) $3.29M (converts), Seed fund $2.93M (converts).');
    expect(lines).not.toContain('Option pool');
  });

  it('without poolTopUp the text is unchanged', () => {
    const { poolTopUp: _drop, ...plain } = round;
    const text = summarize('captable', ws({ ...company, round: plain }), '2026-07-01', 'w.json');
    expect(text).toContain('Cap table after Series A: Founder 60%, Seed fund 20%, A fund (Series A) 20%.');
    expect(text).not.toContain('option pool top-up');
  });
});
