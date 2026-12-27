/**
 * QA hardening, round 42 (2026-12-27): the dilution path's reserved-id renaming must keep every reference pointing at
 * the same row, and a renamed row must never shadow a row that already had the prefixed id.
 *
 * Round 41 renamed a holder, SAFE, note or secondary sale whose id is one the path creates itself (`round-1`..
 * `round-5`, `pro-rata:...`) to `holder:<id>`, `safe:<id>`, `note:<id>`, `secondary:<id>`. Three things broke:
 * - a secondary sale whose `seller` named that holder by its id threw "no holder with id or name" (the row had been
 *   renamed), and a later sale whose seller named an earlier buyer renamed the same way did too;
 * - `payToPlay.participating` naming that holder (or converted SAFE/note in a later round) silently stopped matching
 *   it, so the holder lost its preference instead of participating;
 * - a holder that already had the new id (`holder:round-1` next to a holder `round-1`) was shadowed: the renamed row
 *   took `holder:round-1` and the other holder became `holder:holder:round-1`, so a sale or participation naming
 *   `holder:round-1` went to the wrong holder.
 * Now a renamed row gets a fresh id that no row uses (only it changes), and references are mapped by the ids the cap
 * table gives the rows before renaming. These tests compare each hostile-id table with the same table under ordinary
 * ids: the same ownership, sales, pro-rata takes and pay-to-play outcomes.
 */
import { describe, expect, it } from 'vitest';
import { computeCapTable } from '../src/captable';
import { computeRoundPath, pathRows, roundForecast } from '../src/rounds';

type Path = ReturnType<typeof computeRoundPath>;

const round = { name: 'Seed', preMoney: 8_000_000, investment: 2_000_000 };
const laterRounds = [{ name: 'Series A', preMoney: 20_000_000, investment: 4_000_000 }];

/** Ownership by name per stage (nothing about ids), so two tables with different ids can be compared. */
const stagesByName = (path: Path) =>
  path.stages.map((s) =>
    s.holders
      .map((h) => [h.name, Math.round(h.pct * 1e4) / 1e4])
      .sort((a, b) => String(a[0]).localeCompare(String(b[0])) || Number(a[1]) - Number(b[1])),
  );

/** A secondary sale outcome without ids. */
const salesByName = (path: Path) =>
  path.results.map((r) =>
    r.secondarySales
      .map((o) => [o.sellerName, o.buyerName, o.shares, Math.round(o.proceeds)])
      .sort((a, b) => String(a[0]).localeCompare(String(b[0])) || String(a[1]).localeCompare(String(b[1])) || Number(a[2]) - Number(b[2])),
  );

/** Pay-to-play outcomes by name. */
const p2pByName = (path: Path) =>
  path.results.map((r) =>
    r.payToPlay
      .map((o) => [o.name, o.action, o.convertedTo])
      .sort((a, b) => String(a[0]).localeCompare(String(b[0]))),
  );

/** Pro-rata takes by name. */
const proRataByName = (path: Path) =>
  path.results.map((r) =>
    r.proRata
      .map((t) => [t.name, t.shares, t.amount])
      .sort((a, b) => String(a[0]).localeCompare(String(b[0]))),
  );

/** Every stage holder id is unique in its stage, and pathRows has one row per id. */
function expectUniqueStageIds(path: Path): void {
  for (const stage of path.stages) {
    const ids = stage.holders.map((h) => h.id);
    expect(new Set(ids).size, `${stage.label}: ${ids.join(', ')}`).toBe(ids.length);
  }
  const rows = pathRows(path);
  expect(new Set(rows.map((r) => r.id)).size).toBe(rows.length);
}

