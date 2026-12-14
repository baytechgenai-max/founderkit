/**
 * Workspace files written before liquidation preferences (FounderKit 0.1, 2026-12-15 and
 * earlier) load unchanged, and the new terms round-trip through the store.
 */
import { copyFileSync, mkdtempSync, readFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { computeCapTable, exitWaterfall } from '@founderkit/core';
import { Store, repairRow, repairWorkspace, sectionRevisions } from '../src/store';

const here = path.dirname(fileURLToPath(import.meta.url));
const OLD_FILE = path.join(here, 'fixtures', 'workspace-0.1.json');

/**
 * The section revisions FounderKit 0.1 (commit 3c1cb0d, before this change) computes for
 * `workspace-0.1.json`. Same revisions = the store repairs the file to the same JSON, so a view
 * open on the old server and a save from the new one do not see a conflict that is not there.
 */
const REVISIONS_0_1 = {
  company: 'bYi1-l1vt1Xzmp1H',
  runway: 'h__f34wdypn-kEi8',
  capTable: 'zpSy-qutKfJks78Q',
  metrics: 'oMKMm-TFsiRcVb97',
  pipeline: 'RTcWhgETlEACQhiJ',
};

describe('a 0.1 workspace file (no liquidation terms)', () => {
  it('loads to the same cap table and the same section revisions as 0.1 computed', async () => {
    const home = mkdtempSync(path.join(os.tmpdir(), 'fk-migrate-'));
    copyFileSync(OLD_FILE, path.join(home, 'workspace.json'));
    const ws = await new Store(home).load();
    const raw = JSON.parse(readFileSync(OLD_FILE, 'utf8'));
    expect(ws.capTable).toEqual(raw.capTable);
    expect(sectionRevisions(ws)).toEqual(REVISIONS_0_1);
    // Loading does not rewrite the file.
    expect(JSON.parse(readFileSync(path.join(home, 'workspace.json'), 'utf8'))).toEqual(raw);
  });

  it('gets the standard terms: 1x non-participating, pari passu, SAFE preferred at its purchase amount', () => {
    const ws = repairWorkspace(JSON.parse(readFileSync(OLD_FILE, 'utf8')));
    const r = computeCapTable(ws.capTable);
    const w = exitWaterfall(r, 3_000_000);
    // Preferences: Series A $5M, Cedar Angels' SAFE preferred $500,000: $5.5M > $3M, so the
    // $3M is shared 10 : 1 and common (Northwind Seed is common in a 0.1 file) gets nothing.
    expect(w.totalPreference).toBe(5_500_000);
    const by = Object.fromEntries(w.payouts.map((p) => [p.name, p.payout]));
    expect(by['Lead (Series A)']).toBeCloseTo((3_000_000 * 10) / 11, 4);
    expect(by['Cedar Angels']).toBeCloseTo(3_000_000 / 11, 4);
    expect(by.Ada).toBe(0);
    expect(by['Northwind Seed']).toBe(0);
    expect(w.series.every((s) => s.multiple === 1 && !s.participating && s.seniority === 0)).toBe(true);
  });
});

describe('liquidation terms in the store', () => {
  it('keeps the terms that were given, and only those', () => {
    const ws = repairWorkspace({
      capTable: {
        holders: [
          { name: 'Ada', kind: 'founder', shares: 100 },
          { name: 'Seed fund', kind: 'investor', shares: 50, preferred: { invested: 25, series: 'Seed', seniority: 1 } },
        ],
        round: { preMoney: 1000, investment: 250, liquidation: { multiple: 2, participating: true, participationCap: 3 } },
      },
    });
    expect(ws.capTable.holders[1]!.preferred).toEqual({ invested: 25, series: 'Seed', seniority: 1 });
    expect(ws.capTable.round!.liquidation).toEqual({ multiple: 2, participating: true, participationCap: 3 });
    expect('preferred' in ws.capTable.holders[0]!).toBe(false);
  });

  it('clamps or drops what a hand edit got wrong', () => {
    const ws = repairWorkspace({
      capTable: {
        holders: [
          { name: 'A', shares: 10, preferred: { invested: 0, multiple: 2 } }, // nothing invested: common
          { name: 'B', shares: 10, preferred: { invested: 5, multiple: 50, participating: 'yes', seniority: 3.6 } },
        ],
        round: { preMoney: 100, investment: 10, liquidation: { multiple: -1, participationCap: 'x' } },
      },
    });
    expect('preferred' in ws.capTable.holders[0]!).toBe(false);
    expect(ws.capTable.holders[1]!.preferred).toEqual({ invested: 5, multiple: 10, seniority: 4 });
    expect(ws.capTable.round!.liquidation).toEqual({ multiple: 0 });
  });

  it('keeps a holder\'s preferred terms through a row save from the view (which edits name, kind and shares only)', () => {
    const row = repairRow('holders', { id: 'h1', name: 'Seed fund (renamed)', kind: 'investor', shares: 50, preferred: { invested: 25, multiple: 1.5 } });
    expect(row).toEqual({ id: 'h1', name: 'Seed fund (renamed)', kind: 'investor', shares: 50, preferred: { invested: 25, multiple: 1.5 } });
  });
});
