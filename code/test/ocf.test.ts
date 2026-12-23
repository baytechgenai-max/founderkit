/**
 * Open Cap Table Format import (`code/src/ocf.ts`) against real OCF data.
 *
 * Fixtures (`fixtures/ocf`, see NOTICE.md there for sources, commits and licences):
 * - `spec-1.2.1/`: the official OCF repository at tag v1.2.1 (commit 44e46814): its JSON
 *   schemas, its `samples/` (one record of every object type, written to show the schema,
 *   not one company: references point at ids that do not exist) and its two tutorials, each
 *   as JSON files and as the published `.ocf.zip`.
 * - `ocf-tools/`: two packages from the coalition's rules project OCF-Tools (commit ac2dfef7):
 *   `acme_holdings_limited`, a coherent company with transfers, partial cancellations,
 *   repurchases, a retraction, a conversion, reissuances, a 2-for-1 split and option
 *   exercises; and `stockPlanPool`, OCF-Tools' pool test (one grant to a stakeholder who is
 *   not in the package, on purpose).
 * - `founderkit/`: two packages written for these tests (gen-founderkit-ocf.py): YC's SAFE user
 *   guide Example 2 as OCF, and a seed-to-Series-A company with SAFEs, preferred terms, a
 *   warrant, a convertible note and a SAR.
 *
 * Every expectation below is worked out by hand from the records, in the comments next to
 * it, and not by running the importer. Every file the importer reads is first checked against
 * the official schema (`ocf/schema.ts`).
 */
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { computeCapTable, crc32, describeOcfImport, importOcf, unzipJsonFiles, type CapTableInput, type Holder, type OcfFileInput, type OcfImport, type Safe } from '../src/index';
import { schemaCount, validateOcfFile } from './ocf/schema';

const here = path.dirname(fileURLToPath(import.meta.url));
const FIX = path.join(here, 'fixtures', 'ocf');
const dir = (...p: string[]): string => path.join(FIX, ...p);

function loadDir(d: string): OcfFileInput[] {
  return readdirSync(d)
    .filter((f) => f.endsWith('.json'))
    .sort()
    .map((name) => ({ name, text: readFileSync(path.join(d, name), 'utf8') }));
}
const docs = (files: OcfFileInput[]): Array<{ name: string; doc: any }> => files.map((f) => ({ name: f.name!, doc: JSON.parse(f.text!) }));
/** A copy of a package with one file's JSON changed. */
function edit(files: OcfFileInput[], name: string, change: (doc: any) => void): OcfFileInput[] {
  return files.map((f) => {
    if (f.name !== name) return f;
    const doc = JSON.parse(f.text!);
    change(doc);
    return { name: f.name, text: JSON.stringify(doc) };
  });
}
const txEdit = (files: OcfFileInput[], change: (items: any[]) => any[] | void): OcfFileInput[] =>
  edit(files, 'Transactions.ocf.json', (doc) => {
    const out = change(doc.items);
    if (out) doc.items = out;
  });
/** Shares per holding, keyed "name|security", from the importer's reconciliation list. */
const holdingMap = (r: OcfImport): Record<string, number> =>
  Object.fromEntries(r.holdings.map((h) => [`${h.name}|${h.security}`, h.shares]));
const classMap = (r: OcfImport): Record<string, number> => Object.fromEntries(r.totals.classes.map((c) => [c.name, c.shares]));

const QUICKSTART = dir('spec-1.2.1', 'tutorials', 'quickstart');
const OPTIONS = dir('spec-1.2.1', 'tutorials', 'options');
const SAMPLES = dir('spec-1.2.1', 'samples');
const ACME = dir('ocf-tools', 'acme_holdings_limited');
const POOL = dir('ocf-tools', 'stockPlanPool');
const YC = dir('founderkit', 'yc-example-2');
const SEED = dir('founderkit', 'seed-to-a');

describe('the official schema (OCF 1.2.1) and the fixtures', () => {
  it('loads all 188 vendored schema files', () => {
    expect(schemaCount()).toBe(188);
  });

  it('passes every official sample file, as the OCF repository\'s own CI does', () => {
    for (const { name, doc } of docs(loadDir(SAMPLES))) expect([name, validateOcfFile(doc)]).toEqual([name, []]);
  });

  it('rejects broken files (the validator is not a rubber stamp)', () => {
    const tx = JSON.parse(readFileSync(path.join(SEED, 'Transactions.ocf.json'), 'utf8'));
    tx.items[0].quantity = 4000000; // a number where OCF wants a Numeric string
    expect(validateOcfFile(tx).join(' ')).toMatch(/items\[0\]/);
    const st = JSON.parse(readFileSync(path.join(SEED, 'Stakeholders.ocf.json'), 'utf8'));
    delete st.items[0].stakeholder_type;
    expect(validateOcfFile(st).join(' ')).toMatch(/stakeholder_type/);
  });

  it('passes both FounderKit packages and the tutorials (apart from the tutorial manifests\' placeholder version)', () => {
    for (const d of [YC, SEED]) for (const { name, doc } of docs(loadDir(d))) expect([name, validateOcfFile(doc)]).toEqual([name, []]);
    for (const d of [QUICKSTART, OPTIONS]) {
      for (const { name, doc } of docs(loadDir(d))) {
        const errors = validateOcfFile(doc);
        if (name === 'Manifest.ocf.json') expect(errors.join(' ')).toMatch(/ocf_version/);
        else expect([name, errors]).toEqual([name, []]);
      }
    }
  });

  it('records where the OCF-Tools sample (written for OCF 1.1.1-alpha) differs from 1.2.1', () => {
    const byName = Object.fromEntries(docs(loadDir(ACME)).map(({ name, doc }) => [name, validateOcfFile(doc)]));
    expect(byName['Stakeholders.ocf.json']).toEqual([]);
    expect(byName['StockClasses.ocf.json']).toEqual([]);
    expect(byName['Manifest.ocf.json']!.join(' ')).toMatch(/ocf_version/);
    // split_transaction_id on a stock issuance (items 25) and valuation_id on three grants (29-31).
    expect(byName['Transactions.ocf.json']!.map((e) => /items\[(\d+)\]/.exec(e)?.[1])).toEqual(['25', '29', '30', '31']);
  });
});

describe('official samples/ (one of every record, not a company)', () => {
  const r = importOcf(loadDir(SAMPLES));

  it('is refused: its records point at stakeholders and securities that are not in it', () => {
    expect(r.ok).toBe(false);
    expect(r.capTable).toBeNull();
    expect(r.errors.join('\n')).toContain('stakeholder "stk_567890", who is not in the stakeholders file');
    expect(r.errors.join('\n')).toContain('reuses security id "con_123456"');
    // Long lists are cut, with the rest counted.
    expect(r.errors.at(-1)).toMatch(/^\.\.\.and \d+ more problems\.$/);
    expect(describeOcfImport(r)).toContain('Nothing was imported');
  });
});

