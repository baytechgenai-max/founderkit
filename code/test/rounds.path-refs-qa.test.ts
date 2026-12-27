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
      ['round-2', 'round-1', 'secondary:round-1'],
    ] as const) {
      const path = computeRoundPath(table(hid, sid, resell));
      expect(salesByName(path), `${hid} / ${sid}`).toEqual(salesByName(plain));
      expect(stagesByName(path), `${hid} / ${sid}`).toEqual(stagesByName(plain));
      expect(path.final.rows.find((r) => r.name === 'Carol')?.sharesAfter).toBe(150_000);
      expect(path.final.rows.find((r) => r.name === 'Dave')?.sharesAfter).toBe(50_000);
      expectUniqueStageIds(path);
    }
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
