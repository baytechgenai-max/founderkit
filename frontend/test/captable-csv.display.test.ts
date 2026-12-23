/**
 * The cap table view's CSV export and round-trip import (2026-12-23, round 30): the "Download cap table CSV"
 * button beside the OCF package, and the CSV import box saying that the exported CSV goes back in there and
 * replaces the shareholders and option grants exactly.
 */
import { describe, expect, it } from 'vitest';
import { exportCapTableCsv, parseCapTableCsv } from '@founderkit/core';
import captable from '../src/ui/views/captable';
import type { State, UiContext, Workspace } from '../src/ui/types';

const ws = (capTable: unknown): Workspace =>
  ({
    isSample: false,
    company: { name: 'Acme, "Robotics"', currency: 'USD' },
    runway: { cash: 0, monthlyRevenue: 0, revenueGrowthPct: 0, grossMarginPct: 80, monthlyPayroll: 0, monthlyOpex: 0, hires: [], raises: [], oneOffs: [], horizonMonths: 36 },
    capTable,
    metrics: { mrr: 0 },
    pipeline: { target: null, investors: [] },
  }) as unknown as Workspace;

const render = (w: Workspace, today = '2026-12-23'): string =>
  captable.render({ view: 'captable', today, month: today.slice(0, 7), workspace: w, draft: false } as State, {
    config: { profile: 'classic', density: 'comfortable' },
    demo: false,
  } as UiContext);

const capTable = {
  holders: [{ id: 'h1', name: 'Ada, "The CEO"', kind: 'founder', shares: 4_500_000 }],
  optionGrants: [{ id: 'g1', holder: 'Alice', shares: 100_000, strikePrice: 0.1, grantDate: '2025-01-01', totalMonths: 48, cliffMonths: 12 }],
};

describe('cap table view: CSV export and import', () => {
  it('offers Download cap table CSV beside the OCF package and describes the columns and the import box', () => {
    const html = render(ws(capTable));
    expect(html).toContain("data-act='export-csv'");
    expect(html).toContain("id='csv-export'");
    expect(html).toContain('Download cap table CSV');
    expect(html).toContain('Or save the holders CSV: one row per shareholder (type, id, name, kind, shares) and one per option grant (holder, shares, strikePrice, exercised, kind, grantDate, totalMonths, cliffMonths, afterRound) under a fixed header.');
    expect(html).toContain('It does not carry preferred terms, pro rata rights, SAFEs, notes, the pool or the round; use OCF for those.');
    expect(html).toContain("data-act='export-ocf'");
    expect(html).toContain('A cap table CSV saved with "Download cap table CSV" below also goes here: it replaces the shareholders and option grants exactly (ids, strike price, exercised, vesting), and a bad row or unknown column is refused with its line number, changing nothing.');
  });

  it('exports the workspace shown in the view and parses it back to the same rows', () => {
    const w = ws(capTable);
    const out = exportCapTableCsv(w, { asOf: '2026-12-23' });
    expect(out.fileName).toBe('acme-robotics-2026-12-23.cap-table.csv');
    const back = parseCapTableCsv(out.text);
    expect(back.errors).toEqual([]);
    expect(back.holders).toEqual(w.capTable.holders);
    expect(back.optionGrants).toEqual(w.capTable.optionGrants);
  });
});