describe('OCF tutorial "Getting Started with Issuances" (Aperture Science)', () => {
  it('imports Jim Jangles\'s 5,000 preferred shares at $1.00 as a 1x non-participating preference of $5,000', () => {
    const r = importOcf(loadDir(QUICKSTART));
    expect(r.ok).toBe(true);
    expect(r.issuer).toBe('Aperture Science, Inc.');
    expect(r.capTable).toEqual({
      holders: [{ name: 'Jim Jangles', kind: 'other', shares: 5000, preferred: { invested: 5000, series: 'Preferred Shares', multiple: 1, seniority: 0 } }],
      optionsGranted: 0,
      optionPoolAvailable: 0,
      optionGrants: [],
      safes: [],
      notes: [],
    });
    // The class gives no multiple and no participation: both assumptions are said.
    expect(r.notes.join(' ')).toMatch(/no liquidation_preference_multiple, read as 1x; non-participating/);
  });

  it('reads the published .ocf.zip to the same cap table', async () => {
    const zip = new Uint8Array(readFileSync(path.join(QUICKSTART, 'issuance_aperture_science_inc.ocf.zip')));
    const files = await unzipJsonFiles(zip);
    expect(files.map((f) => f.name).sort()).toEqual(['Manifest.ocf.json', 'Stakeholders.ocf.json', 'StockClasses.ocf.json', 'StockLegends.ocf.json', 'Transactions.ocf.json']);
    expect(importOcf(files).capTable).toEqual(importOcf(loadDir(QUICKSTART)).capTable);
  });
});

describe('OCF tutorial "Issuing Options"', () => {
  // Records: 5,000 preferred to Jim; an option for 100,000 from the 2023 plan (reserve 10,000,000,
  // adjusted to 8,000,000 on 2023-01-01); on 2024-01-31 Jim exercises 25,000 of it and is issued
  // 25,000 common (security 6cf44121...), but the exercise names "resultant-security-id-1".
  const r = importOcf(loadDir(OPTIONS));

  it('nets the exercise off the option and takes the pool from the adjusted reserve', () => {
    expect(r.ok).toBe(true);
    expect(holdingMap(r)).toEqual({
      'Jim Jangles|Preferred Shares': 5000,
      'Jim Jangles|Common Stock': 25000,
      'Jim Jangles|Options': 100000 - 25000,
    });
    expect(r.capTable!.optionsGranted).toBe(75000);
    // 8,000,000 reserved - 100,000 granted (the exercised shares do not name the plan).
    expect(r.capTable!.optionPoolAvailable).toBe(7_900_000);
    expect(r.capTable!.holders.map((h) => h.name)).toEqual(['Jim Jangles (Preferred Shares)', 'Jim Jangles (Common Stock)']);
  });

  it('says the exercise points at a security the package does not have, without adding or dropping shares', () => {
    expect(r.excluded).toHaveLength(1);
    expect(r.excluded[0]).toMatchObject({ kind: 'missing-security', shares: 25000 });
    expect(r.excluded[0]!.text).toContain('"resultant-security-id-1", which the package does not contain');
    expect(r.excluded[0]!.text).toContain('If they were issued under another id they are counted there');
  });

  it('reads the published .ocf.zip to the same cap table', async () => {
    const files = await unzipJsonFiles(new Uint8Array(readFileSync(path.join(OPTIONS, 'issuance_aperture_science_inc.ocf.zip'))));
    expect(importOcf(files).capTable).toEqual(r.capTable);
  });
});

describe('OCF-Tools sample "Acme Holdings Limited"', () => {
  // The ledger, by hand (quantities from Transactions.ocf.json):
  // Fiona, Ordinary A: si_01 600,000; repurchase 500,000 -> balance si_06 100,000; repurchase 100,000 -> 0.
  //   si_03 300,000 (from Charlie); cancel 220,000 -> balance si_07 80,000. si_10 50,000 retracted.
  //   si_11 30,000 + si_12 10,000 from converting 20,000 preferred. Total 80,000 + 40,000 = 120,000.
  // Fiona, Preferred: si_preferred_01 35,000; 20,000 converted -> balance 15,000.
  // Charlie, Ordinary A: si_02 400,000; transfer 300,000 to Fiona -> balance si_04 100,000, cancelled.
  //   si_05 25,000. Total 25,000.
  // Jane, Ordinary B: b_01 25,000 reissued as b_02 13,500 + b_03 11,500; 2-for-1 split reissues them
  //   as b_04 27,000 + b_05 23,000. Total 50,000.
  // Emily, options on stock_plan_01: 360,000 + 480,000 + 240,000 = 1,080,000, less exercises
  //   500 + 400 + 750 + 350 = 2,000 -> 1,078,000. The exercised shares (share_issuance_01..04) are
  //   not in the package; the plan is not either.
  const files = loadDir(ACME);
  const r = importOcf(files);

  it('reconciles every holder and class to the ledger', () => {
    expect(r.ok).toBe(true);
    expect(holdingMap(r)).toEqual({
      'Fiona Felicity Founder|Ordinary A': 120_000,
      'Fiona Felicity Founder|Preferred': 15_000,
      'Charlie Chuck Cofounder|Ordinary A': 25_000,
      'Jane Eyre CTO|Ordinary B': 50_000,
      'Emily Eliza Employee|Options': 1_078_000,
    });
    expect(classMap(r)).toEqual({ 'Ordinary A': 145_000, Preferred: 15_000, 'Ordinary B': 50_000 });
    expect(r.totals.shares).toBe(210_000);
    expect(r.capTable!.optionsGranted).toBe(1_078_000);
  });

  it('lists the four exercises whose shares are not in the package (2,000 shares), and an unknown pool', () => {
    expect(r.excluded.map((e) => e.shares)).toEqual([500, 400, 750, 350]);
    expect(r.totals.missingShares).toBe(2000);
    expect(r.totals.excludedShares).toBe(0);
    expect(describeOcfImport(r)).toContain('Check by hand (4, 2,000 shares)');
    expect(r.totals.pool).toBeNull();
    expect(r.capTable!.optionPoolAvailable).toBe(0);
    expect(r.notes.join('\n')).toContain('stock plan "stock_plan_01", which the package does not describe');
  });

  it('says the options granted before the split were not adjusted for it', () => {
    expect(r.notes.join('\n')).toContain('Ordinary B was split 2-for-1 on 2023-03-01. 3 option or warrant grants on it from before then (1,078,000 shares)');
  });

  it('refuses the package when a pre-split certificate was not reissued for the split', () => {
    const broken = importOcf(txEdit(files, (items) => items.filter((t) => t.id !== 'sreissue_3')));
    expect(broken.ok).toBe(false);
    expect(broken.errors.join('\n')).toContain('"stock_issuance_b_03" (11,500 shares of Jane Eyre CTO) was not reissued for it');
  });

  it('refuses a split reissuance whose new quantity is not old x ratio', () => {
    const broken = importOcf(txEdit(files, (items) => void (items.find((t) => t.id === 'sib_5').quantity = '23001')));
    expect(broken.errors.join('\n')).toContain('11,500 shares split 2-for-1 are 23,000, but the reissued securities hold 23,001');
  });
});

