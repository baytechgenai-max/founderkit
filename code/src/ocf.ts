/**
 * Import a cap table from the Open Cap Table Format (OCF, https://opencaptablecoalition.com),
 * the open standard cap table systems export. Written against OCF 1.2.1
 * (Open-Cap-Format-OCF tag v1.2.1); any 1.x package is read.
 *
 * An OCF package is a set of JSON files: a manifest, stakeholders, stock classes, stock plans
 * and a transaction log. Who owns what today is not stored; it is the result of the log. This
 * module replays the log and maps the result onto what FounderKit models:
 *
 * - stock issuances -> one shareholder row per stakeholder and stock class; preferred classes
 *   carry their liquidation terms (multiple, participation cap, seniority) and the money paid;
 * - option and RSU grants -> `optionGrants` (each option grant with its holder and exercise price; an RSU at
 *   strike 0; a monthly `vestings` schedule and the issuance date as `grantDate`, `totalMonths`, `cliffMonths`)
 *   and their total as `optionsGranted`; stock plans -> `optionPoolAvailable`;
 * - SAFEs (convertible_type SAFE with a SAFE conversion mechanism) -> `safes`, with cap,
 *   discount and pre- or post-money timing.
 * - Convertible notes (a CONVERTIBLE_NOTE_CONVERSION mechanism) -> `notes`, when the interest is one simple
 *   Actual/365 rate: principal (the amount outstanding), rate, accrual start date, cap, discount. OCF 1.2.1 has
 *   no maturity date field; daily or non-annual compounding, other day counts, several rates and rates with an end date are not
 *   imported (each listed with its reason).
 *
 * Cancellations, repurchases, transfers, retractions, reissuances (splits included, when every
 * pre-split certificate was reissued), consolidations, conversions and exercises are applied,
 * and the quantities they name are checked against each other.
 *
 * Nothing is dropped quietly. The result has three lists:
 * - `errors`: the package cannot be read safely (a reference to a stakeholder that is not in it,
 *   quantities that do not add up, a split that was not applied...). Nothing is imported.
 * - `excluded`: outstanding securities FounderKit does not model (warrants, convertible notes,
 *   stock appreciation rights), and shares a transaction names but the package does not
 *   contain. Each says how many shares or how much money it is.
 * - `notes`: assumptions made (a preferred class without a liquidation multiple is read as 1x)
 *   and records read but not used (vesting transactions, authorized shares).
 *
 * Pure and dependency-free: the view previews an import with it, and the server saves with it.
 */
import { addMonths, calendarMonthsBetween, DATE_MAX, DATE_MIN, dayNumber, MAX_OPTION_GRANTS, plausibleDate, type ConvertibleNote, type Holder, type HolderKind, type OptionGrant, type Safe } from './captable';

/** One file of an OCF package: its name (optional, used in messages) and its JSON text or parsed JSON. */
export interface OcfFileInput {
  name?: string;
  text?: string;
  json?: unknown;
}

export interface OcfExcluded {
  /** What it is: a warrant, a convertible note, shares a transaction points to that are not in the package... */
  kind: 'warrant' | 'note' | 'convertible' | 'sar' | 'missing-security' | 'unknown-plan-award';
  text: string;
  /** Shares it stands for, when known. */
  shares: number | null;
  /** Money it stands for (convertibles), when known. */
  amount: number | null;
}

export interface OcfClassTotal {
  id: string;
  name: string;
  type: 'COMMON' | 'PREFERRED';
  /** Outstanding shares as recorded (may be fractional). */
  shares: number;
  /** Common shares they convert into (equal to `shares` for common). */
  asConverted: number;
  holders: number;
  /** Money paid for the outstanding shares (share price x quantity). */
  invested: number;
}

export interface OcfHolderLine {
  stakeholderId: string;
  name: string;
  /** Stock class name, or "Options" for option and RSU grants. */
  security: string;
  shares: number;
}

export interface OcfCapTable {
  holders: Holder[];
  /** The granted options still outstanding: the sum of `optionGrants` (or the plain total when there are none). */
  optionsGranted: number;
  optionPoolAvailable: number;
  /**
   * Option grants with their holder and exercise price (2026-12-23), so a round trip keeps the exit spread of
   * unexercised options. Each grant is the options still outstanding: shares exercised are issued stock in the
   * package (shareholder rows), so they are not counted again on the grant. Empty when the package has none;
   * always present, so an import replaces the workspace's grants.
   */
  optionGrants: OptionGrant[];
  safes: Safe[];
  /** Convertible notes; always present, so an import replaces the notes too. */
  notes: ConvertibleNote[];
}

/**
 * Option vesting from an OCF equity grant (round 29): the issuance `date` is the grant (vesting start) date and
 * `vestings` is the materialized list of {date, amount} of whole shares. Read back as monthly vesting: the entries
 * must be one per month from the first vesting date to the last, every date = the grant date + month n, the amounts
 * summing to the whole grant. `firstMonth` = months from the grant date to the first vesting date; a cliff (more
 * than one month's worth at the first date) is `firstMonth` months (1 month and no cliff vest the same).
 */
function grantVestingFromOcf(raw: Dict, grantDate: string, wholeShares: number): { grantDate: string; totalMonths: number; cliffMonths: number } | null {
  if (!plausibleDate(grantDate)) return null;
  const v = raw.vestings;
  if (!Array.isArray(v) || v.length === 0) return null;
  const entries: Array<{ date: string; amount: bigint }> = [];
  for (const e of v) {
    if (!e || typeof e !== 'object' || Array.isArray(e)) return null;
    const d = str((e as Dict).date);
    const parsed = parseOcfNumeric((e as Dict).amount);
    if (!plausibleDate(d) || parsed === null || parsed <= ZERO) return null;
    entries.push({ date: d.trim(), amount: parsed });
  }
  entries.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  const firstMonth = calendarMonthsBetween(grantDate, entries[0]!.date);
  if (firstMonth < 1) return null;
  for (let i = 0; i < entries.length; i++) if (addMonths(grantDate, firstMonth + i) !== entries[i]!.date) return null;
  const totalMonths = firstMonth + entries.length - 1;
  if (totalMonths > 600) return null;
  const sum = entries.reduce((a, x) => a + x.amount, ZERO);
  if (sum !== BigInt(Math.max(0, Math.round(wholeShares))) * ONE_DEC) return null;
  return { grantDate, totalMonths, cliffMonths: firstMonth >= 2 ? firstMonth : 0 };
}

/**
 * The vesting of the options still outstanding after an exercise: the original schedule (proved) of `wholeShares`,
 * with `exercised` shares taken out. If `exercised` equals the shares vested at some month e of the schedule
 * (cum(e) = floor(wholeShares x e / totalMonths), e at or after the cliff), the remaining schedule is the original
 * shifted to month e: grantDate + e months, totalMonths - e, no cliff (each later month vests 1/(totalMonths - e)
 * of the outstanding shares; checked against the original cumulative at every month). Returns null when no such
 * month fits (the caller keeps the original schedule on the outstanding shares).
 */
function remainingVesting(v: { grantDate: string; totalMonths: number; cliffMonths: number }, wholeShares: number, exercised: number): { grantDate: string; totalMonths: number; cliffMonths: number } | null {
  const T = v.totalMonths;
  const cum = (m: number): number => (m <= 0 || m < v.cliffMonths ? 0 : m >= T ? wholeShares : Math.floor((wholeShares * m) / T + 1e-9));
  const outstanding = wholeShares - exercised;
  if (!(outstanding > 0)) return null;
  for (let e = Math.max(1, v.cliffMonths); e < T; e++) {
    if (cum(e) !== exercised) continue;
    const T2 = T - e;
    let ok = true;
    for (let k = 1; k <= T2 && ok; k++) {
      const want = (k === T2 ? wholeShares : cum(e + k)) - exercised;
      const got = k === T2 ? outstanding : Math.floor((outstanding * k) / T2 + 1e-9);
      if (got !== want) ok = false;
    }
    if (ok) return { grantDate: addMonths(v.grantDate, e), totalMonths: T2, cliffMonths: 0 };
  }
  return null;
}

export interface OcfImport {
  /** No errors: `capTable` is set and can replace the workspace's cap table. */
  ok: boolean;
  errors: string[];
  excluded: OcfExcluded[];
  notes: string[];
  issuer: string | null;
  asOf: string | null;
  version: string | null;
  /** The one currency the package's prices and amounts use, or null when it has none. */
  currency: string | null;
  capTable: OcfCapTable | null;
  totals: {
    stakeholders: number;
    /** Stakeholders who hold stock, options or a SAFE. */
    stakeholdersWithHoldings: number;
    holderRows: number;
    classes: OcfClassTotal[];
    /** Shareholder rows, as converted (whole shares, as saved). */
    shares: number;
    options: number;
    optionHolders: number;
    /** Option grants imported (an RSU is a grant at strike 0). */
    optionGrants: number;
    /** Unissued pool, or null when the package's plans do not say (imported as 0). */
    pool: number | null;
    safes: number;
    safeAmount: number;
    notes: number;
    /** Principal of the imported notes. */
    noteAmount: number;
    /** Shares of the outstanding securities FounderKit does not model (warrants, SARs), where known. */
    excludedShares: number;
    /** Shares transactions moved to securities the package does not contain: to check by hand. */
    missingShares: number;
    /** shares + options + pool: FounderKit's fully diluted count before any SAFE converts. */
    fullyDiluted: number;
  };
  /** Every holding imported, per stakeholder and class, before rounding: for reconciliation. */
  holdings: OcfHolderLine[];
}

// ---------------------------------------------------------------------------
// Exact decimals. OCF writes numbers as strings with up to 10 decimal places; summing them as
// floats would drift, so quantities are BigInts scaled by 10^10.
// ---------------------------------------------------------------------------

const TEN = BigInt(10);
const ZERO = BigInt(0);
const ONE_DEC = TEN ** BigInt(10);
const NUMERIC = /^[+-]?[0-9]+(\.[0-9]{1,10})?$/;
/**
 * Longest OCF Numeric read (sign, 309 whole digits, point and 10 decimals: every finite JavaScript double
 * written out, 1e308 = 309 digits). A hostile 10 MB digit string is refused before BigInt sees it.
 */
const MAX_NUMERIC_CHARS = 330;

/** Parses an OCF Numeric ("1000000.00", "+5", "0.0001"); null when it is not one (or is absurdly long). */
export function parseOcfNumeric(v: unknown): bigint | null {
  let s: string;
  if (typeof v === 'string') s = v.trim();
  else if (typeof v === 'number' && Number.isFinite(v)) s = String(v);
  else return null;
  if (s.length > MAX_NUMERIC_CHARS || !NUMERIC.test(s)) return null;
  const neg = s.startsWith('-');
  const body = s.replace(/^[+-]/, '');
  const [whole, frac = ''] = body.split('.') as [string, string?];
  const scaled = BigInt(whole) * ONE_DEC + BigInt((frac + '0000000000').slice(0, 10));
  return neg ? -scaled : scaled;
}

