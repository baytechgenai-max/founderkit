/**
 * Export the cap table as an Open Cap Table Format (OCF 1.2.1) package: the standard way to carry a cap table to
 * Carta, Pulley, a law firm's system or any other OCF reader. The reverse of `importOcf` (ocf.ts).
 *
 * A package is a manifest plus JSON files (stakeholders, stock classes, stock plans, transactions), zipped as an
 * `.ocf.zip` (`exportOcfZip`). OCF records history, not a snapshot, so the export writes the cap table as it stands
 * today as issuances dated the "as of" date:
 *
 * - each shareholder row -> a stakeholder and one stock issuance (common, or the preferred class of its series);
 * - each preferred series with its terms -> a PREFERRED stock class: liquidation_preference_multiple,
 *   participation_cap_multiple, seniority (FounderKit's order, renumbered from 1), a 1:1 conversion into common;
 *   the money paid is quantity x share_price, exact to the cent (see `pricedIssuances`);
 * - options granted -> one OPTION grant from the stock plan per grant entered, for the whole grant at its strike
 *   (or one placeholder grant for the plain total); a vesting grant is dated its grant date with a `vestings`
 *   schedule (the monthly vesting dates and whole shares); exercised options are an OCF exercise of the grant
 *   (`TX_EQUITY_COMPENSATION_EXERCISE`) resulting in common stock issued from the plan at its strike. The plan
 *   reserves granted + unissued pool, and everything drawn from it (the grants and the stock issued on exercise)
 *   names the plan, so the pool is the plan's reserve less what names it (OCF-Tools' rule, as the importer counts
 *   it);
 * - SAFEs -> SAFE convertible issuances (SAFE_CONVERSION: cap, discount, pre- or post-money);
 * - convertible notes -> NOTE convertible issuances (CONVERTIBLE_NOTE_CONVERSION: one simple Actual/365 rate
 *   accruing daily from the issue date, cap, discount).
 *
 * Nothing is dropped quietly. What OCF 1.2.1 cannot hold (pro rata rights, a note's maturity date, uncapped
 * participation, the modelled rounds) is listed in `notCarried`; what OCF requires and FounderKit does not record
 * (the company's formation date and country, who holds each option, share prices of common stock...) is written
 * as a stated placeholder and listed in `assumed`. Both lists are also written into the manifest's `comments`.
 *
 * Pure and dependency-free: the server's `export_ocf` tool and the view's "Download OCF package" button both use it.
 */
import { addMonths, dayNumber, HOLDER_KINDS, normalizeTerms, plausibleDate, type CapTableInput, type Holder } from './captable';
import { md5Hex } from './md5';
import { parseOcfNumeric } from './ocf';
import { zipFiles } from './zip';

export const OCF_EXPORT_VERSION = '1.2.1';

export interface OcfExportSource {
  company: { name?: string; currency?: string };
  capTable: CapTableInput;
}

export interface OcfExportOptions {
  /** YYYY-MM-DD the package describes; default today (local time). Issuances without a date of their own get it. */
  asOf?: string;
  /** When the package was generated (ISO 8601); default now. Also the zip entries' time. */
  generatedAt?: string;
  /** The company's formation date (YYYY-MM-DD), required by OCF; FounderKit does not record it. */
  formationDate?: string;
  /** The country the company was formed in (ISO 3166-1 alpha-2, e.g. US), required by OCF. */
  country?: string;
  /** The state or province of formation (ISO 3166-2 subdivision code without the country, e.g. DE). */
  subdivision?: string;
}

export interface OcfExportFile {
  name: string;
  /** The JSON text written (two-space indented, ending in a newline). */
  text: string;
  json: Record<string, unknown>;
}

export interface OcfExport {
  version: string;
  asOf: string;
  /** Suggested name of the zip: `<company>-<as of>.ocf.zip`. */
  fileName: string;
  /** The manifest first, then the files it lists. */
  files: OcfExportFile[];
  /** What FounderKit holds that OCF 1.2.1 cannot express: not in the package (or only in a comment). */
  notCarried: string[];
  /** Fields OCF requires that FounderKit does not record, and how they were filled. */
  assumed: string[];
  counts: {
    stakeholders: number;
    stockClasses: number;
    stockIssuances: number;
    optionGrants: number;
    safes: number;
    notes: number;
    transactions: number;
  };
}

// ---------------------------------------------------------------------------
// Numbers: OCF writes them as strings with at most 10 decimals.
// ---------------------------------------------------------------------------

const ONE_DEC = BigInt(10) ** BigInt(10);
const ZERO = BigInt(0);

/**
 * A finite whole count (shares: a quantity, a reserve, an authorization) as an OCF Numeric with every digit:
 * String(1e22) is "1e+22" and OCF Numeric has no exponent (the schema pattern is digits with at most 10 decimals),
 * so a share count from 1e21 up would be written invalid (QA round 39). BigInt is exact for a whole double.
 */
function ocfWhole(n: number): string {
  const r = Math.round(num(n));
  return Number.isSafeInteger(r) ? String(r) : BigInt(r).toString();
}

/** A finite number as an OCF Numeric: the shortest decimal that reads back as the same number, at most 10 places. */
export function ocfNumeric(n: number): string {
  if (!Number.isFinite(n)) throw new Error(`${n} is not a number OCF can hold.`);
  let s = String(n);
  if (/e/i.test(s)) {
    // 1e21 and above are whole numbers (String writes them "1e+21"): every digit, as OCF Numeric has no exponent.
    // Below that, a negative exponent is a small decimal: toFixed(10) writes it out (and rounds to 0 past 10 places).
    if (Number.isInteger(n)) return BigInt(n).toString();
    s = n.toFixed(10).replace(/\.?0+$/, '');
  } else if ((s.split('.')[1]?.length ?? 0) > 10) {
    s = n.toFixed(10).replace(/\.?0+$/, '');
  }
  return s === '-0' ? '0' : s;
}

