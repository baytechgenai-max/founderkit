/**
 * Option vesting (2026-12-23, round 29): grantDate, totalMonths, cliffMonths, monthly vesting.
 *
 * The model: with totalMonths set, 1/totalMonths of the grant vests each month from grantDate; nothing vests
 * before cliffMonths months, when the first cliffMonths all vest. Vesting is measured at the priced round's
 * closeDate, else the exit date, else asOf. Vested shares round down to whole shares. The unvested part is not
 * exercisable and is not paid at an exit: the exit waterfall pays only the vested unexercised options. A grant
 * without totalMonths is fully vested, as before. Every number below is worked out by hand in the comments.
 */
import { describe, expect, it } from 'vitest';
import {
  addMonths,
  calendarMonthsBetween,
  computeCapTable,
  computeRoundPath,
  exitPayouts,
  exitWaterfall,
  optionExerciseCash,
  vestedShares,
} from '../src/index';

const founders = [{ id: 'f', name: 'Founders', kind: 'founder' as const, shares: 8_000_000 }];
const alice = { id: 'g1', holder: 'Alice', shares: 1_000_000, strikePrice: 0.1, grantDate: '2025-01-01', totalMonths: 48, cliffMonths: 12 };

describe('vesting schedule (vestedShares)', () => {
  it('1/48 a month after a 12-month cliff, floored to whole shares', () => {
    // Before the cliff: nothing.
    expect(vestedShares(1_000_000, alice, '2025-12-31')).toEqual({ vested: 0, unvested: 1_000_000, vestedMonths: 0 });
    // On the cliff date (12 months in): the 12 cliff months vest: 1,000,000 x 12 / 48 = 250,000.
    expect(vestedShares(1_000_000, alice, '2026-01-01')).toEqual({ vested: 250_000, unvested: 750_000, vestedMonths: 12 });
    // 13 months: 1,000,000 x 13 / 48 = 270,833.33 -> 270,833.
    expect(vestedShares(1_000_000, alice, '2026-02-01').vested).toBe(270_833);
    // 47 months: 979,166.67 -> 979,166; 48 months: all vested; later months cap at the grant.
    expect(vestedShares(1_000_000, alice, '2028-12-01').vested).toBe(979_166);
    expect(vestedShares(1_000_000, alice, '2029-01-01')).toEqual({ vested: 1_000_000, unvested: 0, vestedMonths: 48 });
    expect(vestedShares(1_000_000, alice, '2035-01-01')).toEqual({ vested: 1_000_000, unvested: 0, vestedMonths: 48 });
  });

  it('no cliff: 1/total a month from the first month; date clamped to month ends', () => {
    const g = { grantDate: '2025-01-31', totalMonths: 12, cliffMonths: 0 };
    // Month 1 is 2025-02-28 (January 31 + 1 month clamps to February's last day).
    expect(vestedShares(12_000, g, '2025-02-27')).toEqual({ vested: 0, unvested: 12_000, vestedMonths: 0 });
    expect(vestedShares(12_000, g, '2025-02-28')).toEqual({ vested: 1_000, unvested: 11_000, vestedMonths: 1 });
    // Month 2 is 2025-03-31 (January 31 + 2 months; March has 31 days), so the day before is still month 1.
    expect(vestedShares(12_000, g, '2025-03-30')).toEqual({ vested: 1_000, unvested: 11_000, vestedMonths: 1 });
    expect(vestedShares(12_000, g, '2025-03-31')).toEqual({ vested: 2_000, unvested: 10_000, vestedMonths: 2 });
    // A leap-year anniversary: 2024-02-29 + 12 months = 2025-02-28.
    expect(addMonths('2024-02-29', 12)).toBe('2025-02-28');
    expect(calendarMonthsBetween('2025-01-31', '2025-03-01')).toBe(1);
  });

  it('a cliff equal to the period vests all at the end; the date before grant date vests nothing', () => {
    expect(vestedShares(4_800, { grantDate: '2025-01-01', totalMonths: 12, cliffMonths: 12 }, '2025-12-31').vested).toBe(0);
    expect(vestedShares(4_800, { grantDate: '2025-01-01', totalMonths: 12, cliffMonths: 12 }, '2026-01-01').vested).toBe(4_800);
    expect(vestedShares(4_800, { grantDate: '2025-01-01', totalMonths: 12, cliffMonths: 0 }, '2024-06-01').vested).toBe(0);
  });

  it('priorExercised keeps the original schedule on a carried grant', () => {
    // Original 1M, 48 months, no cliff; 100,000 exercised at 12 months; carried: shares 900,000, prior 100,000.
    // At 24 months: vested base = 500,000; less 100,000 = 400,000 vested of the carried grant; unvested 500,000.
    expect(vestedShares(900_000, { grantDate: '2025-01-01', totalMonths: 48, cliffMonths: 0, priorExercised: 100_000 }, '2027-01-01')).toEqual({
      vested: 400_000,
      unvested: 500_000,
      vestedMonths: 24,
    });
  });
});

