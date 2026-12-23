/**
 * Option grants in the OCF export: independent QA regressions (2026-12-23, round 26).
 *
 * Round 25's export wrote the exercised shares as common stock that did not name the stock plan, so FounderKit's
 * own importer (the plan's reserve less what names it is the unissued pool) gave a pool larger by the exercised
 * shares (1.4M instead of 1M, total 10.4M instead of 10M); `counts.stockIssuances` left the exercised issuance
 * out; and `counts.optionGrants` counted a grant even when every option had been exercised and no OPTION grant
 * was written. The exercised issuance now names the plan (`stock_plan_id`), both counts are of what was written,
 * and the notes say one OPTION grant per grant entered. Numbers worked by hand in the comments.
 *
 * Round 27: the export writes the whole grant as the OPTION grant and the exercised shares as an OCF exercise of
 * the grant into common stock (`TX_EQUITY_COMPENSATION_EXERCISE`), so a grant fully exercised is still written and
 * counted; the import restores the grants with their strike prices, so the exit payouts come back the same. The
 * expectations below are updated to that shape.
 */
import { describe, expect, it } from 'vitest';
import { computeCapTable, describeOcfExport, exitPayouts, exportOcf, importOcf, type CapTableInput, type OcfExport } from '../src/index';
import { validateOcfFile } from './ocf/schema';

const founders = [{ id: 'f', name: 'Founders', kind: 'founder' as const, shares: 8_000_000 }];
const AT = { asOf: '2026-12-23', generatedAt: '2026-12-23T01:00:00Z' };
const itemsOf = (e: OcfExport, name: string) => (e.files.find((f) => f.name === name)!.json as { items: Array<Record<string, any>> }).items;
const validate = (e: OcfExport) => e.files.map((f) => [f.name, validateOcfFile(JSON.parse(f.text))] as const);
const reimport = (e: OcfExport) => importOcf(e.files.map((f) => ({ name: f.name, text: f.text })));