/** A scaled decimal (x 10^10) as an OCF Numeric. */
function scaledText(d: bigint): string {
  const neg = d < ZERO;
  const a = neg ? -d : d;
  const frac = (a % ONE_DEC).toString().padStart(10, '0').replace(/0+$/, '');
  return `${neg ? '-' : ''}${a / ONE_DEC}${frac ? `.${frac}` : ''}`;
}

/** A percentage (e.g. 20 for 20%) as an OCF Percentage (0.2), at most 10 decimals, within 0..1. */
const fraction = (pct: number): string => ocfNumeric(Math.min(1, Math.max(0, Math.round((pct / 100) * 1e10) / 1e10)));

const num = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? v : 0);
const txt = (v: unknown): string => (typeof v === 'string' ? v.trim() : '');

/**
 * The stock issuances that give a holding of `shares` the exact total `invested`. One issuance at `invested /
 * shares` when that price has at most 10 decimals (the usual case: a round's price). Otherwise the last share is a
 * certificate of its own at the price that makes the total exact, because OCF stores a price per share, not the
 * money paid, and the preference is a multiple of the money paid.
 */
export function pricedIssuances(shares: number, invested: number): Array<{ quantity: string; price: string }> {
  const s = BigInt(Math.round(shares));
  const total = parseOcfNumeric(ocfNumeric(Math.max(0, invested))) ?? ZERO;
  if (s <= BigInt(1)) return [{ quantity: s.toString(), price: scaledText(total) }];
  const price = total / s;
  if (price * s === total) return [{ quantity: s.toString(), price: scaledText(price) }];
  const last = total - (s - BigInt(1)) * price;
  return [
    { quantity: (s - BigInt(1)).toString(), price: scaledText(price) },
    { quantity: '1', price: scaledText(last) },
  ];
}

const REL: Record<string, string> = { founder: 'FOUNDER', investor: 'INVESTOR', employee: 'EMPLOYEE', advisor: 'ADVISOR', other: 'OTHER' };
/** The OCF relationship for a holder kind: own keys only (a hostile kind such as `constructor` is not one). */
const relOf = (kind: unknown): string | undefined => (typeof kind === 'string' && Object.prototype.hasOwnProperty.call(REL, kind) ? REL[kind] : undefined);

const slug = (s: string): string =>
  s
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60) || 'company';

/** Today in the local timezone, as FounderKit dates everything (the server's and the view's "today"). */
const todayLocal = (): string => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

const listNames = (xs: string[], max = 6): string => (xs.length <= max ? xs.join(', ') : `${xs.slice(0, max).join(', ')} and ${xs.length - max} more`);

// ---------------------------------------------------------------------------
// The export
// ---------------------------------------------------------------------------

