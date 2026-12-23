/**
 * Option vesting in the tool schemas, the store and the assistant's text (2026-12-23, round 29): grantDate,
 * totalMonths and cliffMonths on an option grant; vesting measured at the round close date, else the exit date,
 * else today; vested/unvested shown in the text.
 */
import { describe, expect, it } from 'vitest';
import { canonicalField, repairWorkspace } from '../src/store';
import { exitLines, summarize } from '../src/summaries';
import { capTableShape, describeIssue, modelInput, sectionSchemas } from '../src/tools/schemas';
import type { Workspace } from '../src/store';

const ws = (capTable: Workspace['capTable']): Workspace =>
  ({
    company: { name: 'Co', currency: 'USD' },
    runway: { cash: 0 },
    capTable,
    metrics: {},
    pipeline: { investors: [] },
    updates: { draft: null, sent: [] },
  }) as unknown as Workspace;

// Founders 8M; Alice 1M options at $0.10, 48-month monthly vesting with a 12-month cliff, granted 2025-01-01.
const alice = { id: 'g1', holder: 'Alice', shares: 1_000_000, strikePrice: 0.1, grantDate: '2025-01-01', totalMonths: 48, cliffMonths: 12 };
const vesting: Workspace['capTable'] = {
  holders: [{ id: 'f', name: 'Founders', kind: 'founder', shares: 8_000_000 }],
  optionGrants: [alice],
};

describe('vesting in the tool schemas', () => {
  const model = modelInput(capTableShape);

  it('accepts grantDate, totalMonths and cliffMonths for the model and the view', () => {
    expect(model.safeParse({ optionGrants: [alice] }).success).toBe(true);
    expect(model.safeParse({ optionGrants: [{ holder: 'Alice', shares: 1_000, strikePrice: 0.1, grantDate: '2025-01-01', totalMonths: 48 }] }).success).toBe(true);
    expect(model.safeParse({ optionGrants: [{ holder: 'Alice', shares: 1_000, strikePrice: 0.1, grantDate: '2025-01-01', totalMonths: 48, cliffMonths: 0 }] }).success).toBe(true);
    expect(model.safeParse({ optionGrants: [{ holder: 'Alice', shares: 1_000, strikePrice: 0.1, totalMonths: 0 }] }).success).toBe(true);
    // The view holds a row while it is being filled in.
    expect(sectionSchemas.capTable.safeParse({ optionGrants: [{ holder: '', shares: 0, strikePrice: 0, grantDate: '', totalMonths: 0, cliffMonths: 0 }] }).success).toBe(true);
    expect(sectionSchemas.capTable.safeParse({ optionGrants: [alice] }).success).toBe(true);
  });

  it('refuses incomplete or out-of-range vesting, naming the field and saying why', () => {
    const bad = (row: unknown) => describeIssue(model.safeParse({ optionGrants: [row] }).error!.issues[0]);
    const g = { holder: 'Alice', shares: 1_000, strikePrice: 0.1 };
    expect(bad({ ...g, totalMonths: 48 })).toContain('optionGrants.0.grantDate');
    expect(bad({ ...g, totalMonths: 48 })).toContain('grantDate is needed when totalMonths is set');
    expect(bad({ ...g, grantDate: '2025-02-30', totalMonths: 48 })).toContain('optionGrants.0.grantDate');
    expect(bad({ ...g, grantDate: '2025-01-01', totalMonths: 4.5 })).toContain('optionGrants.0.totalMonths');
    expect(bad({ ...g, grantDate: '2025-01-01', totalMonths: 601 })).toContain('optionGrants.0.totalMonths');
    expect(bad({ ...g, grantDate: '2025-01-01', cliffMonths: 12 })).toContain('cliffMonths needs totalMonths');
    expect(bad({ ...g, grantDate: '2025-01-01', totalMonths: 48, cliffMonths: 49 })).toContain('optionGrants.0.cliffMonths');
    expect(bad({ ...g, grantDate: '2025-01-01', totalMonths: 48, cliffMonths: 49 })).toContain('cliffMonths cannot be more than totalMonths');
  });
});

