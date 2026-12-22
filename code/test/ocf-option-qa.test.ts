/**
 * Option grants in the OCF export: independent QA regressions (2026-12-23, round 26).
 *
 * Round 25's export wrote the exercised shares as common stock that did not name the stock plan, so FounderKit's
 * own importer (the plan's reserve less what names it is the unissued pool) gave a pool larger by the exercised
 * shares (1.4M instead of 1M, total 10.4M instead of 10M); `counts.stockIssuances` left the exercised issuance
 * out; and `counts.optionGrants` counted a grant even when every option had been exercised and no OPTION grant
 * was written. The exercised issuance now names the plan (`stock_plan_id`), both counts are of what was written,
 * and the notes say one OPTION grant per grant entered. Numbers worked by hand in the comments.
 */
import { describe, expect, it } from 'vitest';
import { computeCapTable, describeOcfExport, exportOcf, importOcf, type CapTableInput, type OcfExport } from '../src/index';
import { validateOcfFile } from './ocf/schema';

const founders = [{ id: 'f', name: 'Founders', kind: 'founder' as const, shares: 8_000_000 }];
const AT = { asOf: '2026-12-23', generatedAt: '2026-12-23T01:00:00Z' };
const itemsOf = (e: OcfExport, name: string) => (e.files.find((f) => f.name === name)!.json as { items: Array<Record<string, any>> }).items;
const validate = (e: OcfExport) => e.files.map((f) => [f.name, validateOcfFile(JSON.parse(f.text))] as const);
const reimport = (e: OcfExport) => importOcf(e.files.map((f) => ({ name: f.name, text: f.text })));

