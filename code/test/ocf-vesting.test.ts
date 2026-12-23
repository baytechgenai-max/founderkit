/**
 * Option vesting through OCF (2026-12-23, round 29).
 *
 * OCF 1.2.1's TX_EQUITY_COMPENSATION_ISSUANCE has `date` and `vestings`: the exact vesting dates and amounts. The
 * export writes a vesting grant's issuance dated the grant date with one `vestings` entry per monthly vesting
 * (whole shares, cumulative round-down, the last entry taking the remainder) and `vesting_start_date` is not needed
 * (that is the alpha v2 shape). The import reads a monthly `vestings` schedule back into grantDate, totalMonths and
 * cliffMonths; for a grant with exercised shares it restates the whole grant with its exercised shares so the
 * original schedule survives (the exercised shares are already shareholder rows). Numbers are worked out by hand.
 */
import { describe, expect, it } from 'vitest';
import { computeCapTable, exitWaterfall, exportOcf, importOcf, type CapTableInput, type OcfExport } from '../src/index';
import { validateOcfFile } from './ocf/schema';

const founders = [{ id: 'f', name: 'Founders', kind: 'founder' as const, shares: 8_000_000 }];
const AT = { asOf: '2026-12-23', generatedAt: '2026-12-23T01:00:00Z' };
const EXITS = [0, 1_000_000, 5_000_000, 10_000_000, 25_000_000, 60_000_000, 200_000_000];
const aliceVesting = { id: 'g1', holder: 'Alice', shares: 1_000_000, strikePrice: 0.1, grantDate: '2025-01-01', totalMonths: 48, cliffMonths: 12 };

const itemsOf = (e: OcfExport, name: string) => (e.files.find((f) => f.name === name)!.json as { items: Array<Record<string, any>> }).items;
const validate = (e: OcfExport) => e.files.map((f) => [f.name, validateOcfFile(JSON.parse(f.text))] as const);
const reimport = (e: OcfExport) => importOcf(e.files.map((f) => ({ name: f.name, text: f.text })));
const roundTrip = (capTable: CapTableInput) => {
  const e = exportOcf({ company: { name: 'Co', currency: 'USD' }, capTable }, AT);
  expect(validate(e)).toEqual(e.files.map((f) => [f.name, []]));
  const back = reimport(e);
  expect(back.errors).toEqual([]);
  return { e, back, imported: { ...back.capTable!, currency: 'USD' } };
};
const exitShape = (input: CapTableInput) => {
  const r = computeCapTable(input);
  return EXITS.map((exit) => {
    const w = exitWaterfall(r, exit, { breakpoints: false });
    return [exit, w.strikeCash, w.payouts.map((p) => [p.name, p.takes, p.strike ?? null, Math.round(p.payout * 1e6) / 1e6])];
  });
};