const toNum = (d: bigint): number => {
  const neg = d < ZERO;
  const a = neg ? -d : d;
  const n = Number(a / ONE_DEC) + Number(a % ONE_DEC) / 1e10;
  return neg ? -n : n;
};
/** Product of two scaled decimals, scaled (truncated past 10 places, which money and shares never reach). */
const mul = (a: bigint, b: bigint): bigint => (a * b) / ONE_DEC;
const isWhole = (d: bigint): boolean => d % ONE_DEC === ZERO;
/** Whole number nearest to a scaled decimal (half away from zero). */
const roundWhole = (d: bigint): bigint => {
  const half = ONE_DEC / BigInt(2);
  return d >= ZERO ? (d + half) / ONE_DEC : -((-d + half) / ONE_DEC);
};

const fmtQty = (d: bigint): string => {
  const n = toNum(d);
  return n.toLocaleString('en-US', { maximumFractionDigits: 10 });
};
const fmtAmt = (d: bigint, currency: string | null): string =>
  `${currency ? `${currency} ` : ''}${toNum(d).toLocaleString('en-US', { maximumFractionDigits: 4 })}`;

// ---------------------------------------------------------------------------
// The package
// ---------------------------------------------------------------------------

type Dict = Record<string, unknown>;
const isDict = (v: unknown): v is Dict => !!v && typeof v === 'object' && !Array.isArray(v);
const str = (v: unknown): string => (typeof v === 'string' ? v : '');
/** A lookup in a plain object table by text from the file: own keys only, never `Object.prototype` members. */
const own = <T>(table: Record<string, T>, key: string): T | undefined => (Object.prototype.hasOwnProperty.call(table, key) ? table[key] : undefined);
/** Untrusted text echoed in a message, cut to a readable length (never the whole 10 MB cell). */
const short = (v: unknown, max = 60): string => {
  const s = typeof v === 'string' ? v : String(v ?? '');
  return s.length > max ? `${s.slice(0, max - 1)}…` : s;
};

const FILE_TYPES = {
  OCF_MANIFEST_FILE: 'manifest',
  OCF_STAKEHOLDERS_FILE: 'stakeholders',
  OCF_STOCK_CLASSES_FILE: 'stockClasses',
  OCF_STOCK_PLANS_FILE: 'stockPlans',
  OCF_TRANSACTIONS_FILE: 'transactions',
  OCF_STOCK_LEGEND_TEMPLATES_FILE: 'legends',
  OCF_VESTING_TERMS_FILE: 'vesting',
  OCF_VALUATIONS_FILE: 'valuations',
  OCF_FINANCINGS_FILE: 'financings',
  OCF_DOCUMENTS_FILE: 'documents',
} as const;
type FileKind = (typeof FILE_TYPES)[keyof typeof FILE_TYPES];

/** Manifest list -> the file kind it names. */
const MANIFEST_LISTS: Array<[string, FileKind, string]> = [
  ['stakeholders_files', 'stakeholders', 'stakeholders'],
  ['stock_classes_files', 'stockClasses', 'stock classes'],
  ['stock_plans_files', 'stockPlans', 'stock plans'],
  ['transactions_files', 'transactions', 'transactions'],
];

/** Most errors listed one by one; counted, not saved. */
const MAX_LISTED_ERRORS = 25;
/**
 * Bounds of one OCF package: 50 files, 25,000 records in all (stakeholders, stock classes, plans and transactions
 * together) and 100 stock class splits. Real packages are far below these; a hostile 10 MB package is refused
 * before it is replayed. Also bounds the zip reader's 500 entries and 20 MB.
 */
const MAX_OCF_FILES = 50;
const MAX_OCF_ITEMS = 25_000;
const MAX_SPLITS = 100;
/** Bounds of the tools' schemas. */
const MAX_HOLDERS = 1000;
const MAX_SAFES = 100;
const MAX_SHARES = 1e13;
const MAX_MONEY = 1e12;
const MAX_NAME = 80;

const OPTION_TYPES = new Set(['OPTION', 'OPTION_ISO', 'OPTION_NSO']);
/** OCF 1.0's `plan_security_type`, still accepted on the deprecated TX_PLAN_SECURITY_* names. */
const PLAN_SECURITY_TYPES: Record<string, string> = { OPTION: 'OPTION', RSU: 'RSU', OTHER: 'OTHER' };

type Family = 'stock' | 'equity' | 'convertible' | 'warrant';

interface Security {
  id: string;
  family: Family;
  txId: string;
  date: string;
  stakeholderId: string;
  classId: string;
  planId: string;
  /** Shares for stock, options, warrants (null for a warrant whose quantity is not fixed); money for convertibles. */
  issued: bigint | null;
  remaining: bigint | null;
  /** Stock: price paid per share. */
  price: bigint | null;
  /** Equity compensation type (OPTION, RSU, CSAR...); convertible type (SAFE, NOTE...). */
  subtype: string;
  raw: Dict;
  closedOn: string | null;
  /** Created by another security's transaction (balance or result): it carries that security's plan charge. */
  successorOf: Security | null;
  /** Option shares exercised under this grant (TX_EQUITY_COMPENSATION_EXERCISE). */
  exercised: bigint;
}

interface StockClass {
  id: string;
  name: string;
  type: 'COMMON' | 'PREFERRED';
  raw: Dict;
  /** Common shares per share (numerator, denominator as scaled decimals); null when the class says nothing. */
  ratio: { num: bigint; den: bigint } | null;
  ratioNote: string | null;
}

interface Plan {
  id: string;
  name: string;
  reserved: bigint | null;
  returned: bigint;
  known: boolean;
}

interface Tx {
  raw: Dict;
  type: string;
  id: string;
  date: string;
  index: number;
}

class Ctx {
  errors: string[] = [];
  excluded: OcfExcluded[] = [];
  notes: string[] = [];
  private noteSet = new Set<string>();
  currencies = new Map<string, string>();
  error(text: string): void {
    this.errors.push(text);
  }
  note(text: string): void {
    // A Set, not notes.includes: thousands of distinct notes would make every add scan all the earlier ones.
    if (this.noteSet.has(text)) return;
    this.noteSet.add(text);
    this.notes.push(text);
  }
  /** Records a Monetary's currency; a second currency is an error (FounderKit has one per workspace). */
  money(v: unknown, where: string): bigint | null {
    if (!isDict(v)) return null;
    const amount = parseOcfNumeric(v.amount);
    const currency = str(v.currency).toUpperCase();
    if (amount === null) {
      this.error(`${where}: the amount "${short(v.amount)}" is not a number.`);
      return null;
    }
    if (currency && !this.currencies.has(currency)) this.currencies.set(currency, where);
    return amount;
  }
}

const label = (tx: Tx): string => `${short(tx.type, 60)} "${short(tx.id)}" (${short(tx.date, 20)})`;

function readFiles(files: OcfFileInput[], ctx: Ctx): Map<FileKind, Array<{ name: string; doc: Dict }>> {
  const byKind = new Map<FileKind, Array<{ name: string; doc: Dict }>>();
  let itemCount = 0;
  let overItems = false;
  if (files.length > MAX_OCF_FILES) {
    ctx.error(`The package has ${files.length} files; FounderKit reads up to ${MAX_OCF_FILES} files in one package.`);
    return byKind;
  }
  files.forEach((file, i) => {
    const name = short(file.name?.trim() || `file ${i + 1}`, 80);
    let doc: unknown = file.json;
    if (doc === undefined) {
      try {
        doc = JSON.parse((file.text ?? '').replace(/^\uFEFF/, ''));
      } catch {
        // No parser detail (it quotes a snippet of the file's text: a secret in a wrongly picked file would be echoed).
        ctx.error(`${name} is not valid JSON (check for a missing quote, comma or bracket).`);
        return;
      }
    }
    if (!isDict(doc) || typeof doc.file_type !== 'string') {
      ctx.error(`${name} is not an OCF file: it has no "file_type".`);
      return;
    }
    const kind = own(FILE_TYPES as Record<string, FileKind>, doc.file_type);
    if (!kind) {
      ctx.error(`${name} has an unknown file_type "${short(doc.file_type)}".`);
      return;
    }
    if (kind !== 'manifest') {
      if (!Array.isArray(doc.items)) {
        ctx.error(`${name} (${short(doc.file_type)}) has no "items" list.`);
        return;
      }
      itemCount += doc.items.length;
      if (itemCount > MAX_OCF_ITEMS) {
        if (!overItems) ctx.error(`The package has more than ${MAX_OCF_ITEMS.toLocaleString('en-US')} records; FounderKit reads up to ${MAX_OCF_ITEMS.toLocaleString('en-US')} records in one package.`);
        overItems = true;
        return;
      }
    }
    byKind.set(kind, [...(byKind.get(kind) ?? []), { name, doc }]);
  });
  return byKind;
}

const baseName = (p: string): string => p.replace(/\\/g, '/').split('/').filter(Boolean).pop() ?? p;

function items(byKind: Map<FileKind, Array<{ name: string; doc: Dict }>>, kind: FileKind): Array<{ item: Dict; file: string }> {
  const out: Array<{ item: Dict; file: string }> = [];
  for (const f of byKind.get(kind) ?? []) {
    for (const item of f.doc.items as unknown[]) out.push({ item: isDict(item) ? item : {}, file: f.name });
  }
  return out;
}

function relationshipKind(s: Dict): HolderKind {
  const rels = [
    ...(Array.isArray(s.current_relationships) ? s.current_relationships : []),
    ...(typeof s.current_relationship === 'string' ? [s.current_relationship] : []),
  ].map((r) => str(r).toUpperCase());
  if (rels.includes('FOUNDER')) return 'founder';
  if (rels.includes('INVESTOR')) return 'investor';
  if (rels.some((r) => ['EMPLOYEE', 'EXECUTIVE', 'OFFICER', 'NON_US_EMPLOYEE', 'EX_EMPLOYEE'].includes(r))) return 'employee';
  if (rels.some((r) => ['ADVISOR', 'BOARD_MEMBER', 'EX_ADVISOR', 'CONSULTANT', 'EX_CONSULTANT'].includes(r))) return 'advisor';
  return 'other';
}

/** The conversion ratio of a preferred class from its first RATIO_CONVERSION right. */
function classRatio(c: Dict, name: string, ctx: Ctx): { ratio: StockClass['ratio']; note: string | null } {
  const rights = Array.isArray(c.conversion_rights) ? c.conversion_rights.filter(isDict) : [];
  if (rights.length === 0) return { ratio: null, note: null };
  const mechs = rights.map((r) => (isDict(r.conversion_mechanism) ? r.conversion_mechanism : {}));
  const ratioMech = mechs.find((m) => str(m.type) === 'RATIO_CONVERSION');
  if (!ratioMech) {
    const kinds = [...new Set(mechs.map((m) => str(m.type) || 'unknown'))].join(', ');
    ctx.error(`Stock class "${name}" converts by ${kinds}, not by a share ratio: FounderKit cannot tell how many common shares it stands for.`);
    return { ratio: null, note: null };
  }
  return { ratio: readRatio(ratioMech.ratio, `Stock class "${name}"`, ctx), note: null };
}