export function exportOcf(source: OcfExportSource, options: OcfExportOptions = {}): OcfExport {
  const cap = source.capTable ?? ({ holders: [] } as CapTableInput);
  const currency = /^[A-Z]{3}$/.test(txt(source.company?.currency).toUpperCase()) ? txt(source.company?.currency).toUpperCase() : 'USD';
  const company = txt(source.company?.name) || 'Company';
  const asOf = options.asOf && dayNumber(options.asOf) !== null ? options.asOf : todayLocal();
  const generatedAt = options.generatedAt && !Number.isNaN(Date.parse(options.generatedAt)) ? new Date(options.generatedAt).toISOString() : new Date().toISOString();
  const money = (amount: number | string) => ({ amount: typeof amount === 'string' ? amount : ocfNumeric(amount), currency });
  const notCarried: string[] = [];
  const assumed: string[] = [];
  if (currency !== txt(source.company?.currency).toUpperCase()) assumed.push(`The workspace's currency "${txt(source.company?.currency)}" is not a three-letter ISO code, which OCF requires: amounts are written in USD.`);

  // ---- Issuer --------------------------------------------------------------------------------------------------
  const formation = options.formationDate && plausibleDate(options.formationDate) ? options.formationDate : null;
  const country = options.country && /^[A-Za-z]{2}$/.test(options.country) ? options.country.toUpperCase() : null;
  const issuer: Record<string, unknown> = {
    object_type: 'ISSUER',
    id: 'issuer',
    legal_name: company,
    formation_date: formation ?? asOf,
    country_of_formation: country ?? 'US',
  };
  if (options.subdivision && /^[A-Za-z0-9]{1,3}$/.test(options.subdivision)) issuer.country_subdivision_of_formation = options.subdivision.toUpperCase();
  if (!formation || !country) {
    const missing = [!formation ? `formation date (written as the as-of date, ${asOf})` : null, !country ? 'country of formation (written as US)' : null].filter(Boolean);
    assumed.push(`The company's ${missing.join(' and ')}: OCF requires ${missing.length === 1 ? 'it' : 'both'} and FounderKit does not record ${missing.length === 1 ? 'it' : 'them'}. Correct ${missing.length === 1 ? 'it' : 'them'} in the receiving system, or export again with ${[!formation ? 'the formation date' : null, !country ? 'the country' : null].filter(Boolean).join(' and ')}.`);
  }

  // ---- Stakeholders --------------------------------------------------------------------------------------------
  const stakeholders: Array<Record<string, unknown>> = [];
  const addStakeholder = (name: string, type: 'INDIVIDUAL' | 'INSTITUTION', relationship: string | null, comments?: string[]): string => {
    const id = `sh-${stakeholders.length + 1}`;
    stakeholders.push({
      object_type: 'STAKEHOLDER',
      id,
      name: { legal_name: name },
      stakeholder_type: type,
      ...(relationship ? { current_relationships: [relationship] } : {}),
      ...(comments?.length ? { comments } : {}),
    });
    return id;
  };

  const holders = (cap.holders ?? []).map((h, i) => ({ h, i, name: txt(h?.name) || `Holder ${i + 1}` }));
  const zeroRows = holders.filter(({ h }) => !(num(h?.shares) > 0));
  if (zeroRows.length) notCarried.push(`${zeroRows.length} shareholder row${zeroRows.length === 1 ? '' : 's'} with no shares (${listNames(zeroRows.map((r) => r.name))}): nothing is issued to ${zeroRows.length === 1 ? 'it' : 'them'}, so ${zeroRows.length === 1 ? 'it is' : 'they are'} not in the package (FounderKit leaves ${zeroRows.length === 1 ? 'it' : 'them'} out of the cap table too).`);
  const live = holders.filter(({ h }) => num(h?.shares) > 0);

  // ---- Stock classes -------------------------------------------------------------------------------------------
  // One preferred class per series and terms, as the cap table groups them (same series name, case-insensitive,
  // and the same normalised terms); a preferred row without a series name is a class of its own.
  interface PrefClass { id: string; key: string; name: string; terms: ReturnType<typeof normalizeTerms>; raw: Holder['preferred']; rows: typeof live; prefix: string }
  const prefClasses: PrefClass[] = [];
  const takenNames = new Set<string>(['common stock']);
  const uniqueName = (base: string): string => {
    const b = base.slice(0, 74);
    let name = b;
    for (let n = 2; takenNames.has(name.toLowerCase()); n += 1) name = `${b} (${n})`;
    takenNames.add(name.toLowerCase());
    return name;
  };
  const classOf = new Map<number, PrefClass>();
  for (const row of live) {
    const p = row.h.preferred;
    if (!p) continue;
    const terms = normalizeTerms(p);
    const series = txt(p.series);
    const key = `${series ? series.toLowerCase() : `row:${row.i}`}|${terms.multiple}|${terms.participating}|${terms.capMultiple}|${terms.seniority}`;
    let c = prefClasses.find((x) => x.key === key);
    if (!c) {
      const n = prefClasses.length + 1;
      c = { id: `pref-${n}`, key, name: uniqueName(series || `Preferred (${row.name})`), terms, raw: p, rows: [], prefix: `PS${n}-` };
      prefClasses.push(c);
    }
    c.rows.push(row);
    classOf.set(row.i, c);
  }
  const renamed = prefClasses.filter((c) => txt(c.raw?.series) && c.name !== txt(c.raw?.series).slice(0, 74));
  if (renamed.length) assumed.push(`${renamed.length} preferred series share a name with another series that has different terms, so ${renamed.length === 1 ? 'its class is' : 'their classes are'} named ${listNames(renamed.map((c) => `"${c.name}"`))} (one stock class has one set of terms).`);
  const unnamed = prefClasses.filter((c) => !txt(c.raw?.series));
  if (unnamed.length) assumed.push(`${unnamed.length} preferred holding${unnamed.length === 1 ? ' has' : 's have'} no series name; ${unnamed.length === 1 ? 'its class is' : 'each is a class'} named after the holder (${listNames(unnamed.map((c) => `"${c.name}"`))}).`);

  // Seniority: OCF pays a higher number first, as FounderKit does; renumbered 1, 2, ... in FounderKit's order (common is 0).
  const levels = [...new Set(prefClasses.map((c) => c.terms.seniority))].sort((a, b) => a - b);
  const moved = prefClasses.filter((c) => levels.indexOf(c.terms.seniority) !== c.terms.seniority);
  if (moved.length) {
    const modelled = [cap.round ? 'the modelled round' : null, (cap.laterRounds ?? []).length ? 'the later rounds' : null, (cap.offers ?? []).length ? 'the term sheets' : null].filter(Boolean);
    notCarried.push(`Seniority numbers: OCF keeps the order of the preferred classes (written 1, 2, ...), and an OCF import, FounderKit's included, numbers them again from 0 (${listNames(moved.map((c) => `"${c.name}" ${c.terms.seniority} -> ${levels.indexOf(c.terms.seniority)}`))}). The order is the same${modelled.length ? `, but the seniority of ${modelled.join(', ')} is a number compared with these: check it after a re-import` : ''}.`);
  }
  const uncapped = prefClasses.filter((c) => c.terms.participating && !Number.isFinite(c.terms.capMultiple));
  if (uncapped.length) {
    notCarried.push(`Participation without a cap (${listNames(uncapped.map((c) => `"${c.name}"`))}): OCF 1.2.1 can only say participating up to a cap (participation_cap_multiple), so ${uncapped.length === 1 ? 'this class reads' : 'these classes read'} as non-participating there. Set the participation in the receiving system.`);
  }
  const commonShares = live.filter(({ i }) => !classOf.has(i)).reduce((s, { h }) => s + num(h.shares), 0);
  // Option grants (2026-12-23): with optionGrants listed they are the granted options (as the engine reads them),
  // rounded to whole shares here; otherwise the plain total. One grant is written per grant entered.
  const grants = (Array.isArray(cap.optionGrants) ? cap.optionGrants : [])
    .map((g, i) => ({ g, i, name: txt(g?.holder).trim() || `Option holder ${i + 1}` }))
    .filter(({ g }) => num(g?.shares) > 0)
    .map(({ g, i, name }) => {
      const shares = Math.round(num(g.shares));
      const exercised = Math.min(shares, Math.max(0, Math.round(num(g.exercised))));
      // Vesting (round 29): grantDate, totalMonths and cliffMonths -> a materialized `vestings` schedule of exact
      // dates and whole shares (OCF 1.2.1 TX_EQUITY_COMPENSATION_ISSUANCE.vestings), cumulative round-down, and the
      // issuance dated the grant date. A grant without a complete schedule is written as before (no vesting).
      const total = num(g.totalMonths);
      const cliffRaw = Math.max(0, Math.round(num(g.cliffMonths)));
      const grantDate = typeof g.grantDate === 'string' && plausibleDate(g.grantDate) ? g.grantDate.trim() : null;
      const vesting = grantDate && Number.isInteger(total) && total >= 1 && total <= 600 && cliffRaw <= total ? { grantDate, totalMonths: total, cliffMonths: cliffRaw } : null;
      const schedule: Array<{ date: string; amount: string }> = [];
      if (vesting) {
        let vestedSoFar = 0;
        for (let m = 1; m <= vesting.totalMonths; m++) {
          const cum = m === vesting.totalMonths ? shares : Math.floor((shares * m) / vesting.totalMonths + 1e-9);
          if (m >= Math.max(1, vesting.cliffMonths)) {
            schedule.push({ date: addMonths(vesting.grantDate, m), amount: ocfWhole(Math.max(0, cum - vestedSoFar)) });
            vestedSoFar = cum;
          }
        }
      }
      return { i, name, kind: HOLDER_KINDS.includes(g.kind as (typeof HOLDER_KINDS)[number]) ? g.kind! : 'employee', shares, strikePrice: Math.max(0, num(g.strikePrice)), exercised, unexercised: shares - exercised, afterRound: g.afterRound === true, vesting, schedule };
    });
  const granted = grants.length ? grants.reduce((a, g) => a + g.shares, 0) : Math.max(0, Math.round(num(cap.optionsGranted)));
  const pool = Math.max(0, Math.round(num(cap.optionPoolAvailable)));
  const stockClasses: Array<Record<string, unknown>> = [
    {
      object_type: 'STOCK_CLASS',
      id: 'common',
      name: 'Common Stock',
      class_type: 'COMMON',
      default_id_prefix: 'CS-',
      initial_shares_authorized: ocfWhole(Math.max(1, commonShares + granted + pool)),
      votes_per_share: '1',
      seniority: '0',
    },
  ];
  for (const c of prefClasses) {
    const shares = c.rows.reduce((s, { h }) => s + num(h.shares), 0);
    const prices = [...new Set(c.rows.map(({ h }) => (num(h.shares) > 0 ? num(h.preferred?.invested) / num(h.shares) : 0)))];
    const first = pricedIssuances(num(c.rows[0]!.h.shares), num(c.rows[0]!.h.preferred?.invested))[0]!.price;
    const cls: Record<string, unknown> = {
      object_type: 'STOCK_CLASS',
      id: c.id,
      name: c.name,
      class_type: 'PREFERRED',
      default_id_prefix: c.prefix,
      initial_shares_authorized: ocfWhole(Math.max(1, shares)),
      votes_per_share: '1',
      seniority: String(levels.indexOf(c.terms.seniority) + 1),
      liquidation_preference_multiple: ocfNumeric(c.terms.multiple),
      // The cap as written (normalizeTerms lifts one below the preference to the preference, which pays the same).
      ...(c.terms.participating && Number.isFinite(c.terms.capMultiple) ? { participation_cap_multiple: ocfNumeric(num(c.raw?.participationCap)) } : {}),
      ...(prices.length === 1 ? { price_per_share: money(first) } : {}),
      conversion_rights: [
        {
          type: 'STOCK_CLASS_CONVERSION_RIGHT',
          conversion_mechanism: { type: 'RATIO_CONVERSION', conversion_price: money(first), ratio: { numerator: '1', denominator: '1' }, rounding_type: 'NORMAL' },
          converts_to_stock_class_id: 'common',
        },
      ],
    };
    stockClasses.push(cls);
  }
  assumed.push('Votes per share (1) and authorized shares (the shares issued, plus the options and pool for common) are not recorded in FounderKit: correct them from the charter.');
  if (prefClasses.length) assumed.push('Preferred stock converts 1:1 into common (FounderKit counts preferred shares as converted, 1:1); the conversion price is the first holder\'s price per share.');

  // ---- Transactions --------------------------------------------------------------------------------------------
  const tx: Array<Record<string, unknown>> = [];
  let certificates = 0;
  let splitCertificates = 0;
  const holderStakeholder = new Map<string, string>();
  const nameCount = new Map<string, number>();
  for (const { name } of live) nameCount.set(name, (nameCount.get(name) ?? 0) + 1);
  const proRataLines: string[] = [];
  const groupNames = new Map<string, string[]>();
  let common = 0;
  for (const row of live) {
    const { h, name } = row;
    const kind = relOf(h.kind) ? h.kind! : 'other';
    const sh = addStakeholder(name, kind === 'investor' ? 'INSTITUTION' : 'INDIVIDUAL', relOf(kind)!, num(h.proRataPct) > 0 ? [`Pro rata right (FounderKit): buys ${ocfNumeric(num(h.proRataPct))}% of its pro rata share of each priced round.`] : undefined);
    if (nameCount.get(name) === 1) holderStakeholder.set(name, sh);
    if (num(h.proRataPct) > 0) proRataLines.push(`${name} ${ocfNumeric(num(h.proRataPct))}%`);
    if (typeof h.proRataGroup === 'string' && h.proRataGroup && h.proRataGroup !== h.id) groupNames.set(h.proRataGroup, [...(groupNames.get(h.proRataGroup) ?? []), name]);
    const c = classOf.get(row.i);
    const shares = Math.round(num(h.shares));
    const base = { object_type: 'TX_STOCK_ISSUANCE', date: asOf, stakeholder_id: sh, security_law_exemptions: [], stock_legend_ids: [] };
    if (!c) {
      common += 1;
      const id = `cs-${common}`;
      tx.push({ ...base, id: `tx-${id}`, security_id: id, custom_id: `CS-${common}`, stock_class_id: 'common', share_price: money('0'), quantity: ocfWhole(shares) });
      certificates += 1;
      continue;
    }
    const parts = pricedIssuances(shares, num(h.preferred?.invested));
    if (parts.length > 1) splitCertificates += 1;
    for (const part of parts) {
      const n = tx.filter((t) => t.stock_class_id === c.id).length + 1;
      const id = `${c.id}-${n}`;
      tx.push({ ...base, id: `tx-${id}`, security_id: id, custom_id: `${c.prefix}${n}`, stock_class_id: c.id, share_price: money(part.price), quantity: part.quantity });
      certificates += 1;
    }
  }
  if (common) assumed.push('Common stock: FounderKit does not record what was paid for it, so its share price is written as 0.');
  const datedThings = ['shares', ...(grants.length ? ['options'] : []), ...((cap.safes ?? []).length ? ['SAFEs'] : [])];
  assumed.push(`Issue dates: FounderKit does not record when ${datedThings.length === 1 ? datedThings[0] : `${datedThings.slice(0, -1).join(', ')} and ${datedThings[datedThings.length - 1]}`} were issued, so every issuance is dated the as-of date (${asOf})${(cap.notes ?? []).length ? ', except notes with an issue date' : ''}.`);
  if (splitCertificates) {
    assumed.push(`${splitCertificates} preferred holding${splitCertificates === 1 ? '' : 's'} paid a total that is not a price per share with 10 decimals (OCF stores the price per share, and the preference is a multiple of the money paid): the last share of each is its own certificate at the price that makes the total exact to the cent.`);
  }

  // Options: one grant per grant entered when optionGrants are listed (the whole grant at its strike, with any
  // exercised shares written as an OCF exercise of the grant resulting in common stock issued from the plan at the
  // strike); otherwise FounderKit records only the total granted, written as one placeholder grant at an exercise
  // price of 0. The plan's reserve less what names the plan (the grants and the stock issued on exercise) is the
  // unissued pool: an import returns it. OCF 1.2.1's v1 grant shape has no vesting start field (the alpha v2
  // shape's vesting_start_date, or a TX_VESTING_START transaction, carry one) and FounderKit records none, so the
  // grant is dated the as-of date and the notes say vesting is not recorded.
  let planId: string | null = null;
  const plans: Array<Record<string, unknown>> = [];
  if (granted > 0 || pool > 0) {
    planId = 'plan';
    plans.push({ object_type: 'STOCK_PLAN', id: planId, plan_name: 'Equity Incentive Plan', initial_shares_reserved: ocfWhole(granted + pool), default_cancellation_behavior: 'RETURN_TO_POOL', stock_class_ids: ['common'] });
    assumed.push(`Option pool: one stock plan ("Equity Incentive Plan", the name is a placeholder) reserving ${(granted + pool).toLocaleString('en-US')} shares, the options granted plus the unissued pool.`);
  }
  let grantExercised = 0;
  let optionGrantsWritten = 0;
  if (grants.length) {
    const grantStakeholder = new Map<string, string>();
    for (const g of grants) {
      let sh = holderStakeholder.get(g.name) ?? grantStakeholder.get(g.name);
      if (!sh) {
        sh = addStakeholder(g.name, 'INDIVIDUAL', relOf(g.kind) ?? 'EMPLOYEE');
        grantStakeholder.set(g.name, sh);
      }
      optionGrantsWritten += 1;
      const optId = `opt-${optionGrantsWritten}`;
      let exercisedSecurity: string | null = null;
      if (g.exercised > 0) {
        // Exercised options: common stock issued from the plan to the holder at the strike price (cash paid to the
        // company), resulting from the exercise of the grant below.
        grantExercised += g.exercised;
        common += 1;
        certificates += 1;
        exercisedSecurity = `cs-${common}`;
        tx.push({
          object_type: 'TX_STOCK_ISSUANCE',
          date: asOf,
          stakeholder_id: sh,
          security_law_exemptions: [],
          stock_legend_ids: [],
          id: `tx-${exercisedSecurity}`,
          security_id: exercisedSecurity,
          custom_id: `CS-${common}`,
          stock_class_id: 'common',
          ...(planId ? { stock_plan_id: planId } : {}),
          share_price: money(g.strikePrice),
          quantity: ocfWhole(g.exercised),
          comments: [`Option exercise: ${g.exercised.toLocaleString('en-US')} of ${g.shares.toLocaleString('en-US')} options exercised at ${g.strikePrice.toLocaleString('en-US')} a share (FounderKit), issued as common stock from the plan; the exercise date is not recorded, so it is dated ${asOf}.`],
        });
      }
      tx.push({
        object_type: 'TX_EQUITY_COMPENSATION_ISSUANCE',
        id: `tx-${optId}`,
        security_id: optId,
        custom_id: `OPT-${optionGrantsWritten}`,
        date: g.vesting ? g.vesting.grantDate : asOf,
        stakeholder_id: sh,
        stock_plan_id: planId,
        stock_class_id: 'common',
        compensation_type: 'OPTION',
        quantity: ocfWhole(g.shares),
        exercise_price: money(g.strikePrice),
        ...(g.vesting ? { vestings: g.schedule } : {}),
        expiration_date: null,
        termination_exercise_windows: [],
        security_law_exemptions: [],
        comments: [
          g.vesting
            ? `Option grant: ${g.shares.toLocaleString('en-US')} granted ${g.vesting.grantDate} at ${g.strikePrice.toLocaleString('en-US')} a share${g.exercised > 0 ? `, ${g.exercised.toLocaleString('en-US')} exercised (written as an exercise of the grant into common stock)` : ''}; ${g.vesting.totalMonths}-month monthly vesting${g.vesting.cliffMonths > 0 ? ` with a ${g.vesting.cliffMonths}-month cliff` : ''}, written as the vestings schedule of vesting dates and whole shares (FounderKit; expiry is not recorded).`
            : `Option grant: ${g.shares.toLocaleString('en-US')} granted at ${g.strikePrice.toLocaleString('en-US')} a share${g.exercised > 0 ? `, ${g.exercised.toLocaleString('en-US')} exercised (written as an exercise of the grant into common stock)` : ''}; the grant date and any vesting start are not recorded, so it is dated ${asOf}.`,
        ],
      });
      if (exercisedSecurity) {
        tx.push({
          object_type: 'TX_EQUITY_COMPENSATION_EXERCISE',
          id: `tx-ex-${optionGrantsWritten}`,
          date: asOf,
          security_id: optId,
          quantity: ocfWhole(g.exercised),
          resulting_security_ids: [exercisedSecurity],
          comments: [`Option exercise: ${g.exercised.toLocaleString('en-US')} of ${g.shares.toLocaleString('en-US')} options exercised at ${g.strikePrice.toLocaleString('en-US')} a share (FounderKit); the exercise date is not recorded, so it is dated ${asOf}.`],
        });
      }
    }
    const vestedGrants = grants.filter((g) => g.vesting);
    assumed.push(`Option grants: one OPTION grant per grant entered, for the whole grant at its strike (expiry is not recorded)${vestedGrants.length ? `; for the ${vestedGrants.length} grant${vestedGrants.length === 1 ? '' : 's'} with vesting the issuance is dated the grant date and \`vestings\` lists each monthly vesting date and its whole shares (totalMonths, cliffMonths recoverable from the schedule)` : ''}${grantExercised > 0 ? `; the ${grantExercised.toLocaleString('en-US')} exercised share${grantExercised === 1 ? '' : 's'} ${grantExercised === 1 ? 'is' : 'are'} written as an exercise of ${grantExercised === 1 ? 'that grant' : 'their grants'} resulting in common stock issued from the plan at the strike price, dated ${asOf}` : ''}.`);
    if (grantExercised > 0) notCarried.push(`The option exercise dates (${grantExercised.toLocaleString('en-US')} exercised share${grantExercised === 1 ? '' : 's'}): FounderKit does not record them, so the exercised shares are dated ${asOf} and the options as granted on the same date.`);
    // A grant made after the round's close (afterRound) comes out of the post-round pool; OCF has no field for that
    // effective date, so it is written like any other grant and a re-import reads it as granted before the round
    // (QA round 29).
    const afterRoundNames = grants.filter((g) => g.afterRound).map((g) => `"${g.name}"`);
    if (afterRoundNames.length) notCarried.push(`Grants made after the priced round's close (${listNames(afterRoundNames)}): OCF 1.2.1 has no field for the grant's effective date, so ${afterRoundNames.length === 1 ? 'it is' : 'they are'} written as granted before the round (imported back into FounderKit, the shares count in the pre-money).`);
  } else if (granted > 0) {
    const sh = addStakeholder('Option holders (all grants)', 'INDIVIDUAL', 'EMPLOYEE', ['FounderKit records the total of options granted, not each grant: replace this with the real grants.']);
    optionGrantsWritten += 1;
    tx.push({
      object_type: 'TX_EQUITY_COMPENSATION_ISSUANCE',
      id: 'tx-opt-1',
      security_id: 'opt-1',
      custom_id: 'OPT-1',
      date: asOf,
      stakeholder_id: sh,
      stock_plan_id: planId,
      stock_class_id: 'common',
      compensation_type: 'OPTION',
      quantity: ocfWhole(granted),
      // Required for an option in OCF 1.2.1; FounderKit does not record it.
      exercise_price: money('0'),
      expiration_date: null,
      termination_exercise_windows: [],
      security_law_exemptions: [],
      comments: ['Total of all options granted, as FounderKit records it; holders, exercise prices, vesting and expiry are not recorded.'],
    });
    assumed.push(`Options granted: FounderKit records the total (${granted.toLocaleString('en-US')}), not who holds each grant, its exercise price, vesting or expiry. They are one grant to a placeholder stakeholder, "Option holders (all grants)", with an exercise price of 0 (OCF requires one) and no expiration date: replace it with the real grants.`);
  }

  // Investors in SAFEs and notes: one stakeholder per name, the same as a shareholder row of that name when there is one.
  const investorStakeholder = new Map<string, string>();
  const investor = (name: string): string => {
    const known = holderStakeholder.get(name) ?? investorStakeholder.get(name);
    if (known) return known;
    const id = addStakeholder(name, 'INSTITUTION', 'INVESTOR');
    investorStakeholder.set(name, id);
    return id;
  };

  const safes = (cap.safes ?? []).map((s, i) => ({ s, name: txt(s?.investor) || `SAFE ${i + 1}` }));
  const emptySafes = safes.filter(({ s }) => !(num(s?.amount) > 0));
  if (emptySafes.length) notCarried.push(`${emptySafes.length} SAFE${emptySafes.length === 1 ? '' : 's'} with no amount (${listNames(emptySafes.map((x) => x.name))}): not in the package (FounderKit leaves ${emptySafes.length === 1 ? 'it' : 'them'} out of the cap table too).`);
  let safeCount = 0;
  for (const { s, name } of safes.filter(({ s }) => num(s?.amount) > 0)) {
    safeCount += 1;
    const id = `safe-${safeCount}`;
    const mech: Record<string, unknown> = { type: 'SAFE_CONVERSION', conversion_mfn: false, conversion_timing: s.kind === 'pre-money' ? 'PRE_MONEY' : 'POST_MONEY' };
    if (num(s.cap) > 0) mech.conversion_valuation_cap = money(num(s.cap));
    if (num(s.discountPct) > 0) mech.conversion_discount = fraction(Math.min(90, num(s.discountPct)));
    const comments: string[] = [];
    if (num(s.proRataPct) > 0) {
      comments.push(`Pro rata side letter (FounderKit): buys ${ocfNumeric(num(s.proRataPct))}% of its pro rata share of the round it converts in.`);
      proRataLines.push(`${name}'s SAFE ${ocfNumeric(num(s.proRataPct))}%`);
    }
    tx.push({
      object_type: 'TX_CONVERTIBLE_ISSUANCE',
      id: `tx-${id}`,
      security_id: id,
      custom_id: `SAFE-${safeCount}`,
      date: asOf,
      stakeholder_id: investor(name),
      convertible_type: 'SAFE',
      investment_amount: money(num(s.amount)),
      seniority: 1,
      security_law_exemptions: [],
      conversion_triggers: [
        {
          trigger_id: `${id}.T1`,
          type: 'AUTOMATIC_ON_CONDITION',
          trigger_condition: 'Next equity financing',
          conversion_right: { type: 'CONVERTIBLE_CONVERSION_RIGHT', conversion_mechanism: mech, converts_to_future_round: true },
        },
      ],
      ...(comments.length ? { comments } : {}),
    });
  }

  const notes = (cap.notes ?? []).map((n, i) => ({ n, name: txt(n?.investor) || `Note ${i + 1}` }));
  const emptyNotes = notes.filter(({ n }) => !(num(n?.principal) > 0));
  if (emptyNotes.length) notCarried.push(`${emptyNotes.length} convertible note${emptyNotes.length === 1 ? '' : 's'} with no principal (${listNames(emptyNotes.map((x) => x.name))}): not in the package.`);
  let noteCount = 0;
  const maturities: string[] = [];
  const ratesWithoutDate: string[] = [];
  const antiDilutionLines: string[] = [];
  for (const { n, name } of notes.filter(({ n }) => num(n?.principal) > 0)) {
    noteCount += 1;
    const id = `note-${noteCount}`;
    const rate = Math.min(100, Math.max(0, num(n.interestRatePct)));
    const issued = typeof n.issueDate === 'string' && plausibleDate(n.issueDate) ? n.issueDate.trim() : null;
    if (rate > 0 && !issued) ratesWithoutDate.push(`${name} (${ocfNumeric(rate)}%)`);
    const mech: Record<string, unknown> = {
      type: 'CONVERTIBLE_NOTE_CONVERSION',
      interest_rates: rate > 0 && issued ? [{ rate: fraction(rate), accrual_start_date: issued }] : [],
      day_count_convention: 'ACTUAL_365',
      interest_payout: 'DEFERRED',
      interest_accrual_period: n.compounding === 'annual' ? 'ANNUAL' : 'DAILY',
      compounding_type: n.compounding === 'annual' ? 'COMPOUNDING' : 'SIMPLE',
    };
    if (num(n.cap) > 0) mech.conversion_valuation_cap = money(num(n.cap));
    if (num(n.discountPct) > 0) mech.conversion_discount = fraction(Math.min(90, num(n.discountPct)));
    if (n.mfn === true) mech.conversion_mfn = true;
    const comments: string[] = [];
    const maturity = typeof n.maturityDate === 'string' && dayNumber(n.maturityDate) !== null ? n.maturityDate.trim() : null;
    if (maturity) {
      comments.push(`Maturity date (FounderKit): ${maturity}.`);
      maturities.push(`${name} ${maturity}`);
    }
    if (num(n.proRataPct) > 0) {
      comments.push(`Pro rata right (FounderKit): buys ${ocfNumeric(num(n.proRataPct))}% of its pro rata share of the round it converts in.`);
      proRataLines.push(`${name}'s note ${ocfNumeric(num(n.proRataPct))}%`);
    }
    const antiDilution = typeof n.antiDilution === 'string' && n.antiDilution !== 'none' ? n.antiDilution : null;
    if (antiDilution) {
      comments.push(`Anti-dilution (FounderKit): ${antiDilution}.`);
      antiDilutionLines.push(`${name} (${antiDilution})`);
    }
    tx.push({
      object_type: 'TX_CONVERTIBLE_ISSUANCE',
      id: `tx-${id}`,
      security_id: id,
      custom_id: `NOTE-${noteCount}`,
      date: issued ?? asOf,
      stakeholder_id: investor(name),
      convertible_type: 'NOTE',
      investment_amount: money(num(n.principal)),
      seniority: 1,
      security_law_exemptions: [],
      conversion_triggers: [
        {
          trigger_id: `${id}.T1`,
          type: 'AUTOMATIC_ON_CONDITION',
          trigger_condition: 'Next equity financing',
          conversion_right: { type: 'CONVERTIBLE_CONVERSION_RIGHT', conversion_mechanism: mech, converts_to_future_round: true },
        },
      ],
      ...(comments.length ? { comments } : {}),
    });
  }
  if (noteCount) assumed.push('Convertible notes: interest on the Actual/365 day count, accrued daily and paid on conversion (simple, or compounded once per full 365 days where set: OCF COMPOUNDING with an ANNUAL accrual period), converting in the next equity financing; the valuation cap is pre-money.');
  if (maturities.length) notCarried.push(`Maturity dates of convertible notes (${listNames(maturities)}): OCF 1.2.1 has no field for one, so ${maturities.length === 1 ? 'it is' : 'they are'} only in the note's comments.`);
  if (ratesWithoutDate.length) notCarried.push(`Interest rates of notes with no issue date (${listNames(ratesWithoutDate)}): FounderKit counts no interest without one, and OCF needs the date the interest starts, so the rate is not written. Add the issue date and export again.`);
  if (proRataLines.length) notCarried.push(`Pro rata rights (${listNames(proRataLines)}): OCF 1.2.1 has no field with FounderKit's meaning (a convertible's pro_rata has no defined unit, and stock has none), so they are only in comments. Set them in the receiving system.`);
  if (antiDilutionLines.length) notCarried.push(`Anti-dilution terms of convertible notes (${listNames(antiDilutionLines)}): OCF 1.2.1 has no field for them, so they are only in the notes' comments. Set them in the receiving system.`);
  if (groupNames.size) notCarried.push(`Rows that are one holder for pro rata (${listNames([...groupNames.values()].map((g) => g.join(' + ')))}): each row is its own stakeholder in the package.`);

  // What is in FounderKit's cap table but is not an issued security.
  const round = cap.round && num(cap.round.preMoney) > 0 && num(cap.round.investment) > 0 ? cap.round : null;
  if (round) notCarried.push(`The modelled priced round (${round.name || 'Priced round'}: ${currency} ${num(round.investment).toLocaleString('en-US')} at ${currency} ${num(round.preMoney).toLocaleString('en-US')} pre-money): a plan, not issued stock, so it is not in the package. Importing the package back into FounderKit keeps it.`);
  if ((cap.laterRounds ?? []).length) notCarried.push(`${cap.laterRounds!.length} later round${cap.laterRounds!.length === 1 ? '' : 's'} modelled after it: plans, not in the package.`);
  if ((cap.offers ?? []).length) notCarried.push(`${cap.offers!.length} term sheet${cap.offers!.length === 1 ? '' : 's'} being compared: not in the package.`);
  const sales = (cap.secondaries ?? []).length;
  if (sales) notCarried.push(`${sales} secondary sale${sales === 1 ? '' : 's'} modelled: a plan, not in the package (the package holds the holders as entered). Importing the package back into FounderKit keeps ${sales === 1 ? 'it' : 'them'}.`);
  notCarried.push('Valuations: FounderKit records no 409A (or other) valuation, so the package has none. The runway, metrics, pipeline and investor updates are not cap table data and are not in it.');

  // ---- Files ---------------------------------------------------------------------------------------------------
  const docs: Array<[string, Record<string, unknown>]> = [
    ['Stakeholders.ocf.json', { file_type: 'OCF_STAKEHOLDERS_FILE', items: stakeholders }],
    ['StockClasses.ocf.json', { file_type: 'OCF_STOCK_CLASSES_FILE', items: stockClasses }],
    ...(plans.length ? ([['StockPlans.ocf.json', { file_type: 'OCF_STOCK_PLANS_FILE', items: plans }]] as Array<[string, Record<string, unknown>]>) : []),
    ['Transactions.ocf.json', { file_type: 'OCF_TRANSACTIONS_FILE', items: tx }],
  ];
  const files: OcfExportFile[] = docs.map(([name, json]) => ({ name, json, text: `${JSON.stringify(json, null, 2)}\n` }));
  const listed = (name: string) => files.filter((f) => f.name === name).map((f) => ({ filepath: `./${f.name}`, md5: md5Hex(f.text) }));
  const manifest: Record<string, unknown> = {
    ocf_version: OCF_EXPORT_VERSION,
    file_type: 'OCF_MANIFEST_FILE',
    issuer,
    as_of: asOf,
    generated_at: generatedAt,
    stock_plans_files: listed('StockPlans.ocf.json'),
    stock_legend_templates_files: [],
    stock_classes_files: listed('StockClasses.ocf.json'),
    vesting_terms_files: [],
    valuations_files: [],
    transactions_files: listed('Transactions.ocf.json'),
    stakeholders_files: listed('Stakeholders.ocf.json'),
    comments: [
      `Exported from FounderKit (OCF ${OCF_EXPORT_VERSION}): the cap table as of ${asOf}, written as issuances on that date.`,
      ...notCarried.map((n) => `Not carried: ${n}`),
      ...assumed.map((n) => `Assumed: ${n}`),
    ],
  };
  files.unshift({ name: 'Manifest.ocf.json', json: manifest, text: `${JSON.stringify(manifest, null, 2)}\n` });

  return {
    version: OCF_EXPORT_VERSION,
    asOf,
    fileName: `${slug(company)}-${asOf}.ocf.zip`,
    files,
    notCarried,
    assumed,
    counts: {
      stakeholders: stakeholders.length,
      stockClasses: stockClasses.length,
      stockIssuances: certificates,
      optionGrants: optionGrantsWritten,
      safes: safeCount,
      notes: noteCount,
      transactions: tx.length,
    },
  };
}