describe('vesting in the store', () => {
  it('keeps grantDate, totalMonths and cliffMonths when valid; drops junk and a cliff without a period', () => {
    const repaired = repairWorkspace({
      capTable: {
        holders: [{ id: 'f', name: 'F', kind: 'founder', shares: 1_000_000 }],
        optionGrants: [
          alice,
          { holder: 'Bob', shares: 100_000, strikePrice: 0.5, grantDate: '2024-06-01', totalMonths: 48 },
          { holder: 'Cara', shares: 100_000, strikePrice: 0.5, cliffMonths: 12 },
          { holder: 'Dan', shares: 100_000, strikePrice: 0.5, grantDate: 'not a date', totalMonths: 4.5, cliffMonths: 99 },
        ],
      },
    });
    const grants = repaired.capTable.optionGrants!;
    expect(grants[0]).toMatchObject({ id: 'g1', grantDate: '2025-01-01', totalMonths: 48, cliffMonths: 12 });
    expect(grants[1]).toMatchObject({ holder: 'Bob', grantDate: '2024-06-01', totalMonths: 48 });
    expect(grants[1]).not.toHaveProperty('cliffMonths');
    expect(grants[2]).not.toHaveProperty('cliffMonths');
    expect(grants[2]).not.toHaveProperty('totalMonths');
    expect(grants[3]).not.toHaveProperty('grantDate');
    expect(grants[3]).not.toHaveProperty('totalMonths');
    expect(grants[3]).not.toHaveProperty('cliffMonths');
    expect(canonicalField('capTable', 'optionGrants', [alice])).toContain('"grantDate":"2025-01-01"');
    expect(canonicalField('capTable', 'optionGrants', [alice])).toContain('"totalMonths":48');
    expect(canonicalField('capTable', 'optionGrants', [alice])).toContain('"cliffMonths":12');
  });
});

describe('vesting in the assistant text', () => {
  it('summarize shows vested and unvested as of today (the date passed in)', () => {
    // 2026-07-01 is 18 months in: 1,000,000 x 18 / 48 = 375,000 vested, 625,000 unvested.
    const text = summarize('captable', ws(vesting), '2026-07-01', 'w.json');
    expect(text).toContain('Vesting: 375,000 vested and 625,000 unvested on 2026-07-01 (granted 2025-01-01, 48-month monthly vesting with a 12-month cliff; 18 of 48 months in).');
    expect(text).toContain('The unvested 625,000 are not exercisable and are not paid in an exit: the exit pays a spread on the 375,000 vested unexercised options only.');
    // Before the cliff (2025-12-31: 11 months) nothing is vested.
    const early = summarize('captable', ws(vesting), '2025-12-31', 'w.json');
    expect(early).toContain('Vesting: 0 vested and 1,000,000 unvested on 2025-12-31');
    // 12 months in: the cliff months vest.
    expect(summarize('captable', ws(vesting), '2026-01-01', 'w.json')).toContain('Vesting: 250,000 vested and 750,000 unvested on 2026-01-01');
  });

  it('exitLines pays only vested unexercised options and says the vesting totals and date', () => {
    const lines = exitLines(ws(vesting), 10_000_000, { asOf: '2026-07-01' }).join('\n');
    // Founders 8M, Alice 375,000 vested unexercised at $0.10: p = 10M / 8.375M = 1.1940;
    // Founders $9.55M, Alice (options) 375,000 x 1.0940 = $410K; strike cash 375,000 x 0.10 = $37,500.
    expect(lines).toContain('Alice (options) $410K (options)');
    expect(lines).toContain('Vested unexercised options with a strike are paid their spread (common price less strike) when in the money and nothing when out of the money; the strike is cash to the company on exercise ($37.5K at this exit, not part of the payouts). Exercised shares are common stock; unvested options are not exercisable and are not paid in an exit.');
    expect(lines).toContain('Option vesting as of 2026-07-01: 375,000 vested and 625,000 unvested (Alice 375,000 vested / 625,000 unvested). Only the 375,000 vested unexercised options can be exercised or paid a spread at an exit; the unvested part is not exercisable and is not paid.');
    expect(lines).toContain('Cash the company receives from options by this exit: $37.5K');
    // With an exit date and no round, the exit date is the vesting date: 2026-01-01 -> 250,000 vested.
    const atExit = exitLines(ws(vesting), 10_000_000, { exitDate: '2026-01-01' }).join('\n');
    expect(atExit).toContain('Option vesting as of 2026-01-01: 250,000 vested and 750,000 unvested');
    // A grant without vesting: the text is as before (all vested), no vesting line.
    const plain = exitLines(ws({ ...vesting, optionGrants: [{ id: 'g1', holder: 'Alice', shares: 1_000_000, strikePrice: 0.1 }] }), 10_000_000, { asOf: '2026-07-01' }).join('\n');
    expect(plain).not.toContain('Option vesting as of');
    expect(plain).toContain('Alice (options) $1.01M (options)');
    // A priced round's closeDate is the vesting date, even with an exit date and today given.
    const withRound = exitLines(
      ws({ ...vesting, round: { name: 'Seed', preMoney: 9_000_000, investment: 1_000_000, closeDate: '2026-01-01' } }),
      10_000_000,
      { asOf: '2026-07-01', exitDate: '2026-12-01' },
    ).join('\n');
    expect(withRound).toContain('Option vesting as of 2026-01-01: 250,000 vested and 750,000 unvested');
  });
});