describe('option grants in the OCF export: QA round trip and counts', () => {
  it('names the plan on the exercised issuance, counts both issuances, and imports back to the same cap table', () => {
    // Founders 8M, pool 1M, Alice 1M options at $0.10, 400,000 exercised. Export: the OPTION grant for 600,000 at
    // 0.1; the 400,000 exercised shares as common stock issued from the plan ("plan") at 0.1; the plan reserves
    // granted + pool = 2,000,000. The importer takes the plan's reserve less what names the plan (600,000 + 400,000
    // = 1,000,000) as the pool -> 1,000,000, not 1,400,000: Founders 8M, Alice 400K, options 600K, pool 1M, 10M.
    const capTable: CapTableInput = {
      holders: founders,
      optionPoolAvailable: 1_000_000,
      optionGrants: [{ id: 'g1', holder: 'Alice', shares: 1_000_000, strikePrice: 0.1, exercised: 400_000 }],
    };
    const e = exportOcf({ company: { name: 'Co', currency: 'USD' }, capTable }, AT);
    expect(validate(e).map(([name, errors]) => [name, errors])).toEqual(e.files.map((f) => [f.name, []]));
    const tx = itemsOf(e, 'Transactions.ocf.json');
    const issued = tx.filter((t) => t.object_type === 'TX_STOCK_ISSUANCE');
    expect(issued.map((t) => [t.stock_class_id, t.quantity, t.share_price.amount, t.stock_plan_id ?? null])).toEqual([
      ['common', '8000000', '0', null],
      ['common', '400000', '0.1', 'plan'],
    ]);
    const opt = tx.filter((t) => t.object_type === 'TX_EQUITY_COMPENSATION_ISSUANCE');
    expect(opt.map((t) => [t.quantity, t.exercise_price.amount, t.stock_plan_id])).toEqual([['600000', '0.1', 'plan']]);
    expect(itemsOf(e, 'StockPlans.ocf.json')[0]!.initial_shares_reserved).toBe('2000000');
    expect(e.counts).toMatchObject({ stakeholders: 2, stockClasses: 1, stockIssuances: 2, optionGrants: 1, transactions: 3 });
    expect(describeOcfExport(e)).toContain('2 stock issuances');
    expect(describeOcfExport(e)).toContain('one option grant');

    // The round trip: the same holders, shares, options total and unissued pool (the strike is not imported).
    const back = reimport(e);
    expect(back.ok).toBe(true);
    expect(back.capTable!.holders).toEqual([
      { name: 'Founders', kind: 'founder', shares: 8_000_000 },
      { name: 'Alice', kind: 'employee', shares: 400_000 },
    ]);
    expect(back.capTable!.optionsGranted).toBe(600_000);
    expect(back.capTable!.optionPoolAvailable).toBe(1_000_000);
    const before = computeCapTable(capTable);
    const after = computeCapTable({ ...back.capTable!, currency: 'USD' });
    expect(after.totalAfter).toBe(before.totalAfter);
    expect(after.rows.map((r) => [r.name, r.kind, r.sharesAfter, r.pctAfter])).toEqual(
      before.rows.map((r) => [r.name, r.kind, r.sharesAfter, r.pctAfter]),
    );
  });

  it('all options exercised: no OPTION grant is written and none is counted; the plan still imports the pool back', () => {
    // Alice 1M options at $0.10, all exercised, no pool: 1M exercised, 0 left. Plan reserve granted + pool =
    // 1,000,000; the exercised issuance names the plan -> pool 0 on import; Founders 8M + Alice 1M = 9M.
    const e = exportOcf({ company: { name: 'Co', currency: 'USD' }, capTable: { holders: founders, optionGrants: [{ id: 'g1', holder: 'Alice', shares: 1_000_000, strikePrice: 0.1, exercised: 1_000_000 }] } }, AT);
    expect(validate(e).every(([, errors]) => errors.length === 0)).toBe(true);
    const tx = itemsOf(e, 'Transactions.ocf.json');
    expect(tx.filter((t) => t.object_type === 'TX_EQUITY_COMPENSATION_ISSUANCE')).toEqual([]);
    expect(tx.filter((t) => t.object_type === 'TX_STOCK_ISSUANCE').map((t) => [t.quantity, t.stock_plan_id ?? null])).toEqual([
      ['8000000', null],
      ['1000000', 'plan'],
    ]);
    expect(e.counts).toMatchObject({ stockIssuances: 2, optionGrants: 0, transactions: 2 });
    expect(describeOcfExport(e)).toContain('2 stock issuances, no option grants');
    const back = reimport(e);
    expect(back.capTable!.holders.map((h) => [h.name, h.shares])).toEqual([['Founders', 8_000_000], ['Alice', 1_000_000]]);
    expect(back.capTable!.optionsGranted).toBe(0);
    expect(back.capTable!.optionPoolAvailable).toBe(0);
    expect(computeCapTable(back.capTable!).totalAfter).toBe(9_000_000);
  });

  it('two grants to one holder are two OPTION grants (one per grant entered), both to the same stakeholder', () => {
    // Alice: 1,000,000 at $0.10 (200,000 exercised -> 800,000 left) and 500,000 at $0.50 (none exercised).
    // Two OPTION grants at their own strikes; one exercised issuance of 200,000 at 0.10; plan reserve
    // 1,500,000 + 0 pool; import: optionsGranted 1,300,000 (the sum of the unexercised) and pool 0.
    const e = exportOcf(
      {
        company: { name: 'Co', currency: 'USD' },
        capTable: {
          holders: founders,
          optionGrants: [
            { id: 'g1', holder: 'Alice', shares: 1_000_000, strikePrice: 0.1, exercised: 200_000 },
            { id: 'g2', holder: 'Alice', shares: 500_000, strikePrice: 0.5 },
          ],
        },
      },
      AT,
    );
    expect(validate(e).every(([, errors]) => errors.length === 0)).toBe(true);
    const tx = itemsOf(e, 'Transactions.ocf.json');
    const opt = tx.filter((t) => t.object_type === 'TX_EQUITY_COMPENSATION_ISSUANCE');
    expect(opt.map((t) => [t.quantity, t.exercise_price.amount, t.stock_plan_id])).toEqual([
      ['800000', '0.1', 'plan'],
      ['500000', '0.5', 'plan'],
    ]);
    expect(opt[0]!.stakeholder_id).toBe(opt[1]!.stakeholder_id);
    expect(itemsOf(e, 'Stakeholders.ocf.json').filter((s) => s.name.legal_name === 'Alice')).toHaveLength(1);
    expect(itemsOf(e, 'StockPlans.ocf.json')[0]!.initial_shares_reserved).toBe('1500000');
    expect(e.counts).toMatchObject({ stockIssuances: 2, optionGrants: 2 });
    expect(e.assumed.join('\n')).toMatch(/Option grants: one OPTION grant per grant entered, at its strike, unexercised options only/);
    const back = reimport(e);
    expect(back.capTable!.optionsGranted).toBe(1_300_000);
    expect(back.capTable!.optionPoolAvailable).toBe(0);
  });
});