describe('vesting in the cap table', () => {
  it('reports vested and unvested per grant and in the totals; existing grants without vesting are all vested', () => {
    // Founders 8M, pool 1M, Alice 1M at $0.10 (48-month vesting, 12-month cliff, granted 2025-01-01), asOf 2026-01-01.
    const r = computeCapTable({ holders: founders, optionPoolAvailable: 1_000_000, optionGrants: [alice], asOf: '2026-01-01' });
    expect(r.optionGrants[0]).toMatchObject({
      vested: 250_000,
      unvested: 750_000,
      vestedUnexercised: 250_000,
      vesting: { grantDate: '2025-01-01', totalMonths: 48, cliffMonths: 12, asOf: '2026-01-01', vestedMonths: 12, priorExercised: 0 },
    });
    expect([r.optionsVested, r.optionsUnvested, r.optionsVestedUnexercised, r.vestingAsOf]).toEqual([250_000, 750_000, 250_000, '2026-01-01']);
    // Granted options (vested and unvested) are fully diluted: 8M + 1M options + 1M pool = 10M.
    expect(r.totalAfter).toBe(10_000_000);
    expect(r.rows.find((x) => x.id === 'options-granted')!.sharesAfter).toBe(1_000_000);
    expect(r.insights.join('\n')).toMatch(/Vesting: 250,000 vested and 750,000 unvested on 2026-01-01 \(granted 2025-01-01, 48-month monthly vesting with a 12-month cliff; 12 of 48 months in\)/);

    // A grant without vesting: all vested, vesting null, no vesting line.
    const plain = computeCapTable({ holders: founders, optionGrants: [{ holder: 'Bob', shares: 500_000, strikePrice: 0.5 }], asOf: '2026-01-01' });
    expect(plain.optionGrants[0]).toMatchObject({ vested: 500_000, unvested: 0, vestedUnexercised: 500_000, vesting: null });
    expect([plain.optionsVested, plain.optionsUnvested, plain.optionsVestedUnexercised, plain.vestingAsOf]).toEqual([500_000, 0, 500_000, null]);
    expect(plain.insights.join('\n')).not.toMatch(/Vesting:/);
    // Identical to the result without asOf (older callers).
    const plainNoDate = computeCapTable({ holders: founders, optionGrants: [{ holder: 'Bob', shares: 500_000, strikePrice: 0.5 }] });
    expect(plainNoDate.optionGrants).toEqual(plain.optionGrants);
  });

  it('without any date a vesting grant is treated as fully vested and warned', () => {
    const r = computeCapTable({ holders: founders, optionGrants: [alice] });
    expect(r.optionGrants[0]).toMatchObject({ vested: 1_000_000, unvested: 0, vesting: null });
    expect(r.vestingAsOf).toBeNull();
    expect(r.warnings.join('\n')).toMatch(/Option vesting needs a date to measure vested shares/);
  });

  it('the vesting date is the round close date, else the exit date, else asOf', () => {
    const base = { holders: founders, optionGrants: [alice], exitDate: '2026-06-01', asOf: '2026-03-01' };
    // asOf only: 14 months in -> 1,000,000 x 14 / 48 = 291,666.67 -> 291,666.
    expect(computeCapTable({ holders: founders, optionGrants: [alice], asOf: '2026-03-01' }).optionGrants[0]!.vested).toBe(291_666);
    // exitDate beats asOf: 17 months -> 354,166.67 -> 354,166.
    expect(computeCapTable(base).optionGrants[0]!.vested).toBe(354_166);
    // The round's closeDate beats both: 2026-01-01 -> 12 months -> 250,000.
    const withRound = computeCapTable({ ...base, round: { name: 'Seed', preMoney: 9_000_000, investment: 1_000_000, closeDate: '2026-01-01' } });
    expect(withRound.optionGrants[0]!.vested).toBe(250_000);
    expect(withRound.vestingAsOf).toBe('2026-01-01');
    expect(withRound.optionGrants[0]!.vesting!.asOf).toBe('2026-01-01');
    // A round without a closeDate falls back to the exit date.
    const noClose = computeCapTable({ ...base, round: { name: 'Seed', preMoney: 9_000_000, investment: 1_000_000 } });
    expect(noClose.optionGrants[0]!.vested).toBe(354_166);
  });
});