describe('round 42: references to a renamed holder keep naming that holder', () => {
  const saleTable = (hid: string) => ({
    holders: [
      { id: hid, name: 'Alice', kind: 'founder' as const, shares: 1_000_000 },
      { id: 'b1', name: 'Bob', kind: 'founder' as const, shares: 1_000_000 },
    ],
    round,
    laterRounds,
    secondaries: [{ seller: hid, shares: 150_000, pricePerShare: 1, buyer: { name: 'Early bird' } }],
  });

  for (const hid of ['round-1', 'round-4', 'round-5', 'pro-rata:x']) {
    it(`a secondary sale whose seller is the renamed holder ${hid} sells that holder's shares, as with an ordinary id`, () => {
      const path = computeRoundPath(saleTable(hid));
      const plain = computeRoundPath(saleTable('f1'));
      expect(stagesByName(path)).toEqual(stagesByName(plain));
      expect(salesByName(path)).toEqual(salesByName(plain));
      expect(salesByName(path)[0]).toEqual([['Alice', 'Early bird', 150_000, 150_000]]);
      // Before the round Alice held 1M of 2M; the sale takes 150k of her 1M after Seed (2.5M shares: 40% -> 34%).
      expect(path.final.rows.find((r) => r.name === 'Alice')?.sharesAfter).toBe(850_000);
      expect(path.final.rows.find((r) => r.name === 'Alice')?.id).toBe(`holder:${hid}`);
      expectUniqueStageIds(path);
    });
  }

  it('a secondary sale that buys under a path id (id round-1) and is resold in a later sale resolves as with an ordinary sale id', () => {
    // Alice sells 200k to Carol (the sale's id is the buyer row id: round-1), then Carol sells 50k of it to Dave.
    // The resale names the buyer by the id computeCapTable gave the sale as sent (its old id); a reference written
    // as the fresh id instead (`secondary:round-1` when the holder is `round-2`) names nobody (QA round 43).
    const table = (hid: string, sid: string, resell: string) => ({
      holders: [{ id: hid, name: 'Alice', kind: 'founder' as const, shares: 1_000_000 }],
      round,
      secondaries: [
        { id: sid, seller: hid, shares: 200_000, pricePerShare: 1, buyer: { name: 'Carol' } },
        { seller: resell, shares: 50_000, pricePerShare: 1, buyer: { name: 'Dave' } },
      ],
    });
    const plain = computeRoundPath(table('f1', 'sec1', 'sec1'));
    for (const [hid, sid, resell] of [
      ['f1', 'round-1', 'round-1'],
      ['round-1', 'round-2', 'round-2'],
      ['round-2', 'round-1', 'round-1'],
    ] as const) {
      const path = computeRoundPath(table(hid, sid, resell));
      expect(salesByName(path), `${hid} / ${sid}`).toEqual(salesByName(plain));
      expect(stagesByName(path), `${hid} / ${sid}`).toEqual(stagesByName(plain));
      expect(path.final.rows.find((r) => r.name === 'Carol')?.sharesAfter).toBe(150_000);
      expect(path.final.rows.find((r) => r.name === 'Dave')?.sharesAfter).toBe(50_000);
      expectUniqueStageIds(path);
    }
    expect(() => computeRoundPath(table('round-2', 'round-1', 'secondary:round-1'))).toThrow('no holder with id or name "secondary:round-1"');
    expect(() => computeCapTable(table('round-2', 'round-1', 'secondary:round-1'))).toThrow('no holder with id or name "secondary:round-1"');
  });

  it('a secondary sale id with surrounding spaces is trimmed, as the cap table trims it, and gets a fresh id', () => {
    // captable.ts trims a secondary sale's id; untrimmed, ` round-1 ` slipped past the check and the buyer took
    // `round-1`, the Seed investor's stage id.
    const table = (sid: string, resell: string) => ({
      holders: [{ id: 'f1', name: 'Alice', kind: 'founder' as const, shares: 1_000_000 }],
      round,
      laterRounds,
      secondaries: [
        { id: sid, seller: 'f1', shares: 200_000, pricePerShare: 1, buyer: { name: 'Carol' } },
        { seller: resell, shares: 50_000, pricePerShare: 1, buyer: { name: 'Dave' } },
      ],
    });
    const path = computeRoundPath(table(' round-1 ', 'round-1'));
    const plain = computeRoundPath(table('sec1', 'sec1'));
    expect(stagesByName(path)).toEqual(stagesByName(plain));
    expect(salesByName(path)).toEqual(salesByName(plain));
    expect(path.final.rows.find((r) => r.name === 'Carol')?.id).toBe('secondary:round-1');
    expectUniqueStageIds(path);
  });

  it('payToPlay.participating naming a holder whose id was renamed still makes that holder participate', () => {
    // Alice (preferred, $2 a share) is listed as participating in a down Seed at $2 pre / $2M on 2M shares: $1 a share.
    const table = (hid: string) => ({
      holders: [
        { id: hid, name: 'Alice', kind: 'investor' as const, shares: 1_000_000, preferred: { invested: 2_000_000, multiple: 1 } },
        { id: 'b1', name: 'Bob', kind: 'founder' as const, shares: 1_000_000 },
      ],
      round: { name: 'Seed', preMoney: 2_000_000, investment: 2_000_000, payToPlay: { participating: [hid], convertTo: 'common' as const } },
      laterRounds,
    });
    const plain = computeRoundPath(table('f1'));
    expect(p2pByName(plain)[0]).toEqual([['Alice', 'participated', null]]);
    expect(proRataByName(plain)[0].map((t) => t[0])).toEqual(['Alice']);
    for (const hid of ['round-1', 'pro-rata:x']) {
      const path = computeRoundPath(table(hid));
      expect(p2pByName(path), hid).toEqual(p2pByName(plain));
      expect(proRataByName(path), hid).toEqual(proRataByName(plain));
      expect(stagesByName(path), hid).toEqual(stagesByName(plain));
      expect(path.results[0]!.warnings.filter((w) => w.includes('payToPlay.participating names')), hid).toEqual([]);
      expect(path.final.rows.find((r) => r.name === 'Alice')?.id).toBe(`holder:${hid}`);
      expectUniqueStageIds(path);
    }
  });

  it('a later round payToPlay.participating naming round-1 still matches the path\'s earlier investor row, and the renamed holder too', () => {
    // Alice is an investor whose id is round-1; the Seed investor's row is also round-1. Series A (down) lists
    // round-1 as participating: before round 41 both rows had that id and both participated. Now the holder is
    // holder:round-1 and the check keeps both meanings (the path's round-1 row exists by then).
    const path = computeRoundPath({
      holders: [
        { id: 'round-1', name: 'Alice', kind: 'investor' as const, shares: 1_000_000, preferred: { invested: 1_000_000, multiple: 1 } },
        { id: 'b1', name: 'Bob', kind: 'founder' as const, shares: 1_000_000 },
      ],
      round,
      laterRounds: [{ name: 'Series A', preMoney: 4_000_000, investment: 2_000_000, payToPlay: { participating: ['round-1'], convertTo: 'common' as const } }],
    });
    expect(path.final.rows.find((r) => r.name === 'Alice')?.id).toBe('holder:round-1');
    const seriesA = path.results[1]!;
    const actions = Object.fromEntries(seriesA.payToPlay.map((o) => [o.name, o.action]));
    expect(actions['Alice']).toBe('participated');
    expect(actions['New investors (Seed)']).toBe('participated');
    expect(seriesA.warnings.filter((w) => w.includes('payToPlay.participating names'))).toEqual([]);
    expectUniqueStageIds(path);
  });

  it('a holder that already has the prefixed id is not shadowed by the renamed holder: a sale names the right holder', () => {
    // Alice is round-1, Bob is holder:round-1. A sale whose seller is holder:round-1 means Bob, as computeCapTable
    // resolves it; before this fix Alice took holder:round-1 and Bob became holder:holder:round-1, so Alice sold.
    const table = {
      holders: [
        { id: 'round-1', name: 'Alice', kind: 'founder' as const, shares: 1_000_000 },
        { id: 'holder:round-1', name: 'Bob', kind: 'founder' as const, shares: 1_000_000 },
        { id: 'c1', name: 'Cy', kind: 'founder' as const, shares: 1_000_000 },
      ],
      round,
      secondaries: [{ seller: 'holder:round-1', shares: 100_000, pricePerShare: 1, buyer: { name: 'Early bird' } }],
    };
    const direct = computeCapTable(table);
    expect(direct.secondarySales[0]!.sellerName).toBe('Bob');
    const path = computeRoundPath(table);
    expect(salesByName(path)[0]).toEqual([['Bob', 'Early bird', 100_000, 100_000]]);
    // Bob keeps his id; Alice is the one that moves to a fresh id.
    expect(path.final.rows.find((r) => r.name === 'Bob')?.id).toBe('holder:round-1');
    expect(path.final.rows.find((r) => r.name === 'Alice')?.id).toBe('holder:round-1#2');
    expect(path.final.rows.find((r) => r.name === 'Bob')?.sharesAfter).toBe(900_000);
    expect(path.final.rows.find((r) => r.name === 'Alice')?.sharesAfter).toBe(1_000_000);
    expectUniqueStageIds(path);
  });

  it('a holder that already has the prefixed id is not shadowed by the renamed holder: pay-to-play names the right holder', () => {
    const table = {
      holders: [
        { id: 'round-1', name: 'Alice', kind: 'founder' as const, shares: 1_000_000 },
        { id: 'holder:round-1', name: 'Bob', kind: 'investor' as const, shares: 1_000_000, preferred: { invested: 2_000_000, multiple: 1 } },
        { id: 'c1', name: 'Cy', kind: 'founder' as const, shares: 1_000_000 },
      ],
      round: { name: 'Down', preMoney: 2_000_000, investment: 2_000_000, payToPlay: { participating: ['holder:round-1'], convertTo: 'common' as const } },
    };
    const direct = computeCapTable(table);
    expect(direct.payToPlay.map((o) => [o.name, o.action])).toEqual([['Bob', 'participated']]);
    const path = computeRoundPath(table);
    expect(p2pByName(path)[0]).toEqual([['Bob', 'participated', null]]);
    expect(path.final.rows.find((r) => r.name === 'Bob')?.id).toBe('holder:round-1');
    expect(path.final.rows.find((r) => r.name === 'Alice')?.id).toBe('holder:round-1#2');
    expectUniqueStageIds(path);
  });

  it('a holder\'s proRataGroup naming a renamed holder keeps the two in one group, as with an ordinary id', () => {
    // Alice (round-1) has her own right; Bob joins her group by id (proRataGroup round-1). One claim, 2M shares.
    const table = (aid: string, group: string) => ({
      holders: [
        { id: aid, name: 'Alice', kind: 'founder' as const, shares: 1_000_000, proRataPct: 100 },
        { id: 'b1', name: 'Bob', kind: 'founder' as const, shares: 1_000_000, proRataPct: 50, proRataGroup: group },
      ],
      round: { name: 'Seed', preMoney: 4_000_000, investment: 2_000_000 },
    });
    const plain = computeRoundPath(table('f1', 'f1'));
    expect(proRataByName(plain)[0].map((t) => t[0])).toEqual(['Alice']);
    const path = computeRoundPath(table('round-1', 'round-1'));
    expect(proRataByName(path)).toEqual(proRataByName(plain));
    expect(stagesByName(path)).toEqual(stagesByName(plain));
    expect(proRataByName(path)[0]).toHaveLength(1);
    expectUniqueStageIds(path);
  });

  it('a note whose id is round-1 keeps its anti-dilution protection into a down later round', () => {
    const table = (nid: string) => ({
      holders: [{ id: 'f1', name: 'Alice', kind: 'founder' as const, shares: 2_000_000 }],
      notes: [{ id: nid, investor: 'Note fund', principal: 1_000_000, interestRatePct: 0, issueDate: '2026-01-01', maturityDate: '2028-01-01', cap: 4_000_000, antiDilution: 'broad-based' as const }],
      round,
      laterRounds: [{ name: 'Series A', preMoney: 6_000_000, investment: 2_000_000 }],
    });
    const plain = computeRoundPath(table('n1'));
    expect(plain.antiDilution).toHaveLength(1);
    const path = computeRoundPath(table('round-1'));
    expect(stagesByName(path)).toEqual(stagesByName(plain));
    expect(path.antiDilution.map((a) => a.adjustments.map((x) => [x.name, x.sharesBefore, x.sharesAfter]))).toEqual(
      plain.antiDilution.map((a) => a.adjustments.map((x) => [x.name, x.sharesBefore, x.sharesAfter])),
    );
    expect(path.final.rows.find((r) => r.name === 'Note fund')?.id).toBe('note:round-1');
    expectUniqueStageIds(path);
  });

  it('round_forecast with hostile holder, SAFE and note ids names every row once and keeps the founder', () => {
    const table = (h: string, s: string, n: string) => ({
      holders: [{ id: h, name: 'Alice', kind: 'founder' as const, shares: 1_000_000 }],
      safes: [{ id: s, investor: 'Kestrel', amount: 1_000_000, kind: 'post-money' as const, cap: 4_000_000 }],
      notes: [{ id: n, investor: 'Note fund', principal: 250_000, interestRatePct: 0, issueDate: '2026-01-01', maturityDate: '2028-01-01', cap: 2_000_000 }],
    });
    const rounds = [
      { preMoney: 8_000_000, raise: 2_000_000, investor: 'Cedar' },
      { preMoney: 20_000_000, raise: 4_000_000, investor: 'Pine' },
      { preMoney: 40_000_000, raise: 5_000_000, investor: 'Birch' },
      { preMoney: 60_000_000, raise: 6_000_000, investor: 'Larch' },
      { preMoney: 90_000_000, raise: 8_000_000, investor: 'Yew' },
    ];
    const names = (f: ReturnType<typeof roundForecast>) => f.rounds.map((r) => r.holders.map((h) => [h.holder, Math.round(h.after * 1e4) / 1e4]));
    const plain = roundForecast(table('h1', 's1', 'n1') as never, { rounds });
    const hostile = roundForecast(table('round-1', 'round-2', 'round-3') as never, { rounds });
    expect(names(hostile)).toEqual(names(plain));
    // round-5: the last forecast round's own investor id is reserved too.
    const hostile5 = roundForecast(table('round-5', 'round-2', 'round-3') as never, { rounds });
    expect(names(hostile5)).toEqual(names(plain));
    expect(names(hostile5)[4]).toContainEqual(['Yew', names(plain)[4]!.find(([n]) => n === 'Yew')![1]]);
    expect(names(hostile5)[0]!.filter(([n]) => n === 'Alice')).toHaveLength(1);
  });

  it('two sales sent with the same reserved id are told apart: a resale from secondary:round-1 is the second buyer', () => {
    // computeCapTable gives the first buyer id `round-1` and the second `secondary:round-1`; a resale from
    // secondary:round-1 is the second buyer's shares. Both are renamed to fresh ids; a seller of round-1 is the
    // first buyer, a seller of secondary:round-1 the second.
    const table = (sid1: string, sid2: string, resell: string) => ({
      holders: [{ id: 'f1', name: 'Alice', kind: 'founder' as const, shares: 2_000_000 }],
      round,
      laterRounds,
      secondaries: [
        { id: sid1, seller: 'f1', shares: 200_000, pricePerShare: 1, buyer: { name: 'Carol' } },
        { id: sid2, seller: 'f1', shares: 100_000, pricePerShare: 1, buyer: { name: 'Erin' } },
        { seller: resell, shares: 50_000, pricePerShare: 1, buyer: { name: 'Dave' } },
      ],
    });
    const plain = computeRoundPath(table('sec1', 'sec2', 'sec2'));
    const path = computeRoundPath(table('round-1', 'round-1', 'secondary:round-1'));
    expect(salesByName(path)).toEqual(salesByName(plain));
    expect(salesByName(path)[0]).toContainEqual(['Erin', 'Dave', 50_000, 50_000]);
    expect(path.final.rows.find((r) => r.name === 'Carol')?.id).toBe('secondary:round-1#2');
    expect(path.final.rows.find((r) => r.name === 'Erin')?.id).toBe('secondary:round-1');
    expect(path.final.rows.find((r) => r.name === 'Dave')?.sharesAfter).toBe(50_000);
    expectUniqueStageIds(path);
  });

  it('two holders sent with the same reserved id are still told apart: seller holder:round-1 is the second holder', () => {
    // computeCapTable gives the first holder `round-1` and the second `holder:round-1`; a sale from holder:round-1 is
    // the second holder's. After renaming, the first becomes holder:round-1#2 and the second keeps holder:round-1.
    const table = {
      holders: [
        { id: 'round-1', name: 'Alice', kind: 'founder' as const, shares: 1_000_000 },
        { id: 'round-1', name: 'Bob', kind: 'founder' as const, shares: 1_000_000 },
      ],
      round,
      secondaries: [{ seller: 'holder:round-1', shares: 100_000, pricePerShare: 1, buyer: { name: 'Early bird' } }],
    };
    expect(computeCapTable(table).secondarySales[0]!.sellerName).toBe('Bob');
    const path = computeRoundPath(table);
    expect(salesByName(path)[0]).toEqual([['Bob', 'Early bird', 100_000, 100_000]]);
    expect(path.final.rows.find((r) => r.name === 'Alice')?.id).toBe('holder:round-1#2');
    expect(path.final.rows.find((r) => r.name === 'Bob')?.id).toBe('holder:round-1');
    expect(path.final.rows.find((r) => r.name === 'Bob')?.sharesAfter).toBe(900_000);
    expect(path.final.rows.find((r) => r.name === 'Alice')?.sharesAfter).toBe(1_000_000);
    expectUniqueStageIds(path);
  });

  it('the input is not mutated: hostile ids and references in the caller\'s object stay as sent', () => {
    const input = {
      holders: [{ id: 'round-1', name: 'Alice', kind: 'founder' as const, shares: 1_000_000 }],
      round: { name: 'Seed', preMoney: 2_000_000, investment: 2_000_000, payToPlay: { participating: ['round-1'] } },
      secondaries: [{ id: 'round-1', seller: 'round-1', shares: 100_000, pricePerShare: 1 }],
    };
    const before = JSON.stringify(input);
    computeRoundPath(input);
    expect(JSON.stringify(input)).toBe(before);
  });
});