function readRatio(r: unknown, where: string, ctx: Ctx): { num: bigint; den: bigint } | null {
  const num = isDict(r) ? parseOcfNumeric(r.numerator) : null;
  const den = isDict(r) ? parseOcfNumeric(r.denominator) : null;
  if (num === null || den === null || num <= ZERO || den <= ZERO) {
    ctx.error(`${where}: the conversion ratio is not two positive numbers.`);
    return null;
  }
  return { num, den };
}

/** The terms of a SAFE from its conversion triggers; null (with a reason) when it has no SAFE conversion. */
function safeTerms(raw: Dict, ctx: Ctx, where: string): { kind: 'post-money' | 'pre-money'; cap: bigint | null; discount: number | null; mfn: boolean; timingStated: boolean } | { not: string } {
  const triggers = Array.isArray(raw.conversion_triggers) ? raw.conversion_triggers.filter(isDict) : [];
  const mechs = triggers
    .map((t) => (isDict(t.conversion_right) && isDict(t.conversion_right.conversion_mechanism) ? t.conversion_right.conversion_mechanism : null))
    .filter((m): m is Dict => m !== null);
  const safe = mechs.filter((m) => str(m.type) === 'SAFE_CONVERSION');
  if (safe.length === 0) {
    const kinds = [...new Set(mechs.map((m) => str(m.type) || 'unknown'))];
    return { not: kinds.length ? `its conversion terms are ${kinds.join(', ')}, not a SAFE conversion` : 'it has no conversion terms' };
  }
  const read = safe.map((m) => {
    const cap = isDict(m.conversion_valuation_cap) ? ctx.money(m.conversion_valuation_cap, `${where}: valuation cap`) : null;
    let discount: number | null = null;
    if (m.conversion_discount !== undefined) {
      const d = parseOcfNumeric(m.conversion_discount);
      if (d === null || d < ZERO || d > ONE_DEC) ctx.error(`${where}: the discount "${short(m.conversion_discount)}" is not a fraction between 0 and 1.`);
      else discount = toNum(d) * 100;
    }
    const timing = str(m.conversion_timing);
    return { cap, discount, timing, mfn: m.conversion_mfn === true };
  });
  const first = read[0]!;
  const same = read.every((r) => r.cap === first.cap && r.discount === first.discount && r.timing === first.timing);
  if (!same) {
    ctx.error(`${where}: its SAFE conversion triggers disagree on the cap, discount or timing, so FounderKit cannot tell which terms apply.`);
  }
  return {
    kind: first.timing === 'PRE_MONEY' ? 'pre-money' : 'post-money',
    cap: first.cap,
    discount: first.discount,
    mfn: read.some((r) => r.mfn),
    timingStated: first.timing === 'PRE_MONEY' || first.timing === 'POST_MONEY',
  };
}

/**
 * A convertible note's terms, or why they are not imported. FounderKit models one simple interest rate on the
 * Actual/365 day count, accrued daily; anything else would be a different number, so it is listed rather than
 * approximated. A note whose interest converts must say so in full (compounding, day count, accrual period are
 * required in OCF): one that leaves any of them out is listed too, not read as FounderKit's own convention (QA
 * 2026-12-19, B3; key_decisions/2026-12-19-qa-fixes.md).
 */
function noteTerms(raw: Dict, ctx: Ctx, where: string): { ratePct: number; start: string | null; cap: bigint | null; discount: number | null; cashInterest: boolean; mfn: boolean; compounding: 'simple' | 'annual'; said: string[] } | { not: string } {
  const triggers = Array.isArray(raw.conversion_triggers) ? raw.conversion_triggers.filter(isDict) : [];
  const mechs = triggers
    .map((t) => (isDict(t.conversion_right) && isDict(t.conversion_right.conversion_mechanism) ? t.conversion_right.conversion_mechanism : null))
    .filter((m): m is Dict => m !== null)
    .filter((m) => str(m.type) === 'CONVERTIBLE_NOTE_CONVERSION');
  if (mechs.length === 0) return { not: 'it has no convertible note conversion terms' };
  const same = mechs.every((m) => JSON.stringify(m) === JSON.stringify(mechs[0]));
  if (!same) return { not: 'its conversion triggers give different note terms, so FounderKit cannot tell which apply' };
  const m = mechs[0]!;
  const compoundingRaw = str(m.compounding_type);
  if (compoundingRaw && compoundingRaw !== 'SIMPLE' && compoundingRaw !== 'COMPOUNDING') return { not: `its compounding type is ${compoundingRaw}; FounderKit models simple or annual (COMPOUNDING with an ANNUAL accrual period) interest` };
  const dayCount = str(m.day_count_convention);
  if (dayCount && dayCount !== 'ACTUAL_365') return { not: `its day count is ${dayCount}; FounderKit counts Actual/365` };
  const rates = Array.isArray(m.interest_rates) ? m.interest_rates.filter(isDict) : [];
  if (rates.length > 1) return { not: `it has ${rates.length} interest rates over time; FounderKit models one rate` };
  const r0 = rates[0];
  if (r0 && r0.accrual_end_date !== undefined) return { not: `its interest stops accruing on ${str(r0.accrual_end_date)}, which FounderKit does not model` };
  let ratePct = 0;
  if (r0) {
    const d = parseOcfNumeric(r0.rate);
    if (d === null || d < ZERO || d > ONE_DEC) return { not: `its interest rate "${short(r0.rate)}" is not a fraction between 0 and 1` };
    ratePct = toNum(d) * 100;
  }
  const start = r0 && dayNumber(str(r0.accrual_start_date)) !== null ? str(r0.accrual_start_date) : null;
  const cap = isDict(m.conversion_valuation_cap) ? ctx.money(m.conversion_valuation_cap, `${where}: valuation cap`) : null;
  let discount: number | null = null;
  if (m.conversion_discount !== undefined) {
    const d = parseOcfNumeric(m.conversion_discount);
    if (d === null || d < ZERO || d > ONE_DEC) return { not: `its discount "${short(m.conversion_discount)}" is not a fraction between 0 and 1` };
    discount = toNum(d) * 100;
  }
  const said: string[] = [];
  let compounding: 'simple' | 'annual' = 'simple';
  const cashInterest = str(m.interest_payout) === 'CASH';
  // How interest accrues matters only when interest converts (a rate above 0, not paid in cash).
  if (ratePct > 0 && !cashInterest) {
    const missing = ['compounding_type', 'day_count_convention', 'interest_accrual_period'].filter((k) => !str(m[k]));
    if (missing.length) {
      return { not: `its terms leave out ${missing.join(', ')} (required in OCF), so FounderKit cannot tell whether its interest is simple, Actual/365 and daily as it counts it` };
    }
    const period = str(m.interest_accrual_period);
    if (compoundingRaw === 'COMPOUNDING') {
      // FounderKit compounds once per full 365 days: OCF's COMPOUNDING with an ANNUAL accrual period.
      if (period !== 'ANNUAL') return { not: `its interest compounds (COMPOUNDING) with a ${period} accrual period; FounderKit models annual compounding (each full 365 days) only` };
      compounding = 'annual';
    } else if (period !== 'DAILY') {
      return { not: `its interest accrues ${period} (added once per period); FounderKit accrues it daily, which gives a different amount unless the round closes on a whole period` };
    }
    if (start !== null && !plausibleDate(start)) return { not: `its interest start date ${start} is outside ${DATE_MIN} to ${DATE_MAX}` };
  }
  if (cashInterest) said.push('its interest is paid in cash, so it converts on its principal only');
  if (str(m.capitalization_definition)) said.push(`its capitalization is defined as "${str(m.capitalization_definition).slice(0, 160)}"; FounderKit reads the cap as pre-money over the shares before the round plus the round's pool increase`);
  if (m.exit_multiple !== undefined) said.push('its exit multiple (what it takes in a sale) is not modelled: in a sale before a round it is repaid its principal');
  const mfn = m.conversion_mfn === true;
  if (mfn) said.push('it is an MFN note; imported with mfn: true (the lowest conversion price of any later note in the list)');
  if (r0 && start === null) said.push('its interest start date is not a date, so no interest is counted');
  return { ratePct: cashInterest ? 0 : ratePct, start, cap, discount, cashInterest, mfn, compounding, said };
}

/** Removal-type transactions by family; everything else is handled by name below. */
const NO_EFFECT = new Set([
  'TX_STOCK_ACCEPTANCE',
  'TX_EQUITY_COMPENSATION_ACCEPTANCE',
  'TX_PLAN_SECURITY_ACCEPTANCE',
  'TX_CONVERTIBLE_ACCEPTANCE',
  'TX_WARRANT_ACCEPTANCE',
  'TX_EQUITY_COMPENSATION_REPRICING',
  'CE_STAKEHOLDER_RELATIONSHIP',
  'CE_STAKEHOLDER_STATUS',
]);
const VESTING = new Set(['TX_VESTING_START', 'TX_VESTING_EVENT', 'TX_VESTING_ACCELERATION']);
const AUTHORIZED = new Set(['TX_ISSUER_AUTHORIZED_SHARES_ADJUSTMENT', 'TX_STOCK_CLASS_AUTHORIZED_SHARES_ADJUSTMENT']);
const ISSUANCES: Record<string, Family> = {
  TX_STOCK_ISSUANCE: 'stock',
  TX_EQUITY_COMPENSATION_ISSUANCE: 'equity',
  TX_PLAN_SECURITY_ISSUANCE: 'equity',
  TX_CONVERTIBLE_ISSUANCE: 'convertible',
  TX_WARRANT_ISSUANCE: 'warrant',
};
/** The deprecated TX_PLAN_SECURITY_* names are the equity compensation transactions they stand for. */
const canonical = (type: string): string => type.replace(/^TX_PLAN_SECURITY_/, 'TX_EQUITY_COMPENSATION_');

const FAMILY_OF: Record<string, Family> = {
  STOCK: 'stock',
  EQUITY_COMPENSATION: 'equity',
  CONVERTIBLE: 'convertible',
  WARRANT: 'warrant',
};
const FAMILY_WORD: Record<Family, string> = { stock: 'stock', equity: 'equity award', convertible: 'convertible', warrant: 'warrant' };

/**
 * Reads an OCF package and maps it onto FounderKit's cap table. Never throws on bad input;
 * check `ok` and the three lists.
 */
