/**
 * Option grants through OCF, round trip (2026-12-23, round 27).
 *
 * Round 26 left OCF import reading the unexercised options as the plain total with no strike, so a package
 * exported after an exercise came back with the same holders, shares, options total and pool but without the
 * strike: the exit paid the options as common stock instead of their spread. Now:
 * - the export writes each grant for its whole shares at its strike, and the exercised shares as an OCF exercise
 *   of the grant (`TX_EQUITY_COMPENSATION_EXERCISE`) resulting in common stock issued from the plan at the strike;
 * - the import reads each outstanding option grant with its holder and exercise price into `optionGrants` (the
 *   options still outstanding: exercised shares are the package's issued stock, already shareholder rows), so
 *   export -> import -> computeCapTable -> exitPayouts gives the same numbers, before and after a priced round.
 *
 * Every expected number is worked out by hand in the comments.
 */
import { describe, expect, it } from 'vitest';
import {
  computeCapTable,
  computeRoundPath,
  exitPayoutFn,
  exitPayouts,
  exitWaterfall,
  exportOcf,
  importOcf,
  type CapTableInput,
  type OcfExport,
  type OcfFileInput,
} from '../src/index';
import { validateOcfFile } from './ocf/schema';

const founders = [{ id: 'f', name: 'Founders', kind: 'founder' as const, shares: 8_000_000 }];
const AT = { asOf: '2026-12-23', generatedAt: '2026-12-23T01:00:00Z' };
const EXITS = [0, 1_000_000, 5_000_000, 10_000_000, 25_000_000, 60_000_000, 200_000_000];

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

/** Exit payouts as [holder, takes, strike, payout] at each exit, and the strike cash with them. */
const exitShape = (input: CapTableInput) => {
  const r = computeCapTable(input);
  return EXITS.map((exit) => {
    const w = exitWaterfall(r, exit, { breakpoints: false });
    return [exit, w.strikeCash, w.payouts.map((p) => [p.name, p.takes, p.strike ?? null, Math.round(p.payout * 1e6) / 1e6])];
  });
};

