/**
 * QA hardening, round 41 (2026-12-27): holder, SAFE and note ids that collide with the row ids the dilution path
 * creates itself.
 *
 * `computeRoundPath` names the later rounds' investors `round-<n>` (`round-1` is the priced round's, `round-2` the
 * first later round's, up to `round-5`) and carries each pro-rata purchase as `<pro-rata row id>:<round>`, e.g.
 * `pro-rata:f1:1`. A holder (or a SAFE or note, whose id becomes a holder row once it converts) sent with one of
 * those ids kept it: the path's own rows then shared the id (`holder:<id>` is what a reserved id gets in
 * `computeCapTable`). Two rows with one stage id merge in `pathRows` (the cap table view's "Later rounds" table
 * showed the founder at the new investor's percent and dropped the investors), and `round_forecast` took the
 * founder's row for the earlier round's investor (the founder was renamed to the lead investor's name and the
 * investor appeared twice).
 *
 * Now the path prefixes such an id (`holder:`, `safe:`, `note:`, `secondary:`), like the other ids the cap table
 * creates itself, so the same table with an ordinary id gives the same ownership under different row ids.
 */
import { describe, expect, it } from 'vitest';
import { computeRoundPath, pathRows, roundForecast } from '../src/rounds';

const round = { name: 'Seed', preMoney: 8_000_000, investment: 2_000_000 };
const laterRounds = [{ name: 'Series A', preMoney: 20_000_000, investment: 4_000_000 }];

/** A table whose holder `fid` is Alice (1M shares); Bob 1M. Seed $8M pre / $2M ($4 a share); Series A $20M pre / $4M. */
const founders = (fid: string) => ({
  holders: [
    { id: fid, name: 'Alice', kind: 'founder' as const, shares: 1_000_000 },
    { id: 'b1', name: 'Bob', kind: 'founder' as const, shares: 1_000_000 },
  ],
  round,
  laterRounds,
});

/** Ownership and payout by name, so two tables can be compared whatever their row ids are. */
const byName = (path: ReturnType<typeof computeRoundPath>) =>
  path.stages.map((s) => s.holders.map((h) => [h.name, Math.round(h.pct * 1e4) / 1e4]).sort((a, b) => String(a[0]).localeCompare(String(b[0])) || Number(a[1]) - Number(b[1])));