export function importOcf(files: OcfFileInput[]): OcfImport {
  const ctx = new Ctx();
  const byKind = readFiles(files, ctx);

  // --- Manifest -------------------------------------------------------------------------------
  const manifests = byKind.get('manifest') ?? [];
  if (manifests.length > 1) ctx.error(`The package has ${manifests.length} manifests; include one.`);
  const manifest = manifests[0]?.doc ?? null;
  const issuer = manifest && isDict(manifest.issuer) ? str(manifest.issuer.legal_name) || null : null;
  const asOf = manifest ? str(manifest.as_of) || null : null;
  const version = manifest ? str(manifest.ocf_version) || null : null;
  if (!manifest) {
    ctx.note('No manifest (Manifest.ocf.json): the company name and the "as of" date are unknown, and FounderKit cannot check that every file of the package is here.');
  } else {
    const major = /^(\d+)\./.exec(version ?? '')?.[1];
    if (major !== undefined && major !== '1') {
      ctx.error(`The manifest says OCF ${version}; FounderKit reads OCF 1.x (written against 1.2.1).`);
    } else if (major === undefined) {
      ctx.note(`The manifest's ocf_version "${version ?? ''}" is not a version number; read as OCF 1.x.`);
    }
    for (const [list, kind, words] of MANIFEST_LISTS) {
      const listed = Array.isArray(manifest[list]) ? (manifest[list] as unknown[]).filter(isDict).map((f) => str(f.filepath)) : [];
      const have = byKind.get(kind) ?? [];
      if (listed.length > have.length) {
        const names = new Set(have.map((f) => baseName(f.name)));
        const missing = listed.filter((p) => !names.has(baseName(p)));
        const what = missing.length ? missing.map(baseName).join(', ') : `${listed.length - have.length} more`;
        ctx.error(`The manifest lists ${listed.length} ${words} file${listed.length === 1 ? '' : 's'}, and ${what} ${missing.length === 1 ? 'is' : 'are'} missing. Choose every file of the package, or the .ocf.zip.`);
      }
    }
  }

  // --- Objects --------------------------------------------------------------------------------
  const stakeholders = new Map<string, Dict>();
  for (const { item, file } of items(byKind, 'stakeholders')) {
    const id = str(item.id);
    if (str(item.object_type) !== 'STAKEHOLDER' || !id) {
      ctx.error(`${file}: an item is not a stakeholder with an id.`);
      continue;
    }
    if (stakeholders.has(id)) ctx.error(`Stakeholder id "${id}" appears twice.`);
    stakeholders.set(id, item);
  }
  const classes = new Map<string, StockClass>();
  for (const { item, file } of items(byKind, 'stockClasses')) {
    const id = str(item.id);
    if (str(item.object_type) !== 'STOCK_CLASS' || !id) {
      ctx.error(`${file}: an item is not a stock class with an id.`);
      continue;
    }
    if (classes.has(id)) ctx.error(`Stock class id "${id}" appears twice.`);
    const type = str(item.class_type);
    if (type !== 'COMMON' && type !== 'PREFERRED') ctx.error(`Stock class "${str(item.name) || id}" has class_type "${type}"; expected COMMON or PREFERRED.`);
    const name = str(item.name) || id;
    const { ratio, note } = type === 'PREFERRED' ? classRatio(item, name, ctx) : { ratio: null, note: null };
    classes.set(id, { id, name, type: type === 'PREFERRED' ? 'PREFERRED' : 'COMMON', raw: item, ratio, ratioNote: note });
  }
  const plans = new Map<string, Plan>();
  for (const { item, file } of items(byKind, 'stockPlans')) {
    const id = str(item.id);
    if (str(item.object_type) !== 'STOCK_PLAN' || !id) {
      ctx.error(`${file}: an item is not a stock plan with an id.`);
      continue;
    }
    const reserved = parseOcfNumeric(item.initial_shares_reserved);
    if (reserved === null || reserved < ZERO) ctx.error(`Stock plan "${short(str(item.plan_name) || id)}": initial_shares_reserved "${short(item.initial_shares_reserved)}" is not a number of shares.`);
    plans.set(id, { id, name: str(item.plan_name) || id, reserved: reserved ?? ZERO, returned: ZERO, known: true });
  }

  // --- Transactions ---------------------------------------------------------------------------
  const txs: Tx[] = [];
  const txIds = new Set<string>();
  items(byKind, 'transactions').forEach(({ item, file }, index) => {
    const type = str(item.object_type);
    const id = str(item.id);
    const date = str(item.date);
    if (!type || !id) {
      ctx.error(`${file}: transaction ${index + 1} has no object_type or id.`);
      return;
    }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
      ctx.error(`${type} "${id}" has no date (YYYY-MM-DD).`);
      return;
    }
    if (txIds.has(id)) ctx.error(`Transaction id "${id}" appears twice.`);
    txIds.add(id);
    txs.push({ raw: item, type: canonical(type), id, date, index });
  });
  if (!byKind.has('transactions')) ctx.error('The package has no transactions file (Transactions.ocf.json), so nothing is issued in it.');

  // Phase 1: every issuance creates a security. Registering them all first makes the replay
  // independent of the order of same-day records (a transfer is often listed before the
  // issuance of the shares it creates).
  const secs = new Map<string, Security>();
  for (const tx of txs) {
    const family = own(ISSUANCES, tx.type);
    if (!family) continue;
    const r = tx.raw;
    const secId = str(r.security_id);
    if (!secId) {
      ctx.error(`${label(tx)} has no security_id.`);
      continue;
    }
    if (secs.has(secId)) {
      ctx.error(`${label(tx)} reuses security id "${secId}" of ${secs.get(secId)!.txId}.`);
      continue;
    }
    const stakeholderId = str(r.stakeholder_id);
    if (!stakeholders.has(stakeholderId)) {
      ctx.error(`${label(tx)} is for stakeholder "${stakeholderId}", who is not in the stakeholders file.`);
    }
    const classId = str(r.stock_class_id);
    if (family === 'stock' && !classes.has(classId)) ctx.error(`${label(tx)} is in stock class "${classId}", which is not in the stock classes file.`);
    let issued: bigint | null = null;
    let subtype = '';
    if (family === 'convertible') {
      issued = ctx.money(r.investment_amount, label(tx));
      subtype = str(r.convertible_type);
    } else {
      if (r.quantity !== undefined) {
        issued = parseOcfNumeric(r.quantity);
        if (issued === null) ctx.error(`${label(tx)}: quantity "${short(r.quantity)}" is not a number.`);
      } else if (family !== 'warrant') {
        ctx.error(`${label(tx)} has no quantity.`);
      }
      if (family === 'equity') {
        subtype = str(r.compensation_type) || own(PLAN_SECURITY_TYPES, str(r.plan_security_type)) || '';
        if (!subtype) ctx.error(`${label(tx)} has no compensation_type.`);
      }
    }
    if (issued !== null && issued < ZERO) ctx.error(`${label(tx)}: the quantity is negative.`);
    const price = family === 'stock' ? ctx.money(r.share_price, `${label(tx)}: share price`) : null;
    secs.set(secId, {
      id: secId,
      family,
      txId: tx.id,
      date: tx.date,
      stakeholderId,
      classId,
      planId: str(r.stock_plan_id),
      issued,
      remaining: issued,
      price,
      subtype,
      raw: r,
      closedOn: null,
      successorOf: null,
      exercised: ZERO,
    });
  }

  // Phase 2: everything else, in date order (file order within a day).
  const splits: Array<{ tx: Tx; classId: string; ratio: { num: bigint; den: bigint } }> = [];
  let tooManySplits = false;
  /** Transaction by id, for reissuances naming their split: one map, not a scan per reissuance. */
  const txById = new Map<string, Tx>();
  for (const tx of txs) if (!txById.has(tx.id)) txById.set(tx.id, tx);
  let vestingCount = 0;
  let authorizedCount = 0;
  let partialNoBalance = 0;
  const ordered = txs.filter((t) => !own(ISSUANCES, t.type)).sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : a.index - b.index));

  const familyOf = (type: string): Family | null => {
    const m = /^TX_(STOCK|EQUITY_COMPENSATION|CONVERTIBLE|WARRANT)_/.exec(type);
    return m ? own(FAMILY_OF, m[1]!)! : null;
  };
  /** The security a transaction acts on, if it is outstanding and of the right family. */
  const target = (tx: Tx, family: Family): Security | null => {
    const id = str(tx.raw.security_id);
    const sec = secs.get(id);
    if (!sec) {
      ctx.error(`${label(tx)} acts on security "${id}", which no issuance in the package creates.`);
      return null;
    }
    if (sec.family !== family) {
      ctx.error(`${label(tx)} acts on "${id}", which is ${FAMILY_WORD[sec.family]}, not ${FAMILY_WORD[family]}.`);
      return null;
    }
    if (tx.date < sec.date) {
      ctx.error(`${label(tx)} is dated before security "${id}" was issued (${sec.date}).`);
      return null;
    }
    if (sec.closedOn !== null) {
      ctx.error(`${label(tx)} acts on security "${id}", which was already removed on ${sec.closedOn}.`);
      return null;
    }
    return sec;
  };
  const qtyOf = (tx: Tx, field: string, isMoney = false): bigint | null => {
    const v = isMoney ? ctx.money(tx.raw[field], label(tx)) : parseOcfNumeric(tx.raw[field]);
    if (v === null) {
      if (!isMoney) ctx.error(`${label(tx)}: ${short(field, 40)} "${short(tx.raw[field])}" is not a number.`);
      return null;
    }
    if (v < ZERO) {
      ctx.error(`${label(tx)}: ${field} is negative.`);
      return null;
    }
    return v;
  };
  const close = (sec: Security, tx: Tx): void => {
    sec.remaining = ZERO;
    sec.closedOn = tx.date;
  };
  /**
   * Sets `child.successorOf = parent` unless that would close a loop (parent already follows child, directly
   * or through other securities): a package with A -> B and B -> A used to make the pool replay walk forever.
   */
  const linkSuccessor = (child: Security, parent: Security, tx: Tx | null): void => {
    for (let p: Security | null = parent; p; p = p.successorOf) {
      if (p === child) {
        ctx.error(`${tx ? `${label(tx)}: ` : ''}security "${short(child.id)}" cannot follow "${short(parent.id)}": they would form a cycle of successors.`);
        return;
      }
    }
    child.successorOf = parent;
  };
  const unit = (sec: Security): string => (sec.family === 'convertible' ? 'of' : 'shares of');
  const show = (sec: Security, d: bigint): string => (sec.family === 'convertible' ? fmtAmt(d, [...ctx.currencies.keys()][0] ?? null) : fmtQty(d));
  /** Successor securities a transaction names; missing ones are reported with the quantity they stood for. */
  const successors = (tx: Tx, source: Security, ids: string[], what: bigint | null, family: Family | 'any'): Security[] => {
    const found: Security[] = [];
    const missing: string[] = [];
    for (const id of ids) {
      if (!id) continue;
      const s = secs.get(id);
      if (!s) missing.push(id);
      else {
        if (family !== 'any' && s.family !== family) ctx.error(`${label(tx)}: resulting security "${id}" is ${FAMILY_WORD[s.family]}, not ${FAMILY_WORD[family]}.`);
        if (s.date !== tx.date && s.date > tx.date) ctx.error(`${label(tx)}: resulting security "${id}" is issued later (${s.date}).`);
        linkSuccessor(s, source, tx);
        found.push(s);
      }
    }
    if (ids.length === 0 && what !== null && what > ZERO) missing.push('');
    if (missing.length && found.length === 0) {
      const holder = stakeholderName(source.stakeholderId);
      const amount = what === null ? '' : `${show(source, what)} ${source.family === 'convertible' ? '' : 'shares '}`;
      ctx.excluded.push({
        kind: 'missing-security',
        text: `${label(tx)} turned ${amount}of ${holder}'s ${FAMILY_WORD[source.family]} "${source.id}" into ${missing[0] === '' ? 'securities it does not name' : `${missing.map((m) => `"${m}"`).join(', ')}, which the package does not contain`}. If they were issued under another id they are counted there; otherwise add them by hand.`,
        shares: what !== null && source.family !== 'convertible' ? toNum(what) : null,
        amount: what !== null && source.family === 'convertible' ? toNum(what) : null,
      });
    } else if (missing.length) {
      ctx.error(`${label(tx)} names resulting securities ${missing.map((m) => `"${m}"`).join(', ')} that the package does not contain, next to ones it does.`);
    }
    return found;
  };
  const stakeholderName = (id: string): string => {
    const s = stakeholders.get(id);
    const n = s && isDict(s.name) ? str(s.name.legal_name) : '';
    return n || id;
  };
  /** Removes `q` from a security; the rest either moves to a named balance security (checked) or stays. */
  const removeWithBalance = (tx: Tx, sec: Security, q: bigint): void => {
    const rem = sec.remaining ?? ZERO;
    if (q > rem) {
      ctx.error(`${label(tx)} removes ${show(sec, q)} ${unit(sec)} "${sec.id}", which has only ${show(sec, rem)} left.`);
      return;
    }
    const balanceId = str(tx.raw.balance_security_id);
    if (balanceId) {
      const bal = secs.get(balanceId);
      if (!bal) {
        ctx.excluded.push({
          kind: 'missing-security',
          text: `${label(tx)} moves the remaining ${show(sec, rem - q)} ${unit(sec)} ${stakeholderName(sec.stakeholderId)}'s "${sec.id}" to "${balanceId}", which the package does not contain. Add them by hand if they are outstanding.`,
          shares: sec.family === 'convertible' ? null : toNum(rem - q),
          amount: sec.family === 'convertible' ? toNum(rem - q) : null,
        });
      } else {
        if (bal.issued !== rem - q) {
          ctx.error(`${label(tx)}: the balance security "${balanceId}" holds ${show(sec, bal.issued ?? ZERO)}, but ${show(sec, rem)} - ${show(sec, q)} = ${show(sec, rem - q)} were left.`);
        }
        if (bal.stakeholderId !== sec.stakeholderId) ctx.error(`${label(tx)}: the balance security "${balanceId}" belongs to another stakeholder.`);
        linkSuccessor(bal, sec, tx);
      }
      close(sec, tx);
      return;
    }
    sec.remaining = rem - q;
    if (sec.remaining === ZERO) sec.closedOn = tx.date;
    else partialNoBalance += 1;
  };
  const ids = (v: unknown): string[] => (Array.isArray(v) ? v.map(str).filter(Boolean) : []);
  const sumIssued = (list: Security[]): bigint => list.reduce((s, x) => s + (x.issued ?? ZERO), ZERO);
  const planOf = (id: string): Plan | null => {
    if (!id) return null;
    let plan = plans.get(id);
    if (!plan) {
      plan = { id, name: id, reserved: null, returned: ZERO, known: false };
      plans.set(id, plan);
    }
    return plan;
  };

  for (const tx of ordered) {
    const r = tx.raw;
    const t = tx.type;
    if (NO_EFFECT.has(t)) continue;
    if (VESTING.has(t)) {
      vestingCount += 1;
      continue;
    }
    if (AUTHORIZED.has(t)) {
      authorizedCount += 1;
      continue;
    }
    switch (t) {
      case 'TX_STOCK_CANCELLATION':
      case 'TX_STOCK_REPURCHASE':
      case 'TX_EQUITY_COMPENSATION_CANCELLATION':
      case 'TX_WARRANT_CANCELLATION': {
        const sec = target(tx, familyOf(t)!);
        const q = qtyOf(tx, 'quantity');
        if (sec && q !== null) {
          if (sec.remaining === null) close(sec, tx);
          else removeWithBalance(tx, sec, q);
        }
        break;
      }
      case 'TX_CONVERTIBLE_CANCELLATION': {
        const sec = target(tx, 'convertible');
        const q = qtyOf(tx, 'amount', true);
        if (sec && q !== null) removeWithBalance(tx, sec, q);
        break;
      }
      case 'TX_STOCK_RETRACTION':
      case 'TX_EQUITY_COMPENSATION_RETRACTION':
      case 'TX_CONVERTIBLE_RETRACTION':
      case 'TX_WARRANT_RETRACTION': {
        const sec = target(tx, familyOf(t)!);
        if (sec) close(sec, tx);
        break;
      }
      case 'TX_STOCK_TRANSFER':
      case 'TX_EQUITY_COMPENSATION_TRANSFER':
      case 'TX_WARRANT_TRANSFER':
      case 'TX_CONVERTIBLE_TRANSFER': {
        const family = familyOf(t)!;
        const sec = target(tx, family);
        const q = family === 'convertible' ? qtyOf(tx, 'amount', true) : qtyOf(tx, 'quantity');
        if (!sec || q === null) break;
        const results = successors(tx, sec, ids(r.resulting_security_ids), q, family);
        if (results.length && sumIssued(results) !== q) {
          ctx.error(`${label(tx)} transfers ${show(sec, q)}, but its resulting securities hold ${show(sec, sumIssued(results))}.`);
        }
        if (sec.remaining === null) close(sec, tx);
        else removeWithBalance(tx, sec, q);
        break;
      }
      case 'TX_STOCK_CONVERSION': {
        const sec = target(tx, 'stock');
        const q = qtyOf(tx, 'quantity_converted');
        if (!sec || q === null) break;
        successors(tx, sec, ids(r.resulting_security_ids), q, 'stock');
        removeWithBalance(tx, sec, q);
        break;
      }
      case 'TX_STOCK_REISSUANCE': {
        const sec = target(tx, 'stock');
        if (!sec) break;
        const rem = sec.remaining ?? ZERO;
        const results = successors(tx, sec, ids(r.resulting_security_ids), rem, 'stock');
        const splitId = str(r.split_transaction_id);
        if (results.length) {
          const got = sumIssued(results);
          if (splitId) {
            const split = txById.get(splitId);
            const splitOk = split && split.type === 'TX_STOCK_CLASS_SPLIT' ? split : undefined;
            const ratio = splitOk ? readRatio(splitOk.raw.split_ratio, label(splitOk), ctx) : null;
            if (!splitOk) ctx.error(`${label(tx)} names split "${short(splitId)}", which is not a stock class split in the package.`);
            else if (str(splitOk.raw.stock_class_id) !== sec.classId) ctx.error(`${label(tx)} names split "${short(splitId)}" of another stock class.`);
            else if (ratio && got * ratio.den !== rem * ratio.num) {
              ctx.error(`${label(tx)}: ${fmtQty(rem)} shares split ${fmtQty(ratio.num)}-for-${fmtQty(ratio.den)} are ${fmtQty((rem * ratio.num) / ratio.den)}, but the reissued securities hold ${fmtQty(got)}.`);
            }
          } else if (got !== rem) {
            ctx.error(`${label(tx)} reissues ${fmtQty(rem)} shares as securities that hold ${fmtQty(got)}.`);
          }
        }
        close(sec, tx);
        break;
      }
      case 'TX_STOCK_CONSOLIDATION': {
        const sources = ids(r.security_ids)
          .map((id) => target({ ...tx, raw: { ...r, security_id: id } }, 'stock'))
          .filter((s): s is Security => s !== null);
        const total = sources.reduce((s, x) => s + (x.remaining ?? ZERO), ZERO);
        const resultId = str(r.resulting_security_id);
        const result = secs.get(resultId);
        if (!result) {
          ctx.excluded.push({
            kind: 'missing-security',
            text: `${label(tx)} consolidated ${fmtQty(total)} shares into "${resultId}", which the package does not contain. Add them by hand if they are outstanding.`,
            shares: toNum(total),
            amount: null,
          });
        } else {
          if (result.issued !== total) ctx.error(`${label(tx)}: the consolidated security "${resultId}" holds ${fmtQty(result.issued ?? ZERO)}, but the securities it replaces held ${fmtQty(total)}.`);
          if (sources[0]) linkSuccessor(result, sources[0], tx);
        }
        for (const s of sources) close(s, tx);
        break;
      }
      case 'TX_EQUITY_COMPENSATION_EXERCISE':
      case 'TX_EQUITY_COMPENSATION_RELEASE': {
        const sec = target(tx, 'equity');
        const q = qtyOf(tx, 'quantity');
        if (!sec || q === null) break;
        const rem = sec.remaining ?? ZERO;
        if (q > rem) {
          ctx.error(`${label(tx)} exercises ${fmtQty(q)} of "${sec.id}", which has only ${fmtQty(rem)} left.`);
          break;
        }
        successors(tx, sec, ids(r.resulting_security_ids), q, 'stock');
        if (t === 'TX_EQUITY_COMPENSATION_EXERCISE' && OPTION_TYPES.has(sec.subtype)) sec.exercised += q;
        sec.remaining = rem - q;
        if (sec.remaining === ZERO) sec.closedOn = tx.date;
        break;
      }
      case 'TX_WARRANT_EXERCISE': {
        const sec = target(tx, 'warrant');
        if (!sec) break;
        successors(tx, sec, ids(r.resulting_security_ids), sec.remaining, 'stock');
        close(sec, tx);
        break;
      }
      case 'TX_CONVERTIBLE_CONVERSION': {
        const sec = target(tx, 'convertible');
        if (!sec) break;
        successors(tx, sec, ids(r.resulting_security_ids), sec.remaining, 'stock');
        const balanceId = str(r.balance_security_id);
        if (balanceId) {
          const bal = secs.get(balanceId);
          if (!bal) ctx.error(`${label(tx)}: the balance convertible "${balanceId}" is not in the package.`);
          else linkSuccessor(bal, sec, tx);
        }
        close(sec, tx);
        break;
      }
      case 'TX_STOCK_PLAN_POOL_ADJUSTMENT': {
        const plan = planOf(str(r.stock_plan_id));
        const q = qtyOf(tx, 'shares_reserved');
        if (!plan) ctx.error(`${label(tx)} names no stock plan.`);
        else if (q !== null) plan.reserved = q;
        break;
      }
      case 'TX_STOCK_PLAN_RETURN_TO_POOL': {
        const plan = planOf(str(r.stock_plan_id));
        const q = qtyOf(tx, 'quantity');
        if (!plan) ctx.error(`${label(tx)} names no stock plan.`);
        else if (q !== null) plan.returned += q;
        break;
      }
      case 'TX_STOCK_CLASS_SPLIT': {
        const classId = str(r.stock_class_id);
        const ratio = readRatio(r.split_ratio, label(tx), ctx);
        if (!classes.has(classId)) ctx.error(`${label(tx)} splits stock class "${short(classId)}", which is not in the stock classes file.`);
        else if (ratio) {
          if (splits.length >= MAX_SPLITS) {
            if (!tooManySplits) ctx.error(`The package has more than ${MAX_SPLITS} stock class splits; FounderKit reads up to ${MAX_SPLITS} splits in one package.`);
            tooManySplits = true;
          } else splits.push({ tx, classId, ratio });
        }
        break;
      }
      case 'TX_STOCK_CLASS_CONVERSION_RATIO_ADJUSTMENT': {
        const c = classes.get(str(r.stock_class_id));
        const mech = isDict(r.new_ratio_conversion_mechanism) ? r.new_ratio_conversion_mechanism : null;
        if (!c) ctx.error(`${label(tx)} adjusts stock class "${str(r.stock_class_id)}", which is not in the stock classes file.`);
        else if (mech) {
          const ratio = readRatio(mech.ratio, label(tx), ctx);
          if (ratio) c.ratio = ratio;
        }
        break;
      }
      default:
        ctx.error(`${label(tx)} is a transaction type FounderKit does not know, so it cannot tell what it does to the cap table.`);
    }
  }

  // A split is applied by reissuing every certificate of the class (OCF's pattern); FounderKit
  // does not multiply shares itself. Stock left unreissued would be counted at the old number.
  for (const { tx, classId, ratio } of splits) {
    const className = classes.get(classId)?.name ?? classId;
    const stale = [...secs.values()].filter((s) => s.family === 'stock' && s.classId === classId && s.date < tx.date && (s.closedOn === null || s.closedOn > tx.date));
    for (const s of stale) {
      ctx.error(`${label(tx)} splits ${className} ${fmtQty(ratio.num)}-for-${fmtQty(ratio.den)}, but "${s.id}" (${fmtQty(s.remaining ?? ZERO)} shares of ${stakeholderName(s.stakeholderId)}) was not reissued for it, so its share count is from before the split.`);
    }
    const awards = [...secs.values()].filter((s) => s.family !== 'stock' && s.family !== 'convertible' && s.classId === classId && s.date < tx.date && s.closedOn === null);
    if (awards.length) {
      const total = awards.reduce((sum, s) => sum + (s.remaining ?? ZERO), ZERO);
      ctx.note(`${className} was split ${fmtQty(ratio.num)}-for-${fmtQty(ratio.den)} on ${tx.date}. ${awards.length} option or warrant grant${awards.length === 1 ? '' : 's'} on it from before then (${fmtQty(total)} shares) ${awards.length === 1 ? 'was' : 'were'} not reissued in the package and ${awards.length === 1 ? 'is' : 'are'} imported as recorded; if the split adjusted them, they are ${fmtQty((total * ratio.num) / ratio.den)}.`);
    }
  }

  // --- Map onto FounderKit ----------------------------------------------------------------------
  const open = [...secs.values()].filter((s) => s.closedOn === null && (s.remaining === null || s.remaining > ZERO));
  const currency = ctx.currencies.size === 1 ? [...ctx.currencies.keys()][0]! : null;
  if (ctx.currencies.size > 1) {
    const list = [...ctx.currencies.entries()].map(([c, where]) => `${c} (${where})`).join(', ');
    ctx.error(`The package uses more than one currency: ${list}. A FounderKit workspace has one.`);
  }

  // Shareholder rows: one per stakeholder and stock class.
  const groups = new Map<string, { stakeholderId: string; classId: string; qty: bigint; invested: bigint; unpriced: boolean }>();
  for (const s of open.filter((x) => x.family === 'stock')) {
    const key = `${s.stakeholderId}\u0000${s.classId}`;
    const g = groups.get(key) ?? { stakeholderId: s.stakeholderId, classId: s.classId, qty: ZERO, invested: ZERO, unpriced: false };
    const rem = s.remaining ?? ZERO;
    g.qty += rem;
    if (s.price === null) g.unpriced = true;
    else g.invested += mul(rem, s.price);
    groups.set(key, g);
  }
  const classesHeld = new Map<string, Set<string>>();
  for (const g of groups.values()) classesHeld.set(g.stakeholderId, (classesHeld.get(g.stakeholderId) ?? new Set()).add(g.classId));

  // Preferred seniority: OCF orders by number (higher is paid first, equal shares pari passu);
  // FounderKit uses whole ranks 0..20 in the same direction.
  const prefClasses = [...classes.values()].filter((c) => c.type === 'PREFERRED');
  const seniorityValues = [...new Set(prefClasses.map((c) => parseOcfNumeric(c.raw.seniority) ?? ZERO))].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  if (seniorityValues.length > 21) ctx.error(`The preferred classes have ${seniorityValues.length} seniority levels; FounderKit models up to 21.`);
  const rank = (c: StockClass): number => seniorityValues.indexOf(parseOcfNumeric(c.raw.seniority) ?? ZERO);

  const classTerms = new Map<string, Holder['preferred']>();
  for (const c of prefClasses) {
    if (![...groups.values()].some((g) => g.classId === c.id)) continue;
    const said: string[] = [];
    const multipleRaw = c.raw.liquidation_preference_multiple;
    let multiple = 1;
    if (multipleRaw === undefined) said.push('no liquidation_preference_multiple, read as 1x');
    else {
      const m = parseOcfNumeric(multipleRaw);
      if (m === null || m < ZERO || toNum(m) > 10) ctx.error(`Stock class "${short(c.name)}": liquidation_preference_multiple "${short(multipleRaw)}" is not a multiple from 0 to 10.`);
      else multiple = toNum(m);
    }
    const capRaw = c.raw.participation_cap_multiple;
    let participating = false;
    let participationCap: number | undefined;
    if (capRaw === undefined) said.push('non-participating (OCF has no participation field, and no participation cap is given)');
    else {
      const cap = parseOcfNumeric(capRaw);
      if (cap === null || cap < ZERO || toNum(cap) > 20) ctx.error(`Stock class "${short(c.name)}": participation_cap_multiple "${short(capRaw)}" is not a multiple from 0 to 20.`);
      else if (toNum(cap) > multiple) {
        participating = true;
        participationCap = toNum(cap);
        said.push(`participating up to ${toNum(cap)}x in total, preference included (from participation_cap_multiple)`);
      } else if (cap > ZERO) {
        // Kept as written (2026-12-21), so an export gives back what was entered. It pays exactly as non-participating
        // (the waterfall's payingTerms, round 13; before that fix the two forms paid a SAFE differently in a sale
        // before a priced round, which the export's round trip found).
        participating = true;
        participationCap = toNum(cap);
        said.push(`a participation cap of ${toNum(cap)}x is not above its ${multiple}x preference: imported as written (participating, capped at ${toNum(cap)}x); it takes its preference and no share of the rest, which pays the same as non-participating`);
      } else {
        said.push('a participation cap of 0 means no participation: non-participating');
      }
    }
    if (!c.ratio) said.push('no share conversion ratio, read as 1:1 into common');
    else if (c.ratio.num !== c.ratio.den) said.push(`converts ${fmtQty(c.ratio.num)}:${fmtQty(c.ratio.den)} into common, so its shares count as converted`);
    if (said.length) ctx.note(`Preferred class "${c.name}": ${said.join('; ')}.`);
    classTerms.set(c.id, {
      invested: 0,
      series: c.name.slice(0, MAX_NAME),
      multiple,
      ...(participating ? { participating: true, participationCap } : {}),
      seniority: Math.max(0, rank(c)),
    });
  }

  const holders: Holder[] = [];
  const holdings: OcfHolderLine[] = [];
  const classTotals = new Map<string, OcfClassTotal>();
  let rounded = 0;
  let truncatedNames = 0;
  for (const g of groups.values()) {
    const c = classes.get(g.classId);
    if (!c) continue;
    const person = stakeholderName(g.stakeholderId);
    const asConverted = c.type === 'PREFERRED' && c.ratio ? (g.qty * c.ratio.num) / c.ratio.den : g.qty;
    const whole = roundWhole(asConverted);
    if (!isWhole(asConverted)) rounded += 1;
    let name = (classesHeld.get(g.stakeholderId)?.size ?? 0) > 1 ? `${person} (${c.name})` : person;
    if (name.length > MAX_NAME) {
      name = `${name.slice(0, MAX_NAME - 1)}…`;
      truncatedNames += 1;
    }
    const stakeholder = stakeholders.get(g.stakeholderId) ?? {};
    const holder: Holder = { name, kind: relationshipKind(stakeholder), shares: Number(whole) };
    const terms = classTerms.get(c.id);
    if (c.type === 'PREFERRED' && terms) {
      if (g.unpriced) ctx.note(`${person}'s ${c.name} has no share price in the package, so part of the preference is 0.`);
      holder.preferred = { ...terms, invested: Math.round(toNum(g.invested) * 100) / 100 };
    }
    if (holder.shares > 0) holders.push(holder);
    else ctx.excluded.push({ kind: 'missing-security', text: `${person} holds ${fmtQty(g.qty)} ${c.name}, which rounds to 0 whole shares.`, shares: toNum(g.qty), amount: null });
    holdings.push({ stakeholderId: g.stakeholderId, name: person, security: c.name, shares: toNum(g.qty) });
    const ct = classTotals.get(c.id) ?? { id: c.id, name: c.name, type: c.type, shares: 0, asConverted: 0, holders: 0, invested: 0 };
    ct.shares += toNum(g.qty);
    ct.asConverted += toNum(asConverted);
    ct.holders += 1;
    ct.invested += toNum(g.invested);
    classTotals.set(c.id, ct);
  }
  if (rounded) ctx.note(`${rounded} holding${rounded === 1 ? ' was' : 's were'} not a whole number of shares and ${rounded === 1 ? 'was' : 'were'} rounded to the nearest share.`);
  if (truncatedNames) ctx.note(`${truncatedNames} name${truncatedNames === 1 ? ' was' : 's were'} longer than ${MAX_NAME} characters and ${truncatedNames === 1 ? 'was' : 'were'} shortened.`);

  // Options and RSUs: FounderKit counts granted awards as fully diluted shares. Each outstanding option grant is
  // imported with its holder and strike price (`optionGrants`, 2026-12-23), so a round trip through OCF keeps the
  // exit spread of the unexercised options. An RSU has no strike and is a grant at strike 0. A grant is the
  // options still outstanding: exercised shares are issued stock in the package (shareholder rows), so they are
  // not counted again on the grant.
  let options = ZERO;
  let rsus = ZERO;
  const optionHolders = new Set<string>();
  const optionsBy = new Map<string, bigint>();
  const optionGrants: OptionGrant[] = [];
  let missingStrikes = 0;
  let clampedStrikes = 0;
  let vestingGrants = 0;
  let shiftedVesting = 0;
  let unshiftedVesting = 0;
  let unreadVestings = 0;
  for (const s of open.filter((x) => x.family === 'equity')) {
    const rem = s.remaining ?? ZERO;
    if (OPTION_TYPES.has(s.subtype) || s.subtype === 'RSU') {
      options += rem;
      if (s.subtype === 'RSU') rsus += rem;
      optionHolders.add(s.stakeholderId);
      optionsBy.set(s.stakeholderId, (optionsBy.get(s.stakeholderId) ?? ZERO) + rem);
      const who = stakeholderName(s.stakeholderId);
      const whole = roundWhole(rem);
      // Vesting (round 29): a grant with a monthly `vestings` schedule and the issuance date as the grant date.
      const issuedWhole = s.issued === null ? whole : roundWhole(s.issued);
      const proved = grantVestingFromOcf(s.raw, s.date, Number(issuedWhole));
      if (!proved && Array.isArray(s.raw.vestings) && s.raw.vestings.length > 0) unreadVestings += 1;
      // Exercised shares are shareholder rows; for a vesting grant the outstanding options keep the rest of the
      // schedule: when the exercised shares were exactly the shares vested at a month boundary (the usual case:
      // exercised = vested), the remaining schedule is the original one shifted to that month. Otherwise the
      // original schedule is kept on the outstanding shares, with a note.
      const exercisedRest = proved && whole > ZERO && issuedWhole - roundWhole(s.exercised) === whole ? Number(roundWhole(s.exercised)) : 0;
      const shifted = proved && exercisedRest > 0 ? remainingVesting(proved, Number(issuedWhole), exercisedRest) : null;
      if (whole > ZERO) {
        let strike = 0;
        if (OPTION_TYPES.has(s.subtype)) {
          const ep = s.raw.exercise_price;
          if (ep === undefined || ep === null) missingStrikes += 1;
          else if (!isDict(ep)) ctx.error(`Option grant "${s.id}" of ${who}: the exercise price is not a Monetary amount.`);
          else {
            // ctx.money records an amount that is not a number; a null here after that is the same problem.
            const m = ctx.money(ep, `Option grant "${s.id}" of ${who}: exercise price`);
            if (m === null) continue;
            if (m < ZERO) ctx.error(`Option grant "${s.id}" of ${who}: the exercise price is negative.`);
            else if (toNum(m) > MAX_MONEY) {
              strike = MAX_MONEY;
              clampedStrikes += 1;
            } else strike = toNum(m);
          }
        }
        if (proved) {
          const v = shifted ?? proved;
          optionGrants.push({
            holder: who.slice(0, MAX_NAME),
            shares: Number(whole),
            strikePrice: strike,
            kind: relationshipKind(stakeholders.get(s.stakeholderId) ?? {}),
            grantDate: v.grantDate,
            totalMonths: v.totalMonths,
            ...(v.cliffMonths > 0 ? { cliffMonths: v.cliffMonths } : {}),
          });
          vestingGrants += 1;
          if (exercisedRest > 0) {
            if (shifted) shiftedVesting += 1;
            else unshiftedVesting += 1;
          }
        } else {
          optionGrants.push({ holder: who.slice(0, MAX_NAME), shares: Number(whole), strikePrice: strike, kind: relationshipKind(stakeholders.get(s.stakeholderId) ?? {}) });
        }
      }
    } else {
      ctx.excluded.push({
        kind: 'sar',
        text: `${stakeholderName(s.stakeholderId)}'s ${s.subtype || 'equity award'} "${s.id}" over ${fmtQty(rem)} shares: FounderKit models options and RSUs, not ${s.subtype === 'CSAR' || s.subtype === 'SSAR' ? 'stock appreciation rights' : 'this award type'}.`,
        shares: toNum(rem),
        amount: null,
      });
    }
  }
  for (const [id, q] of optionsBy) holdings.push({ stakeholderId: id, name: stakeholderName(id), security: 'Options', shares: toNum(q) });
  // A grant at strike 0 pays exactly as the plain total (common stock, no strike cash), and the export writes the
  // plain total as one placeholder grant at strike 0: when no grant has a strike price the options come back as
  // the plain total, as they were before grants were imported.
  const grantsOut = optionGrants.some((g) => g.strikePrice > 0 || g.totalMonths !== undefined) ? optionGrants : [];
  if (rsus > ZERO) ctx.note(`${fmtQty(rsus)} of the granted awards are RSUs; FounderKit counts them with options (both are fully diluted shares)${grantsOut.length ? '; imported as option grants at strike 0' : ''}.`);
  if (!isWhole(options)) ctx.note(`Granted options add up to ${fmtQty(options)}; rounded to the nearest share.`);
  const optionExercised = [...secs.values()].filter((s) => s.family === 'equity' && OPTION_TYPES.has(s.subtype)).reduce((sum, s) => sum + s.exercised, ZERO);
  if (grantsOut.length) {
    ctx.note(`Option grants: ${grantsOut.length} imported with ${grantsOut.length === 1 ? 'its' : 'their'} holder and strike price (each is the options still outstanding${optionExercised > ZERO ? `; the ${fmtQty(optionExercised)} shares exercised under them are already shareholder rows` : ''})${vestingGrants ? `; ${vestingGrants} with monthly vesting from the grant date (the issuance date) and the vestings schedule` : ''}.`);
  } else if (optionGrants.length) {
    ctx.note(`${optionGrants.length} option grant${optionGrants.length === 1 ? ' is' : 's are'} at strike 0; imported as the plain total (strike-0 options pay as common stock in the exit).`);
  }
  if (missingStrikes) ctx.note(`${missingStrikes} option grant${missingStrikes === 1 ? ' has' : 's have'} no exercise price (exercise_price); imported at strike 0, paid as common stock in the exit.`);
  if (clampedStrikes) ctx.note(`${clampedStrikes} option grant${clampedStrikes === 1 ? ' has an exercise price' : 's have exercise prices'} above FounderKit's 1 trillion cap; clamped to 1,000,000,000,000.`);
  if (grantsOut.length > MAX_OPTION_GRANTS) ctx.error(`The package has ${grantsOut.length} option grants; FounderKit holds up to ${MAX_OPTION_GRANTS}.`);
  const optionGrantsWhole = grantsOut.reduce((sum, g) => sum + g.shares - (g.exercised ?? 0), 0);

  // The unissued pool, by OCF-Tools' rules: a plan's reserve (the last pool adjustment replaces
  // it) less every grant or stock issuance that names the plan, once per security (a balance or
  // a resulting security carries the charge of the one it replaces), plus explicit returns.
  // One pass over the securities to total each plan's drawn shares (was plans x securities: quadratic).
  const drawnByPlan = new Map<string, bigint>();
  const steps = secs.size + 1;
  for (const s of secs.values()) {
    if (!s.planId || (s.family !== 'equity' && s.family !== 'stock')) continue;
    planOf(s.planId);
    let carried = false;
    let n = 0;
    for (let p = s.successorOf; p && n < steps; p = p.successorOf, n += 1) {
      if (p.planId === s.planId) {
        carried = true;
        break;
      }
    }
    if (!carried) drawnByPlan.set(s.planId, (drawnByPlan.get(s.planId) ?? ZERO) + (s.issued ?? ZERO));
  }
  let pool: bigint | null = ZERO;
  const unknownPlans: string[] = [];
  for (const plan of plans.values()) {
    const drawn = (drawnByPlan.get(plan.id) ?? ZERO) - plan.returned;
    if (!plan.known || plan.reserved === null) {
      unknownPlans.push(plan.id);
      continue;
    }
    const available = plan.reserved - drawn;
    if (available < ZERO) {
      ctx.note(`Stock plan "${plan.name}" has granted ${fmtQty(drawn)} of ${fmtQty(plan.reserved)} reserved shares (${fmtQty(-available)} over); its unissued pool is counted as 0.`);
    } else if (pool !== null) {
      pool += available;
    }
  }
  if (unknownPlans.length) {
    ctx.note(`Grants name stock plan${unknownPlans.length === 1 ? '' : 's'} ${unknownPlans.map((p) => `"${p}"`).join(', ')}, which the package does not describe, so ${unknownPlans.length === 1 ? 'its' : 'their'} unissued pool is unknown and counted as 0. Set the pool by hand if you know it.`);
    if (plans.size === unknownPlans.length) pool = null;
  }

  // SAFEs, notes and other convertibles.
  const safes: Safe[] = [];
  let safeAmount = 0;
  const notes: ConvertibleNote[] = [];
  let noteAmount = 0;
  for (const s of open.filter((x) => x.family === 'convertible')) {
    const who = stakeholderName(s.stakeholderId);
    const rem = s.remaining ?? ZERO;
    const where = `SAFE "${s.id}" of ${who}`;
    if (s.subtype === 'SAFE') {
      const terms = safeTerms(s.raw, ctx, where);
      if ('not' in terms) {
        ctx.excluded.push({ kind: 'convertible', text: `${who}'s SAFE "${s.id}" (${fmtAmt(rem, currency)}): ${terms.not}, so it is not imported.`, shares: null, amount: toNum(rem) });
        continue;
      }
      if (!terms.timingStated) ctx.note(`${where} does not say pre- or post-money; imported as post-money (the YC standard since 2018).`);
      if (terms.mfn) ctx.note(`${where} is an MFN SAFE; imported with its own terms (FounderKit does not apply MFN).`);
      if (terms.cap === null && terms.discount === null) ctx.note(`${where} has no cap and no discount: it converts at the round price.`);
      if (s.raw.pro_rata !== undefined) ctx.note(`${where} has a pro_rata value; read and not used (set the SAFE's pro rata % by hand).`);
      const safe: Safe = { investor: who.slice(0, MAX_NAME), amount: Math.round(toNum(rem) * 100) / 100, kind: terms.kind };
      if (terms.cap !== null && terms.cap > ZERO) safe.cap = toNum(terms.cap);
      if (terms.discount !== null && terms.discount > 0) safe.discountPct = Math.round(terms.discount * 1e6) / 1e6;
      if (safe.discountPct !== undefined && safe.discountPct > 90) ctx.error(`${where}: a discount of ${safe.discountPct}% is above the 90% FounderKit accepts.`);
      safes.push(safe);
      safeAmount += safe.amount;
    } else if (s.subtype === 'NOTE') {
      const what = `convertible note "${s.id}" of ${who}`;
      const terms = noteTerms(s.raw, ctx, what);
      if ('not' in terms) {
        ctx.excluded.push({ kind: 'note', text: `${who}'s convertible note "${s.id}" (${fmtAmt(rem, currency)}): ${terms.not}, so it is not imported.`, shares: null, amount: toNum(rem) });
        continue;
      }
      const note: ConvertibleNote = { investor: who.slice(0, MAX_NAME), principal: Math.round(toNum(rem) * 100) / 100, interestRatePct: Math.round(terms.ratePct * 1e6) / 1e6 };
      if (terms.start && terms.ratePct > 0) note.issueDate = terms.start;
      if (terms.cap !== null && terms.cap > ZERO) note.cap = toNum(terms.cap);
      if (terms.discount !== null && terms.discount > 0) note.discountPct = Math.round(terms.discount * 1e6) / 1e6;
      if (terms.mfn) note.mfn = true;
      if (terms.compounding === 'annual') note.compounding = 'annual';
      if (note.discountPct !== undefined && note.discountPct > 90) ctx.error(`The ${what}: a discount of ${note.discountPct}% is above the 90% FounderKit accepts.`);
      for (const line of terms.said) ctx.note(`The ${what}: ${line}.`);
      if (s.raw.pro_rata !== undefined) ctx.note(`The ${what} has a pro_rata value; read and not used (set the note's pro rata % by hand).`);
      notes.push(note);
      noteAmount += note.principal;
    } else {
      ctx.excluded.push({
        kind: s.subtype === 'NOTE' ? 'note' : 'convertible',
        text: `${who}'s ${s.subtype ? `convertible (${s.subtype})` : 'convertible'} "${s.id}" (${fmtAmt(rem, currency)}): FounderKit models SAFEs and convertible notes, not other convertibles.`,
        shares: null,
        amount: toNum(rem),
      });
    }
  }

  if (notes.length) {
    ctx.note(`OCF 1.2.1 has no maturity date for a convertible note, so ${notes.length === 1 ? 'the imported note has' : 'the imported notes have'} none: set ${notes.length === 1 ? 'it' : 'them'} by hand to be warned when a round closes after maturity. Interest accrues from each note's interest start date to the round's close date.`);
  }

  for (const s of open.filter((x) => x.family === 'warrant')) {
    const who = stakeholderName(s.stakeholderId);
    ctx.excluded.push({
      kind: 'warrant',
      text: `${who}'s warrant "${s.id}" ${s.remaining === null ? '(its number of shares is not fixed)' : `over ${fmtQty(s.remaining)} shares`}: FounderKit does not model warrants. Add the shares as options or a shareholder row by hand if they should count.`,
      shares: s.remaining === null ? null : toNum(s.remaining),
      amount: null,
    });
  }

  // Bounds of the tools' schemas.
  if (holders.length > MAX_HOLDERS) ctx.error(`The package has ${holders.length} shareholder rows; FounderKit holds up to ${MAX_HOLDERS}.`);
  if (safes.length > MAX_SAFES) ctx.error(`The package has ${safes.length} SAFEs; FounderKit holds up to ${MAX_SAFES}.`);
  if (notes.length > MAX_SAFES) ctx.error(`The package has ${notes.length} convertible notes; FounderKit holds up to ${MAX_SAFES}.`);
  for (const n of notes) if (n.principal > MAX_MONEY || (n.cap ?? 0) > MAX_MONEY) ctx.error(`Convertible note of ${n.investor}: an amount above 1 trillion.`);
  for (const h of holders) {
    if (h.shares > MAX_SHARES) ctx.error(`${h.name} holds ${h.shares.toLocaleString('en-US')} shares, above FounderKit's 10 trillion.`);
    if ((h.preferred?.invested ?? 0) > MAX_MONEY) ctx.error(`${h.name} paid more than 1 trillion for its preferred shares.`);
  }
  for (const s of safes) if (s.amount > MAX_MONEY || (s.cap ?? 0) > MAX_MONEY) ctx.error(`SAFE of ${s.investor}: an amount above 1 trillion.`);
  const optionsWhole = grantsOut.length ? optionGrantsWhole : Number(roundWhole(options));
  const poolWhole = pool === null ? 0 : Number(roundWhole(pool));
  if (optionsWhole > MAX_SHARES || poolWhole > MAX_SHARES) ctx.error('Options or the pool are above 10 trillion shares.');

  // Notes on what was read and not used.
  if (vestingCount) ctx.note(`${vestingCount} vesting transaction${vestingCount === 1 ? ' was' : 's were'} not imported: option vesting is read from each grant's own vestings schedule and issuance date.`);
  if (unreadVestings) ctx.note(`${unreadVestings} option grant${unreadVestings === 1 ? '' : 's'} had a vestings schedule that is not monthly (or does not add up to the grant); imported without vesting.`);
  if (shiftedVesting) ctx.note(`${shiftedVesting} vesting grant${shiftedVesting === 1 ? '' : 's'} with exercised shares: the outstanding options keep the rest of the schedule (vesting from the month the exercised shares were vested to; the exercised shares are already shareholder rows, and the exercise cash is not shown).`);
  if (unshiftedVesting) ctx.note(`${unshiftedVesting} vesting grant${unshiftedVesting === 1 ? '' : 's'} with exercised shares that were not the shares vested at a month boundary: the original schedule is applied to the outstanding options from the grant date (the exercised shares are already shareholder rows).`);
  if (authorizedCount) ctx.note(`${authorizedCount} authorized-share adjustment${authorizedCount === 1 ? ' was' : 's were'} read and not used: FounderKit counts issued shares, not authorized ones.`);
  if (partialNoBalance) ctx.note(`${partialNoBalance} partial cancellation${partialNoBalance === 1 ? '' : 's'} or transfer${partialNoBalance === 1 ? '' : 's'} named no balance security; the rest stayed on the original security.`);
  const ignoredFiles = (['legends', 'vesting', 'valuations', 'financings', 'documents'] as FileKind[]).filter((k) => byKind.has(k));
  if (ignoredFiles.length) ctx.note(`Read and not used: ${ignoredFiles.map((k) => ({ legends: 'stock legends', vesting: 'vesting terms', valuations: 'valuations', financings: 'financings', documents: 'documents' })[k as 'legends']).join(', ')}.`);

  const holdingIds = new Set([...groups.values()].map((g) => g.stakeholderId).concat([...optionHolders], open.filter((s) => s.family === 'convertible' || s.family === 'warrant').map((s) => s.stakeholderId)));
  const idle = [...stakeholders.keys()].filter((id) => !holdingIds.has(id)).length;
  if (idle) ctx.note(`${idle} stakeholder${idle === 1 ? ' holds' : 's hold'} nothing outstanding and ${idle === 1 ? 'is' : 'are'} not added.`);

  const errors = ctx.errors.length > MAX_LISTED_ERRORS
    ? [...ctx.errors.slice(0, MAX_LISTED_ERRORS), `...and ${ctx.errors.length - MAX_LISTED_ERRORS} more problems.`]
    : ctx.errors;
  const ok = ctx.errors.length === 0;
  const sharesTotal = holders.reduce((s, h) => s + h.shares, 0);
  const excludedShares = ctx.excluded.filter((e) => e.kind !== 'missing-security').reduce((s, e) => s + (e.shares ?? 0), 0);
  const missingShares = ctx.excluded.filter((e) => e.kind === 'missing-security').reduce((s, e) => s + (e.shares ?? 0), 0);
  return {
    ok,
    errors,
    excluded: ctx.excluded,
    notes: ctx.notes,
    issuer,
    asOf,
    version,
    currency,
    capTable: ok ? { holders, optionsGranted: optionsWhole, optionPoolAvailable: poolWhole, optionGrants: grantsOut, safes, notes } : null,
    totals: {
      stakeholders: stakeholders.size,
      stakeholdersWithHoldings: holdingIds.size,
      holderRows: holders.length,
      classes: [...classTotals.values()],
      shares: sharesTotal,
      options: optionsWhole,
      optionHolders: optionHolders.size,
      optionGrants: grantsOut.length,
      pool: pool === null ? null : poolWhole,
      safes: safes.length,
      safeAmount,
      notes: notes.length,
      noteAmount,
      excludedShares,
      missingShares,
      fullyDiluted: sharesTotal + optionsWhole + poolWhole,
    },
    holdings,
  };
}