describe('option grants round trip through OCF: export, import, exit payouts', () => {
  it('after a partial exercise the grant comes back with its strike and the exit pays the same spread', () => {
    // Founders 8M, pool 1M, Alice 1M options at $0.10, 400,000 exercised.
    const capTable: CapTableInput = {
      holders: founders,
      optionPoolAvailable: 1_000_000,
      optionGrants: [{ id: 'g1', holder: 'Alice', shares: 1_000_000, strikePrice: 0.1, exercised: 400_000 }],
    };
    const { back, imported } = roundTrip(capTable);
    // The package: the whole grant 1,000,000 at 0.10; an exercise of 400,000 into 400,000 common shares from the
    // plan at 0.10; the plan reserves 1,000,000 + 1,000,000 = 2,000,000.
    expect(back.capTable!.optionGrants).toEqual([{ holder: 'Alice', shares: 600_000, strikePrice: 0.1, kind: 'employee' }]);
    expect(back.capTable!.optionsGranted).toBe(600_000);
    expect(back.capTable!.optionPoolAvailable).toBe(1_000_000);
    expect(back.capTable!.holders.map((h) => [h.name, h.kind, h.shares])).toEqual([
      ['Founders', 'founder', 8_000_000],
      ['Alice', 'employee', 400_000],
    ]);
    expect(back.notes.join('\n')).toMatch(/Option grants: 1 imported with its holder and strike price \(each is the options still outstanding; the 400,000 shares exercised under them are already shareholder rows\)/);
    // The same cap table numbers and the same exit at every value (and the same payout curve).
    const before = computeCapTable(capTable);
    const after = computeCapTable(imported);
    expect(after.totalAfter).toBe(before.totalAfter);
    expect(after.rows.map((r) => [r.name, r.kind, r.sharesAfter, r.pctAfter])).toEqual(before.rows.map((r) => [r.name, r.kind, r.sharesAfter, r.pctAfter]));
    expect(exitShape(imported)).toEqual(exitShape(capTable));
    const curveBefore = exitPayoutFn(before);
    const curveAfter = exitPayoutFn(after);
    for (const x of EXITS) expect(curveAfter(x)).toEqual(curveBefore(x));
    // Hand-check at $10M: p = 10/9; Founders 8,888,888.89; Alice common 444,444.44; Alice options 600,000 x (10/9 -
    // 0.10) = 606,666.67; strike cash 60,000; payouts 9,940,000 + 60,000 = $10M.
    const w = exitWaterfall(after, 10_000_000, { breakpoints: false });
    const pay = (name: string) => w.payouts.find((p) => p.name === name)!.payout;
    expect(pay('Founders')).toBeCloseTo(8_888_888.89, 2);
    expect(pay('Alice')).toBeCloseTo(444_444.44, 2);
    expect(pay('Alice (options)')).toBeCloseTo(606_666.67, 2);
    expect(w.strikeCash).toBeCloseTo(60_000, 6);
    expect(w.payouts.reduce((s, p) => s + p.payout, 0) + w.strikeCash).toBeCloseTo(10_000_000, 6);
  });

  it('after an exercise and a priced round (Seed $8M pre / $2M, 10% pool) the round and the exit after it are the same', () => {
    // Seed: total 10M before, 10% pool top-up; price 7/9 = 0.7778; total after 12,857,142.86. Exercised shares
    // (Alice 400,000 common) are diluted by the round; the unexercised 600,000 options keep their $0.10 strike.
    const capTable: CapTableInput = {
      holders: founders,
      optionPoolAvailable: 1_000_000,
      optionGrants: [{ id: 'g1', holder: 'Alice', shares: 1_000_000, strikePrice: 0.1, exercised: 400_000 }],
      round: { name: 'Seed', investor: 'Seed fund', preMoney: 8_000_000, investment: 2_000_000, targetPoolPct: 10 },
    };
    const { imported } = roundTrip(capTable);
    // OCF does not carry the modelled round: an import keeps the workspace's round, so the round is put back.
    const withRound: CapTableInput = { ...imported, round: capTable.round };
    const before = computeCapTable(capTable);
    const after = computeCapTable(withRound);
    expect(after.pricePerShare).toBeCloseTo(before.pricePerShare!, 12);
    expect(after.totalBefore).toBe(before.totalBefore);
    expect(after.totalAfter).toBeCloseTo(before.totalAfter, 6);
    expect(after.rows.map((r) => [r.name, r.kind, r.sharesAfter, r.pctAfter])).toEqual(before.rows.map((r) => [r.name, r.kind, r.sharesAfter, r.pctAfter]));
    expect(exitShape(withRound)).toEqual(exitShape(capTable));
    // Hand-check at $20M after Seed: p = 140/81 = 1.7284; Founders 13.83M; Alice common 691K; Alice options 977K;
    // strike cash $60,000; Seed fund 4.44M.
    const w = exitWaterfall(after, 20_000_000, { breakpoints: false });
    const pay = (name: string) => w.payouts.find((p) => p.name === name)!.payout;
    expect(pay('Founders')).toBeCloseTo(13_827_160.49, 0);
    expect(pay('Alice')).toBeCloseTo(691_358.02, 0);
    expect(pay('Alice (options)')).toBeCloseTo(977_037.04, 0);
    expect(w.strikeCash).toBeCloseTo(60_000, 6);
  });

  it('after an exercise, a Seed round and a later Series A, the exit after the last round is the same', () => {
    // Seed: $2M at $8M pre, 10% pool (price 7/9). Series A: $6M at $24M pre on the post-Seed shares (a 15% pool).
    const capTable: CapTableInput = {
      holders: founders,
      optionPoolAvailable: 1_000_000,
      optionGrants: [{ id: 'g1', holder: 'Alice', shares: 1_000_000, strikePrice: 0.1, exercised: 400_000 }],
      round: { name: 'Seed', investor: 'Seed fund', preMoney: 8_000_000, investment: 2_000_000, targetPoolPct: 10 },
      laterRounds: [{ name: 'Series A', investor: 'A fund', preMoney: 24_000_000, investment: 6_000_000, targetPoolPct: 15 }],
    };
    const { imported } = roundTrip(capTable);
    const pathBefore = computeRoundPath({ ...capTable, currency: 'USD' });
    const pathAfter = computeRoundPath({ ...imported, round: capTable.round, laterRounds: capTable.laterRounds });
    expect(pathAfter.results.map((r) => [r.roundName, r.pricePerShare, r.totalAfter])).toEqual(pathBefore.results.map((r) => [r.roundName, r.pricePerShare, r.totalAfter]));
    for (const exit of EXITS) {
      const wb = exitWaterfall(pathBefore.final, exit, { breakpoints: false });
      const wa = exitWaterfall(pathAfter.final, exit, { breakpoints: false });
      expect(wa.strikeCash).toBeCloseTo(wb.strikeCash, 6);
      expect(wa.payouts.map((p) => [p.name, p.takes, p.strike ?? null, Math.round(p.payout * 1e6) / 1e6])).toEqual(
        wb.payouts.map((p) => [p.name, p.takes, p.strike ?? null, Math.round(p.payout * 1e6) / 1e6]),
      );
    }
    // The unexercised 600,000 options carry their $0.10 strike through both rounds into the exit.
    const opt = pathAfter.final.optionGrants[0]!;
    expect([opt.holder, opt.unexercised, opt.strikePrice]).toEqual(['Alice', 600_000, 0.1]);
  });

  it('with no exercise the grant comes back whole, and no exercise or exercised issuance is written', () => {
    const capTable: CapTableInput = { holders: founders, optionGrants: [{ id: 'g1', holder: 'Alice', shares: 1_000_000, strikePrice: 0.1 }] };
    const { e, back, imported } = roundTrip(capTable);
    const tx = itemsOf(e, 'Transactions.ocf.json');
    expect(tx.filter((t) => t.object_type === 'TX_EQUITY_COMPENSATION_EXERCISE')).toEqual([]);
    expect(tx.filter((t) => t.object_type === 'TX_STOCK_ISSUANCE')).toHaveLength(1); // Founders only
    expect(back.capTable!.optionGrants).toEqual([{ holder: 'Alice', shares: 1_000_000, strikePrice: 0.1, kind: 'employee' }]);
    expect(back.capTable!.optionPoolAvailable).toBe(0);
    expect(exitShape(imported)).toEqual(exitShape(capTable));
    // $10M exit: p = 10/9; Alice's options pay 1,000,000 x (10/9 - 0.10) = 1,011,111.11; strike cash $100,000.
    const w = exitWaterfall(computeCapTable(imported), 10_000_000, { breakpoints: false });
    expect(w.payouts.find((p) => p.name === 'Alice (options)')!.payout).toBeCloseTo(1_011_111.11, 2);
    expect(w.strikeCash).toBeCloseTo(100_000, 6);
  });

  it('an older package (the unexercised grant and the exercised stock, with no exercise transaction) still imports the grant with its strike', () => {
    // The round-26 export shape: an OPTION grant for 600,000 at 0.10 and the 400,000 exercised shares as plan stock
    // at 0.10, with no TX_EQUITY_COMPENSATION_EXERCISE.
    const capTable: CapTableInput = {
      holders: founders,
      optionPoolAvailable: 1_000_000,
      optionGrants: [{ id: 'g1', holder: 'Alice', shares: 1_000_000, strikePrice: 0.1, exercised: 400_000 }],
    };
    const e = exportOcf({ company: { name: 'Co', currency: 'USD' }, capTable }, AT);
    const tx = itemsOf(e, 'Transactions.ocf.json').filter((t) => t.object_type !== 'TX_EQUITY_COMPENSATION_EXERCISE');
    const opt = tx.find((t) => t.object_type === 'TX_EQUITY_COMPENSATION_ISSUANCE')!;
    opt.quantity = '600000';
    const files: OcfFileInput[] = e.files.map((f) => (f.name === 'Transactions.ocf.json' ? { name: f.name, json: { file_type: 'OCF_TRANSACTIONS_FILE', items: tx } } : { name: f.name, text: f.text }));
    const back = importOcf(files);
    expect(back.errors).toEqual([]);
    expect(back.capTable!.holders.map((h) => [h.name, h.shares])).toEqual([['Founders', 8_000_000], ['Alice', 400_000]]);
    expect(back.capTable!.optionGrants).toEqual([{ holder: 'Alice', shares: 600_000, strikePrice: 0.1, kind: 'employee' }]);
    expect(back.capTable!.optionPoolAvailable).toBe(1_000_000);
    expect(exitShape({ ...back.capTable!, currency: 'USD' })).toEqual(exitShape(capTable));
  });

  it('a grant holder who is also a shareholder: OCF has one stakeholder per name, so the exercised shares merge into that holder; the totals and the exit stay the same', () => {
    // Alice is a founder with 4M shares and holds 1M options at $0.10, 400,000 exercised. The export gives her one
    // stakeholder: the exercised 400,000 joins her common stock (4.4M founder) and the grant is Alice 600,000 at
    // 0.10. Fully diluted 8M + 4M + 1M = 13M. Exit at $10M: p = 10/13 = 0.7692; Alice's 4.4M common (4M founder +
    // 400,000 exercised) = 3,384,615.38; Founders 8M = 6,153,846.15; Alice's options 600,000 x (10/13 - 0.10) =
    // 401,538.46; strike cash $60,000 (payouts 9,940,000 + 60,000 = $10M).
    const capTable: CapTableInput = {
      holders: [...founders, { id: 'a', name: 'Alice', kind: 'founder', shares: 4_000_000 }],
      optionGrants: [{ id: 'g1', holder: 'Alice', shares: 1_000_000, strikePrice: 0.1, exercised: 400_000 }],
    };
    const { back, imported } = roundTrip(capTable);
    expect(back.capTable!.holders.map((h) => [h.name, h.kind, h.shares])).toEqual([
      ['Founders', 'founder', 8_000_000],
      ['Alice', 'founder', 4_400_000],
    ]);
    expect(back.capTable!.optionGrants).toEqual([{ holder: 'Alice', shares: 600_000, strikePrice: 0.1, kind: 'founder' }]);
    const before = computeCapTable(capTable);
    const after = computeCapTable(imported);
    expect(after.totalAfter).toBe(before.totalAfter);
    // Same total paid to each name and the same strike cash at every exit (the rows differ: one Alice row, not two).
    for (const exit of EXITS) {
      const wb = exitWaterfall(before, exit, { breakpoints: false });
      const wa = exitWaterfall(after, exit, { breakpoints: false });
      expect(wa.strikeCash).toBeCloseTo(wb.strikeCash, 6);
      const sum = (w: typeof wa) => Object.fromEntries([...new Set(w.payouts.map((p) => p.name))].map((n) => [n, w.payouts.filter((p) => p.name === n).reduce((s, p) => s + p.payout, 0)]));
      const sa = sum(wa);
      const sb = sum(wb);
      expect(Object.keys(sa).sort()).toEqual(Object.keys(sb).sort());
      for (const n of Object.keys(sb)) expect(Math.abs(sa[n]! - sb[n]!)).toBeLessThan(1e-6 * Math.max(1, exit));
    }
    const at10 = exitPayouts(after, 10_000_000);
    expect(at10.find((p) => p.name === 'Alice' && p.kind === 'founder')!.payout).toBeCloseTo(3_384_615.38, 2);
    expect(at10.find((p) => p.name === 'Alice (options)')!.payout).toBeCloseTo(401_538.46, 2);
    expect(at10.find((p) => p.name === 'Founders')!.payout).toBeCloseTo(6_153_846.15, 2);
  });
});