describe('round 41: a holder id that the dilution path gives its own rows is renamed like any reserved id', () => {
  // Today: 2,000,000 shares, Alice 50%, Bob 50%.
  // Seed $8M pre on 2,000,000 -> $4 a share, $2M buys 500,000: 2,500,000 shares; Alice 40%, Bob 40%, Seed 20%.
  // Series A $20M pre on 2,500,000 -> $8 a share, $4M buys 500,000: 3,000,000 shares; Alice 33.33%, Bob 33.33%,
  // the Seed investor 16.67%, the Series A investor 16.67%.
  for (const fid of ['round-1', 'round-2']) {
    it(`a founder whose id is ${fid} keeps its row across the stages (pathRows) and the forecast names the investors right`, () => {
      const path = computeRoundPath(founders(fid));
      const plain = computeRoundPath(founders('f1'));
      expect(byName(path)).toEqual(byName(plain));
      // Every stage holder has its own id: Alice's row and the round's new investor no longer share one.
      for (const stage of path.stages) {
        const ids = stage.holders.map((h) => h.id);
        expect(new Set(ids).size, `${stage.label}: ${ids.join(', ')}`).toBe(ids.length);
      }
      // Alice's row was renamed `holder:<id>`, not left to collide with `round-1`.
      expect(path.final.rows.find((r) => r.name === 'Alice')?.id).toBe(`holder:${fid}`);
      // pathRows: one row per holder, with their real percentage after each round (no merge, no overwrite).
      const rows = pathRows(path);
      const row = (name: string) => rows.find((r) => r.name === name);
      expect(rows.map((r) => r.name).sort()).toEqual(['Alice', 'Bob', 'New investors (Seed)', 'New investors (Series A)']);
      expect(new Set(rows.map((r) => r.id)).size).toBe(rows.length);
      expect(row('Alice')?.pcts.map((p) => (p === null ? null : Math.round(p * 100) / 100))).toEqual([50, 40, 33.33]);
      expect(row('New investors (Seed)')?.pcts.map((p) => (p === null ? null : Math.round(p * 100) / 100))).toEqual([null, 20, 16.67]);
      expect(row('New investors (Series A)')?.pcts.map((p) => (p === null ? null : Math.round(p * 100) / 100))).toEqual([null, null, 16.67]);
      // The same rows as the table with an ordinary id: names and percentages, not ids.
      expect(rows.map((r) => [r.name, r.pcts.map((p) => (p === null ? null : Math.round(p * 1e4) / 1e4))])).toEqual(
        pathRows(plain).map((r) => [r.name, r.pcts.map((p) => (p === null ? null : Math.round(p * 1e4) / 1e4))]),
      );
    });
  }

  it('round_forecast keeps the founder under their own name and names each round\'s investor once', () => {
    const forecast = (fid: string) =>
      roundForecast(founders(fid) as never, {
        rounds: [
          { preMoney: 8_000_000, raise: 2_000_000, investor: 'Cedar' },
          { preMoney: 20_000_000, raise: 4_000_000, investor: 'Pine' },
        ],
      });
    const hostile = forecast('round-1');
    const plain = forecast('f22');
    const names = (f: ReturnType<typeof forecast>) => f.rounds.map((r) => r.holders.map((h) => h.holder));
    expect(names(hostile)).toEqual(names(plain));
    expect(names(hostile)[1]).toEqual(['Alice', 'Bob', 'Cedar', 'Option pool (unissued)', 'Pine']);
    // The percents follow the names: Alice 33.33%, Cedar (the Seed investor) 16.67%, Pine (Series A) 16.67%.
    const second = hostile.rounds[1]!.holders;
    const after = (name: string) => Math.round(second.find((h) => h.holder === name)!.after * 100) / 100;
    expect(after('Alice')).toBe(33.33);
    expect(after('Bob')).toBe(33.33);
    expect(after('Cedar')).toBe(16.67);
    expect(after('Pine')).toBe(16.67);
  });

  it('a founder whose id looks like a carried pro-rata row (pro-rata:f1:1) is renamed so the pro-rata row keeps its id', () => {
    // Ana (id f1) takes her 100% pro-rata in Seed; Ben's id is what Ana's Seed pro-rata row will be called in the
    // stages (`pro-rata:f1:1`: the pro-rata row `pro-rata:f1` carried into round 1). Seed $3M pre / $1M on 2M
    // shares -> $1.50 a share; Ana's 50% claim = $500,000 = 333,333.33 shares; the lead $500,000 = 333,333.33.
    // After Seed: 2,666,666.67 shares: Ana 37.5%, Ben 37.5%, Ana's pro-rata row 12.5%, the lead 12.5%.
    const table = (benId: string) => ({
      holders: [
        { id: 'f1', name: 'Ana', kind: 'founder' as const, shares: 1_000_000, proRataPct: 100 },
        { id: benId, name: 'Ben', kind: 'founder' as const, shares: 1_000_000 },
      ],
      round: { name: 'Seed', preMoney: 3_000_000, investment: 1_000_000 },
    });
    const path = computeRoundPath(table('pro-rata:f1:1'));
    const plain = computeRoundPath(table('b1'));
    expect(byName(path)).toEqual(byName(plain));
    for (const stage of path.stages) {
      const ids = stage.holders.map((h) => h.id);
      expect(new Set(ids).size, `${stage.label}: ${ids.join(', ')}`).toBe(ids.length);
    }
    const rows = pathRows(path);
    expect(rows.map((r) => r.name).sort()).toEqual(['Ana', 'Ana (pro rata, Seed)', 'Ben', 'New investors (Seed)']);
    expect(path.final.rows.find((r) => r.name === 'Ben')?.id).toBe('holder:pro-rata:f1:1');
    const ben = rows.find((r) => r.name === 'Ben')!;
    expect(ben.pcts.map((p) => (p === null ? null : Math.round(p * 100) / 100))).toEqual([50, 37.5]);
    // Ben is still a founder after Seed; the pro-rata row is a separate row (not merged into Ben).
    expect(rows.find((r) => r.name === 'Ana (pro rata, Seed)')?.pcts.map((p) => (p === null ? null : Math.round(p * 100) / 100))).toEqual([null, 12.5]);
  });

  it('a SAFE whose id is round-1 is renamed (safe:round-1) so its converted row cannot share the next round\'s investor id', () => {
    // Founders Alice 1M; a post-money SAFE $1M at a $4M cap converts to 250,000 shares. Seed $8M pre / $2M:
    // price 8M / 1.25M = $6.40; $2M buys 312,500 shares. Series A $20M pre / $4M: price 20M / 1,562,500 = $12.80;
    // $4M buys 312,500 shares. Every row is distinct and named the same as with an ordinary SAFE id.
    const table = (safeId: string) => ({
      holders: [{ id: 'f1', name: 'Alice', kind: 'founder' as const, shares: 1_000_000 }],
      safes: [{ id: safeId, investor: 'Kestrel', amount: 1_000_000, kind: 'post-money' as const, cap: 4_000_000 }],
      round,
      laterRounds,
    });
    const path = computeRoundPath(table('round-1'));
    const plain = computeRoundPath(table('s1'));
    expect(byName(path)).toEqual(byName(plain));
    for (const stage of path.stages) {
      const ids = stage.holders.map((h) => h.id);
      expect(new Set(ids).size, `${stage.label}: ${ids.join(', ')}`).toBe(ids.length);
    }
    expect(path.final.rows.find((r) => r.name === 'Kestrel')?.id).toBe('safe:round-1');
    const rows = pathRows(path);
    expect(rows.map((r) => r.name).sort()).toEqual(['Alice', 'Kestrel', 'New investors (Seed)', 'New investors (Series A)']);
  });

  it('a table with none of these ids is untouched: no holder, SAFE, note or sale is renamed', () => {
    const path = computeRoundPath({
      holders: [
        { id: 'f1', name: 'Alice', kind: 'founder' as const, shares: 1_000_000 },
        { id: 'b1', name: 'Bob', kind: 'founder' as const, shares: 1_000_000 },
      ],
      round,
      laterRounds,
    });
    expect(path.final.rows.map((r) => r.id)).toEqual(['f1', 'b1', 'round-1', 'new-investors']);
    expect(path.stages[2]!.holders.map((h) => h.id)).toEqual(['f1', 'b1', 'round-1', 'round-2']);
  });
});
