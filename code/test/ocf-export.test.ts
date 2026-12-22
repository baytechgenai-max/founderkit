/**
 * Open Cap Table Format export (`code/src/ocf-export.ts`): the package FounderKit writes is valid OCF 1.2.1 (every
 * file against the official schemas vendored in `fixtures/ocf/spec-1.2.1`, no network), and reading it back with
 * FounderKit's own importer gives the same cap table, ownership and exit waterfall: on the sample company and on
 * seeded random workspaces. What OCF cannot hold is listed in the export's notes, one check per kind.
 */
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  computeCapTable,
  describeOcfExport,
  exitWaterfall,
  exportOcf,
  exportOcfZip,
  importOcf,
  md5Hex,
  normalizeTerms,
  ocfNumeric,
  pricedIssuances,
  unzipJsonFiles,
  zipFiles,
  type CapTableInput,
  type ConvertibleNote,
  type Holder,
  type OcfExport,
  type OcfExportSource,
  type Safe,
} from '../src/index';
import { validateOcfFile } from './ocf/schema';
import { rng } from './review/random';

const here = path.dirname(fileURLToPath(import.meta.url));
const SAMPLE = JSON.parse(readFileSync(path.join(here, '..', '..', 'data', 'sample-workspace.json'), 'utf8')) as OcfExportSource;
const AT = { asOf: '2026-12-21', generatedAt: '2026-12-21T01:00:00Z' };

const validate = (e: OcfExport): Array<[string, string[]]> => e.files.map((f) => [f.name, validateOcfFile(JSON.parse(f.text))]);
const allValid = (e: OcfExport): Array<[string, string[]]> => e.files.map((f) => [f.name, []]);
const reimport = (e: OcfExport) => importOcf(e.files.map((f) => ({ name: f.name, text: f.text })));

/** Exit values to split: below, around and far above the preferences and the round. */
const EXITS = [0, 1, 250_000, 1_000_000, 3_000_000, 7_500_000, 20_000_000, 60_000_000, 250_000_000, 2e9];

/**
 * What the cap table computes, without ids and series labels (the export renames neither the holders nor the SAFEs,
 * but OCF ids and class names are its own): every row's shares and percentages, every exit claim's shares, money
 * and terms (seniority as a rank), which claims form one series, and the payouts at `EXITS`.
 */
function numbers(input: CapTableInput) {
  const r = computeCapTable(input);
  // Seniority as a rank among the claims with a preference (common has none, so its level does not matter).
  const levels = [...new Set(r.exit.filter((c) => c.series !== null).map((c) => c.terms.seniority))].sort((a, b) => a - b);
  const firstOfSeries = r.exit.map((c) => (c.series === null ? -1 : r.exit.findIndex((d) => d.series === c.series)));
  return {
    rows: r.rows.map((x) => [x.name, x.kind, x.sharesBefore, x.pctBefore, x.sharesAfter, x.pctAfter, x.invested, x.value]),
    price: r.pricePerShare,
    totals: [r.totalBefore, r.totalAfter, r.poolTopUp, r.founderPctAfter, r.safePctAfter, r.notePctAfter],
    exit: r.exit.map((c, i) => [c.name, c.kind, c.shares, c.invested, c.terms.multiple, c.terms.participating, c.terms.capMultiple, c.series === null ? null : levels.indexOf(c.terms.seniority), firstOfSeries[i], c.liquidity ?? null]),
    payouts: EXITS.map((v) => exitWaterfall(r, v).payouts.map((p) => [p.name, p.payout, p.takes])),
  };
}

/** The imported cap table, with the parts of the workspace an OCF import keeps (the modelled rounds, the currency). */
const afterImport = (ws: OcfExportSource, e: OcfExport): CapTableInput => {
  const r = reimport(e);
  expect(r.errors).toEqual([]);
  return { ...ws.capTable, ...r.capTable!, currency: ws.company.currency };
};