describe('option grants in the OCF export: QA round trip and counts', () => {
  it('names the plan on the exercised issuance, writes the exercise of the grant, counts what it wrote, and imports back to the same cap table and exit payouts', () => {
    // Founders 8M, pool 1M, Alice 1M options at $0.10, 400,000 exercised. Export (round 27): the OPTION grant for
    // the whole 1,000,000 at 0.1; the 400,000 exercised shares as common stock issued from the plan ("plan") at 0.1;
    // an exercise of 400,000 of the grant resulting in that stock; the plan reserves granted + pool = 2,000,000.
    // Import: the grant is the 600,000 options still outstanding at 0.10 (the exercised shares are the shareholder
    // row Alice 400,000), the plan's reserve less what names it is the pool 1,000,000, options 600,000.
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
    expect(opt.map((t) => [t.id, t.security_id, t.quantity, t.exercise_price.amount, t.stock_plan_id])).toEqual([['tx-opt-1', 'opt-1', '1000000', '0.1', 'plan']]);
    const ex = tx.filter((t) => t.object_type === 'TX_EQUITY_COMPENSATION_EXERCISE');
    expect(ex.map((t) => [t.security_id, t.quantity, t.resulting_security_ids])).toEqual([['opt-1', '400000', ['cs-2']]]);
    expect(itemsOf(e, 'StockPlans.ocf.json')[0]!.initial_shares_reserved).toBe('2000000');
    expect(e.counts).toMatchObject({ stakeholders: 2, stockClasses: 1, stockIssuances: 2, optionGrants: 1, transactions: 4 });
    expect(describeOcfExport(e)).toContain('2 stock issuances');
    expect(describeOcfExport(e)).toContain('one option grant');

    // The round trip: the same holders, shares, options, pool and strike, and the same exit payouts.
    const back = reimport(e);
    expect(back.ok).toBe(true);
    expect(back.capTable!.holders).toEqual([
      { name: 'Founders', kind: 'founder', shares: 8_000_000 },
      { name: 'Alice', kind: 'employee', shares: 400_000 },
    ]);
    expect(back.capTable!.optionsGranted).toBe(600_000);
    expect(back.capTable!.optionGrants).toEqual([{ holder: 'Alice', shares: 600_000, strikePrice: 0.1, kind: 'employee' }]);
    expect(back.capTable!.optionPoolAvailable).toBe(1_000_000);
    const before = computeCapTable(capTable);
    const after = computeCapTable({ ...back.capTable!, currency: 'USD' });
    expect(after.totalAfter).toBe(before.totalAfter);
    expect(after.rows.map((r) => [r.name, r.kind, r.sharesAfter, r.pctAfter])).toEqual(
      before.rows.map((r) => [r.name, r.kind, r.sharesAfter, r.pctAfter]),
    );
    for (const exit of [0, 5_000_000, 10_000_000, 25_000_000, 100_000_000]) {
      expect(exitPayouts(after, exit).map((p) => [p.name, p.takes, p.strike ?? null, p.payout])).toEqual(
        exitPayouts(before, exit).map((p) => [p.name, p.takes, p.strike ?? null, p.payout]),
      );
    }
    // At $10M: p = 10/9, Alice's options pay 600,000 x (10/9 - 0.1) = 606,666.67, strike cash $60,000.
    const at10 = exitPayouts(after, 10_000_000);
    expect(at10.find((p) => p.name === 'Alice (options)')!.payout).toBeCloseTo(606_666.67, 2);
    expect(at10.find((p) => p.name === 'Founders')!.payout).toBeCloseTo(8_888_888.89, 2);
  });

  it('all options exercised: the OPTION grant is written and exercised in full, counted, and imports as common stock with no grants left', () => {
    // Alice 1M options at $0.10, all exercised, no pool: the grant 1,000,000 and an exercise of 1,000,000 into
    // 1,000,000 common shares from the plan. Plan reserve 1,000,000, all drawn -> pool 0 on import; Founders 8M +
    // Alice 1M = 9M; no unexercised options, so no grants.
    const capTable: CapTableInput = { holders: founders, optionGrants: [{ id: 'g1', holder: 'Alice', shares: 1_000_000, strikePrice: 0.1, exercised: 1_000_000 }] };
    const e = exportOcf({ company: { name: 'Co', currency: 'USD' }, capTable }, AT);
    expect(validate(e).every(([, errors]) => errors.length === 0)).toBe(true);
    const tx = itemsOf(e, 'Transactions.ocf.json');
    expect(tx.filter((t) => t.object_type === 'TX_EQUITY_COMPENSATION_ISSUANCE').map((t) => [t.quantity, t.exercise_price.amount])).toEqual([['1000000', '0.1']]);
    expect(tx.filter((t) => t.object_type === 'TX_EQUITY_COMPENSATION_EXERCISE').map((t) => [t.quantity, t.resulting_security_ids])).toEqual([['1000000', ['cs-2']]]);
    expect(tx.filter((t) => t.object_type === 'TX_STOCK_ISSUANCE').map((t) => [t.quantity, t.stock_plan_id ?? null])).toEqual([
      ['8000000', null],
      ['1000000', 'plan'],
    ]);
    expect(e.counts).toMatchObject({ stockIssuances: 2, optionGrants: 1, transactions: 4 });
    expect(describeOcfExport(e)).toContain('2 stock issuances, one option grant');
    const back = reimport(e);
    expect(back.capTable!.holders.map((h) => [h.name, h.shares])).toEqual([['Founders', 8_000_000], ['Alice', 1_000_000]]);
    expect(back.capTable!.optionsGranted).toBe(0);
    expect(back.capTable!.optionGrants).toEqual([]);
    expect(back.capTable!.optionPoolAvailable).toBe(0);
    const after = computeCapTable({ ...back.capTable!, currency: 'USD' });
    expect(after.totalAfter).toBe(9_000_000);
    expect(exitPayouts(after, 10_000_000).map((p) => [p.name, p.payout])).toEqual(exitPayouts(computeCapTable(capTable), 10_000_000).map((p) => [p.name, p.payout]));
  });

  it('two grants to one holder are two OPTION grants at their own strikes, both to the same stakeholder, and come back as two grants', () => {
    // Alice: 1,000,000 at $0.10 (200,000 exercised -> 800,000 left) and 500,000 at $0.50 (none exercised).
    // Two OPTION grants at their own strikes (the whole grants); one exercised issuance of 200,000 at 0.10 named by
    // the exercise of the first; plan reserve 1,500,000 + 0 pool. Import: grants 800,000 at 0.10 and 500,000 at 0.50,
    // options 1,300,000, pool 0.
    const capTable: CapTableInput = {
      holders: founders,
      optionGrants: [
        { id: 'g1', holder: 'Alice', shares: 1_000_000, strikePrice: 0.1, exercised: 200_000 },
        { id: 'g2', holder: 'Alice', shares: 500_000, strikePrice: 0.5 },
      ],
    };
    const e = exportOcf({ company: { name: 'Co', currency: 'USD' }, capTable }, AT);
    expect(validate(e).every(([, errors]) => errors.length === 0)).toBe(true);
    const tx = itemsOf(e, 'Transactions.ocf.json');
    const opt = tx.filter((t) => t.object_type === 'TX_EQUITY_COMPENSATION_ISSUANCE');
    expect(opt.map((t) => [t.quantity, t.exercise_price.amount, t.stock_plan_id])).toEqual([
      ['1000000', '0.1', 'plan'],
      ['500000', '0.5', 'plan'],
    ]);
    expect(opt[0]!.stakeholder_id).toBe(opt[1]!.stakeholder_id);
    expect(tx.filter((t) => t.object_type === 'TX_EQUITY_COMPENSATION_EXERCISE').map((t) => [t.security_id, t.quantity, t.resulting_security_ids])).toEqual([['opt-1', '200000', ['cs-2']]]);
    expect(itemsOf(e, 'Stakeholders.ocf.json').filter((s) => s.name.legal_name === 'Alice')).toHaveLength(1);
    expect(itemsOf(e, 'StockPlans.ocf.json')[0]!.initial_shares_reserved).toBe('1500000');
    expect(e.counts).toMatchObject({ stockIssuances: 2, optionGrants: 2, transactions: 5 });
    expect(e.assumed.join('\n')).toMatch(/Option grants: one OPTION grant per grant entered, for the whole grant at its strike/);
    const back = reimport(e);
    expect(back.capTable!.holders.map((h) => [h.name, h.shares])).toEqual([['Founders', 8_000_000], ['Alice', 200_000]]);
    expect(back.capTable!.optionGrants).toEqual([
      { holder: 'Alice', shares: 800_000, strikePrice: 0.1, kind: 'employee' },
      { holder: 'Alice', shares: 500_000, strikePrice: 0.5, kind: 'employee' },
    ]);
    expect(back.capTable!.optionsGranted).toBe(1_300_000);
    expect(back.capTable!.optionPoolAvailable).toBe(0);
    const before = computeCapTable(capTable);
    const after = computeCapTable({ ...back.capTable!, currency: 'USD' });
    for (const exit of [0, 2_000_000, 10_000_000, 50_000_000]) {
      expect(exitPayouts(after, exit).map((p) => [p.name, p.takes, p.payout])).toEqual(exitPayouts(before, exit).map((p) => [p.name, p.takes, p.payout]));
    }
    // At $10M (p = 20/19): the 800,000 grant pays 800,000 x (20/19 - 0.1) = 762,105.26; the 500,000 at $0.50 pays
    // 500,000 x (20/19 - 0.5) = 276,315.79; strike cash 80,000 + 250,000 = $330,000.
    const at10 = exitPayouts(after, 10_000_000).filter((p) => p.kind === 'options');
    expect(at10.map((p) => Math.round(p.payout * 100) / 100)).toEqual([762_105.26, 276_315.79]);
  });
});