describe('OCF-Tools sample "stockPlanPool"', () => {
  const files = loadDir(POOL);

  it('is refused as it stands: grant "a-bad" is for stakeholder "nobody"', () => {
    const r = importOcf(files);
    expect(r.ok).toBe(false);
    expect(r.errors).toEqual(['TX_EQUITY_COMPENSATION_ISSUANCE "a-bad" (2022-01-10) is for stakeholder "nobody", who is not in the stakeholders file.']);
  });

  it('without that grant, counts each plan as OCF-Tools does (reserve - grants + explicit returns)', () => {
    const r = importOcf(txEdit(files, (items) => items.filter((t) => t.id !== 'a-bad')));
    expect(r.ok).toBe(true);
    // Plan A: 1,000 - 300 = 700. Plan B: 100 - (80 + 30) = -10, counted as 0. Plan C: 500 - 100
    // (the 60-option balance carries the original grant's charge) + 40 returned = 440.
    expect(r.capTable!.optionPoolAvailable).toBe(700 + 0 + 440);
    // Options: Emily 300 + 80, Omar 30 + 60.
    expect(holdingMap(r)).toEqual({ 'Emily Employee|Options': 380, 'Omar Engineer|Options': 90 });
    expect(r.notes.join('\n')).toContain('Stock plan "Plan B" has granted 110 of 100 reserved shares (10 over)');
  });
});

describe('FounderKit package: YC safe user guide Example 2 as OCF', () => {
  const r = importOcf(loadDir(YC));
  const round = { name: 'Series A', preMoney: 15_000_000, investment: 5_000_000, targetPoolPct: 10 };

  it('imports the founders, 650,000 granted options, a 100,000 pool and both SAFEs with their timing and caps', () => {
    expect(r.ok).toBe(true);
    expect(r.capTable).toEqual({
      holders: [
        { name: 'Ada Founder', kind: 'founder', shares: 5_000_000 },
        { name: 'Grace Founder', kind: 'founder', shares: 4_250_000 },
      ],
      optionsGranted: 650_000,
      optionPoolAvailable: 750_000 - 650_000,
      // Round 27: each grant is imported with its holder and strike price (the fixture has three grants at $0.10).
      optionGrants: [
        { holder: 'Employee One', shares: 200_000, strikePrice: 0.1, kind: 'employee' },
        { holder: 'Employee Two', shares: 100_000, strikePrice: 0.1, kind: 'employee' },
        { holder: 'Promised Grants', shares: 350_000, strikePrice: 0.1, kind: 'employee' },
      ],
      safes: [
        { investor: 'Investor A', amount: 200_000, kind: 'pre-money', cap: 3_800_000 },
        { investor: 'Investor B', amount: 800_000, kind: 'post-money', cap: 8_000_000 },
      ],
      notes: [],
    });
  });

  it("converts the SAFEs into the guide's numbers, exactly as the same SAFEs typed by hand do", () => {
    const imported = computeCapTable({ ...r.capTable!, round });
    const typed = computeCapTable({
      holders: [
        { name: 'Ada Founder', kind: 'founder', shares: 5_000_000 },
        { name: 'Grace Founder', kind: 'founder', shares: 4_250_000 },
      ],
      optionsGranted: 650_000,
      optionPoolAvailable: 100_000,
      safes: [
        { investor: 'Investor A', amount: 200_000, cap: 3_800_000, kind: 'pre-money' },
        { investor: 'Investor B', amount: 800_000, cap: 8_000_000, kind: 'post-money' },
      ],
      round,
    });
    expect(imported.safeConversions.map((c) => c.shares)).toEqual(typed.safeConversions.map((c) => c.shares));
    expect(imported.rows.map((x) => x.pctAfter)).toEqual(typed.rows.map((x) => x.pctAfter));
    // The guide: 615,763 and 1,179,529 shares; Series A price $1.1115 (truncated to 4 places).
    const [a, b] = imported.safeConversions;
    expect(Math.abs(a!.shares - 615_763) / 615_763).toBeLessThan(1e-4);
    expect(Math.abs(b!.shares - 1_179_529) / 1_179_529).toBeLessThan(1e-4);
    expect(Math.floor(imported.pricePerShare! * 10_000) / 10_000).toBe(1.1115);
    const founders = imported.rows.filter((x) => x.kind === 'founder').reduce((s, x) => s + x.pctAfter, 0);
    expect(Math.abs(founders - 51.4)).toBeLessThan(0.015);
  });
});