describe('md5 and the zip writer', () => {
  it('md5 matches the RFC 1321 test suite and node:crypto on every length around the block boundaries', () => {
    expect(md5Hex('')).toBe('d41d8cd98f00b204e9800998ecf8427e');
    expect(md5Hex('abc')).toBe('900150983cd24fb0d6963f7d28e17f72');
    expect(md5Hex('message digest')).toBe('f96b697d7cb7938d525a2f31aaf161d0');
    expect(md5Hex('12345678901234567890123456789012345678901234567890123456789012345678901234567890')).toBe('57edf4a22be3c955ac49da2e2107b67a');
    const r = rng(7);
    for (let n = 0; n <= 300; n += 1) {
      const bytes = Uint8Array.from({ length: n }, () => Math.floor(r() * 256));
      expect([n, md5Hex(bytes)]).toEqual([n, createHash('md5').update(bytes).digest('hex')]);
    }
    expect(md5Hex('Bücher — 株式')).toBe(createHash('md5').update('Bücher — 株式', 'utf8').digest('hex'));
  });

  it('writes a zip the reader takes back byte for byte, with UTF-8 names and the same bytes every time', async () => {
    const entries = [
      { name: 'Manifest.ocf.json', data: '{"file_type":"OCF_MANIFEST_FILE","x":"ü"}' },
      { name: 'Stakeholders.ocf.json', data: JSON.stringify({ file_type: 'OCF_STAKEHOLDERS_FILE', items: Array.from({ length: 50 }, (_, i) => ({ i })) }) },
    ];
    const zip = zipFiles(entries, new Date('2026-12-21T01:02:04Z'));
    expect(await unzipJsonFiles(zip)).toEqual(entries.map((e) => ({ name: e.name, text: e.data })));
    expect(zipFiles(entries, new Date('2026-12-21T01:02:04Z'))).toEqual(zip);
    // The end of central directory says two entries; the local headers say "stored" and carry the right CRC.
    const view = new DataView(zip.buffer, zip.byteOffset, zip.byteLength);
    expect(view.getUint16(zip.length - 12, true)).toBe(2);
    expect(view.getUint16(8, true)).toBe(0);
  });
});

describe('numbers in OCF', () => {
  it('writes the shortest decimal that reads back as the same number, never an exponent', () => {
    expect(ocfNumeric(1_000_000)).toBe('1000000');
    expect(ocfNumeric(0.2)).toBe('0.2');
    expect(ocfNumeric(1e-7)).toBe('0.0000001');
    expect(ocfNumeric(123456789012.34)).toBe('123456789012.34');
    expect(ocfNumeric(1e15)).toBe('1000000000000000');
    expect(ocfNumeric(-0)).toBe('0');
  });

  it('prices a holding so quantity x price is the money paid, exactly', () => {
    expect(pricedIssuances(1_000_000, 1_500_000)).toEqual([{ quantity: '1000000', price: '1.5' }]);
    // 1,000,000.00 over 3 shares is not a price with 10 decimals: the last share carries the rest.
    expect(pricedIssuances(3, 1_000_000)).toEqual([
      { quantity: '2', price: '333333.3333333333' },
      { quantity: '1', price: '333333.3333333334' },
    ]);
    expect(pricedIssuances(1, 12.34)).toEqual([{ quantity: '1', price: '12.34' }]);
    const r = rng(11);
    for (let k = 0; k < 500; k += 1) {
      const shares = 1 + Math.floor(r() * 10 ** (1 + Math.floor(r() * 12)));
      const cents = Math.floor(r() * 1e14);
      const parts = pricedIssuances(shares, cents / 100);
      const q = parts.reduce((s, p) => s + BigInt(p.quantity), BigInt(0));
      expect(q).toBe(BigInt(shares));
      // Sum of quantity x price in units of 10^-10, against the cents x 10^8.
      const total = parts.reduce((s, p) => {
        const [w, f = ''] = p.price.split('.');
        return s + BigInt(p.quantity) * (BigInt(w!) * BigInt(1e10) + BigInt((f + '0000000000').slice(0, 10)));
      }, BigInt(0));
      expect([shares, cents, total]).toEqual([shares, cents, BigInt(cents) * BigInt(1e8)]);
    }
  });
});