describe('exercise is limited to vested shares', () => {
  it('refuses an exercise above the vested shares with a clear message', () => {
    // 6 months in with a 12-month cliff: 0 vested.
    expect(() => computeCapTable({ holders: founders, optionGrants: [{ ...alice, exercised: 1 }], asOf: '2025-07-01' })).toThrow(
      /Option grant \(Alice\): cannot exercise 1 options; only 0 are vested on 2025-07-01 \(48-month vesting with a 12-month cliff, granted 2025-01-01\)\. Unvested options are not exercisable\./,
    );
    // 12 months in: 250,000 vested; 250,001 is refused, 250,000 is allowed.
    expect(() => computeCapTable({ holders: founders, optionGrants: [{ ...alice, exercised: 250_001 }], asOf: '2026-01-01' })).toThrow(
      /cannot exercise 250,001 options; only 250,000 are vested on 2026-01-01/,
    );
    const ok = computeCapTable({ holders: founders, optionGrants: [{ ...alice, exercised: 250_000 }], asOf: '2026-01-01' });
    expect(ok.optionGrants[0]).toMatchObject({ exercised: 250_000, vested: 250_000, unvested: 750_000, vestedUnexercised: 0, cashPaid: 25_000 });
    expect(ok.optionCash).toBe(25_000);
    expect(ok.optionsExercised).toBe(250_000);
    expect([ok.optionsVested, ok.optionsUnvested, ok.optionsVestedUnexercised]).toEqual([250_000, 750_000, 0]);
    // Founders 8M, Alice common 250,000 (exercised), options granted 750,000: total 9M.
    expect(ok.issuedSharesBefore).toBe(8_000_000);
    expect(ok.issuedSharesAfterExercise).toBe(8_250_000);
    expect(ok.totalAfter).toBe(9_000_000);
    expect(ok.rows.map((x) => [x.name, x.sharesAfter])).toEqual([['Founders', 8_000_000], ['Alice', 250_000], ['Options granted', 750_000]]);
    // The exit pays no spread on the exercised shares (they are common) and nothing on the 750,000 unvested options.
    const w = exitWaterfall(ok, 10_000_000, { breakpoints: false });
    expect(w.payouts.map((p) => [p.name, p.takes, Math.round(p.payout * 100) / 100])).toEqual([
      ['Founders', 'common', 9_696_969.7],
      ['Alice', 'common', 303_030.3],
    ]);
    expect(w.strikeCash).toBe(0);
  });

  it('a grant without vesting can still exercise any shares up to the grant', () => {
    const r = computeCapTable({ holders: founders, optionGrants: [{ holder: 'Bob', shares: 100_000, strikePrice: 1, exercised: 100_000 }] });
    expect(r.optionCash).toBe(100_000);
    expect(r.optionGrants[0]).toMatchObject({ vested: 100_000, vestedUnexercised: 0, vesting: null });
  });
});