/**
 * QA round 43 (2026-12-27): the round-42 renaming left three gaps, each shown by a differential against the same
 * table with ordinary ids:
 * - a secondary buyer renamed to a fresh id (`secondary:<id>`) was not remapped in a later round's
 *   `payToPlay.participating`, so it silently converted (or the path's `round-<n>` investor row took its seat) and
 *   a holder's `proRataGroup` naming its old id did not follow it into the group in a later round;
 * - a fresh id could equal a string the cap table compares with row ids that is not a row id: another holder's or
 *   buyer's name (a secondary sale naming that holder by name then sold the renamed row), another holder's
 *   `proRataGroup` (two groups merged, or merged with a converted SAFE), or an unmatched `participating`, `seller`
 *   or `noteProtections[].id` string (the reference then bound to the renamed row).
 */
describe('round 43: secondary buyers and fresh id collisions', () => {
  it('a later round payToPlay.participating naming a renamed secondary buyer makes that buyer participate, as with an ordinary id', () => {
    // Alice (preferred, $2 a share) sells 200k to Carol; Series A (down) lists the sale's id as participating.
    const table = (sid: string) => ({
      holders: [
        { id: 'f1', name: 'Alice', kind: 'investor' as const, shares: 1_000_000, preferred: { invested: 2_000_000, multiple: 1 } },
        { id: 'b1', name: 'Bob', kind: 'founder' as const, shares: 1_000_000 },
      ],
      round,
      secondaries: [{ id: sid, seller: 'f1', shares: 200_000, pricePerShare: 1, buyer: { name: 'Carol', kind: 'investor' as const } }],
      laterRounds: [{ name: 'Series A', preMoney: 4_000_000, investment: 2_000_000, payToPlay: { participating: [sid], convertTo: 'common' as const } }],
    });
    const plain = computeRoundPath(table('sec1'));
    expect(p2pByName(plain)[1]).toContainEqual(['Carol', 'participated', null]);
    for (const sid of ['pro-rata:x', 'round-3']) {
      const path = computeRoundPath(table(sid));
      expect(p2pByName(path)[1], sid).toEqual(p2pByName(plain)[1]);
      expect(proRataByName(path)[1], sid).toEqual(proRataByName(plain)[1]);
      expect(stagesByName(path), sid).toEqual(stagesByName(plain));
      expect(path.final.rows.find((r) => r.name === 'Carol')?.id).toBe(`secondary:${sid}`);
      expect(path.results[1]!.warnings.filter((w) => w.includes('payToPlay.participating names')), sid).toEqual([]);
      expectUniqueStageIds(path);
    }
    // round-1: the renamed buyer participates and the old id still names the path's own Round 1 investor row, as a
    // renamed holder's old id does.
    const path1 = computeRoundPath(table('round-1'));
    const actions = Object.fromEntries(path1.results[1]!.payToPlay.map((o) => [o.name, o.action]));
    expect(actions['Carol']).toBe('participated');
    expect(actions['New investors (Seed)']).toBe('participated');
    expectUniqueStageIds(path1);
  });

  it('a holder\'s proRataGroup naming a renamed secondary buyer joins that buyer in a later round, as with an ordinary id', () => {
    // Alice (100% pro-rata, group = the sale's id) and Carol, the buyer, are one claim in Series A; Bob is separate.
    const table = (bid: string, group: string) => ({
      holders: [
        { id: 'a1', name: 'Alice', kind: 'founder' as const, shares: 1_000_000, proRataPct: 100, proRataGroup: group },
        { id: 'b1', name: 'Bob', kind: 'founder' as const, shares: 1_000_000, proRataPct: 50 },
      ],
      round,
      secondaries: [{ id: bid, seller: 'b1', shares: 200_000, pricePerShare: 1, buyer: { name: 'Carol', kind: 'investor' as const } }],
      laterRounds,
    });
    const plain = computeRoundPath(table('sec1', 'sec1'));
    expect(proRataByName(plain)[1]!.map((t) => t[0])).toEqual(['Bob', 'Carol']);
    const path = computeRoundPath(table('round-1', 'round-1'));
    expect(proRataByName(path)).toEqual(proRataByName(plain));
    expect(stagesByName(path)).toEqual(stagesByName(plain));
    expect(proRataByName(path)[1]!.map((t) => t[0])).toEqual(['Bob', 'Carol']);
    expectUniqueStageIds(path);
  });

  it('a fresh id avoids another holder\'s proRataGroup: a renamed holder or SAFE does not merge two groups', () => {
    // Bob's group is literally `safe:round-1`, the id a renamed SAFE (`round-1`) would take. With ordinary ids the
    // SAFE's converted row shares a group with Alice only; in the hostile table it must not also absorb Bob.
    const safeTable = (sid: string, grpA: string, grpB: string) => ({
      holders: [
        { id: 'a1', name: 'Alice', kind: 'founder' as const, shares: 1_000_000, proRataPct: 100, proRataGroup: grpA },
        { id: 'b1', name: 'Bob', kind: 'founder' as const, shares: 1_000_000, proRataPct: 50, proRataGroup: grpB },
      ],
      safes: [{ id: sid, investor: 'Kestrel', amount: 500_000, kind: 'post-money' as const, cap: 8_000_000, proRataPct: 100 }],
      round,
      laterRounds,
    });
    const plainSafe = computeRoundPath(safeTable('s1', 's1', 'safe:s1'));
    const hostileSafe = computeRoundPath(safeTable('round-1', 'round-1', 'safe:round-1'));
    expect(proRataByName(hostileSafe)).toEqual(proRataByName(plainSafe));
    expect(stagesByName(hostileSafe)).toEqual(stagesByName(plainSafe));
    expect(hostileSafe.final.rows.find((r) => r.name === 'Kestrel')?.id).toBe('safe:round-1#2');
    expectUniqueStageIds(hostileSafe);

    // Bob's group is `holder:round-1`, the id the renamed holder Alice (`round-1`) would take: Bob must stay out of
    // Alice's group in Series A.
    const holderTable = (hid: string, group: string) => ({
      holders: [
        { id: hid, name: 'Alice', kind: 'founder' as const, shares: 1_000_000, proRataPct: 100 },
        { id: 'b1', name: 'Bob', kind: 'founder' as const, shares: 1_000_000, proRataPct: 50, proRataGroup: group },
      ],
      round,
      laterRounds,
    });
    const plainHolder = computeRoundPath(holderTable('f1', 'holder:f1'));
    const hostileHolder = computeRoundPath(holderTable('round-1', 'holder:round-1'));
    expect(proRataByName(hostileHolder)).toEqual(proRataByName(plainHolder));
    expect(stagesByName(hostileHolder)).toEqual(stagesByName(plainHolder));
    expect(hostileHolder.final.rows.find((r) => r.name === 'Alice')?.id).toBe('holder:round-1#2');
    expect(hostileHolder.final.rows.find((r) => r.name === 'Bob')?.pctAfter).not.toBeUndefined();
    expectUniqueStageIds(hostileHolder);
  });

  it('a fresh id avoids a holder\'s or buyer\'s name: a sale naming that holder by name still sells that holder', () => {
    // Bob is named `holder:round-1`; Alice is the renamed holder (`round-1`). The seller `holder:round-1` is Bob.
    const holderName = (hid: string) => ({
      holders: [
        { id: hid, name: 'Alice', kind: 'founder' as const, shares: 1_000_000 },
        { id: 'b1', name: 'holder:round-1', kind: 'founder' as const, shares: 1_000_000 },
      ],
      round,
      secondaries: [{ seller: 'holder:round-1', shares: 100_000, pricePerShare: 1, buyer: { name: 'Early bird' } }],
    });
    expect(computeCapTable(holderName('round-1')).secondarySales[0]!.sellerName).toBe('holder:round-1');
    const path = computeRoundPath(holderName('round-1'));
    expect(salesByName(path)[0]).toEqual([['holder:round-1', 'Early bird', 100_000, 100_000]]);
    expect(path.final.rows.find((r) => r.name === 'Alice')?.id).toBe('holder:round-1#2');
    expect(path.final.rows.find((r) => r.name === 'Alice')?.sharesAfter).toBe(1_000_000);
    expect(path.final.rows.find((r) => r.name === 'holder:round-1')?.sharesAfter).toBe(900_000);
    expectUniqueStageIds(path);

    // Bob is named `secondary:round-1`; the first sale's buyer id `round-1` must not become that name.
    const buyerName = (sid: string) => ({
      holders: [
        { id: 'f1', name: 'Alice', kind: 'founder' as const, shares: 1_000_000 },
        { id: 'b1', name: 'secondary:round-1', kind: 'founder' as const, shares: 1_000_000 },
      ],
      round,
      secondaries: [
        { id: sid, seller: 'f1', shares: 200_000, pricePerShare: 1, buyer: { name: 'Carol' } },
        { seller: 'secondary:round-1', shares: 100_000, pricePerShare: 1, buyer: { name: 'Dave' } },
      ],
    });
    const plainBuyer = computeRoundPath(buyerName('sec1'));
    const hostileBuyer = computeRoundPath(buyerName('round-1'));
    expect(salesByName(plainBuyer)[0]).toContainEqual(['secondary:round-1', 'Dave', 100_000, 100_000]);
    expect(salesByName(hostileBuyer)).toEqual(salesByName(plainBuyer));
    expect(stagesByName(hostileBuyer)).toEqual(stagesByName(plainBuyer));
    expect(hostileBuyer.final.rows.find((r) => r.name === 'Carol')?.id).toBe('secondary:round-1#2');
    expectUniqueStageIds(hostileBuyer);
  });

  it('a proRataGroup that is a path row id but names no row does not merge with the path\'s own later investor row', () => {
    // Alice's group is literally `round-1`. No holder has that id, so computeCapTable treats it as a label; in
    // Series A the path's Seed investor row has id `round-1`, and Alice's group must not join it (QA round 43).
    const table = (group: string) => ({
      holders: [
        { id: 'a1', name: 'Alice', kind: 'founder' as const, shares: 1_000_000, proRataPct: 100, proRataGroup: group },
        { id: 'b1', name: 'Bob', kind: 'founder' as const, shares: 1_000_000, proRataPct: 50 },
      ],
      round,
      laterRounds,
    });
    const plain = computeRoundPath(table('g1'));
    expect(proRataByName(plain)[1]!.map((t) => t[0])).toEqual(['Alice', 'Bob']);
    const path = computeRoundPath(table('round-1'));
    expect(proRataByName(path)).toEqual(proRataByName(plain));
    expect(stagesByName(path)).toEqual(stagesByName(plain));
    expect(proRataByName(path)[1]!.map((t) => t[0])).toEqual(['Alice', 'Bob']);
    expect(path.final.rows.find((r) => r.name === 'New investors (Seed)')?.pctAfter).toBe(plain.final.rows.find((r) => r.name === 'New investors (Seed)')?.pctAfter);
    expectUniqueStageIds(path);
  });

  it('a fresh id avoids participating, seller and noteProtections strings that named nobody in the direct table', () => {
    // participating: `holder:round-1` names no holder in computeCapTable (the holder is only `holder:round-1` after
    // renaming), so Alice converts and a warning says the id matched nobody.
    const p2p = (hid: string, part: string) => ({
      holders: [
        { id: hid, name: 'Alice', kind: 'investor' as const, shares: 1_000_000, preferred: { invested: 2_000_000, multiple: 1 } },
        { id: 'b1', name: 'Bob', kind: 'founder' as const, shares: 1_000_000 },
      ],
      round: { name: 'Seed', preMoney: 2_000_000, investment: 2_000_000, payToPlay: { participating: [part], convertTo: 'common' as const } },
    });
    expect(computeCapTable(p2p('round-1', 'holder:round-1')).payToPlay.map((o) => [o.name, o.action])).toEqual([['Alice', 'converted']]);
    const path = computeRoundPath(p2p('round-1', 'holder:round-1'));
    expect(path.results[0]!.payToPlay.map((o) => [o.name, o.action])).toEqual([['Alice', 'converted']]);
    expect(path.results[0]!.warnings.some((w) => w.includes('participating names "holder:round-1"'))).toBe(true);

    // seller: `holder:round-1` names no holder, as in computeCapTable.
    const sale = (hid: string, seller: string) => ({
      holders: [{ id: hid, name: 'Alice', kind: 'founder' as const, shares: 1_000_000 }],
      round,
      secondaries: [{ seller, shares: 100_000, pricePerShare: 1 }],
    });
    expect(() => computeCapTable(sale('round-1', 'holder:round-1'))).toThrow('no holder with id or name "holder:round-1"');
    expect(() => computeRoundPath(sale('round-1', 'holder:round-1'))).toThrow('no holder with id or name "holder:round-1"');

    // noteProtections: `holder:round-1` names no holder, as in computeCapTable.
    const prot = (hid: string, pid: string) => ({
      holders: [{ id: hid, name: 'Alice', kind: 'founder' as const, shares: 1_000_000 }],
      round,
      noteProtections: [{ id: pid, amount: 100_000, conversionPrice: 1, antiDilution: 'broad-based' as const }],
    });
    expect(() => computeCapTable(prot('round-1', 'holder:round-1'))).toThrow('noteProtections: no holder with id "holder:round-1"');
    expect(() => computeRoundPath(prot('round-1', 'holder:round-1'))).toThrow('noteProtections: no holder with id "holder:round-1"');
  });
});