describe('the sample company', () => {
  const e = exportOcf(SAMPLE, AT);

  it('is valid OCF 1.2.1: every file passes the official schema, and the manifest lists each with its MD5', () => {
    expect(e.files.map((f) => f.name)).toEqual(['Manifest.ocf.json', 'Stakeholders.ocf.json', 'StockClasses.ocf.json', 'StockPlans.ocf.json', 'Transactions.ocf.json']);
    expect(validate(e)).toEqual(allValid(e));
    const manifest = e.files[0]!.json as any;
    expect(manifest.ocf_version).toBe('1.2.1');
    expect(manifest.issuer.legal_name).toBe('Lumen Labs (sample)');
    expect(manifest.as_of).toBe('2026-12-21');
    for (const [list, name] of [['stakeholders_files', 'Stakeholders.ocf.json'], ['stock_classes_files', 'StockClasses.ocf.json'], ['stock_plans_files', 'StockPlans.ocf.json'], ['transactions_files', 'Transactions.ocf.json']] as const) {
      const file = e.files.find((f) => f.name === name)!;
      expect(manifest[list]).toEqual([{ filepath: `./${name}`, md5: createHash('md5').update(file.text, 'utf8').digest('hex') }]);
    }
    expect(e.fileName).toBe('lumen-labs-sample-2026-12-21.ocf.zip');
  });

  it('holds the stakeholders, the common class, the option pool and both SAFEs with their terms', () => {
    const tx = (e.files.find((f) => f.name === 'Transactions.ocf.json')!.json as any).items as any[];
    const names = (e.files.find((f) => f.name === 'Stakeholders.ocf.json')!.json as any).items.map((s: any) => [s.name.legal_name, s.current_relationships]);
    expect(names).toEqual([
      ['Maya (CEO)', ['FOUNDER']],
      ['Jonas (CTO)', ['FOUNDER']],
      ['Advisors', ['ADVISOR']],
      ['Option holders (all grants)', ['EMPLOYEE']],
      ['Cedar Angels', ['INVESTOR']],
      ['Harbor Capital', ['INVESTOR']],
    ]);
    expect(tx.filter((t) => t.object_type === 'TX_STOCK_ISSUANCE').map((t) => t.quantity)).toEqual(['4500000', '3500000', '100000']);
    expect(tx.find((t) => t.object_type === 'TX_EQUITY_COMPENSATION_ISSUANCE').quantity).toBe('600000');
    expect((e.files.find((f) => f.name === 'StockPlans.ocf.json')!.json as any).items[0].initial_shares_reserved).toBe('1000000');
    const safes = tx.filter((t) => t.convertible_type === 'SAFE').map((t) => [t.investment_amount.amount, t.conversion_triggers[0].conversion_right.conversion_mechanism]);
    expect(safes).toEqual([
      ['500000', { type: 'SAFE_CONVERSION', conversion_mfn: false, conversion_timing: 'POST_MONEY', conversion_valuation_cap: { amount: '8000000', currency: 'USD' } }],
      ['1000000', { type: 'SAFE_CONVERSION', conversion_mfn: false, conversion_timing: 'POST_MONEY', conversion_valuation_cap: { amount: '12000000', currency: 'USD' }, conversion_discount: '0.2' }],
    ]);
  });

  it('comes back from FounderKit\'s own importer as the same cap table, ownership and exit waterfall', () => {
    const r = reimport(e);
    expect(r.ok).toBe(true);
    expect(r.excluded).toEqual([]);
    const strip = <T extends { id?: string }>(xs: T[] | undefined): Array<Omit<T, 'id'>> => (xs ?? []).map(({ id: _id, ...rest }) => rest);
    expect(r.capTable!.holders).toEqual(strip(SAMPLE.capTable.holders));
    expect(r.capTable!.safes).toEqual(strip(SAMPLE.capTable.safes));
    expect(r.capTable!.optionsGranted).toBe(600_000);
    expect(r.capTable!.optionPoolAvailable).toBe(400_000);
    expect(r.capTable!.notes).toEqual([]);
    expect(numbers(afterImport(SAMPLE, e))).toEqual(numbers({ ...SAMPLE.capTable, currency: 'USD' }));
  });

  it('as an .ocf.zip, reads back the same through the zip reader the view uses', async () => {
    const files = await unzipJsonFiles(exportOcfZip(e));
    expect(files.map((f) => f.name)).toEqual(e.files.map((f) => f.name));
    expect(importOcf(files).capTable).toEqual(reimport(e).capTable);
  });

  it('lists what OCF cannot hold and what it filled in, in the notes and in the manifest', () => {
    const text = describeOcfExport(e);
    expect(e.notCarried.join('\n')).toMatch(/modelled priced round \(Series A: USD 6,000,000 at USD 24,000,000 pre-money\)/);
    expect(e.notCarried.join('\n')).toMatch(/no 409A/);
    expect(e.assumed.join('\n')).toMatch(/formation date \(written as the as-of date, 2026-12-21\) and country of formation \(written as US\)/);
    expect(e.assumed.join('\n')).toMatch(/Options granted: FounderKit records the total \(600,000\)/);
    expect(e.assumed.join('\n')).toMatch(/share price is written as 0/);
    const comments = (e.files[0]!.json as any).comments.join('\n');
    for (const n of [...e.notCarried, ...e.assumed]) expect(comments).toContain(n);
    expect(text).toContain('Not carried by OCF');
    expect(text).toContain('Filled in because OCF requires it');
  });

  it('uses the formation date and country when they are given', () => {
    const given = exportOcf(SAMPLE, { ...AT, formationDate: '2024-03-04', country: 'de', subdivision: 'BE' });
    expect((given.files[0]!.json as any).issuer).toMatchObject({ formation_date: '2024-03-04', country_of_formation: 'DE', country_subdivision_of_formation: 'BE' });
    expect(given.assumed.join('\n')).not.toMatch(/formation/);
    expect(validate(given)).toEqual(allValid(given));
  });
});