describe('exit waterfall pays only vested unexercised options', () => {
  it('in the money: the spread is on the vested unexercised shares only, and payouts + strike cash = exit', () => {
    // Founders 8M, Alice 1M at $0.10, 48 months / 12 cliff, 2025-01-01, asOf 2026-07-01: 18 months -> 375,000 vested.
    const r = computeCapTable({ holders: founders, optionGrants: [alice], asOf: '2026-07-01' });
    expect(r.optionGrants[0]).toMatchObject({ vested: 375_000, unvested: 625_000, vestedUnexercised: 375_000 });
    // Total fully diluted 9M (all options count). Exit classes: Founders 8M common, Alice (options) 375,000 at strike 0.10.
    // Payouts + strike cash = exit: p x 8,000,000 + 375,000 x (p - 0.10) + 37,500 = 10,000,000 -> p x 8,375,000 = 10,000,000
    // -> p = 1.1940298507. Founders 8M x p = 9,552,238.81; Alice spread 375,000 x (p - 0.10) = 410,261.19; strike 37,500.
    const w = exitWaterfall(r, 10_000_000, { breakpoints: false });
    expect(w.commonPricePerShare).toBeCloseTo(10_000_000 / 8_375_000, 9);
    const byName = new Map(w.payouts.map((p) => [p.name, p]));
    expect(byName.get('Founders')!.payout).toBeCloseTo((8_000_000 * 10_000_000) / 8_375_000, 6);
    expect(byName.get('Alice (options)')!.payout).toBeCloseTo(375_000 * (10_000_000 / 8_375_000 - 0.1), 6);
    expect(byName.get('Alice (options)')!.takes).toBe('options');
    expect(byName.get('Alice (options)')!.inTheMoney).toBe(true);
    expect(w.strikeCash).toBeCloseTo(37_500, 9);
    expect(byName.get('Founders')!.payout + byName.get('Alice (options)')!.payout + w.strikeCash).toBeCloseTo(10_000_000, 6);
    // The unvested 625,000 options can be worth at most 625,000 x 1.1982 = 748,881.41: compare with no vesting.
    const noVest = computeCapTable({ holders: founders, optionGrants: [{ ...alice, totalMonths: undefined, cliffMonths: undefined }], asOf: '2026-07-01' });
    const wAll = exitWaterfall(noVest, 10_000_000, { breakpoints: false });
    expect(wAll.payouts.find((p) => p.name === 'Alice (options)')!.payout).toBeGreaterThan(byName.get('Alice (options)')!.payout);
    expect(wAll.strikeCash).toBeCloseTo(100_000, 9);
  });

  it('out of the money: vested unexercised options are paid nothing', () => {
    // Strike $2.00 above the common price: p with 8M common and 375,000 options out of the money = 10M / 8M = 1.25.
    const r = computeCapTable({ holders: founders, optionGrants: [{ ...alice, strikePrice: 2 }], asOf: '2026-07-01' });
    const w = exitWaterfall(r, 10_000_000, { breakpoints: false });
    expect(w.payouts.find((p) => p.name === 'Alice (options)')).toMatchObject({ takes: 'options', payout: 0, inTheMoney: false });
    expect(w.payouts.find((p) => p.name === 'Founders')!.payout).toBe(10_000_000);
    expect(w.strikeCash).toBe(0);
  });

  it('a strike-0 vesting grant is paid as common on its vested unexercised shares only', () => {
    // Founders 8M, Alice strike 0: exit class Alice (options) has no strike and takes common with 375,000 shares.
    // p = 10,000,000 / 8,375,000 = 1.1940298507; Founders 9,552,238.81; Alice 447,761.19.
    const r = computeCapTable({ holders: founders, optionGrants: [{ ...alice, strikePrice: 0 }], asOf: '2026-07-01' });
    const w = exitWaterfall(r, 10_000_000, { breakpoints: false });
    expect(w.payouts.find((p) => p.name === 'Alice (options)')!.payout).toBeCloseTo((375_000 * 10_000_000) / 8_375_000, 6);
    expect(w.payouts.find((p) => p.name === 'Founders')!.payout).toBeCloseTo((8_000_000 * 10_000_000) / 8_375_000, 6);
    expect(w.payouts.find((p) => p.name === 'Alice (options)')!.takes).toBe('common');
    expect(w.strikeCash).toBe(0);
  });

  it('all vested and exercised: no option exit class; exitPayouts agrees with the full waterfall', () => {
    const r = computeCapTable({ holders: founders, optionGrants: [{ ...alice, exercised: 1_000_000 }], asOf: '2030-01-01' });
    expect(r.optionGrants[0]).toMatchObject({ vested: 1_000_000, vestedUnexercised: 0 });
    expect(r.exit.some((c) => c.kind === 'options')).toBe(false);
    const w = exitWaterfall(r, 10_000_000, { breakpoints: false });
    expect(w.payouts.map((p) => p.name)).toEqual(['Founders', 'Alice']);
    expect(exitPayouts(r, 10_000_000)).toEqual(w.payouts);
  });
});