/**
 * QA round 44 (2026-12-27): the next layer of the round-43 renaming, found by a seeded differential sweep against
 * the same tables with ordinary ids:
 * - the no-pay-to-play comparison run stripped `payToPlay` before reserving the ids, so a fresh id avoided a
 *   `payToPlay.participating` string in the main run but not in the comparison run: the same row had two ids, the
 *   comparison's lookups by id missed it (`preferenceAfterWithout` fell to 0) and `finalWithoutPayToPlay`'s ids
 *   disagreed with `final`'s;
 * - with pay-to-play a pro-rata purchase is carried as `pro-rata:<group>:<round>`, which a group whose id is
 *   `<group>:<round>` takes as its own new `pro-rata:<group>` row in the run without pay-to-play: an outcome row
 *   was then looked up by id alone in the comparison result and matched another row with that id;
 * - reservePathRowIds did not simulate the `pro-rata:<group>` and `option:exercise:<grant>` row ids the cap table
 *   creates before a secondary buyer's id, so a buyer whose raw id was a generated pro-rata id (`pro-rata:gA`) got
 *   a different old id than computeCapTable gives it; a resale naming that raw id resolved in the path (which
 *   renamed the buyer to the id the cap table would have bumped it to) where computeCapTable rejects it.
 */
describe('round 44: comparison-run ids, outcome row matching and generated pro-rata ids', () => {
  // Alice (preferred, $2 a share) is in a down round at $1 a share: without pay-to-play she keeps her $2M
  // preference (and would convert in a down later round); with it, she converts to common.
  const downRound = (hid: string, participating: string[]) => ({
    holders: [
      { id: hid, name: 'Alice', kind: 'investor' as const, shares: 1_000_000, preferred: { invested: 2_000_000, multiple: 1 } },
      { id: 'b1', name: 'Bob', kind: 'founder' as const, shares: 1_000_000 },
    ],
    round: { name: 'Down', preMoney: 2_000_000, investment: 2_000_000, payToPlay: { participating, convertTo: 'common' as const } },
    laterRounds: [{ name: 'Series A', preMoney: 4_000_000, investment: 2_000_000 }],
  });

  it('the no-pay-to-play comparison keeps the main run\'s ids when a fresh id avoids a participating string', () => {
    // participating `holder:round-1` names nobody in computeCapTable, so Alice converts in both. In the main run
    // her renamed id is `holder:round-1#2` (avoiding the participating string); the comparison run must use it too.
    const plain = computeRoundPath(downRound('f1', ['nobody']));
    const path = computeRoundPath(downRound('round-1', ['holder:round-1']));
    expect(path.results[0]!.warnings.some((w) => w.includes('payToPlay.participating names "holder:round-1"'))).toBe(true);
    expect(path.payToPlay).toEqual(plain.payToPlay.map((pr) => ({ ...pr, holders: pr.holders.map((h) => ({ ...h, id: 'holder:round-1#2' })) })));
    expect(path.payToPlay[0]!.holders[0]).toMatchObject({ name: 'Alice', action: 'converted', pctAfterWithout: 25, preferenceAfterWithout: 2_000_000 });
    // finalWithoutPayToPlay has the same row ids as final (the same rows, without the provision).
    const ids = (r: { rows: Array<{ name: string; id: string }> }) => Object.fromEntries(r.rows.map((x) => [x.name, x.id]));
    expect(ids(path.finalWithoutPayToPlay!)).toEqual(ids(path.final));
    expect(path.final.rows.find((r) => r.name === 'Alice')?.id).toBe('holder:round-1#2');
  });

  it('a comparison lookup by id does not match another row that took the outcome\'s carried pro-rata id', () => {
    // H's id is `s1:2`, the carried id Kestrel's Series A pro-rata purchase takes (`pro-rata:s1:2`) when Kestrel
    // participates in it. In the run without pay-to-play that id belongs to H's own new take, not Kestrel's row.
    const table = (hid: string, sid: string) => ({
      holders: [
        { id: hid, name: 'H', kind: 'founder' as const, shares: 1_000_000, proRataPct: 50 },
        { id: 'f0', name: 'F', kind: 'founder' as const, shares: 1_000_000 },
      ],
      safes: [{ id: sid, investor: 'Kestrel', amount: 1_000_000, kind: 'post-money' as const, cap: 4_000_000 }],
      round: { name: 'Seed', preMoney: 8_000_000, investment: 2_000_000 },
      laterRounds: [
        { name: 'R2', preMoney: 4_000_000, investment: 2_000_000, payToPlay: { participating: [sid], convertTo: 'common' as const } },
        { name: 'R3', preMoney: 2_000_000, investment: 1_000_000, payToPlay: { convertTo: 'common' as const } },
      ],
    });
    const plain = computeRoundPath(table('h1', 's1'));
    const path = computeRoundPath(table('s1:2', 's1'));
    const kestrel = (p: Path, roundName: string) => {
      const pr = p.payToPlay.find((x) => x.roundName === roundName)!;
      return pr.holders.find((h) => h.name === 'Kestrel (pro rata, R2)')!;
    };
    // R3 without pay-to-play: the outcome row does not exist there, so the comparison falls back to its own
    // ownership (about 4.44%), not to H's R3 take (about 4.69%).
    expect(kestrel(plain, 'R3').pctAfterWithout).toBeCloseTo(4.444444, 5);
    expect(kestrel(plain, 'R3').pctAfterWithout).not.toBeCloseTo(4.6875, 3);
    expect(kestrel(path, 'R3').pctAfterWithout).toBeCloseTo(kestrel(plain, 'R3').pctAfterWithout, 10);
    expect(kestrel(path, 'R3').preferenceAfterWithout).toBe(kestrel(plain, 'R3').preferenceAfterWithout);
    expect(path.payToPlay.map((pr) => pr.holders.map((h) => [h.name, h.action, Math.round(h.pctAfterWithout * 1e6), Math.round(h.preferenceAfterWithout)]))).toEqual(
      plain.payToPlay.map((pr) => pr.holders.map((h) => [h.name, h.action, Math.round(h.pctAfterWithout * 1e6), Math.round(h.preferenceAfterWithout)])),
    );
    expectUniqueStageIds(path);
  });

  it('a secondary sale whose raw id is a generated pro-rata row id gets the id the cap table gives it', () => {
    // Bob's group is `gA` and Bob participates in the Seed, so the round makes a pro-rata row `pro-rata:gA`; a sale
    // sent with id `pro-rata:gA` is bumped to `secondary:pro-rata:gA` by computeCapTable. A resale naming the raw id
    // names nobody, in computeCapTable and in the path alike; one naming the bumped id resolves to the buyer.
    const table = (seller: string) => ({
      holders: [
        { id: 'a1', name: 'Alice', kind: 'founder' as const, shares: 1_000_000, proRataPct: 100, proRataGroup: 'pro-rata:gA' },
        { id: 'b1', name: 'Bob', kind: 'investor' as const, shares: 1_000_000, preferred: { invested: 2_000_000, multiple: 1 }, proRataGroup: 'gA' },
      ],
      round: { name: 'Seed', preMoney: 8_000_000, investment: 2_000_000, payToPlay: { participating: ['b1'], convertTo: 'common' as const } },
      secondaries: [
        { id: 'pro-rata:gA', seller: 'b1', shares: 100_000, pricePerShare: 1, buyer: { name: 'Carol' } },
        { seller, shares: 50_000, pricePerShare: 1, buyer: { name: 'Dave' } },
      ],
    });
    const raw = table('pro-rata:gA');
    expect(() => computeCapTable(raw)).toThrow('no holder with id or name "pro-rata:gA"');
    expect(() => computeRoundPath(raw)).toThrow('no holder with id or name "pro-rata:gA"');
    const bumped = table('secondary:pro-rata:gA');
    const direct = computeCapTable(bumped);
    expect(direct.secondarySales[0]!.id).toBe('secondary:pro-rata:gA');
    expect(direct.secondarySales.map((o) => [o.sellerName, o.buyerName])).toEqual([['Bob', 'Carol'], ['Carol', 'Dave']]);
    const path = computeRoundPath(bumped);
    expect(path.results[0]!.secondarySales.map((o) => [o.sellerName, o.buyerName, o.shares])).toEqual(direct.secondarySales.map((o) => [o.sellerName, o.buyerName, o.shares]));
    expect(salesByName(path)[0]).toEqual([['Bob', 'Carol', 100_000, 100_000], ['Carol', 'Dave', 50_000, 50_000]]);
    expect(path.final.rows.find((r) => r.name === 'Carol')?.id).toBe('secondary:pro-rata:gA');
    expectUniqueStageIds(path);
  });

  it('an exercised option row id is simulated before a secondary buyer\'s id, as computeCapTable makes it', () => {
    // Grant `round-1` is exercised and Hx's id is `exercise:round-1`, so the exercised row takes
    // `option:exercise:round-1` and the sale sent as `option:exercise:round-1` is bumped to
    // `secondary:option:exercise:round-1`; a resale naming `option:exercise:round-1` is the exercised row itself.
    const table = {
      holders: [
        { id: 'exercise:round-1', name: 'Hx', kind: 'founder' as const, shares: 1_000_000 },
        { id: 'a1', name: 'Alice', kind: 'founder' as const, shares: 1_000_000 },
      ],
      optionGrants: [{ id: 'round-1', holder: 'Emp', kind: 'employee' as const, shares: 300_000, strikePrice: 0.5, exercised: 100_000 }],
      round: { name: 'Seed', preMoney: 8_000_000, investment: 2_000_000 },
      secondaries: [
        { id: 'option:exercise:round-1', seller: 'a1', shares: 100_000, pricePerShare: 1, buyer: { name: 'Carol' } },
        { seller: 'option:exercise:round-1', shares: 20_000, pricePerShare: 1, buyer: { name: 'Dave' } },
      ],
    };
    const direct = computeCapTable(table);
    expect(direct.rows.find((r) => r.name === 'Emp')?.id).toBe('option:exercise:round-1');
    expect(direct.secondarySales[0]!.id).toBe('secondary:option:exercise:round-1');
    const path = computeRoundPath(table);
    expect(path.results[0]!.secondarySales.map((o) => [o.id, o.sellerName, o.buyerName])).toEqual(direct.secondarySales.map((o) => [o.id, o.sellerName, o.buyerName]));
    expect(path.final.rows.find((r) => r.name === 'Carol')?.id).toBe('secondary:option:exercise:round-1');
    expect(path.final.rows.find((r) => r.name === 'Dave')?.sharesAfter).toBe(20_000);
    expectUniqueStageIds(path);
  });
});