describe('a grant made after the round closes in the OCF export (QA round 29)', () => {
  it('is written like any grant, and the notes say OCF has no field for its effective date', () => {
    // Founders 8M, pool 1M, Seed $1M at $9M pre; Alice 200,000 options at $0.10 granted after Seed closed. OCF
    // 1.2.1 cannot say the grant came out of the post-round pool, so it is written as an ordinary grant and a
    // re-import would count its 200,000 shares in the round's pre-money: the notes say so.
    const capTable: CapTableInput = {
      holders: founders,
      optionPoolAvailable: 1_000_000,
      round: { name: 'Seed', preMoney: 9_000_000, investment: 1_000_000 },
      optionGrants: [{ id: 'g1', holder: 'Alice', shares: 200_000, strikePrice: 0.1, afterRound: true }],
    };
    const e = exportOcf({ company: { name: 'Co', currency: 'USD' }, capTable }, AT);
    expect(validate(e).map(([name, errors]) => [name, errors])).toEqual(e.files.map((f) => [f.name, []]));
    expect(e.notCarried.join('\n')).toContain(
      'Grants made after the priced round\'s close ("Alice"): OCF 1.2.1 has no field for the grant\'s effective date, so it is written as granted before the round (imported back into FounderKit, the shares count in the pre-money).',
    );
    expect(describeOcfExport(e)).toContain('Grants made after the priced round\'s close');
    // The same grant before the round carries no such note; the two exports write the same grant.
    const plain = exportOcf(
      { company: { name: 'Co', currency: 'USD' }, capTable: { ...capTable, optionGrants: [{ id: 'g1', holder: 'Alice', shares: 200_000, strikePrice: 0.1 }] } },
      AT,
    );
    expect(plain.notCarried.join('\n')).not.toContain('after the priced round');
    expect(itemsOf(plain, 'Transactions.ocf.json').filter((t) => t.object_type === 'TX_EQUITY_COMPENSATION_ISSUANCE')).toEqual(
      itemsOf(e, 'Transactions.ocf.json').filter((t) => t.object_type === 'TX_EQUITY_COMPENSATION_ISSUANCE'),
    );
  });
});