describe('later rounds keep the vesting schedule', () => {
  it('Seed at 12 months, Series A at 24: carried grant stays on the original dates', () => {
    // Founders 8M; Alice 1M at $0.10, 48 months, 12-month cliff, granted 2025-01-01, 100,000 exercised.
    // Seed: $1M at $9M pre, closeDate 2026-01-01 (12 months): vested 250,000 -> 100,000 exercised is allowed.
    //   S = 8M + 1M options = 9M, price 1.00, new shares 1M, total 10M.
    //   Issued: Founders 8M + Alice common 100,000; options 900,000; strip cash 10,000.
    // Series A: $2M at $18M pre, closeDate 2027-01-01 (24 months): before it 10M shares, price 1.80,
    //   2M / 1.80 = 1,111,111.11 new shares, total 11,111,111.11.
    //   Vesting at 24 months on the original grant: 1,000,000 x 24 / 48 = 500,000 total vested; 100,000 exercised
    //   before the carry -> carried grant (900,000 shares) is 400,000 vested, 500,000 unvested.
    const input = {
      holders: founders,
      optionGrants: [{ ...alice, exercised: 100_000 }],
      round: { name: 'Seed', preMoney: 9_000_000, investment: 1_000_000, closeDate: '2026-01-01' },
      laterRounds: [{ name: 'Series A', preMoney: 18_000_000, investment: 2_000_000, closeDate: '2027-01-01' }],
    };
    const path = computeRoundPath(input);
    const seed = path.results[0]!;
    expect(seed.optionGrants[0]).toMatchObject({ exercised: 100_000, vested: 250_000, unvested: 750_000, vestedUnexercised: 150_000 });
    expect([seed.totalAfter, seed.pricePerShare]).toEqual([10_000_000, 1]);
    const fin = path.final;
    expect(fin.roundName).toBe('Series A');
    expect(fin.pricePerShare).toBeCloseTo(1.8, 9);
    const g = fin.optionGrants[0]!;
    expect(g).toMatchObject({ shares: 900_000, exercised: 0, vested: 400_000, unvested: 500_000, vestedUnexercised: 400_000 });
    expect(g.vesting).toMatchObject({ grantDate: '2025-01-01', totalMonths: 48, cliffMonths: 12, asOf: '2027-01-01', vestedMonths: 24, priorExercised: 100_000 });
    expect(fin.optionCash).toBe(0);
    expect(fin.exit.find((c) => c.id === g.id)!.shares).toBe(400_000);
    // The exit after Series A pays the spread on 400,000 options; payouts + strike cash = exit.
    const w = exitWaterfall(fin, 50_000_000, { breakpoints: false });
    const opt = w.payouts.find((p) => p.name === 'Alice (options)')!;
    expect(opt.takes).toBe('options');
    expect(opt.inTheMoney).toBe(true);
    expect(opt.payout).toBeCloseTo(400_000 * (w.commonPricePerShare - 0.1), 6);
    expect(w.strikeCash).toBeCloseTo(40_000, 9);
    expect(w.payouts.reduce((a, p) => a + p.payout, 0) + w.strikeCash).toBeCloseTo(50_000_000, 4);
    // Carried a second time (a third round at 36 months): still the original schedule: 750,000 - 100,000 = 650,000.
    const path3 = computeRoundPath({
      ...input,
      laterRounds: [
        input.laterRounds[0]!,
        { name: 'Series B', preMoney: 40_000_000, investment: 5_000_000, closeDate: '2028-01-01' },
      ],
    });
    expect(path3.final.optionGrants[0]).toMatchObject({ vested: 650_000, unvested: 250_000, vestedUnexercised: 650_000 });
    expect(path3.final.optionGrants[0]!.vesting).toMatchObject({ vestedMonths: 36, priorExercised: 100_000 });
  });

  it('a round without a closeDate falls back to the input asOf', () => {
    const path = computeRoundPath({
      holders: founders,
      optionGrants: [alice],
      asOf: '2026-07-01',
      round: { name: 'Seed', preMoney: 9_000_000, investment: 1_000_000 },
    });
    expect(path.results[0]!.optionGrants[0]!.vested).toBe(375_000);
  });
});