/** Plain-text summary of an import: what will be saved, what is left out and why, what was assumed. */
export function describeOcfImport(r: OcfImport): string {
  const n = (v: number): string => v.toLocaleString('en-US', { maximumFractionDigits: 4 });
  const money = (v: number): string => `${r.currency ? `${r.currency} ` : ''}${n(v)}`;
  const head = [r.issuer ?? 'OCF package', r.asOf ? `as of ${r.asOf}` : null, r.version ? `OCF ${r.version}` : null].filter(Boolean).join(', ');
  const lines: string[] = [head];
  if (!r.ok) {
    lines.push('', 'Nothing was imported. The package has problems FounderKit will not guess around:', ...r.errors.map((e) => `- ${e}`));
    return lines.join('\n');
  }
  const t = r.totals;
  lines.push(
    '',
    `Imports ${t.holderRows} shareholder row${t.holderRows === 1 ? '' : 's'} (${n(t.shares)} shares), ${t.options ? `${n(t.options)} granted options${t.optionGrants ? ` in ${t.optionGrants} grant${t.optionGrants === 1 ? '' : 's'}` : ''} from ${t.optionHolders} holder${t.optionHolders === 1 ? '' : 's'}` : 'no options'}, an unissued pool of ${t.pool === null ? 'unknown (saved as 0)' : n(t.pool)}, ${t.safes ? `${t.safes} SAFE${t.safes === 1 ? '' : 's'} (${money(t.safeAmount)})` : 'no SAFEs'} and ${t.notes ? `${t.notes} convertible note${t.notes === 1 ? '' : 's'} (${money(t.noteAmount)} principal)` : 'no convertible notes'}.`,
    `Fully diluted before any SAFE converts: ${n(t.fullyDiluted)} shares.`,
  );
  if (t.classes.length) {
    lines.push('', 'By class:');
    for (const c of t.classes) {
      const conv = c.asConverted !== c.shares ? ` (${n(c.asConverted)} as converted)` : '';
      const paid = c.type === 'PREFERRED' ? `, ${money(c.invested)} paid` : '';
      lines.push(`- ${c.name} (${c.type.toLowerCase()}): ${n(c.shares)} shares${conv}, ${c.holders} holder${c.holders === 1 ? '' : 's'}${paid}`);
    }
  }
  const notModelled = r.excluded.filter((e) => e.kind !== 'missing-security');
  const missing = r.excluded.filter((e) => e.kind === 'missing-security');
  if (notModelled.length) {
    lines.push('', `Not imported (${notModelled.length}${t.excludedShares ? `, ${n(t.excludedShares)} shares` : ''}):`, ...notModelled.map((e) => `- ${e.text}`));
  }
  if (missing.length) {
    lines.push('', `Check by hand (${missing.length}${t.missingShares ? `, ${n(t.missingShares)} shares` : ''}): transactions name securities the package does not contain.`, ...missing.map((e) => `- ${e.text}`));
  }
  if (r.notes.length) lines.push('', 'Read this way:', ...r.notes.map((x) => `- ${x}`));
  lines.push('', 'Replaces the shareholders, options, pool, SAFEs and notes. A priced round you model is kept.');
  return lines.join('\n');
}