describe('FounderKit package: seed to Series A', () => {
  // By hand, from founderkit/seed-to-a/Transactions.ocf.json:
  // Common: Ada 4,000,000 + 500,000 from Grace = 4,500,000; Grace 4,000,000 - 500,000 = 3,500,000;
  //   Katherine's RSA 100,000 - 60,000 repurchased = 40,000; Alan 50,000 from exercising options.
  //   Idle Person's 1,000 were retracted.
  // Series Seed (1x, participating capped at 3x, seniority 2): Northwind 2,000,000 at $1.00,
  //   Seed Angel 250,000 at $1.00.
  // Series A (1x, non-participating, seniority 3; ratio adjusted to 1.25): Northwind 1,000,000 at
  //   $4.00 -> 1,250,000 as converted; Early Angel 78,125 at $3.20 (its $250,000 SAFE converted)
  //   -> 97,656.25 -> 97,656.
  // Options: Alan 300,000 - 50,000 exercised + 10,000 RSU = 260,000; Katherine 200,000 - 80,000
  //   forfeited = 120,000. Her 5,000 SSAR is not imported.
  // Pool: 1,500,000 (adjusted) - (100,000 RSA + 300,000 + 10,000 + 200,000 + 5,000 SAR)
  //   + 60,000 + 80,000 returned = 1,025,000. The RSA balance, the option balance and the
  //   exercised stock carry their original's charge.
  // SAFEs: SAFE Fund $500,000 post-money, $20M cap, 20%; Seed Angel $100,000 pre-money, $10M cap.
  // Not imported: Venture Bank's 50,000-share warrant, Note Lender's $150,000 note, the SAR.
  const r = importOcf(loadDir(SEED));

  it('reconciles every holder and class', () => {
    expect(r.ok).toBe(true);
    expect(holdingMap(r)).toEqual({
      'Ada Lovelace|Common Stock': 4_500_000,
      'Grace Hopper|Common Stock': 3_500_000,
      'Katherine Johnson|Common Stock': 40_000,
      'Alan Turing|Common Stock': 50_000,
      'Northwind Ventures|Series Seed Preferred': 2_000_000,
      'Seed Angel|Series Seed Preferred': 250_000,
      'Northwind Ventures|Series A Preferred': 1_000_000,
      'Early Angel|Series A Preferred': 78_125,
      'Alan Turing|Options': 260_000,
      'Katherine Johnson|Options': 120_000,
    });
    expect(classMap(r)).toEqual({ 'Common Stock': 8_090_000, 'Series Seed Preferred': 2_250_000, 'Series A Preferred': 1_078_125 });
    expect(r.totals.classes.find((c) => c.name === 'Series A Preferred')!.asConverted).toBe(1_347_656.25);
  });

  it('maps preferred terms, kinds and names', () => {
    const byName = Object.fromEntries(r.capTable!.holders.map((h) => [h.name, h]));
    expect(byName['Northwind Ventures (Series Seed Preferred)']).toEqual({
      name: 'Northwind Ventures (Series Seed Preferred)',
      kind: 'investor',
      shares: 2_000_000,
      preferred: { invested: 2_000_000, series: 'Series Seed Preferred', multiple: 1, participating: true, participationCap: 3, seniority: 0 },
    });
    expect(byName['Northwind Ventures (Series A Preferred)']).toEqual({
      name: 'Northwind Ventures (Series A Preferred)',
      kind: 'investor',
      shares: 1_250_000,
      preferred: { invested: 4_000_000, series: 'Series A Preferred', multiple: 1, seniority: 1 },
    });
    expect(byName['Early Angel']).toMatchObject({ shares: 97_656, preferred: { invested: 250_000, seniority: 1 } });
    expect(byName['Seed Angel']!.preferred).toMatchObject({ invested: 250_000, participating: true });
    expect(byName['Grace Hopper']).toEqual({ name: 'Grace Hopper', kind: 'founder', shares: 3_500_000 });
    expect(byName['Katherine Johnson']!.kind).toBe('employee'); // EX_EMPLOYEE
    expect(Object.keys(byName)).not.toContain('Idle Person');
  });

  it('counts options, RSUs and the pool', () => {
    expect(r.capTable!.optionsGranted).toBe(380_000);
    expect(r.capTable!.optionPoolAvailable).toBe(1_025_000);
    expect(r.totals.fullyDiluted).toBe(4_500_000 + 3_500_000 + 40_000 + 50_000 + 2_000_000 + 250_000 + 1_250_000 + 97_656 + 380_000 + 1_025_000);
  });

  it('imports the two outstanding SAFEs and not the converted one', () => {
    expect(r.capTable!.safes).toEqual([
      { investor: 'SAFE Fund', amount: 500_000, kind: 'post-money', cap: 20_000_000, discountPct: 20 },
      { investor: 'Seed Angel', amount: 100_000, kind: 'pre-money', cap: 10_000_000 },
    ]);
  });

  it('lists the warrant and the SAR, with their size', () => {
    expect(r.excluded.map((e) => [e.kind, e.shares, e.amount])).toEqual([
      ['sar', 5000, null],
      ['warrant', 50_000, null],
    ]);
    const text = describeOcfImport(r);
    expect(text).toContain('Not imported (2, 55,000 shares)');
    expect(text).toContain("Venture Bank's warrant \"w-1\" over 50,000 shares");
  });

  it('imports the convertible note (simple 6%, Actual/365, from 2025-08-01) and says it has no maturity date', () => {
    // Until 2026-12-19 this note was listed as not imported; its terms are exactly the ones FounderKit models.
    expect(r.capTable!.notes).toEqual([{ investor: 'Note Lender', principal: 150_000, interestRatePct: 6, issueDate: '2025-08-01' }]);
    expect(r.totals.notes).toBe(1);
    expect(r.totals.noteAmount).toBe(150_000);
    const text = describeOcfImport(r);
    expect(text).toContain('and 1 convertible note (USD 150,000 principal).');
    expect(text).toContain('OCF 1.2.1 has no maturity date for a convertible note');
    // Converting it in a round closing 2026-08-01 (365 days): 150,000 + 9,000 at the round price (no cap, no discount).
    const cap = computeCapTable({ ...r.capTable!, round: { name: 'Series B', preMoney: 60_000_000, investment: 15_000_000, closeDate: '2026-08-01' } });
    expect(cap.noteConversions[0]!.amount).toBeCloseTo(159_000, 9);
    expect(cap.noteConversions[0]!.basis).toBe('round');
  });

  it('runs a priced round and an exit on the imported cap table', () => {
    const cap = computeCapTable({ ...r.capTable!, round: { name: 'Series B', preMoney: 60_000_000, investment: 15_000_000, targetPoolPct: 10 } });
    // Shares in = shares out: nothing the import saved is lost by the engine.
    const before = cap.rows.reduce((s, x) => s + x.sharesBefore, 0);
    expect(before).toBeCloseTo(r.totals.fullyDiluted, 6);
    expect(cap.safeConversions).toHaveLength(2);
  });
});