describe('refusals and lenient exercise cash', () => {
  it('refuses invalid vesting fields with a sentence', () => {
    const base = { holders: founders };
    const bad = (g: Record<string, unknown>) => () => computeCapTable({ ...base, optionGrants: [{ holder: 'Alice', shares: 1_000, strikePrice: 1, ...g }], asOf: '2026-01-01' });
    expect(bad({ totalMonths: 4.5, grantDate: '2025-01-01' })).toThrow(/totalMonths must be a whole number of months from 1 to 600/);
    expect(bad({ totalMonths: 0.5, grantDate: '2025-01-01' })).toThrow(/totalMonths must be a whole number of months from 1 to 600/);
    expect(bad({ totalMonths: 601, grantDate: '2025-01-01' })).toThrow(/totalMonths must be a whole number of months from 1 to 600/);
    expect(bad({ totalMonths: 48 })).toThrow(/grantDate must be a YYYY-MM-DD date/);
    expect(bad({ totalMonths: 48, grantDate: '2025-02-30' })).toThrow(/grantDate must be a YYYY-MM-DD date/);
    expect(bad({ totalMonths: 48, grantDate: '0202-01-01' })).toThrow(/grantDate 0202-01-01 is outside 1970-01-01 to 2100-12-31/);
    expect(bad({ totalMonths: 48, grantDate: '2025-01-01', cliffMonths: 49 })).toThrow(/cliffMonths must be a whole number from 0 to totalMonths \(48\)/);
    expect(bad({ totalMonths: 48, grantDate: '2025-01-01', cliffMonths: -1 })).toThrow(/cliffMonths must be a whole number from 0 to totalMonths/);
    expect(bad({ cliffMonths: 12, grantDate: '2025-01-01' })).toThrow(/cliffMonths needs totalMonths/);
    expect(() => computeCapTable({ ...base, optionGrants: [alice], asOf: '2026-13-01' })).toThrow(/asOf must be a YYYY-MM-DD date/);
    expect(() => computeCapTable({ ...base, optionGrants: [alice], asOf: '0202-01-01' })).toThrow(/The as-of date 0202-01-01 is outside/);
    // totalMonths 0 or null = no vesting, allowed.
    const none = computeCapTable({ ...base, optionGrants: [{ holder: 'Bob', shares: 1_000, strikePrice: 1, totalMonths: 0 }], asOf: '2026-01-01' });
    expect(none.optionGrants[0]!.vested).toBe(1_000);
  });

  it('optionExerciseCash counts only vested exercised shares, and stays lenient', () => {
    // At 12 months 250,000 vested: 250,000 x 0.10 = 25,000.
    expect(optionExerciseCash({ optionGrants: [{ ...alice, exercised: 250_000 }], asOf: '2026-01-01' })).toBe(25_000);
    // Lenient: 400,000 exercised with 250,000 vested counts the vested part only.
    expect(optionExerciseCash({ optionGrants: [{ ...alice, exercised: 400_000 }], asOf: '2026-01-01' })).toBe(25_000);
    // The round close date is used when given.
    expect(
      optionExerciseCash({
        optionGrants: [{ ...alice, exercised: 400_000 }],
        round: { name: 'Seed', preMoney: 9_000_000, investment: 1_000_000, closeDate: '2026-07-01' },
        asOf: '2026-01-01',
      }),
    ).toBe(37_500);
    // No date or bad fields: treated as fully vested (no throw).
    expect(optionExerciseCash({ optionGrants: [{ ...alice, exercised: 400_000 }] })).toBe(40_000);
    expect(optionExerciseCash({ optionGrants: [{ ...alice, exercised: 400_000, totalMonths: 'x' as never }], asOf: '2026-01-01' })).toBe(40_000);
    expect(optionExerciseCash(null)).toBe(0);
  });
});