/** The package as an `.ocf.zip` (stored, the manifest first). */
export function exportOcfZip(e: OcfExport): Uint8Array {
  const at = new Date(Date.parse(String(e.files[0]?.json.generated_at ?? '')) || Date.UTC(1980, 0, 1));
  return zipFiles(
    e.files.map((f) => ({ name: f.name, data: f.text })),
    at,
  );
}

/** Base64 of bytes (for an MCP embedded blob or a data: link), in browsers and Node alike. */
export function bytesToBase64(bytes: Uint8Array): string {
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}

/** Plain-text summary of an export: what is in the package, what is not and why, what was filled in. */
export function describeOcfExport(e: OcfExport): string {
  const c = e.counts;
  const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
  const lines = [
    `OCF ${e.version} package ${e.fileName}, as of ${e.asOf}: ${e.files.map((f) => f.name).join(', ')}.`,
    `It holds ${plural(c.stakeholders, 'stakeholder')}, ${plural(c.stockClasses, 'stock class', 'stock classes')}, ${plural(c.stockIssuances, 'stock issuance')}, ${c.optionGrants ? (c.optionGrants === 1 ? 'one option grant' : `${c.optionGrants} option grants`) : 'no option grants'}, ${plural(c.safes, 'SAFE')} and ${plural(c.notes, 'convertible note')}.`,
    '',
    'Not carried by OCF (only in comments, or not at all):',
    ...e.notCarried.map((n) => `- ${n}`),
    '',
    'Filled in because OCF requires it and FounderKit does not record it:',
    ...e.assumed.map((n) => `- ${n}`),
  ];
  return lines.join('\n');
}