describe('refusals: each problem stops the import and says where', () => {
  const seed = loadDir(SEED);
  const refused = (files: OcfFileInput[], pattern: RegExp): void => {
    const r = importOcf(files);
    expect(r.ok).toBe(false);
    expect(r.capTable).toBeNull();
    expect(r.errors.join('\n')).toMatch(pattern);
  };
  const replaceTx = (id: string, change: (t: any) => void) => txEdit(seed, (items) => void change(items.find((t) => t.id === id)));

  it('a file that is not JSON', () => refused([...seed.slice(1), { name: 'Manifest.ocf.json', text: '{ nope' }], /Manifest\.ocf\.json is not valid JSON/));
  it('a JSON file that is not OCF', () => refused([...seed, { name: 'notes.json', text: '{"a":1}' }], /notes\.json is not an OCF file/));
  it('an unknown file_type', () => refused([...seed, { name: 'x.json', text: '{"file_type":"OCF_SOMETHING"}' }], /unknown file_type "OCF_SOMETHING"/));
  it('a file the manifest lists but that was not chosen', () => refused(seed.filter((f) => f.name !== 'StockPlans.ocf.json'), /lists 1 stock plans file, and StockPlans\.ocf\.json is missing/));
  it('OCF 2.x', () => refused(edit(seed, 'Manifest.ocf.json', (m) => void (m.ocf_version = '2.0.0')), /says OCF 2\.0\.0; FounderKit reads OCF 1\.x/));
  it('no transactions file', () => refused(edit(seed, 'Manifest.ocf.json', (m) => void (m.transactions_files = [])).filter((f) => f.name !== 'Transactions.ocf.json'), /no transactions file/));
  it('a stakeholder who is not in the package', () => refused(replaceTx('t-ada', (t) => (t.stakeholder_id = 'ghost')), /stakeholder "ghost", who is not in the stakeholders file/));
  it('a stock class that is not in the package', () => refused(replaceTx('t-ada', (t) => (t.stock_class_id = 'ghost')), /stock class "ghost", which is not in the stock classes file/));
  it('a quantity that is not a number', () => refused(replaceTx('t-ada', (t) => (t.quantity = '4,000,000')), /quantity "4,000,000" is not a number/));
  it('two issuances with one security id', () => refused(replaceTx('t-grace', (t) => (t.security_id = 'cs-1')), /reuses security id "cs-1"/));
  it('a transaction on a security nothing issues', () => refused(replaceTx('t-rep', (t) => (t.security_id = 'cs-404')), /acts on security "cs-404", which no issuance in the package creates/));
  it('a transaction dated before its security', () => refused(replaceTx('t-rep', (t) => (t.date = '2023-01-01')), /dated before security "cs-6" was issued/));
  it('a transaction on a security already removed', () =>
    refused(txEdit(seed, (items) => [...items, { object_type: 'TX_STOCK_RETRACTION', id: 'again', security_id: 'cs-5', date: '2024-03-01', reason_text: 'twice' }]), /acts on security "cs-5", which was already removed on 2024-02-02/));
  it('a transaction on the wrong kind of security', () => refused(replaceTx('t-rep', (t) => (t.security_id = 'op-1')), /acts on "op-1", which is equity award, not stock/));
  it('removing more than is left', () => refused(replaceTx('t-rep', (t) => (t.quantity = '100001')), /removes 100,001 shares of "cs-6", which has only 100,000 left/));
  it('a balance that does not add up', () => refused(replaceTx('t-rsa-bal', (t) => (t.quantity = '40001')), /balance security "cs-7" holds 40,001, but 100,000 - 60,000 = 40,000 were left/));
  it('a transfer whose resulting securities do not add up', () => refused(replaceTx('t-ada2', (t) => (t.quantity = '400000')), /transfers 500,000, but its resulting securities hold 400,000/));
  it('an exercise of more options than are left', () => refused(replaceTx('t-ex', (t) => (t.quantity = '300001')), /exercises 300,001 of "op-1", which has only 300,000 left/));
  it('a transaction type FounderKit does not know', () =>
    refused(txEdit(seed, (items) => [...items, { object_type: 'TX_STOCK_TELEPORT', id: 'tp', security_id: 'cs-1', date: '2025-01-01' }]), /TX_STOCK_TELEPORT "tp" .* does not know/));
  it('two currencies', () => refused(replaceTx('t-safe-sf', (t) => (t.investment_amount.currency = 'EUR')), /more than one currency: USD .*, EUR/));
  it('a preferred class that converts by something other than a share ratio', () =>
    refused(
      edit(seed, 'StockClasses.ocf.json', (d) => void (d.items[2].conversion_rights[0].conversion_mechanism = { type: 'CUSTOM_CONVERSION', custom_conversion_description: 'see charter' })),
      /"Series A Preferred" converts by CUSTOM_CONVERSION, not by a share ratio/,
    ));
  it('SAFE conversion triggers that disagree', () =>
    refused(
      replaceTx('t-safe-sf', (t) => {
        const second = structuredClone(t.conversion_triggers[0]);
        second.trigger_id = 'safe-2.T2';
        second.conversion_right.conversion_mechanism.conversion_valuation_cap.amount = '30000000';
        t.conversion_triggers.push(second);
      }),
      /triggers disagree on the cap, discount or timing/,
    ));
  it('a SAFE discount above 90%', () => refused(replaceTx('t-safe-sf', (t) => (t.conversion_triggers[0].conversion_right.conversion_mechanism.conversion_discount = '0.95')), /discount of 95% is above the 90%/));
  it('a liquidation multiple out of range', () => refused(edit(seed, 'StockClasses.ocf.json', (d) => void (d.items[1].liquidation_preference_multiple = '11')), /liquidation_preference_multiple "11" is not a multiple from 0 to 10/));
  it('more than 1,000 shareholder rows', () => {
    const many = Array.from({ length: 1001 }, (_, i) => i);
    const files = edit(
      edit(seed, 'Stakeholders.ocf.json', (d) => void d.items.push(...many.map((i) => ({ object_type: 'STAKEHOLDER', id: `m${i}`, name: { legal_name: `Holder ${i}` }, stakeholder_type: 'INDIVIDUAL' })))),
      'Transactions.ocf.json',
      (d) => void d.items.push(...many.map((i) => ({ object_type: 'TX_STOCK_ISSUANCE', id: `mi${i}`, security_id: `ms${i}`, custom_id: `M${i}`, date: '2025-01-01', stakeholder_id: `m${i}`, stock_class_id: 'common', share_price: { amount: '0.01', currency: 'USD' }, quantity: '10', security_law_exemptions: [], stock_legend_ids: [] }))),
    );
    refused(files, /1009 shareholder rows; FounderKit holds up to 1000/);
  });
});

describe('reported, not refused: what FounderKit does not model is listed with its size', () => {
  const seed = loadDir(SEED);

  it('a SAFE whose terms are a note conversion is listed, not imported as a SAFE', () => {
    const r = importOcf(
      txEdit(seed, (items) => {
        const t = items.find((x) => x.id === 't-safe-sf');
        t.conversion_triggers[0].conversion_right.conversion_mechanism = { type: 'CONVERTIBLE_NOTE_CONVERSION', interest_rates: [{ rate: '0.05', accrual_start_date: '2025-09-01' }], day_count_convention: 'ACTUAL_365', interest_payout: 'DEFERRED', interest_accrual_period: 'DAILY', compounding_type: 'SIMPLE' };
      }),
    );
    expect(r.ok).toBe(true);
    expect(r.capTable!.safes.map((s) => s.investor)).toEqual(['Seed Angel']);
    expect(r.excluded.find((e) => e.kind === 'convertible')).toMatchObject({ amount: 500_000 });
    expect(r.excluded.find((e) => e.kind === 'convertible')!.text).toContain('CONVERTIBLE_NOTE_CONVERSION, not a SAFE conversion');
  });

  it('a transfer to a security the package does not have keeps the shares visible as not imported', () => {
    const r = importOcf(txEdit(seed, (items) => items.filter((t) => t.id !== 't-ada2')));
    expect(r.ok).toBe(true);
    expect(holdingMap(r)['Ada Lovelace|Common Stock']).toBe(4_000_000);
    expect(r.excluded.find((e) => e.kind === 'missing-security')).toMatchObject({ shares: 500_000 });
  });

  it('a SAFE without pre/post-money is read as post-money, and says so', () => {
    const r = importOcf(txEdit(seed, (items) => void delete items.find((x) => x.id === 't-safe-sf').conversion_triggers[0].conversion_right.conversion_mechanism.conversion_timing));
    expect(r.capTable!.safes[0]!.kind).toBe('post-money');
    expect(r.notes.join('\n')).toContain('does not say pre- or post-money; imported as post-money');
  });

  it('a partial cancellation without a balance security keeps the rest on the original, and says so', () => {
    const r = importOcf(txEdit(seed, (items) => {
      delete items.find((x) => x.id === 't-rep').balance_security_id;
      return items.filter((x) => x.id !== 't-rsa-bal');
    }));
    expect(holdingMap(r)['Katherine Johnson|Common Stock']).toBe(40_000);
    expect(r.notes.join('\n')).toContain('named no balance security; the rest stayed on the original security');
  });

  it('a participation cap at or below the preference is imported as written (participating, capped there), with a note', () => {
    // Before 2026-12-21 it was read as non-participating, "which pays the same"; FounderKit's waterfall then paid the two
    // differently where a SAFE converts in a sale before a priced round. The terms are kept as the package says, and
    // since round 13 the waterfall pays them as non-participating (waterfall.capped-participation.test.ts).
    const r = importOcf(edit(seed, 'StockClasses.ocf.json', (d) => void (d.items[1].participation_cap_multiple = '1')));
    expect(r.capTable!.holders.find((h) => h.name === 'Seed Angel')!.preferred).toEqual({ invested: 250_000, series: 'Series Seed Preferred', multiple: 1, participating: true, participationCap: 1, seniority: 0 });
    expect(r.notes.join('\n')).toContain('a participation cap of 1x is not above its 1x preference: imported as written');
    expect(r.notes.join('\n')).toContain('which pays the same as non-participating');
  });
});