// ---------------------------------------------------------------------------------------------------------------
// Random workspaces
// ---------------------------------------------------------------------------------------------------------------

const KINDS = ['founder', 'investor', 'employee', 'advisor', 'other', undefined] as const;

/**
 * A seeded workspace with what OCF can hold: common and preferred holders (several series, shared or own terms,
 * participation capped, seniorities from -3 to 5, prices that are and are not 10-decimal prices), options and a pool,
 * SAFEs of both kinds, notes with interest from an issue date, and a priced round (kept by the import).
 * `extras` adds what OCF cannot hold: pro rata rights, maturity dates, uncapped participation, empty rows.
 */
function randomWorkspace(seed: number, extras = false): OcfExportSource {
  const r = rng(seed);
  const int = (lo: number, hi: number): number => lo + Math.floor(r() * (hi - lo + 1));
  const pick = <T,>(xs: readonly T[]): T => xs[Math.floor(r() * xs.length)]!;
  const series = Array.from({ length: int(0, 4) }, (_, k) => ({
    name: pick(['Seed', 'Series A', 'Series A-1', 'Series B', '']) || '',
    multiple: pick([0, 0.5, 1, 1, 1.5, 2, 3]),
    participating: r() < 0.4,
    cap: pick([0, 2, 2.5, 3, 5]),
    seniority: pick([0, 0, 0, 1, 1, 2, -1, 4]),
    priceCents: pick([25, 100, 137, 333, 1250, 0]),
    k,
  }));
  const holders: Holder[] = [];
  for (let i = 0; i < int(1, 30); i += 1) {
    const shares = int(1, 20_000_000);
    const h: Holder = { id: `h${i}`, name: `${pick(['Ada', 'Grace', 'Alan', 'Northwind', 'Pool Fund'])} ${seed}-${i}`, shares };
    const kind = pick(KINDS);
    if (kind) h.kind = kind;
    if (series.length && r() < 0.5) {
      const s = pick(series);
      // Often the series price (clean); sometimes an amount that is no 10-decimal price per share.
      const cents = s.priceCents && r() < 0.7 ? shares * s.priceCents : int(0, 5e11);
      const terms: Holder['preferred'] = { invested: cents / 100, multiple: s.multiple, seniority: s.seniority };
      if (s.name) terms.series = s.name;
      if (s.participating) {
        terms.participating = true;
        terms.participationCap = s.cap > 0 ? s.cap : s.multiple + 1;
      }
      h.preferred = terms;
    }
    holders.push(h);
  }
  // A pair with the same name on purpose: two stakeholders, two rows.
  if (r() < 0.3) holders.push({ ...structuredClone(holders[0]!), id: 'dup' });
  const safes: Safe[] = Array.from({ length: int(0, 5) }, (_, i) => {
    const s: Safe = { id: `s${i}`, investor: r() < 0.2 ? holders[0]!.name : `SAFE investor ${seed}-${i}`, amount: int(1, 200_000) * 25, kind: pick(['post-money', 'pre-money'] as const) };
    if (r() < 0.8) s.cap = int(4, 120) * 500_000;
    if (r() < 0.4) s.discountPct = pick([5, 10, 12.5, 15, 20, 25]);
    return s;
  });
  const notes: ConvertibleNote[] = Array.from({ length: int(0, 3) }, (_, i) => {
    const n: ConvertibleNote = { id: `n${i}`, investor: `Lender ${seed}-${i}`, principal: int(1, 40_000) * 25 };
    if (r() < 0.8) {
      n.interestRatePct = pick([0, 2, 4.5, 6, 8]);
      n.issueDate = `202${int(3, 5)}-0${int(1, 9)}-1${int(0, 9)}`;
    }
    if (r() < 0.5) n.cap = int(4, 60) * 1_000_000;
    if (r() < 0.4) n.discountPct = pick([10, 15, 20]);
    return n;
  });
  const capTable: CapTableInput = {
    holders,
    optionsGranted: r() < 0.6 ? int(1, 3_000_000) : 0,
    optionPoolAvailable: r() < 0.6 ? int(1, 2_000_000) : 0,
    safes,
    ...(notes.length ? { notes } : {}),
    round: r() < 0.6 ? { name: 'Series X', preMoney: int(20, 200) * 1_000_000, investment: int(2, 30) * 1_000_000, targetPoolPct: pick([0, 10, 15]), closeDate: '2026-11-30' } : null,
  };
  if (extras) {
    holders[0]!.proRataPct = 100;
    if (safes[0]) safes[0].proRataPct = 50;
    if (notes[0]) notes[0].maturityDate = '2027-06-30';
    holders.push({ id: 'zero', name: 'Left the company', shares: 0 });
    holders.push({ id: 'unc', name: `Uncapped ${seed}`, shares: 1_000_000, kind: 'investor', preferred: { invested: 2_000_000, series: 'Series U', participating: true } });
  }
  return { company: { name: `Company ${seed}`, currency: pick(['USD', 'EUR', 'GBP', 'JPY']) }, capTable };
}

