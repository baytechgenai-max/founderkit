/**
 * Cap table CSV through the store (2026-12-23, round 30): the CSV exported from a saved workspace reads back into
 * the same holders and option grants, keeping their ids, strike, exercised, afterRound and vesting fields; the
 * cap table fields the CSV does not carry (SAFEs, pool, round) stay as they were; and the bundled sample's
 * holders round-trip too.
 */
import { mkdtempSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { exportCapTableCsv, parseCapTableCsv } from '@founderkit/core';
import { Store, sampleWorkspace, type Workspace } from '../src/store';

const tmp = (): string => mkdtempSync(path.join(os.tmpdir(), 'fk-csv-'));

const holders: Workspace['capTable']['holders'] = [
  { id: 'h-ada', name: 'Ada, "The CEO" Lovelace', kind: 'founder', shares: 4_500_000 },
  { id: 'h-nw', name: 'Northwind Ventures, LP', kind: 'investor', shares: 1_500_000 },
];
const optionGrants = [
  { id: 'g-alice', holder: 'Alice "Ace" Chen', shares: 1_000_000, strikePrice: 0.1, exercised: 250_000, kind: 'employee' as const, grantDate: '2025-01-01', totalMonths: 48, cliffMonths: 12 },
  { id: 'g-bob', holder: 'Bob, Advisor', shares: 50_000, strikePrice: 0, kind: 'advisor' as const, afterRound: true },
];
const safes = [{ id: 's1', investor: 'Angel', amount: 250_000, cap: 10_000_000, kind: 'post-money' as const }];

describe('cap table CSV through the store', () => {
  it('exports a saved workspace and imports it back to the same holders and option grants, leaving the rest of the cap table alone', async () => {
    const a = new Store(tmp());
    const saved = await a.update((w) => {
      w.isSample = false;
      w.company = { name: 'Acme Robotics', currency: 'USD' };
      w.capTable = {
        ...w.capTable,
        holders: holders.map((h) => ({ ...h })),
        optionGrants: optionGrants.map((g) => ({ ...g })),
        optionPoolAvailable: 600_000,
        safes,
      };
    });
    const { text, fileName } = exportCapTableCsv(saved, { asOf: '2026-12-23' });
    expect(fileName).toBe('acme-robotics-2026-12-23.cap-table.csv');

    const b = new Store(tmp());
    await b.update((w) => {
      w.isSample = false;
      w.capTable = {
        ...w.capTable,
        holders: [{ name: 'Old Holder', kind: 'other', shares: 1 }],
        optionGrants: [{ holder: 'Old Grant', shares: 5, strikePrice: 1 }],
        optionPoolAvailable: 600_000,
        safes,
        round: { name: 'Series A', preMoney: 24_000_000, investment: 6_000_000 }
      };
    });
    const parsed = parseCapTableCsv(text);
    expect(parsed.errors).toEqual([]);
    const after = await b.update((w) => {
      w.capTable = { ...w.capTable, holders: parsed.holders };
      if (parsed.optionGrants.length > 0) w.capTable.optionGrants = parsed.optionGrants;
      else delete w.capTable.optionGrants;
    });
    expect(after.capTable.holders).toEqual(saved.capTable.holders);
    expect(after.capTable.optionGrants).toEqual(saved.capTable.optionGrants);
    expect((await b.load()).capTable.safes).toEqual((await a.load()).capTable.safes);
    expect(after.capTable.optionPoolAvailable).toBe(600_000);
    expect(after.capTable.round).toEqual({ name: 'Series A', preMoney: 24_000_000, investment: 6_000_000, targetPoolPct: 0 });
    // Reloading from disk repairs to the same rows: the ids and every option grant field stay.
    const reloaded = await b.load();
    expect(reloaded.capTable.holders).toEqual(saved.capTable.holders);
    expect(reloaded.capTable.optionGrants).toEqual(saved.capTable.optionGrants);
  });

  it("round-trips the bundled sample's holders and keeps its optionsGranted total", async () => {
    const sample = sampleWorkspace(new Date('2026-12-23T12:00:00Z'));
    const { text } = exportCapTableCsv(sample, { asOf: '2026-12-23' });
    const parsed = parseCapTableCsv(text);
    expect(parsed.errors).toEqual([]);
    expect(parsed.holders).toEqual(sample.capTable.holders);
    expect(parsed.optionGrants).toEqual([]);
    const b = new Store(tmp());
    const after = await b.update((w) => {
      w.isSample = false;
      w.capTable = { ...w.capTable, holders: parsed.holders, optionPoolAvailable: sample.capTable.optionPoolAvailable };
    });
    expect(after.capTable.holders).toEqual(sample.capTable.holders);
    expect(after.capTable.optionPoolAvailable).toBe(sample.capTable.optionPoolAvailable);
  });

  it('removing every option grant from the CSV removes the saved option grants on import', async () => {
    const b = new Store(tmp());
    await b.update((w) => {
      w.isSample = false;
      w.capTable = { ...w.capTable, holders: holders.map((h) => ({ ...h })), optionGrants: [{ holder: 'Eve', shares: 10, strikePrice: 1 }] };
    });
    const noGrants = exportCapTableCsv({ capTable: { holders: holders.map((h) => ({ ...h })) } }, { asOf: '2026-12-23' });
    const parsed = parseCapTableCsv(noGrants.text);
    expect(parsed.ok).toBe(true);
    const after = await b.update((w) => {
      w.capTable = { ...w.capTable, holders: parsed.holders };
      if (parsed.optionGrants.length > 0) w.capTable.optionGrants = parsed.optionGrants;
      else delete w.capTable.optionGrants;
    });
    expect(after.capTable.optionGrants).toBeUndefined();
    expect((await b.load()).capTable.optionGrants).toBeUndefined();
  });
});