// ---------------------------------------------------------------------------------------------
// Round trip: random FounderKit cap tables written as OCF by an independent writer (below), checked
// against the official schema, then imported. What FounderKit can say in OCF comes back unchanged.
// OCF has no "participating" flag, so participating preferred is written with a cap above its
// multiple (uncapped participation cannot be written).
// ---------------------------------------------------------------------------------------------

function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

interface Series {
  id: string;
  name: string;
  multiple: number;
  cap: number | null;
  seniority: number;
  cents: number;
}

function randomCapTable(seed: number): { input: CapTableInput & { holders: Holder[]; safes: Safe[] }; series: Series[]; reserved: number } {
  const r = rng(seed);
  const int = (lo: number, hi: number): number => lo + Math.floor(r() * (hi - lo + 1));
  const kinds = ['founder', 'investor', 'employee', 'advisor', 'other'] as const;
  const series: Series[] = Array.from({ length: int(0, 4) }, (_, i) => {
    const multiple = [0, 1, 1, 1.5, 2][int(0, 4)]!;
    const participating = r() < 0.4;
    return { id: `pref-${i}`, name: `Series ${String.fromCharCode(65 + i)} Preferred`, multiple, cap: participating ? multiple + int(1, 3) : null, seniority: int(1, 3), cents: int(1, 900) };
  });
  const holders: Holder[] = Array.from({ length: int(1, 40) }, (_, i) => {
    const s = series.length && r() < 0.4 ? series[int(0, series.length - 1)]! : null;
    const shares = int(1, 50_000_000);
    const h: Holder = { name: `Holder ${seed}-${i}`, kind: kinds[int(0, 4)]!, shares };
    if (s) h.preferred = { invested: (shares * s.cents) / 100, series: s.name, multiple: s.multiple, ...(s.cap !== null ? { participating: true, participationCap: s.cap } : {}), seniority: 0 };
    return h;
  });
  // Seniority ranks: distinct OCF seniorities of the series that are held, ascending, from 0.
  const ranks = [...new Set(series.map((s) => s.seniority))].sort((a, b) => a - b);
  for (const h of holders) if (h.preferred) h.preferred.seniority = ranks.indexOf(series.find((s) => s.name === h.preferred!.series)!.seniority);
  const optionsGranted = int(0, 3_000_000);
  const optionPoolAvailable = int(0, 2_000_000);
  const safes: Safe[] = Array.from({ length: int(0, 6) }, (_, i) => {
    const s: Safe = { investor: `SAFE investor ${seed}-${i}`, amount: int(1, 5000) * 1000, kind: r() < 0.5 ? 'post-money' : 'pre-money' };
    if (r() < 0.8) s.cap = int(1, 100) * 1_000_000;
    if (r() < 0.4) s.discountPct = int(5, 30);
    if (s.cap === undefined && s.discountPct === undefined) s.cap = 5_000_000;
    return s;
  });
  return { input: { holders, optionsGranted, optionPoolAvailable, safes }, series, reserved: optionsGranted + optionPoolAvailable };
}

const REL: Record<string, string> = { founder: 'FOUNDER', investor: 'INVESTOR', employee: 'EMPLOYEE', advisor: 'ADVISOR', other: 'OTHER' };