/**
 * QA round 45 (2026-12-27): the round-44 changes re-probed against the same table with ordinary ids:
 * - a renamed secondary sale's old id (a path id like `pro-rata:x` or `round-1`) was remapped in every sale's
 *   `seller`, including the sale itself and later sales whose buyer did not exist yet at that lookup: a seller
 *   that named a holder by that name then pointed at the sale's fresh id and the path threw where computeCapTable
 *   sold the holder;
 * - the reserve simulation computed a grant's id on the input as sent, but renaming a path-id holder (or SAFE,
 *   note, sale) freed that id before the grant was minted in the reserved run: the grant kept the bare id and its
 *   exercised row got `exercise:<bare id>` instead of the `exercise:grant:<id>` computeCapTable gives, so a sale
 *   naming the exercised row (or a pro-rata group naming it) missed;
 * - the with/without-pay-to-play comparison matched an outcome row by a unique name after its id differed: a
 *   purchase that exists only with pay-to-play then read another row of the same name, and a carried purchase
 *   among duplicate names (two SAFEs with one investor name) found no unique row and reported preference 0;
 * - a carried pro-rata purchase participating in a later round was compared without the pro-rata purchase it makes
 *   with its carried right in the run without pay-to-play (its claim group is its creation group, not its row id).
 */