describe('option grants read from packages FounderKit did not write', () => {
  it('the OCF tutorial "Issuing Options": the 75,000 options left at $0.10 are a grant with a strike', async () => {
    const { readFileSync, readdirSync } = await import('node:fs');
    const path = await import('node:path');
    const { fileURLToPath } = await import('node:url');
    const d = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures', 'ocf', 'spec-1.2.1', 'tutorials', 'options');
    const files = readdirSync(d)
      .filter((f) => f.endsWith('.json'))
      .map((f) => ({ name: f, text: readFileSync(path.join(d, f), 'utf8') }));
    const r = importOcf(files);
    expect(r.ok).toBe(true);
    // 100,000 granted at $0.10, 25,000 exercised (the exercise names a security the package does not contain, so
    // the 25,000 common shares are the separate issuance): the grant is the 75,000 left.
    expect(r.capTable!.optionGrants).toEqual([{ holder: 'Jim Jangles', shares: 75_000, strikePrice: 0.1, kind: 'other' }]);
    expect(r.capTable!.optionsGranted).toBe(75_000);
    expect(r.totals.optionGrants).toBe(1);
    // Before the round the grant is paid its spread, not the common price: 7.9M pool, 5,000 preferred, 25,000
    // common, 75,000 options at $0.10.
    const cap = computeCapTable({ ...r.capTable!, currency: 'USD' });
    const w = exitWaterfall(cap, 10_000_000, { breakpoints: false });
    const opt = w.payouts.find((p) => p.kind === 'options')!;
    expect([opt.name, opt.takes, opt.strike]).toEqual(['Jim Jangles (options)', 'options', 0.1]);
    expect(opt.payout).toBeCloseTo(75_000 * (w.commonPricePerShare - 0.1), 6);
    expect(w.strikeCash).toBeCloseTo(7_500, 6);
  });

  it('the seed-to-a package: two option grants at $0.10 and an RSU at strike 0; the pool and totals are unchanged', async () => {
    const { readFileSync, readdirSync } = await import('node:fs');
    const path = await import('node:path');
    const { fileURLToPath } = await import('node:url');
    const d = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures', 'ocf', 'founderkit', 'seed-to-a');
    const files = readdirSync(d)
      .filter((f) => f.endsWith('.json'))
      .map((f) => ({ name: f, text: readFileSync(path.join(d, f), 'utf8') }));
    const r = importOcf(files);
    expect(r.ok).toBe(true);
    // Alan: op-1 300,000 at 0.10 with 50,000 exercised (250,000 left) + an RSU of 10,000; Katherine: op-2 200,000
    // with 80,000 forfeited and 120,000 reissued as op-3, at 0.10 -> 120,000.
    expect(r.capTable!.optionGrants).toEqual([
      { holder: 'Alan Turing', shares: 250_000, strikePrice: 0.1, kind: 'employee' },
      { holder: 'Alan Turing', shares: 10_000, strikePrice: 0, kind: 'employee' },
      { holder: 'Katherine Johnson', shares: 120_000, strikePrice: 0.1, kind: 'employee' },
    ]);
    expect(r.capTable!.optionsGranted).toBe(380_000);
    expect(r.capTable!.optionPoolAvailable).toBe(1_025_000);
    expect(r.notes.join('\n')).toMatch(/10,000 of the granted awards are RSUs; FounderKit counts them with options \(both are fully diluted shares\); imported as option grants at strike 0/);
    expect(r.notes.join('\n')).toMatch(/Option grants: 3 imported with their holder and strike price/);
    // The RSU at strike 0 is paid as common stock; the two options at 0.10 pay their spread and $37,000 strike cash.
    const cap = computeCapTable({ ...r.capTable!, currency: 'USD' });
    const w = exitWaterfall(cap, 50_000_000, { breakpoints: false });
    expect(w.strikeCash).toBeCloseTo(370_000 * 0.1, 6);
    expect(w.payouts.find((p) => p.name === 'Alan Turing (options)' && p.takes === 'common')!.strike).toBeUndefined();
  });

  it('the Acme Holdings sample: Emily\'s three grants at $1, $5 and $7; her exercised shares stay her common row', async () => {
    const { readFileSync, readdirSync } = await import('node:fs');
    const path = await import('node:path');
    const { fileURLToPath } = await import('node:url');
    const d = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures', 'ocf', 'ocf-tools', 'acme_holdings_limited');
    const files = readdirSync(d)
      .filter((f) => f.endsWith('.json'))
      .map((f) => ({ name: f, text: readFileSync(path.join(d, f), 'utf8') }));
    const r = importOcf(files);
    expect(r.ok).toBe(true);
    // eci_01 360,000 at $1.00 less 2,000 exercised = 358,000; eci_02 480,000 at $5.00; eci_03 240,000 at $7.00.
    expect(r.capTable!.optionGrants).toEqual([
      { holder: 'Emily Eliza Employee', shares: 358_000, strikePrice: 1, kind: 'other' },
      { holder: 'Emily Eliza Employee', shares: 480_000, strikePrice: 5, kind: 'other' },
      { holder: 'Emily Eliza Employee', shares: 240_000, strikePrice: 7, kind: 'other' },
    ]);
    expect(r.capTable!.optionsGranted).toBe(1_078_000);
  });

  it('a package whose only option grants are at strike 0 (or the export\'s placeholder for a plain total) imports as the plain total', () => {
    // The sample company has optionsGranted 600,000 and no grants: the export writes one placeholder OPTION grant
    // at exercise price 0 to "Option holders (all grants)", and the import gives the plain total back, so the exit
    // row is "Options granted" as before.
    const e = exportOcf({ company: { name: 'Co', currency: 'USD' }, capTable: { holders: founders, optionsGranted: 600_000, optionPoolAvailable: 400_000 } }, AT);
    expect(validate(e)).toEqual(e.files.map((f) => [f.name, []]));
    const back = reimport(e);
    expect(back.capTable!.optionGrants).toEqual([]);
    expect(back.capTable!.optionsGranted).toBe(600_000);
    expect(back.capTable!.optionPoolAvailable).toBe(400_000);
    expect(back.notes.join('\n')).toMatch(/1 option grant is at strike 0; imported as the plain total \(strike-0 options pay as common stock in the exit\)/);
    const cap = computeCapTable({ ...back.capTable!, currency: 'USD' });
    expect(exitWaterfall(cap, 10_000_000).payouts.find((p) => p.name === 'Options granted')!.takes).toBe('common');
  });

  it('a grant with no exercise price is imported at strike 0 with a note; a malformed, negative or non-monetary price is refused', () => {
    const base = (): OcfFileInput[] => [
      {
        name: 'Stakeholders.ocf.json',
        json: { file_type: 'OCF_STAKEHOLDERS_FILE', items: [{ object_type: 'STAKEHOLDER', id: 's', name: { legal_name: 'Alice' }, stakeholder_type: 'INDIVIDUAL', current_relationships: ['EMPLOYEE'] }] },
      },
      { name: 'StockClasses.ocf.json', json: { file_type: 'OCF_STOCK_CLASSES_FILE', items: [{ object_type: 'STOCK_CLASS', id: 'common', name: 'Common', class_type: 'COMMON', default_id_prefix: 'CS-', initial_shares_authorized: '100000', votes_per_share: '1', seniority: '0' }] } },
      { name: 'StockPlans.ocf.json', json: { file_type: 'OCF_STOCK_PLANS_FILE', items: [{ object_type: 'STOCK_PLAN', id: 'plan', plan_name: 'Plan', initial_shares_reserved: '50000', stock_class_ids: ['common'] }] } },
      {
        name: 'Transactions.ocf.json',
        json: {
          file_type: 'OCF_TRANSACTIONS_FILE',
          items: [
            { object_type: 'TX_STOCK_ISSUANCE', id: 'i1', security_id: 'cs-1', custom_id: 'CS-1', date: '2026-01-01', stakeholder_id: 's', stock_class_id: 'common', share_price: { amount: '0', currency: 'USD' }, quantity: '1000', security_law_exemptions: [], stock_legend_ids: [] },
            { object_type: 'TX_EQUITY_COMPENSATION_ISSUANCE', id: 'o1', security_id: 'opt-1', custom_id: 'O1', date: '2026-01-01', stakeholder_id: 's', stock_plan_id: 'plan', stock_class_id: 'common', compensation_type: 'OPTION', quantity: '10000', expiration_date: null, termination_exercise_windows: [], security_law_exemptions: [] },
          ],
        },
      },
    ];
    const noPrice = importOcf(base());
    expect(noPrice.errors).toEqual([]);
    expect(noPrice.capTable!.optionGrants).toEqual([]); // strike 0 only -> plain total
    expect(noPrice.capTable!.optionsGranted).toBe(10_000);
    expect(noPrice.notes.join('\n')).toMatch(/1 option grant has no exercise price \(exercise_price\); imported at strike 0/);
    const withPrice = (price: unknown) => {
      const files = base();
      const tx = files.find((f) => f.name === 'Transactions.ocf.json')!.json as { items: Array<Record<string, unknown>> };
      tx.items[1]!.exercise_price = price;
      return importOcf(files);
    };
    expect(withPrice({ amount: '0.10', currency: 'USD' }).capTable!.optionGrants).toEqual([{ holder: 'Alice', shares: 10_000, strikePrice: 0.1, kind: 'employee' }]);
    // A strike above 1 trillion is clamped to it (FounderKit's bound), with a note.
    const huge = withPrice({ amount: '2000000000000', currency: 'USD' });
    expect(huge.errors).toEqual([]);
    expect(huge.capTable!.optionGrants[0]!.strikePrice).toBe(1e12);
    expect(huge.notes.join('\n')).toMatch(/above FounderKit's 1 trillion cap; clamped/);
    // A negative price, a price that is not a number and one that is not a Monetary amount are refused.
    expect(withPrice({ amount: '-1', currency: 'USD' }).errors.join('\n')).toMatch(/Option grant "opt-1" of Alice: the exercise price is negative/);
    expect(withPrice({ amount: 'cheap', currency: 'USD' }).errors.join('\n')).toMatch(/the amount "cheap" is not a number/);
    expect(withPrice('0.10').errors.join('\n')).toMatch(/the exercise price is not a Monetary amount/);
    expect(withPrice({ amount: '0.10', currency: 'USD' }).ok).toBe(true);
  });

  it('more than 200 grants (with a strike) is refused; 200 is accepted', () => {
    const mk = (n: number): OcfFileInput[] => {
      const items: Array<Record<string, unknown>> = [
        { object_type: 'TX_STOCK_ISSUANCE', id: 'i1', security_id: 'cs-1', custom_id: 'CS-1', date: '2026-01-01', stakeholder_id: 's', stock_class_id: 'common', share_price: { amount: '0', currency: 'USD' }, quantity: '1000', security_law_exemptions: [], stock_legend_ids: [] },
      ];
      for (let i = 0; i < n; i += 1) {
        items.push({
          object_type: 'TX_EQUITY_COMPENSATION_ISSUANCE', id: `o${i}`, security_id: `opt-${i}`, custom_id: `O${i}`, date: '2026-01-01', stakeholder_id: 's', stock_plan_id: 'plan', stock_class_id: 'common',
          compensation_type: 'OPTION', quantity: '100', exercise_price: { amount: '0.10', currency: 'USD' }, expiration_date: null, termination_exercise_windows: [], security_law_exemptions: [],
        });
      }
      return [
        { name: 'Stakeholders.ocf.json', json: { file_type: 'OCF_STAKEHOLDERS_FILE', items: [{ object_type: 'STAKEHOLDER', id: 's', name: { legal_name: 'Alice' }, stakeholder_type: 'INDIVIDUAL', current_relationships: ['EMPLOYEE'] }] } },
        { name: 'StockClasses.ocf.json', json: { file_type: 'OCF_STOCK_CLASSES_FILE', items: [{ object_type: 'STOCK_CLASS', id: 'common', name: 'Common', class_type: 'COMMON', default_id_prefix: 'CS-', initial_shares_authorized: '100000', votes_per_share: '1', seniority: '0' }] } },
        { name: 'StockPlans.ocf.json', json: { file_type: 'OCF_STOCK_PLANS_FILE', items: [{ object_type: 'STOCK_PLAN', id: 'plan', plan_name: 'Plan', initial_shares_reserved: String(n * 100), stock_class_ids: ['common'] }] } },
        { name: 'Transactions.ocf.json', json: { file_type: 'OCF_TRANSACTIONS_FILE', items } },
      ];
    };
    expect(importOcf(mk(200)).errors).toEqual([]);
    expect(importOcf(mk(200)).capTable!.optionGrants).toHaveLength(200);
    const over = importOcf(mk(201));
    expect(over.ok).toBe(false);
    expect(over.errors.join('\n')).toMatch(/The package has 201 option grants; FounderKit holds up to 200/);
  });
});