function writeOcf(seed: number): { files: OcfFileInput[]; input: CapTableInput & { holders: Holder[]; safes: Safe[] } } {
  const { input, series, reserved } = randomCapTable(seed);
  const usd = (amount: string) => ({ amount, currency: 'USD' });
  const stakeholders: any[] = [];
  const tx: any[] = [];
  input.holders.forEach((h, i) => {
    stakeholders.push({ object_type: 'STAKEHOLDER', id: `h${i}`, name: { legal_name: h.name }, stakeholder_type: 'INDIVIDUAL', current_relationships: [REL[h.kind!]] });
    const s = h.preferred ? series.find((x) => x.name === h.preferred!.series)! : null;
    // Each holding issued in two parts, with a cancellation and a balance on the first: the replay must still add up.
    const first = Math.ceil(h.shares / 2);
    const price = s ? (s.cents / 100).toFixed(2) : '0.0001';
    const base = { object_type: 'TX_STOCK_ISSUANCE', stakeholder_id: `h${i}`, stock_class_id: s ? s.id : 'common', share_price: usd(price), security_law_exemptions: [], stock_legend_ids: [] };
    tx.push({ ...base, id: `i${i}a`, security_id: `s${i}a`, custom_id: `S${i}A`, date: '2025-01-01', quantity: String(first + 7) });
    tx.push({ object_type: 'TX_STOCK_CANCELLATION', id: `c${i}`, security_id: `s${i}a`, date: '2025-02-01', quantity: '7', balance_security_id: `s${i}c`, reason_text: 'test' });
    tx.push({ ...base, id: `i${i}c`, security_id: `s${i}c`, custom_id: `S${i}C`, date: '2025-02-01', quantity: String(first) });
    if (h.shares - first > 0) tx.push({ ...base, id: `i${i}b`, security_id: `s${i}b`, custom_id: `S${i}B`, date: '2025-03-01', quantity: String(h.shares - first) });
  });
  stakeholders.push({ object_type: 'STAKEHOLDER', id: 'staff', name: { legal_name: 'Staff' }, stakeholder_type: 'INDIVIDUAL' });
  if (input.optionsGranted) {
    tx.push({ object_type: 'TX_EQUITY_COMPENSATION_ISSUANCE', id: 'o1', security_id: 'opt', custom_id: 'O1', date: '2025-01-01', stakeholder_id: 'staff', stock_plan_id: 'plan', compensation_type: 'OPTION', quantity: String(input.optionsGranted + 13), exercise_price: usd('0.10'), expiration_date: '2035-01-01', security_law_exemptions: [], termination_exercise_windows: [] });
    // 13 forfeited and returned: granted and pool both come back to the target.
    tx.push({ object_type: 'TX_EQUITY_COMPENSATION_CANCELLATION', id: 'oc', security_id: 'opt', date: '2025-04-01', quantity: '13', reason_text: 'forfeit' });
    tx.push({ object_type: 'TX_STOCK_PLAN_RETURN_TO_POOL', id: 'or', security_id: 'opt', stock_plan_id: 'plan', date: '2025-04-01', quantity: '13', reason_text: 'forfeit' });
  }
  input.safes.forEach((s, i) => {
    stakeholders.push({ object_type: 'STAKEHOLDER', id: `f${i}`, name: { legal_name: s.investor }, stakeholder_type: 'INSTITUTION' });
    const mech: any = { type: 'SAFE_CONVERSION', conversion_mfn: false, conversion_timing: s.kind === 'pre-money' ? 'PRE_MONEY' : 'POST_MONEY' };
    if (s.cap) mech.conversion_valuation_cap = usd(String(s.cap));
    if (s.discountPct) mech.conversion_discount = (s.discountPct / 100).toFixed(2);
    tx.push({ object_type: 'TX_CONVERTIBLE_ISSUANCE', id: `si${i}`, security_id: `safe${i}`, custom_id: `SAFE${i}`, date: '2025-05-01', stakeholder_id: `f${i}`, convertible_type: 'SAFE', investment_amount: usd(String(s.amount)), seniority: 1, security_law_exemptions: [], conversion_triggers: [{ trigger_id: `t${i}`, type: 'AUTOMATIC_ON_CONDITION', trigger_condition: 'Equity financing', conversion_right: { type: 'CONVERTIBLE_CONVERSION_RIGHT', conversion_mechanism: mech, converts_to_future_round: true } }] });
  });
  const classes: any[] = [{ object_type: 'STOCK_CLASS', id: 'common', name: 'Common', class_type: 'COMMON', default_id_prefix: 'CS-', initial_shares_authorized: '1000000000', votes_per_share: '1', seniority: '0' }];
  for (const s of series) {
    classes.push({
      object_type: 'STOCK_CLASS', id: s.id, name: s.name, class_type: 'PREFERRED', default_id_prefix: 'P-', initial_shares_authorized: '1000000000', votes_per_share: '1',
      seniority: String(s.seniority), liquidation_preference_multiple: String(s.multiple), ...(s.cap !== null ? { participation_cap_multiple: String(s.cap) } : {}),
      conversion_rights: [{ type: 'STOCK_CLASS_CONVERSION_RIGHT', conversion_mechanism: { type: 'RATIO_CONVERSION', conversion_price: usd((s.cents / 100).toFixed(2)), ratio: { numerator: '1', denominator: '1' }, rounding_type: 'NORMAL' }, converts_to_stock_class_id: 'common' }],
    });
  }
  const docsOut: Record<string, any> = {
    'Stakeholders.ocf.json': { file_type: 'OCF_STAKEHOLDERS_FILE', items: stakeholders },
    'StockClasses.ocf.json': { file_type: 'OCF_STOCK_CLASSES_FILE', items: classes },
    'StockPlans.ocf.json': { file_type: 'OCF_STOCK_PLANS_FILE', items: [{ object_type: 'STOCK_PLAN', id: 'plan', plan_name: 'Plan', initial_shares_reserved: String(reserved), stock_class_ids: ['common'] }] },
    // Shuffled: the replay must not depend on file order.
    'Transactions.ocf.json': { file_type: 'OCF_TRANSACTIONS_FILE', items: tx.map((t, i) => [rng(seed + i)(), t] as const).sort((a, b) => a[0] - b[0]).map(([, t]) => t) },
  };
  return { files: Object.entries(docsOut).map(([name, doc]) => ({ name, json: doc })), input };
}

describe('round trip: FounderKit cap table -> OCF (an independent writer) -> import', () => {
  it('writes schema-valid OCF', () => {
    for (let seed = 1; seed <= 12; seed += 1) {
      for (const f of writeOcf(seed).files) expect([seed, f.name, validateOcfFile(f.json)]).toEqual([seed, f.name, []]);
    }
  });

  it('gets back the same holders, preferred terms, options, pool and SAFEs on 200 seeded cap tables', () => {
    for (let seed = 1; seed <= 200; seed += 1) {
      const { files, input } = writeOcf(seed);
      const r = importOcf(files);
      expect([seed, r.errors]).toEqual([seed, []]);
      const sortBy = <T extends { name?: string; investor?: string }>(xs: T[]): T[] => [...xs].sort((a, b) => (a.name ?? a.investor)!.localeCompare((b.name ?? b.investor)!));
      expect(sortBy(r.capTable!.holders)).toEqual(sortBy(input.holders));
      expect(r.capTable!.optionsGranted).toBe(input.optionsGranted);
      expect(r.capTable!.optionPoolAvailable).toBe(input.optionPoolAvailable);
      expect(sortBy(r.capTable!.safes)).toEqual(sortBy(input.safes));
      expect(r.excluded).toEqual([]);
    }
  });
});

describe('zip reader', () => {
  it('computes the standard CRC-32 check value', () => {
    expect(crc32(new TextEncoder().encode('123456789'))).toBe(0xcbf43926);
  });

  it('refuses a damaged archive instead of reading part of it', async () => {
    const zip = new Uint8Array(readFileSync(path.join(OPTIONS, 'issuance_aperture_science_inc.ocf.zip')));
    const broken = zip.slice();
    broken[200] = broken[200]! ^ 0xff; // inside the first entry's compressed data
    await expect(unzipJsonFiles(broken)).rejects.toThrow(/damaged|checksum|inflate|invalid/i);
    await expect(unzipJsonFiles(new TextEncoder().encode('{"file_type":"OCF_MANIFEST_FILE"}'))).rejects.toThrow('This is not a zip file.');
    await expect(unzipJsonFiles(zip.slice(0, zip.length - 30))).rejects.toThrow(/damaged/);
  });
});

describe('speed', () => {
  it('replays a 1,000-holder, 4,000-transaction package quickly', () => {
    const files = loadDir(SEED);
    const many = Array.from({ length: 1000 }, (_, i) => i);
    const big = edit(
      edit(files, 'Stakeholders.ocf.json', (d) => void d.items.push(...many.map((i) => ({ object_type: 'STAKEHOLDER', id: `m${i}`, name: { legal_name: `Holder ${i}` }, stakeholder_type: 'INDIVIDUAL' })))),
      'Transactions.ocf.json',
      (d) => {
        for (const i of many.slice(0, 990)) {
          const base = { object_type: 'TX_STOCK_ISSUANCE', stakeholder_id: `m${i}`, stock_class_id: 'common', share_price: { amount: '0.01', currency: 'USD' }, security_law_exemptions: [], stock_legend_ids: [] };
          d.items.push({ ...base, id: `a${i}`, security_id: `sa${i}`, custom_id: `A${i}`, date: '2025-01-01', quantity: '1000' });
          d.items.push({ object_type: 'TX_STOCK_CANCELLATION', id: `c${i}`, security_id: `sa${i}`, date: '2025-02-01', quantity: '100', balance_security_id: `sb${i}`, reason_text: 'x' });
          d.items.push({ ...base, id: `b${i}`, security_id: `sb${i}`, custom_id: `B${i}`, date: '2025-02-01', quantity: '900' });
          d.items.push({ object_type: 'TX_STOCK_ACCEPTANCE', id: `ac${i}`, security_id: `sb${i}`, date: '2025-02-02' });
        }
      },
    );
    const t0 = process.cpuUsage();
    const r = importOcf(big);
    const spent = process.cpuUsage(t0);
    const ms = (spent.user + spent.system) / 1000;
    expect(r.errors).toEqual([]);
    expect(r.totals.holderRows).toBe(8 + 990);
    // About 30 ms on a quiet laptop. CPU time of this process, not wall-clock time: a loaded machine
    // makes the import wait for a core without the work growing; a quadratic replay would still fail it.
    expect(ms, 'ms of CPU').toBeLessThan(3000);
  });
});