describe('option vesting round trip through OCF', () => {
  it('exports the schedule as vestings on the grant date; the import restores grantDate, totalMonths and cliffMonths', () => {
    const capTable: CapTableInput = { holders: founders, optionPoolAvailable: 1_000_000, optionGrants: [aliceVesting] };
    const { e, back, imported } = roundTrip(capTable);

    const grants = itemsOf(e, 'Transactions.ocf.json').filter((t) => t.object_type === 'TX_EQUITY_COMPENSATION_ISSUANCE');
    expect(grants).toHaveLength(1);
    const g = grants[0]!;
    expect(g.date).toBe('2025-01-01');
    expect(g.quantity).toBe('1000000');
    expect(g.exercise_price).toEqual({ amount: '0.1', currency: 'USD' });
    // 12-month cliff, 48 months: the first entry is 2026-01-01 with the 12 cliff months (1,000,000 x 12 / 48 = 250,000);
    // then one entry a month for months 13 to 48 (36 entries): 37 entries in all.
    const vestings = g.vestings as Array<{ date: string; amount: string }>;
    expect(vestings).toHaveLength(37);
    expect(vestings[0]).toEqual({ date: '2026-01-01', amount: '250000' });
    expect(vestings[1]).toEqual({ date: '2026-02-01', amount: '20833' }); // floor(1M x 13/48) - 250,000 = 270,833 - 250,000
    expect(vestings[vestings.length - 1]!.date).toBe('2029-01-01');
    expect(vestings[vestings.length - 1]!.amount).toBe('20834'); // 1,000,000 - floor(1M x 47/48) = 1,000,000 - 979,166
    expect(vestings.reduce((a, v) => a + Number(v.amount), 0)).toBe(1_000_000);
    expect(e.assumed.join('\n')).toMatch(/for the 1 grant with vesting the issuance is dated the grant date and `vestings` lists each monthly vesting date/);

    // The import restores the grant with its schedule.
    expect(back.capTable!.optionGrants).toEqual([
      { holder: 'Alice', shares: 1_000_000, strikePrice: 0.1, kind: 'employee', grantDate: '2025-01-01', totalMonths: 48, cliffMonths: 12 },
    ]);
    expect(back.notes.join('\n')).toMatch(/1 with monthly vesting from the grant date \(the issuance date\) and the vestings schedule/);
    // Same numbers and exit: at 2026-07-01 (18 months) 375,000 vested of 1M.
    const before = { ...capTable, asOf: '2026-07-01' };
    const after = { ...imported, asOf: '2026-07-01' };
    expect(computeCapTable(after).optionGrants[0]).toMatchObject({ vested: 375_000, unvested: 625_000, vestedUnexercised: 375_000 });
    expect(exitShape(after)).toEqual(exitShape(before));
  });

  it('a cliff with no monthly entries before it (cliff 24 of 48) and no cliff both round trip', () => {
    // Cliff 24: first vesting at 2027-01-01: 1,000,000 x 24 / 48 = 500,000; then 24 monthly entries: 25 in all.
    const cliff24: CapTableInput = { holders: founders, optionGrants: [{ ...aliceVesting, cliffMonths: 24 }] };
    const a = roundTrip(cliff24);
    const v24 = (itemsOf(a.e, 'Transactions.ocf.json').find((t) => t.object_type === 'TX_EQUITY_COMPENSATION_ISSUANCE')!.vestings as Array<{ date: string; amount: string }>);
    expect(v24).toHaveLength(25);
    expect(v24[0]).toEqual({ date: '2027-01-01', amount: '500000' });
    expect(a.back.capTable!.optionGrants).toEqual([
      { holder: 'Alice', shares: 1_000_000, strikePrice: 0.1, kind: 'employee', grantDate: '2025-01-01', totalMonths: 48, cliffMonths: 24 },
    ]);

    // No cliff: 48 monthly entries from 2025-02-01 (month 1) to 2029-01-01.
    const noCliff: CapTableInput = { holders: founders, optionGrants: [{ ...aliceVesting, cliffMonths: 0 }] };
    const b = roundTrip(noCliff);
    const v0 = (itemsOf(b.e, 'Transactions.ocf.json').find((t) => t.object_type === 'TX_EQUITY_COMPENSATION_ISSUANCE')!.vestings as Array<{ date: string; amount: string }>);
    expect(v0).toHaveLength(48);
    expect(v0[0]).toEqual({ date: '2025-02-01', amount: '20833' });
    expect(v0[47]).toEqual({ date: '2029-01-01', amount: '20834' });
    // Reconstructed as no cliff (the first vesting date is month 1: a 1-month cliff and none vest alike).
    expect(b.back.capTable!.optionGrants).toEqual([
      { holder: 'Alice', shares: 1_000_000, strikePrice: 0.1, kind: 'employee', grantDate: '2025-01-01', totalMonths: 48 },
    ]);
    const x = computeCapTable({ ...b.imported, asOf: '2026-01-01' }).optionGrants[0]!;
    expect(x).toMatchObject({ vested: 250_000, unvested: 750_000 });
  });

  it('a partially exercised vesting grant comes back whole with its exercised shares, and the numbers match', () => {
    // Alice 1M at $0.10, 48 months / 12 cliff, granted 2025-01-01, 250,000 exercised (all vested at 12 months).
    const capTable: CapTableInput = { holders: founders, optionPoolAvailable: 1_000_000, optionGrants: [{ ...aliceVesting, exercised: 250_000 }] };
    const { e, back, imported } = roundTrip({ ...capTable, asOf: '2026-01-01' });
    const txs = itemsOf(e, 'Transactions.ocf.json');
    const grant = txs.find((t) => t.object_type === 'TX_EQUITY_COMPENSATION_ISSUANCE')!;
    expect(grant.date).toBe('2025-01-01');
    expect(grant.quantity).toBe('1000000');
    expect(grant.vestings).toHaveLength(37);
    // The exercise: 250,000 common shares from the plan at $0.10, dated asOf.
    const stock = txs.find((t) => t.object_type === 'TX_STOCK_ISSUANCE' && t.quantity === '250000')!;
    expect(stock.stock_plan_id).toBe('plan');
    const ex = txs.find((t) => t.object_type === 'TX_EQUITY_COMPENSATION_EXERCISE')!;
    expect([ex.quantity, ex.date, ex.security_id]).toEqual(['250000', '2026-12-23', grant.security_id]);
    // The import: the options still outstanding (750,000; the 250,000 exercised shares are a holder row, as the
    // package's stock issuance says). 250,000 was exactly the 12/48 vested on 2026-01-01, so the remaining
    // schedule is the original shifted to that month: 36 months from 2026-01-01, each month 750,000 / 36.
    expect(back.capTable!.optionGrants).toEqual([
      { holder: 'Alice', shares: 750_000, strikePrice: 0.1, kind: 'employee', grantDate: '2026-01-01', totalMonths: 36 },
    ]);
    expect(back.notes.join('\n')).toMatch(/1 vesting grant with exercised shares: the outstanding options keep the rest of the schedule/);
    expect(back.capTable!.optionsGranted).toBe(750_000);
    expect(back.capTable!.optionPoolAvailable).toBe(1_000_000);
    expect(back.capTable!.holders.map((h) => [h.name, h.kind, h.shares])).toEqual([
      ['Founders', 'founder', 8_000_000],
      ['Alice', 'employee', 250_000],
    ]);
    // As of 2026-07-01 (18 months, 375,000 vested): the same cap table and exit as the original.
    const before = { ...capTable, asOf: '2026-07-01' };
    const after = { ...imported, asOf: '2026-07-01' };
    const rb = computeCapTable(before);
    const ra = computeCapTable(after);
    // 2026-07-01 is 6 months into the remaining 36-month schedule: 750,000 x 6 / 36 = 125,000 vested (the same as
    // 375,000 vested of the original grant less the 250,000 exercised), 625,000 unvested.
    expect(ra.optionGrants[0]).toMatchObject({ exercised: 0, vested: 125_000, unvested: 625_000, vestedUnexercised: 125_000 });
    expect(ra.totalAfter).toBe(rb.totalAfter);
    expect(ra.rows.map((r) => [r.name, r.kind, r.sharesAfter, r.pctAfter])).toEqual(rb.rows.map((r) => [r.name, r.kind, r.sharesAfter, r.pctAfter]));
    expect(exitShape(after)).toEqual(exitShape(before));
    // At a $10M exit: the spread is on the 125,000 vested unexercised options only (payouts + strike cash = exit).
    const w = exitWaterfall(ra, 10_000_000, { breakpoints: false });
    const opt = w.payouts.find((p) => p.name === 'Alice (options)')!;
    expect(opt.payout).toBeCloseTo(125_000 * (w.commonPricePerShare - 0.1), 6);
    expect(w.strikeCash).toBeCloseTo(12_500, 9);
    expect(w.payouts.reduce((a, p) => a + p.payout, 0) + w.strikeCash).toBeCloseTo(10_000_000, 6);
  });

  it('a grant without vesting is exported without vestings and round trips as before', () => {
    const capTable: CapTableInput = { holders: founders, optionGrants: [{ holder: 'Bob', shares: 500_000, strikePrice: 0.5 }] };
    const { e, back } = roundTrip(capTable);
    const grant = itemsOf(e, 'Transactions.ocf.json').find((t) => t.object_type === 'TX_EQUITY_COMPENSATION_ISSUANCE')!;
    expect(grant.vestings).toBeUndefined();
    expect(grant.date).toBe('2026-12-23');
    expect(back.capTable!.optionGrants).toEqual([{ holder: 'Bob', shares: 500_000, strikePrice: 0.5, kind: 'employee' }]);
  });

  it('a strike-0 vesting grant keeps its schedule (not folded into the plain total)', () => {
    const capTable: CapTableInput = { holders: founders, optionGrants: [{ ...aliceVesting, strikePrice: 0 }] };
    const { back, imported } = roundTrip(capTable);
    expect(back.capTable!.optionGrants).toEqual([
      { holder: 'Alice', shares: 1_000_000, strikePrice: 0, kind: 'employee', grantDate: '2025-01-01', totalMonths: 48, cliffMonths: 12 },
    ]);
    expect(computeCapTable({ ...imported, asOf: '2026-07-01' }).optionGrants[0]).toMatchObject({ vested: 375_000, unvested: 625_000 });
  });

  it('a non-monthly vestings schedule is read without vesting, with a note', () => {
    const capTable: CapTableInput = { holders: founders, optionGrants: [aliceVesting] };
    const e = exportOcf({ company: { name: 'Co', currency: 'USD' }, capTable }, AT);
    const files = e.files.map((f) => {
      if (f.name !== 'Transactions.ocf.json') return { name: f.name, text: f.text };
      const doc = JSON.parse(f.text) as { items: Array<Record<string, any>> };
      for (const t of doc.items) {
        if (t.object_type === 'TX_EQUITY_COMPENSATION_ISSUANCE') t.vestings = [{ date: '2026-01-01', amount: '333333' }, { date: '2027-01-01', amount: '333333' }, { date: '2028-01-01', amount: '333334' }];
      }
      return { name: f.name, text: JSON.stringify(doc) };
    });
    const back = importOcf(files);
    expect(back.errors).toEqual([]);
    expect(back.capTable!.optionGrants).toEqual([{ holder: 'Alice', shares: 1_000_000, strikePrice: 0.1, kind: 'employee' }]);
    expect(back.notes.join('\n')).toMatch(/1 option grant had a vestings schedule that is not monthly \(or does not add up to the grant\); imported without vesting/);
  });
});