/**
 * The workspace with its preferred seniorities numbered 0, 1, 2... in their order, as an OCF import numbers them
 * (the export says so when that changes a number). The same workspace when they already are.
 */
function ranked(ws: OcfExportSource): OcfExportSource {
  const cap = structuredClone(ws.capTable);
  const levels = [...new Set(cap.holders.filter((h) => h.shares > 0 && h.preferred).map((h) => normalizeTerms(h.preferred).seniority))].sort((a, b) => a - b);
  for (const h of cap.holders) if (h.shares > 0 && h.preferred) h.preferred = { ...h.preferred, seniority: levels.indexOf(normalizeTerms(h.preferred).seniority) };
  return { ...ws, capTable: cap };
}
const renumbered = (ws: OcfExportSource): boolean => JSON.stringify(ranked(ws).capTable) !== JSON.stringify(ws.capTable);

/** The workspace an import of the package should reproduce: the parts OCF cannot hold taken out, as listed. */
function expressible(ws: OcfExportSource): OcfExportSource {
  const cap = structuredClone(ranked(ws).capTable);
  cap.holders = cap.holders.filter((h) => h.shares > 0).map(({ proRataPct: _p, ...h }) => {
    if (h.preferred?.participating && !(Number(h.preferred.participationCap) > 0)) h.preferred = { ...h.preferred, participating: false };
    return h;
  });
  cap.safes = (cap.safes ?? []).map(({ proRataPct: _p, ...s }) => s);
  if (cap.notes) cap.notes = cap.notes.map(({ proRataPct: _p, maturityDate: _m, ...n }) => n);
  return { ...ws, capTable: cap };
}