describe('round 45: sale seller renames, exercised grant ids, and comparison rows by lineage', () => {
  it('a later sale renamed from a path id does not capture an earlier seller that names a holder by that name', () => {
    // The holder is named `pro-rata:x`; the second sale is sent with id `pro-rata:x` (a path id, renamed to
    // `secondary:pro-rata:x`). At the first sale's seller lookup the second buyer is not a row yet: `pro-rata:x`
    // names the holder, as computeCapTable resolves it. Before the fix the first seller was remapped to the second
    // sale's fresh id and the path threw.
    const table = (hid: string, sid2: string, sid1?: string) => ({
      holders: [
        { id: hid, name: 'pro-rata:x', kind: 'founder' as const, shares: 1_000_000 },
        { id: 'b1', name: 'Bob', kind: 'founder' as const, shares: 1_000_000 },
      ],
      round: { name: 'Seed', preMoney: 8_000_000, investment: 2_000_000 },
      secondaries: [
        { ...(sid1 ? { id: sid1 } : {}), seller: 'pro-rata:x', shares: 100_000, pricePerShare: 1, buyer: { name: 'Carol' } },
        { id: sid2, seller: 'b1', shares: 50_000, pricePerShare: 1, buyer: { name: 'Dave' } },
      ],
    });
    // Later sale with the colliding id.
    expect(computeCapTable(table('f1', 'pro-rata:x')).secondarySales.map((o) => [o.sellerName, o.buyerName])).toEqual([['pro-rata:x', 'Carol'], ['Bob', 'Dave']]);
    const later = computeRoundPath(table('f1', 'pro-rata:x'));
    expect(salesByName(later)).toEqual(salesByName(computeRoundPath(table('f1', 'sec2'))));
    expect(salesByName(later)[0]).toEqual([['Bob', 'Dave', 50_000, 50_000], ['pro-rata:x', 'Carol', 100_000, 100_000]]);
    expectUniqueStageIds(later);
    // The first sale's own id is the colliding name.
    const own = computeRoundPath(table('f1', 'sec2', 'pro-rata:x'));
    expect(salesByName(own)).toEqual(salesByName(computeRoundPath(table('f1', 'sec2', 'sec1'))));
    expect(own.final.rows.find((r) => r.name === 'Carol')?.id).toBe('secondary:pro-rata:x');
    expectUniqueStageIds(own);
    // A resale naming the renamed second buyer still resolves to it.
    const resale = (sid2: string, seller: string) => ({
      holders: [{ id: 'f1', name: 'Alice', kind: 'founder' as const, shares: 1_000_000 }],
      round: { name: 'Seed', preMoney: 8_000_000, investment: 2_000_000 },
      secondaries: [
        { id: sid2, seller: 'f1', shares: 200_000, pricePerShare: 1, buyer: { name: 'Carol' } },
        { seller, shares: 50_000, pricePerShare: 1, buyer: { name: 'Dave' } },
      ],
    });
    expect(salesByName(computeRoundPath(resale('pro-rata:x', 'pro-rata:x')))).toEqual(salesByName(computeRoundPath(resale('sec1', 'sec1'))));
  });

  it('a renamed holder does not free its path id for a grant: the exercised row keeps the id computeCapTable gives it', () => {
    // Holder `round-1` is renamed `holder:round-1`; the grant sent as `round-1` is `grant:round-1` in
    // computeCapTable (the holder holds round-1 as sent), so its exercised row is `exercise:grant:round-1`. The
    // reserved run must not keep the grant as `round-1` and the exercised row as `exercise:round-1`.
    const table = (hid: string, gid: string, sellerRaw: string) => ({
      holders: [
        { id: hid, name: 'Alice', kind: 'founder' as const, shares: 1_000_000 },
        { id: 'b1', name: 'Bob', kind: 'founder' as const, shares: 1_000_000 },
      ],
      optionGrants: [{ id: gid, holder: 'Emp', kind: 'employee' as const, shares: 300_000, strikePrice: 0.5, exercised: 100_000 }],
      round: { name: 'Seed', preMoney: 8_000_000, investment: 2_000_000 },
      secondaries: [{ seller: sellerRaw, shares: 10_000, pricePerShare: 1, buyer: { name: 'Dave' } }],
    });
    const direct = computeCapTable(table('round-1', 'round-1', 'exercise:grant:round-1'));
    expect(direct.rows.find((r) => r.name === 'Emp')?.id).toBe('exercise:grant:round-1');
    expect(direct.secondarySales[0]).toMatchObject({ sellerName: 'Emp', buyerName: 'Dave' });
    const path = computeRoundPath(table('round-1', 'round-1', 'exercise:grant:round-1'));
    expect(path.results[0]!.optionGrants[0]).toMatchObject({ id: 'grant:round-1', holderId: 'exercise:grant:round-1' });
    expect(salesByName(path)[0]).toEqual([['Emp', 'Dave', 10_000, 10_000]]);
    expect(path.final.rows.find((r) => r.name === 'Emp')?.id).toBe('exercise:grant:round-1');
    expectUniqueStageIds(path);
    // A sale sent with the exercised row's id is bumped to `secondary:exercise:grant:round-1`, as computeCapTable
    // bumps it, and a resale naming the bumped id resolves to the buyer.
    const bumped = (hid: string, gid: string, bid: string, seller: string) => ({
      holders: table(hid, gid, 'b1').holders,
      optionGrants: table(hid, gid, 'b1').optionGrants,
      round: table(hid, gid, 'b1').round,
      secondaries: [
        { id: bid, seller: 'b1', shares: 50_000, pricePerShare: 1, buyer: { name: 'Carol' } },
        { seller, shares: 10_000, pricePerShare: 1, buyer: { name: 'Dave' } },
      ],
    });
    const plain = computeRoundPath(bumped('h1', 'g1', 'exercise:g1', 'secondary:exercise:g1'));
    const p2 = computeRoundPath(bumped('round-1', 'round-1', 'exercise:grant:round-1', 'secondary:exercise:grant:round-1'));
    expect(salesByName(plain)[0]).toEqual([['Bob', 'Carol', 50_000, 50_000], ['Carol', 'Dave', 10_000, 10_000]]);
    expect(salesByName(p2)).toEqual(salesByName(plain));
    expect(p2.final.rows.find((r) => r.name === 'Carol')?.id).toBe('secondary:exercise:grant:round-1');
    expectUniqueStageIds(p2);
  });

  it('a pro-rata group naming the exercised option row joins it in a later round, as with ordinary ids', () => {
    // Bob's group is the exercised row's id; in R2 Bob and Emp's exercised shares form one claim, so the pro-rata
    // shares (and the R2 investor's) follow the merged group as in the ordinary-id table.
    const table = (hid: string, group: string, gid: string) => ({
      holders: [
        { id: hid, name: 'Alice', kind: 'founder' as const, shares: 1_000_000, proRataPct: 50 },
        { id: 'b1', name: 'Bob', kind: 'founder' as const, shares: 1_000_000, proRataPct: 50, proRataGroup: group },
      ],
      optionGrants: [{ id: gid, holder: 'Emp', kind: 'employee' as const, shares: 300_000, strikePrice: 0.5, exercised: 100_000 }],
      round: { name: 'Seed', preMoney: 8_000_000, investment: 2_000_000 },
      laterRounds: [{ name: 'R2', preMoney: 4_000_000, investment: 1_000_000 }],
    });
    const plain = computeRoundPath(table('h1', 'exercise:g1', 'g1'));
    const path = computeRoundPath(table('round-1', 'exercise:grant:round-1', 'round-1'));
    expect(proRataByName(path)).toEqual(proRataByName(plain));
    expect(stagesByName(path)).toEqual(stagesByName(plain));
    // In R2 Emp's exercised row is in Bob's claim (named after Emp, whose id is the group): Emp buys pro rata and
    // the R2 lead buys less than in the table without the merge.
    expect(proRataByName(plain)[1]!.map((t) => t[0])).toEqual(['Alice', 'Emp']);
    expect(proRataByName(path)[1]!.map((t) => t[0])).toEqual(['Alice', 'Emp']);
    expect(Number(proRataByName(path)[1]![1]![1])).toBeGreaterThan(Number(proRataByName(path)[0]![1]![1]));
    expect(path.final.rows.find((r) => r.name === 'Emp')?.id).toBe('exercise:grant:round-1');
    expectUniqueStageIds(path);
  });

  it('a purchase that exists only with pay-to-play reads no other row of the same name in the comparison', () => {
    // Two investors named Alice; only h1 is listed as participating in the Seed (proRataPct 0). In R2 the carried
    // Seed purchase of h1 exists only with pay-to-play; its row has the same name as h2's purchase, which exists in
    // both. The comparison must not read h2's purchase ($600,000 / 10%) for h1's; the row does not exist there.
    const table = (a1: string) => ({
      holders: [
        { id: a1, name: 'Alice', kind: 'investor' as const, shares: 1_000_000, preferred: { invested: 2_000_000, multiple: 1 }, proRataPct: 0 },
        { id: 'h2', name: 'Alice', kind: 'investor' as const, shares: 3_000_000, preferred: { invested: 6_000_000, multiple: 1 }, proRataPct: 100 },
        { id: 'b1', name: 'Bob', kind: 'founder' as const, shares: 1_000_000 },
      ],
      round: { name: 'Seed', preMoney: 3_000_000, investment: 1_000_000, payToPlay: { participating: [a1], convertTo: 'common' as const } },
      laterRounds: [{ name: 'R2', preMoney: 2_000_000, investment: 1_000_000, payToPlay: { convertTo: 'common' as const } }],
    });
    for (const a1 of ['h1', 'round-1']) {
      const p = computeRoundPath(table(a1) as never);
      const r2 = p.payToPlay.find((x) => x.roundName === 'R2')!;
      const takes = r2.holders.filter((h) => h.name === 'Alice (pro rata, Seed)');
      expect(takes, a1).toHaveLength(2);
      const h1Take = takes.find((h) => h.preferenceBefore === 200_000)!;
      const h2Take = takes.find((h) => h.preferenceBefore === 600_000)!;
      expect(h1Take.pctAfterWithout, a1).toBeCloseTo(h1Take.pctAfter, 10);
      expect(h1Take.preferenceAfterWithout, a1).toBe(0);
      expect(h2Take.pctAfterWithout, a1).toBeCloseTo(10, 10);
      expect(h2Take.preferenceAfterWithout, a1).toBe(600_000);
      expectUniqueStageIds(p);
    }
  });

  it('a carried purchase whose generated id was bumped still finds its own row among duplicate names in the comparison', () => {
    // Two SAFEs both named Kestrel. H (proRataPct 0, group s1) participates in the Seed, so s1's Seed purchase is
    // `pro-rata:pro-rata:s1` with pay-to-play and `pro-rata:s1` without: in R2 the carried row ids differ and both
    // carried purchases share the name "Kestrel (pro rata, Seed)". Each outcome must read its own row's preference.
    const table = (hid: string) => ({
      holders: [
        { id: hid, name: 'H', kind: 'investor' as const, shares: 1_000_000, preferred: { invested: 2_000_000, multiple: 1 }, proRataPct: 0, proRataGroup: 's1' },
        { id: 'b1', name: 'B', kind: 'founder' as const, shares: 1_000_000 },
      ],
      safes: [
        { id: 's1', investor: 'Kestrel', amount: 1_000_000, kind: 'post-money' as const, cap: 4_000_000, proRataPct: 100 },
        { id: 's2', investor: 'Kestrel', amount: 600_000, kind: 'post-money' as const, cap: 4_000_000, proRataPct: 100 },
      ],
      round: { name: 'Seed', preMoney: 3_000_000, investment: 1_000_000, payToPlay: { participating: [hid], convertTo: 'common' as const } },
      laterRounds: [{ name: 'R2', preMoney: 2_000_000, investment: 1_000_000, payToPlay: { convertTo: 'common' as const } }],
    });
    const plain = computeRoundPath(table('h1') as never);
    const path = computeRoundPath(table('round-1') as never);
    const rows = (p: Path) => {
      const r2 = p.payToPlay.find((x) => x.roundName === 'R2')!;
      return r2.holders.filter((h) => h.name === 'Kestrel (pro rata, Seed)').map((h) => [Math.round(h.pctAfterWithout * 1e4) / 1e4, Math.round(h.preferenceAfterWithout * 100) / 100]);
    };
    expect(rows(plain)).toEqual([[5.5556, 333_333.33], [3.3333, 200_000]]);
    expect(rows(path)).toEqual(rows(plain));
    // H's own Seed purchase (the holder claim in group s1) has no row in the comparison run: the SAFE's purchase
    // shares the group name but is another claim, so it is not read either.
    const hTake = (p: Path) => p.payToPlay.find((x) => x.roundName === 'R2')!.holders.find((h) => h.name === 'H (pro rata, Seed)')!;
    expect(hTake(plain).preferenceAfterWithout).toBe(0);
    expect(hTake(path).preferenceAfterWithout).toBe(0);
    expect(hTake(path).pctAfterWithout).toBeCloseTo(hTake(plain).pctAfterWithout, 10);
    expectUniqueStageIds(path);
  });

  it('a carried pro-rata purchase that participates in a later round is compared with its own pro-rata right', () => {
    // A (1M shares, 100% or 50% pro-rata) takes in the Seed. In R2 a carried purchase row is listed as participating,
    // so it buys its group's full pro-rata share (100%): A's 500k carried purchase plus 1M shares (30% of 5M), and
    // $1.5M of preference. Without pay-to-play it still has its carried pro-rata right, so it buys the same group's
    // take at its carried 100% (50% for the second table) — the comparison includes it, as for a holder participant.
    const table = (hid: string, participant: string, pct: number) => ({
      holders: [
        { id: hid, name: 'A', kind: 'founder' as const, shares: 1_000_000, proRataPct: pct },
        { id: 'b1', name: 'B', kind: 'founder' as const, shares: 1_000_000 },
      ],
      round: { name: 'Seed', preMoney: 4_000_000, investment: 2_000_000 },
      laterRounds: [{ name: 'R2', preMoney: 1_500_000, investment: 1_000_000, payToPlay: { participating: [participant], convertTo: 'common' as const } }],
    });
    for (const [hid, participant] of [['a1', 'pro-rata:a1:1'], ['round-1', 'pro-rata:holder:round-1:1']] as const) {
      const full = computeRoundPath(table(hid, participant, 100)).payToPlay[0]!.holders[0]!;
      expect(full.name, hid).toBe('A (pro rata, Seed)');
      expect(full.action, hid).toBe('participated');
      // 100% in both runs: A's Seed purchase is 500k shares ($1M); with the R2 take of 1M shares (30% of 5M):
      // 500k + 1M = 1.5M of 5M = 30%; $1M + $500k preference.
      expect(full.pctAfter, hid).toBeCloseTo(30, 10);
      expect(full.pctAfterWithout, hid).toBeCloseTo(30, 10);
      expect(full.preferenceAfter, hid).toBeCloseTo(1_500_000, 6);
      expect(full.preferenceAfterWithout, hid).toBeCloseTo(1_500_000, 6);
      // 50% carried right: A's Seed purchase is 250k shares; with the R2 take at 100% ($416,666.67, 833,333.33
      // shares): (250k + 833,333.33) / 5M = 21.6667%, $500k + $416,666.67. Without: the take at 50%
      // ($208,333.33, 416,666.67 shares): (250k + 416,666.67) / 5M = 13.3333%, $500k + $208,333.33.
      const half = computeRoundPath(table(hid, participant, 50)).payToPlay[0]!.holders[0]!;
      expect(half.pctAfter, hid).toBeCloseTo(21.6666667, 6);
      expect(half.pctAfterWithout, hid).toBeCloseTo(13.3333333, 6);
      expect(half.preferenceAfter, hid).toBeCloseTo(916_666.67, 1);
      expect(half.preferenceAfterWithout, hid).toBeCloseTo(708_333.33, 1);
    }
  });
});