describe('convertible notes in OCF: imported only on the terms FounderKit models (2026-12-19)', () => {
  // seed-to-a's note: simple 6%, Actual/365, deferred interest from 2025-08-01. Each variant changes one term.
  const variant = (edit: (mech: Record<string, unknown>) => void): ReturnType<typeof importOcf> => {
    const files = loadDir(SEED).map((f) => {
      if (f.name !== 'Transactions.ocf.json') return f;
      const json = JSON.parse(f.text!);
      const note = json.items.find((t: { convertible_type?: string }) => t.convertible_type === 'NOTE');
      edit(note.conversion_triggers[0].conversion_right.conversion_mechanism);
      return { name: f.name, text: JSON.stringify(json) };
    });
    return importOcf(files);
  };
  const excludedNote = (r: ReturnType<typeof importOcf>): string => r.excluded.find((e) => e.kind === 'note')?.text ?? '';

  it('lists daily or non-annual compounding, other day counts, several rates and an end date as not imported, with the reason', () => {
    expect(excludedNote(variant((m) => (m.compounding_type = 'COMPOUNDING')))).toContain('its interest compounds (COMPOUNDING) with a DAILY accrual period; FounderKit models annual compounding (each full 365 days) only, so it is not imported.');
    expect(excludedNote(variant((m) => (m.day_count_convention = '30_360')))).toContain('its day count is 30_360; FounderKit counts Actual/365');
    expect(excludedNote(variant((m) => (m.interest_rates = [{ rate: '0.06', accrual_start_date: '2025-08-01' }, { rate: '0.08', accrual_start_date: '2026-08-01' }])))).toContain('it has 2 interest rates over time');
    expect(excludedNote(variant((m) => ((m.interest_rates as Array<Record<string, string>>)[0]!.accrual_end_date = '2026-01-31')))).toContain('its interest stops accruing on 2026-01-31');
    for (const r of [variant((m) => (m.compounding_type = 'COMPOUNDING'))]) {
      expect(r.ok).toBe(true);
      expect(r.capTable!.notes).toEqual([]);
      expect(r.excluded.find((e) => e.kind === 'note')!.amount).toBe(150_000);
    }
  });

  it('reads COMPOUNDING with an ANNUAL accrual period as annual compounding (round 21)', () => {
    const r = variant((m) => {
      m.compounding_type = 'COMPOUNDING';
      m.interest_accrual_period = 'ANNUAL';
    });
    expect(r.ok).toBe(true);
    expect(r.capTable!.notes).toEqual([{ investor: 'Note Lender', principal: 150_000, interestRatePct: 6, issueDate: '2025-08-01', compounding: 'annual' }]);
    // Simple with an ANNUAL period is still refused: a simple note that adds its interest once a year is not daily.
    const simpleAnnual = variant((m) => (m.interest_accrual_period = 'ANNUAL'));
    expect(simpleAnnual.capTable!.notes).toEqual([]);
    // COMPOUNDING with any other period is refused with the compounding message, not the accrual one.
    for (const period of ['MONTHLY', 'QUARTERLY', 'SEMI_ANNUAL']) {
      const x = variant((m) => {
        m.compounding_type = 'COMPOUNDING';
        m.interest_accrual_period = period;
      });
      expect(excludedNote(x)).toContain(`its interest compounds (COMPOUNDING) with a ${period} accrual period`);
    }
  });

  it('lists interest added monthly or yearly, and terms that leave out how interest accrues, as not imported (QA 2026-12-19, B3)', () => {
    // Before: imported exactly like the DAILY note (6% from 2025-08-01), with no note. A simple note that adds its
    // interest once a year accrues nothing before its first anniversary; FounderKit accrues daily.
    for (const period of ['ANNUAL', 'MONTHLY', 'QUARTERLY', 'SEMI_ANNUAL']) {
      const r = variant((m) => (m.interest_accrual_period = period));
      expect(r.ok).toBe(true);
      expect(r.capTable!.notes).toEqual([]);
      expect(excludedNote(r)).toContain(`its interest accrues ${period} (added once per period); FounderKit accrues it daily`);
      expect(r.excluded.find((e) => e.kind === 'note')!.amount).toBe(150_000);
    }
    for (const key of ['compounding_type', 'day_count_convention', 'interest_accrual_period']) {
      const r = variant((m) => delete m[key]);
      expect(r.capTable!.notes).toEqual([]);
      expect(excludedNote(r)).toContain(`its terms leave out ${key} (required in OCF)`);
    }
    // A year FounderKit refuses is listed, not imported into a cap table it could not compute.
    expect(excludedNote(variant((m) => ((m.interest_rates as Array<Record<string, string>>)[0]!.accrual_start_date = '0202-08-01')))).toContain('its interest start date 0202-08-01 is outside 1970-01-01 to 2100-12-31');
    // Where no interest converts, how it would accrue does not matter: still imported.
    const zero = variant((m) => {
      m.interest_accrual_period = 'ANNUAL';
      delete m.compounding_type;
      m.interest_rates = [{ rate: '0', accrual_start_date: '2025-08-01' }];
    });
    expect(zero.capTable!.notes).toEqual([{ investor: 'Note Lender', principal: 150_000, interestRatePct: 0 }]);
    const cash = variant((m) => {
      m.interest_accrual_period = 'MONTHLY';
      m.interest_payout = 'CASH';
    });
    expect(cash.capTable!.notes).toHaveLength(1);
    // The package's own DAILY note is unchanged.
    expect(variant(() => {}).capTable!.notes).toEqual([{ investor: 'Note Lender', principal: 150_000, interestRatePct: 6, issueDate: '2025-08-01' }]);
  });

  it('reads a cap and a discount, and interest paid in cash as no interest to convert', () => {
    const r = variant((m) => {
      m.conversion_valuation_cap = { amount: '6000000', currency: 'USD' };
      m.conversion_discount = '0.2';
      m.interest_payout = 'CASH';
    });
    expect(r.capTable!.notes).toEqual([{ investor: 'Note Lender', principal: 150_000, interestRatePct: 0, cap: 6_000_000, discountPct: 20 }]);
    expect(r.notes.join(' ')).toContain('its interest is paid in cash, so it converts on its principal only');
  });
});