describe('round trip on seeded random workspaces: export, validate, import, compare', () => {
  it('writes schema-valid OCF for every workspace', () => {
    for (let seed = 1; seed <= 40; seed += 1) {
      for (const extras of [false, true]) {
        const e = exportOcf(randomWorkspace(seed, extras), AT);
        expect([seed, extras, validate(e)]).toEqual([seed, extras, allValid(e)]);
      }
    }
  });

  it('gets back the same holders, preferred terms, options, pool, SAFEs and notes, and the same numbers, on 300 workspaces', () => {
    let rounds = 0;
    let preferred = 0;
    let split = 0;
    let renumberedCases = 0;
    for (let seed = 1; seed <= 300; seed += 1) {
      const ws = randomWorkspace(seed);
      const e = exportOcf(ws, AT);
      const r = reimport(e);
      expect([seed, r.errors, r.excluded]).toEqual([seed, [], []]);
      const cap = r.capTable!;
      // Holders: names, kinds, shares as they were; preferred terms the same once normalised (seniority as a rank).
      const levels = (hs: Holder[]) => [...new Set(hs.filter((h) => h.preferred).map((h) => normalizeTerms(h.preferred).seniority))].sort((a, b) => a - b);
      const canon = (hs: Holder[]) => {
        const lv = levels(hs);
        return hs.map((h) => {
          const t = h.preferred ? normalizeTerms(h.preferred) : null;
          return [h.name, h.kind ?? 'other', h.shares, h.preferred ? h.preferred.invested : null, t ? [t.multiple, t.participating, t.capMultiple, lv.indexOf(t.seniority)] : null];
        });
      };
      expect([seed, canon(cap.holders)]).toEqual([seed, canon(ws.capTable.holders)]);
      expect([seed, cap.optionsGranted, cap.optionPoolAvailable]).toEqual([seed, ws.capTable.optionsGranted, ws.capTable.optionPoolAvailable]);
      expect([seed, cap.safes]).toEqual([seed, ws.capTable.safes!.map(({ id: _id, ...s }) => s)]);
      const noteCanon = (ns: ConvertibleNote[]) => ns.map((n) => [n.investor, n.principal, n.interestRatePct ?? 0, (n.interestRatePct ?? 0) > 0 ? n.issueDate : null, n.cap ?? null, n.discountPct ?? null]);
      expect([seed, noteCanon(cap.notes)]).toEqual([seed, noteCanon(ws.capTable.notes ?? [])]);
      // The numbers: ownership before and after the round, conversions, the exit claims and the waterfall.
      // Seniorities renumbered from 0 by the import are said in the notes; the numbers are then those of the
      // workspace with the renumbered seniorities (the same workspace when they already ran 0, 1, 2...).
      const target = ranked(ws);
      if (renumbered(ws)) {
        expect(e.notCarried.join('\n')).toContain('Seniority numbers');
        renumberedCases += 1;
      } else {
        expect(e.notCarried.join('\n')).not.toContain('Seniority numbers');
      }
      let before: ReturnType<typeof numbers> | Error;
      try {
        before = numbers({ ...target.capTable, currency: ws.company.currency });
      } catch (err) {
        before = err as Error;
      }
      if (before instanceof Error) {
        expect(() => numbers(afterImport(ws, e))).toThrow(before.message);
        continue;
      }
      expect([seed, numbers(afterImport(ws, e))]).toEqual([seed, before]);
      if (ws.capTable.round) rounds += 1;
      if (ws.capTable.holders.some((h) => h.preferred)) preferred += 1;
      if (e.assumed.some((a) => /certificate at the price that makes the total exact/.test(a))) split += 1;
    }
    // The sweep covers what it claims to.
    expect(rounds).toBeGreaterThan(100);
    expect(preferred).toBeGreaterThan(100);
    expect(split).toBeGreaterThan(50);
    expect(renumberedCases).toBeGreaterThan(20);
    expect(300 - renumberedCases).toBeGreaterThan(100);
  });

  it('lists each thing OCF cannot hold, and the rest still comes back the same', () => {
    for (let seed = 1; seed <= 80; seed += 1) {
      const ws = randomWorkspace(seed, true);
      const e = exportOcf(ws, AT);
      const said = e.notCarried.join('\n');
      expect(said).toMatch(/Pro rata rights \(Ada|Pro rata rights \(Grace|Pro rata rights \(Alan|Pro rata rights \(Northwind|Pro rata rights \(Pool Fund/);
      expect(said).toContain(`Participation without a cap ("Series U"`);
      expect(said).toContain('1 shareholder row with no shares (Left the company)');
      if (ws.capTable.notes?.length) expect(said).toContain('2027-06-30');
      if (ws.capTable.safes?.length) expect(said).toMatch(/SAFE 50%/);
      if (ws.capTable.round) expect(said).toContain('modelled priced round (Series X');
      // The pro rata and maturity terms are in the records' comments, for whoever reads the package next.
      const txText = e.files.find((f) => f.name === 'Transactions.ocf.json')!.text + e.files.find((f) => f.name === 'Stakeholders.ocf.json')!.text;
      expect(txText).toContain('Pro rata right (FounderKit): buys 100%');
      const r = reimport(e);
      expect([seed, r.errors]).toEqual([seed, []]);
      const target = expressible(ws);
      let before: ReturnType<typeof numbers> | null = null;
      try {
        before = numbers({ ...target.capTable, currency: ws.company.currency });
      } catch {
        before = null;
      }
      if (before) expect([seed, numbers(afterImport(ws, e))]).toEqual([seed, before]);
    }
  });

  it('round-trips through the .ocf.zip as well', async () => {
    for (let seed = 1; seed <= 20; seed += 1) {
      const e = exportOcf(randomWorkspace(seed), AT);
      const files = await unzipJsonFiles(exportOcfZip(e));
      expect(importOcf(files).capTable).toEqual(reimport(e).capTable);
    }
  });
});

describe('note anti-dilution and MFN in the OCF package (2026-12-22)', () => {
  const ws: OcfExportSource = {
    company: { name: 'Co', currency: 'USD' },
    capTable: {
      holders: [{ name: 'Founders', kind: 'founder', shares: 9_000_000 }],
      optionsGranted: 0,
      optionPoolAvailable: 0,
      safes: [],
      notes: [{ investor: 'Angel', principal: 500_000, interestRatePct: 8, issueDate: '2025-01-01', cap: 4_500_000, mfn: true, antiDilution: 'broad-based' }],
      round: null,
    },
  };

  it('writes mfn: true as conversion_mfn, and lists anti-dilution as not carried (comments only)', () => {
    const e = exportOcf(ws, AT);
    expect(validate(e)).toEqual(allValid(e));
    const tx = (e.files.find((f) => f.name === 'Transactions.ocf.json')!.json as any).items;
    const noteTx = tx.find((t: any) => t.convertible_type === 'NOTE');
    const mech = noteTx.conversion_triggers[0].conversion_right.conversion_mechanism;
    expect(mech.conversion_mfn).toBe(true);
    expect(noteTx.comments.join(' ')).toContain('Anti-dilution (FounderKit): broad-based');
    expect(e.notCarried.join('\n')).toContain('Anti-dilution terms of convertible notes (Angel (broad-based)): OCF 1.2.1 has no field for them');
    const r = reimport(e);
    expect(r.errors).toEqual([]);
    expect(r.capTable!.notes).toEqual([{ investor: 'Angel', principal: 500_000, interestRatePct: 8, issueDate: '2025-01-01', cap: 4_500_000, mfn: true }]);
    expect(r.notes.join('\n')).toContain('it is an MFN note; imported with mfn: true');
  });
});

describe('note annual compounding in the OCF package (round 21)', () => {
  const ws: OcfExportSource = {
    company: { name: 'Co', currency: 'USD' },
    capTable: {
      holders: [{ name: 'Founders', kind: 'founder', shares: 9_000_000 }],
      optionsGranted: 0,
      optionPoolAvailable: 0,
      safes: [],
      notes: [
        { investor: 'Annual', principal: 500_000, interestRatePct: 8, issueDate: '2025-01-01', compounding: 'annual' },
        { investor: 'Simple', principal: 100_000, interestRatePct: 6, issueDate: '2025-01-01' },
      ],
      round: null,
    },
  };

  it('writes COMPOUNDING with an ANNUAL accrual period and reads it back as compounding: annual', () => {
    const e = exportOcf(ws, AT);
    expect(validate(e)).toEqual(allValid(e));
    const tx = (e.files.find((f) => f.name === 'Transactions.ocf.json')!.json as any).items;
    const mechs = tx
      .filter((t: any) => t.convertible_type === 'NOTE')
      .map((t: any) => t.conversion_triggers[0].conversion_right.conversion_mechanism);
    expect(mechs[0].compounding_type).toBe('COMPOUNDING');
    expect(mechs[0].interest_accrual_period).toBe('ANNUAL');
    expect(mechs[1].compounding_type).toBe('SIMPLE');
    expect(mechs[1].interest_accrual_period).toBe('DAILY');
    const r = reimport(e);
    expect(r.errors).toEqual([]);
    expect(r.capTable!.notes).toEqual([
      { investor: 'Annual', principal: 500_000, interestRatePct: 8, issueDate: '2025-01-01', compounding: 'annual' },
      { investor: 'Simple', principal: 100_000, interestRatePct: 6, issueDate: '2025-01-01' },
    ]);
  });
});