/**
 * QA round 46 (2026-12-27): the round-45 comparison and reference fixes re-probed:
 * - the participant's comparison took its claim group from the outcome's id, not the holder's `proRataGroup`: a
 *   participant whose group is a label other than its id was compared without its own pro-rata purchase (20% /
 *   $2,000,000 instead of 28.33% / $2,208,333.33), and another claim whose group happened to equal the outcome's
 *   id (another holder's group, a SAFE id) was read as its own (26.67% / $2,333,333.33 instead of 13.33% / $2M);
 * - a holder's `proRataGroup` that is a path row id naming no row (`round-1`, `pro-rata:q`) is renamed `group:<id>`,
 *   so its carried purchase row id in a later round changes; a later round's `payToPlay.participating` naming the
 *   carried row by the id it would have (`pro-rata:round-1:1`) missed it and the purchase converted instead of
 *   participating;
 * - a carried purchase's comparison row accepted any row of the same id and name first: when the holder's claim
 *   made no purchase in the run without pay-to-play, a SAFE claim that then took the group carried the same row id
 *   under the same investor name, and the outcome read the SAFE's purchase (5% / $500,000 instead of no row).
 */
describe('round 46: comparison claim groups, orphan carried refs and carried row identity', () => {
  // A (investor, 1M shares, $2M invested = $2 a share, 50% pro-rata) and B (founder, 1M). Seed $4M pre / $2M at
  // $2 a share: A's group buys its 50% ($500k = 250k shares). R2 $1.5M pre / $1M at $0.50: A participates, taking
  // 100% of its group (A 1M + its Seed purchase 250k = 1.25M of 3M) → $416,666.67 = 833,333.33 shares of 5M:
  // 36.67%, $2,416,666.67. Without pay-to-play A still has its 50% right → $208,333.33 = 416,666.67 shares:
  // (1M + 416,666.67) / 5M = 28.33%, $2M + $208,333.33 = $2,208,333.33.
  it('a participant whose proRataGroup is a label, not its id, is compared with its own group\'s purchase', () => {
    const table = (group?: string) => ({
      holders: [
        { id: 'h1', name: 'A', kind: 'investor' as const, shares: 1_000_000, preferred: { invested: 2_000_000, multiple: 1 }, proRataPct: 50, ...(group ? { proRataGroup: group } : {}) },
        { id: 'b1', name: 'B', kind: 'founder' as const, shares: 1_000_000 },
      ],
      round: { name: 'Seed', preMoney: 4_000_000, investment: 2_000_000 },
      laterRounds: [{ name: 'R2', preMoney: 1_500_000, investment: 1_000_000, payToPlay: { participating: ['h1'], convertTo: 'common' as const } }],
    });
    const plain = computeRoundPath(table());
    const path = computeRoundPath(table('g'));
    for (const [label, p] of [['plain', plain], ['group g', path]] as const) {
      const a = p.payToPlay[0]!.holders.find((h) => h.name === 'A')!;
      expect(a.action, label).toBe('participated');
      expect(a.pctAfter, label).toBeCloseTo(36.6666667, 6);
      expect(a.pctAfterWithout, label).toBeCloseTo(28.3333333, 6);
      expect(a.preferenceAfter, label).toBeCloseTo(2_416_666.67, 1);
      expect(a.preferenceAfterWithout, label).toBeCloseTo(2_208_333.33, 1);
    }
    expect(path.payToPlay.map((pr) => pr.holders.map((h) => [h.name, h.action, Math.round(h.pctAfter * 1e6), Math.round(h.pctAfterWithout * 1e6)]))).toEqual(
      plain.payToPlay.map((pr) => pr.holders.map((h) => [h.name, h.action, Math.round(h.pctAfter * 1e6), Math.round(h.pctAfterWithout * 1e6)])),
    );
  });

  it('another holder whose group is the participant\'s id does not lend its purchase to the comparison', () => {
    // A (group g, 50%) participates in R2; B (100% pro-rata) is alone in its own group. Whether B's group is the
    // label `other` or A's id `h1` changes no claim: A's comparison is its own group g (takes 50%), B's is its own
    // group (100%). Before round 46, B's group `h1` was read for A's outcome (26.67% / $2,333,333.33).
    const table = (g2: string) => ({
      holders: [
        { id: 'h1', name: 'A', kind: 'investor' as const, shares: 1_000_000, preferred: { invested: 2_000_000, multiple: 1 }, proRataPct: 50, proRataGroup: 'g' },
        { id: 'h2', name: 'B', kind: 'founder' as const, shares: 1_000_000, proRataPct: 100, proRataGroup: g2 },
        { id: 'c1', name: 'C', kind: 'founder' as const, shares: 1_000_000 },
      ],
      round: { name: 'Seed', preMoney: 4_000_000, investment: 2_000_000 },
      laterRounds: [{ name: 'R2', preMoney: 1_500_000, investment: 1_000_000, payToPlay: { participating: ['h1'], convertTo: 'common' as const } }],
    });
    const other = computeRoundPath(table('other'));
    const byId = computeRoundPath(table('h1'));
    const p2p = (p: Path) => p.payToPlay.map((pr) => pr.holders.map((h) => [h.name, h.action, Math.round(h.pctAfter * 1e6), Math.round(h.pctAfterWithout * 1e6), Math.round(h.preferenceAfterWithout * 100) / 100]));
    expect(p2p(byId)).toEqual(p2p(other));
    const a = byId.payToPlay[0]!.holders.find((h) => h.name === 'A')!;
    expect(a.pctAfter).toBeCloseTo(24.4444444, 6);
    expect(a.pctAfterWithout).toBeCloseTo(18.8888889, 6);
    expect(a.preferenceAfterWithout).toBeCloseTo(2_138_888.89, 1);
    expectUniqueStageIds(byId);
  });

  it('a later round\'s participating naming a carried purchase by the group\'s old id follows the renamed group', () => {
    // A (50% pro-rata, group `round-1` — a path id that names no row, so the group becomes `group:round-1`) takes
    // in the Seed: 250k shares ($500k); R2 $1.5M pre / $1M at $0.50, the carried purchase listed as participating
    // by the id it would have had (`pro-rata:round-1:1`). It buys its group's 100% of 1.25M of 3M: $416,666.67 =
    // 833,333.33 shares → 21.67% of 5M, $916,666.67; without pay-to-play its carried 50% right: 13.33% and
    // $708,333.33 — the same numbers as a group with an ordinary label. The same follows when the group's old id
    // is a renamed holder's own id (holder `round-1` -> `holder:round-1`, its default group) or a renamed SAFE's
    // id (SAFE `round-1` -> `safe:round-1`: 8.33% / $583,333.33 with pay-to-play against 5% / $500,000 without).
    const holderTable = (group: string, participant: string) => ({
      holders: [
        { id: 'a1', name: 'A', kind: 'founder' as const, shares: 1_000_000, proRataPct: 50, proRataGroup: group },
        { id: 'b1', name: 'B', kind: 'founder' as const, shares: 1_000_000 },
      ],
      round: { name: 'Seed', preMoney: 4_000_000, investment: 2_000_000 },
      laterRounds: [{ name: 'R2', preMoney: 1_500_000, investment: 1_000_000, payToPlay: { participating: [participant], convertTo: 'common' as const } }],
    });
    const plain = computeRoundPath(holderTable('gX', 'pro-rata:gX:1'));
    const outcome = (p: Path) => {
      const pr = p.payToPlay[0]!.holders.find((h) => h.name === 'A (pro rata, Seed)')!;
      return [pr.action, Math.round(pr.pctAfter * 1e6), Math.round(pr.pctAfterWithout * 1e6), Math.round(pr.preferenceAfter * 100) / 100, Math.round(pr.preferenceAfterWithout * 100) / 100];
    };
    expect(outcome(plain)).toEqual(['participated', 21_666_667, 13_333_333, 916_666.67, 708_333.33]);
    for (const [group, participant] of [['round-1', 'pro-rata:round-1:1'], ['pro-rata:q', 'pro-rata:pro-rata:q:1']] as const) {
      const path = computeRoundPath(holderTable(group, participant));
      expect(outcome(path), group).toEqual(outcome(plain));
      expect(path.results[1]!.warnings.filter((w) => w.includes('payToPlay.participating names')), group).toEqual([]);
      expectUniqueStageIds(path);
    }
    // Holder `round-1` (default group = its row id, renamed holder:round-1) and a plain holder a1.
    const selfTable = (hid: string, participant: string) => ({
      holders: [
        { id: hid, name: 'A', kind: 'founder' as const, shares: 1_000_000, proRataPct: 50 },
        { id: 'b1', name: 'B', kind: 'founder' as const, shares: 1_000_000 },
      ],
      round: { name: 'Seed', preMoney: 4_000_000, investment: 2_000_000 },
      laterRounds: [{ name: 'R2', preMoney: 1_500_000, investment: 1_000_000, payToPlay: { participating: [participant], convertTo: 'common' as const } }],
    });
    const selfPlain = computeRoundPath(selfTable('a1', 'pro-rata:a1:1'));
    const selfPath = computeRoundPath(selfTable('round-1', 'pro-rata:round-1:1'));
    expect(outcome(selfPath)).toEqual(outcome(selfPlain));
    expect(selfPath.final.rows.find((r) => r.name === 'A (pro rata, Seed)')?.id).toBe('pro-rata:holder:round-1:1');
    expectUniqueStageIds(selfPath);
    // SAFE `round-1` (renamed safe:round-1), its Seed purchase listed in R2 by the old id `pro-rata:round-1:1`.
    const safeTable = (sid: string, participant: string) => ({
      holders: [{ id: 'b1', name: 'B', kind: 'founder' as const, shares: 1_000_000 }],
      safes: [{ id: sid, investor: 'Kestrel', amount: 1_000_000, kind: 'post-money' as const, cap: 4_000_000, proRataPct: 100 }],
      round: { name: 'Seed', preMoney: 4_000_000, investment: 2_000_000 },
      laterRounds: [{ name: 'R2', preMoney: 1_500_000, investment: 1_000_000, payToPlay: { participating: [participant], convertTo: 'common' as const } }],
    });
    const safeOutcome = (p: Path) => {
      const pr = p.payToPlay[0]!.holders.find((h) => h.name === 'Kestrel (pro rata, Seed)')!;
      return [pr.action, Math.round(pr.pctAfter * 1e6), Math.round(pr.pctAfterWithout * 1e6), Math.round(pr.preferenceAfter * 100) / 100, Math.round(pr.preferenceAfterWithout * 100) / 100];
    };
    const safePlain = computeRoundPath(safeTable('s1', 'pro-rata:s1:1'));
    const safePath = computeRoundPath(safeTable('round-1', 'pro-rata:round-1:1'));
    expect(safeOutcome(safePlain)).toEqual(['participated', 8_333_333, 5_000_000, 583_333.33, 500_000]);
    expect(safeOutcome(safePath)).toEqual(safeOutcome(safePlain));
    expectUniqueStageIds(safePath);
    // A holder whose group is the SAFE's old id (`round-1`) and the SAFE `round-1` share the group in the Seed
    // (holder claim `pro-rata:round-1`, SAFE claim bumped `pro-rata:pro-rata:round-1`); in R2 both carried purchases
    // are listed by their raw ids. Both participate — the holder's carried purchase `pro-rata:round-1:1` and the
    // SAFE's `pro-rata:pro-rata:round-1:1` — with the same numbers as ordinary ids (before round 46 they converted).
    const shared = (group: string, safeId: string) => ({
      holders: [
        { id: 'a1', name: 'A', kind: 'founder' as const, shares: 1_000_000, proRataPct: 50, proRataGroup: group },
        { id: 'b1', name: 'B', kind: 'founder' as const, shares: 1_000_000 },
      ],
      safes: [{ id: safeId, investor: 'Kestrel', amount: 1_000_000, kind: 'post-money' as const, cap: 4_000_000, proRataPct: 100 }],
      round: { name: 'Seed', preMoney: 4_000_000, investment: 2_000_000 },
      laterRounds: [{ name: 'R2', preMoney: 1_500_000, investment: 1_000_000, payToPlay: { participating: [`pro-rata:${group}:1`, `pro-rata:pro-rata:${group}:1`], convertTo: 'common' as const } }],
    });
    const sharedOutcome = (p: Path) => {
      const pr = p.payToPlay[0]!.holders.filter((h) => h.name.endsWith('(pro rata, Seed)'));
      return pr.map((h) => [h.action, Math.round(h.pctAfter * 1e6), Math.round(h.pctAfterWithout * 1e6), Math.round(h.preferenceAfterWithout * 100) / 100]).sort();
    };
    const sharedPlain = computeRoundPath(shared('gX', 'gX'));
    const sharedPath = computeRoundPath(shared('round-1', 'round-1'));
    expect(sharedPlain.payToPlay[0]!.holders.find((h) => h.id === 'pro-rata:gX:1')).toMatchObject({ action: 'participated' });
    expect(sharedPath.payToPlay[0]!.holders.find((h) => h.id === 'pro-rata:safe:round-1:1')).toMatchObject({ action: 'participated', name: 'A (pro rata, Seed)' });
    expect(sharedOutcome(sharedPath)).toEqual(sharedOutcome(sharedPlain));
    expect(sharedPath.payToPlay[0]!.holders.filter((h) => h.id.endsWith(':1') && h.name.endsWith('(pro rata, Seed)')).every((h) => h.action === 'participated')).toBe(true);
    expectUniqueStageIds(sharedPath);
  });

  it('a SAFE\'s claim in the participant\'s group is not read as the participant\'s own purchase in the comparison', () => {
    // A (investor, 1M shares, $2M invested = $2 a share, 50% pro-rata, group `s1`) participates in a Seed of $4M
    // pre / $2M. The SAFE (post-money, $1M on a $4M cap, 100% pro-rata) converts at $1.50 into 666,666.67 shares
    // (company cap 2.67M, price $1.50, 4M shares after). A\'s group is A alone (1M of 2.67M): its 50% right is
    // $375,000 = 250,000 shares, so without pay-to-play A owns (1M + 250k) / 4M = 31.25% and $2,375,000; with
    // pay-to-play it buys 100% ($750,000 = 500,000 shares): 37.5% and $2,750,000. A SAFE whose id is `s1` is a
    // separate claim in the same-named group (it buys 100%: $500,000 = 333,333.33 shares into a bumped row): A\'s
    // numbers must not change, and match a SAFE with an ordinary id.
    const table = (safeId: string) => ({
      holders: [
        { id: 'a1', name: 'A', kind: 'investor' as const, shares: 1_000_000, preferred: { invested: 2_000_000, multiple: 1 }, proRataPct: 50, proRataGroup: 's1' },
        { id: 'b1', name: 'B', kind: 'founder' as const, shares: 1_000_000 },
      ],
      safes: [{ id: safeId, investor: 'Kestrel', amount: 1_000_000, kind: 'post-money' as const, cap: 4_000_000, proRataPct: 100 }],
      round: { name: 'Seed', preMoney: 4_000_000, investment: 2_000_000, payToPlay: { participating: ['a1'], convertTo: 'common' as const } },
    });
    const plain = computeRoundPath(table('s9'));
    const path = computeRoundPath(table('s1'));
    const outcome = (p: Path) => {
      const a = p.payToPlay[0]!.holders.find((h) => h.name === 'A')!;
      return [a.action, Math.round(a.pctAfter * 1e6), Math.round(a.pctAfterWithout * 1e6), Math.round(a.preferenceAfter * 100) / 100, Math.round(a.preferenceAfterWithout * 100) / 100];
    };
    expect(outcome(plain)).toEqual(['participated', 37_500_000, 31_250_000, 2_750_000, 2_375_000]);
    expect(outcome(path)).toEqual(outcome(plain));
    expect(path.results[0]!.proRata.filter((t) => t.group === 's1').map((t) => [t.continues, Math.round(t.shares)])).toEqual([[true, 500_000], [false, 333_333]]);
    expectUniqueStageIds(path);
  });

  it('a SAFE\'s carried purchase with the same id and name is not read as a carried purchase that exists only with pay-to-play', () => {
    // Kestrel (investor, 1M shares, $2M invested, 0% pro-rata, group `g`) is listed as participating in the Seed; a
    // SAFE whose id is `g` (also named Kestrel, 100% pro-rata) is not. With pay-to-play Kestrel's Seed purchase is
    // `pro-rata:g` and the SAFE's is `pro-rata:pro-rata:g`; without it Kestrel's claim makes no purchase, and the
    // SAFE's takes `pro-rata:g` — the same carried row id `pro-rata:g:1` and, when the SAFE is also named Kestrel,
    // the same name. In R2 Kestrel's carried purchase participates (`pro-rata:g:1`). Without pay-to-play that row
    // does not exist, so its outcome keeps its own ownership (29.17%) and reports no preference (0) — the same as
    // when the SAFE is named Kestrel2 (before round 46 the Kestrel-named SAFE's row was read: 5% / $500,000).
    const table = (safeName: string) => ({
      holders: [
        { id: 'h1', name: 'Kestrel', kind: 'investor' as const, shares: 1_000_000, preferred: { invested: 2_000_000, multiple: 1 }, proRataPct: 0, proRataGroup: 'g' },
        { id: 'b1', name: 'B', kind: 'founder' as const, shares: 1_000_000 },
      ],
      safes: [{ id: 'g', investor: safeName, amount: 1_000_000, kind: 'post-money' as const, cap: 4_000_000, proRataPct: 100 }],
      round: { name: 'Seed', preMoney: 4_000_000, investment: 2_000_000, payToPlay: { participating: ['h1'], convertTo: 'common' as const } },
      laterRounds: [{ name: 'R2', preMoney: 1_500_000, investment: 1_000_000, payToPlay: { participating: ['pro-rata:g:1'], convertTo: 'common' as const } }],
    });
    const outcomeOf = (p: Path, id: string) => {
      const h = p.payToPlay.find((x) => x.roundName === 'R2')!.holders.find((x) => x.id === id)!;
      return [h.action, Math.round(h.pctAfter * 1e6), Math.round(h.pctAfterWithout * 1e6), Math.round(h.preferenceAfter * 100) / 100, Math.round(h.preferenceAfterWithout * 100) / 100];
    };
    const same = computeRoundPath(table('Kestrel'));
    const other = computeRoundPath(table('Kestrel2'));
    expect(outcomeOf(same, 'pro-rata:g:1')).toEqual(['participated', 29_166_667, 29_166_667, 1_291_666.67, 0]);
    expect(outcomeOf(same, 'pro-rata:pro-rata:g:1')).toEqual(['converted', 5_000_000, 5_000_000, 0, 500_000]);
    expect(outcomeOf(same, 'pro-rata:g:1')).toEqual(outcomeOf(other, 'pro-rata:g:1'));
    expect(outcomeOf(same, 'pro-rata:pro-rata:g:1')).toEqual(outcomeOf(other, 'pro-rata:pro-rata:g:1'));
    expectUniqueStageIds(same);
    expectUniqueStageIds(other);
  });
});
