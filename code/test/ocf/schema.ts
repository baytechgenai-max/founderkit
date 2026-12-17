/**
 * A small JSON Schema (draft-07) validator for the official OCF 1.2.1 schemas vendored in
 * `fixtures/ocf/spec-1.2.1/schema`, used only by the tests: it checks that every OCF file a
 * test imports (the official samples, OCF-Tools' samples, our own hand-written packages and
 * the packages the round-trip test generates) is valid OCF before the importer reads it.
 *
 * It implements the keywords the OCF schemas use: $ref (by $id), allOf, anyOf, oneOf, not,
 * type, const, enum, required, properties, additionalProperties, items, minItems, minimum,
 * maximum, pattern, minLength, maxLength, uniqueItems and dependencies. `format` and the
 * x-ocf-* annotations are not checked. No network: every $ref resolves to a vendored file.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

type Schema = Record<string, any> | boolean;

const here = path.dirname(fileURLToPath(import.meta.url));
export const SCHEMA_DIR = path.join(here, '..', 'fixtures', 'ocf', 'spec-1.2.1', 'schema');
const BASE = 'https://schema.opencaptablecoalition.com/v/1.2.1/';

const byId = new Map<string, Schema>();
function load(dir: string): void {
  for (const entry of readdirSync(dir)) {
    const full = path.join(dir, entry);
    if (statSync(full).isDirectory()) load(full);
    else if (entry.endsWith('.schema.json')) {
      const s = JSON.parse(readFileSync(full, 'utf8'));
      byId.set(s.$id, s);
    }
  }
}
load(SCHEMA_DIR);

export const schemaCount = (): number => byId.size;

const FILE_SCHEMAS: Record<string, string> = {
  OCF_MANIFEST_FILE: 'files/OCFManifestFile.schema.json',
  OCF_STAKEHOLDERS_FILE: 'files/StakeholdersFile.schema.json',
  OCF_STOCK_CLASSES_FILE: 'files/StockClassesFile.schema.json',
  OCF_STOCK_PLANS_FILE: 'files/StockPlansFile.schema.json',
  OCF_TRANSACTIONS_FILE: 'files/TransactionsFile.schema.json',
  OCF_STOCK_LEGEND_TEMPLATES_FILE: 'files/StockLegendTemplatesFile.schema.json',
  OCF_VESTING_TERMS_FILE: 'files/VestingTermsFile.schema.json',
  OCF_VALUATIONS_FILE: 'files/ValuationsFile.schema.json',
  OCF_FINANCINGS_FILE: 'files/FinancingsFile.schema.json',
  OCF_DOCUMENTS_FILE: 'files/DocumentsFile.schema.json',
};

const typeOf = (v: unknown): string => {
  if (v === null) return 'null';
  if (Array.isArray(v)) return 'array';
  if (typeof v === 'number') return Number.isInteger(v) ? 'integer' : 'number';
  return typeof v;
};
const deepEqual = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);

function check(schema: Schema, v: unknown, at: string, out: string[]): void {
  if (schema === true) return;
  if (schema === false) {
    out.push(`${at}: not allowed`);
    return;
  }
  if (schema.$ref) {
    const target = byId.get(schema.$ref);
    if (!target) out.push(`${at}: unresolved $ref ${schema.$ref}`);
    else check(target, v, at, out);
  }
  if (schema.type !== undefined) {
    const types: string[] = Array.isArray(schema.type) ? schema.type : [schema.type];
    const t = typeOf(v);
    if (!types.some((x) => x === t || (x === 'number' && t === 'integer'))) {
      out.push(`${at}: expected ${types.join('|')}, got ${t}`);
      return;
    }
  }
  if ('const' in schema && !deepEqual(schema.const, v)) out.push(`${at}: expected ${JSON.stringify(schema.const)}`);
  if (schema.enum && !schema.enum.some((e: unknown) => deepEqual(e, v))) out.push(`${at}: ${JSON.stringify(v)} not in enum`);
  if (typeof v === 'string') {
    if (schema.pattern && !regex(schema.pattern).test(v)) out.push(`${at}: "${v}" does not match ${schema.pattern}`);
    if (schema.minLength !== undefined && v.length < schema.minLength) out.push(`${at}: shorter than ${schema.minLength}`);
    if (schema.maxLength !== undefined && v.length > schema.maxLength) out.push(`${at}: longer than ${schema.maxLength}`);
  }
  if (typeof v === 'number') {
    if (schema.minimum !== undefined && v < schema.minimum) out.push(`${at}: below ${schema.minimum}`);
    if (schema.maximum !== undefined && v > schema.maximum) out.push(`${at}: above ${schema.maximum}`);
  }
  if (Array.isArray(v)) {
    if (schema.minItems !== undefined && v.length < schema.minItems) out.push(`${at}: fewer than ${schema.minItems} items`);
    if (schema.uniqueItems && new Set(v.map((x) => JSON.stringify(x))).size !== v.length) out.push(`${at}: items not unique`);
    if (schema.items && !Array.isArray(schema.items)) v.forEach((x, i) => check(schema.items, x, `${at}[${i}]`, out));
  }
  if (v && typeof v === 'object' && !Array.isArray(v)) {
    const obj = v as Record<string, unknown>;
    for (const r of schema.required ?? []) if (!(r in obj)) out.push(`${at}: missing ${r}`);
    const props: Record<string, Schema> = schema.properties ?? {};
    for (const [k, val] of Object.entries(obj)) {
      if (k in props) check(props[k]!, val, `${at}.${k}`, out);
      else if (schema.additionalProperties === false) out.push(`${at}: unexpected property ${k}`);
      else if (schema.additionalProperties && typeof schema.additionalProperties === 'object') check(schema.additionalProperties, val, `${at}.${k}`, out);
    }
    for (const [k, dep] of Object.entries(schema.dependencies ?? {})) {
      if (!(k in obj)) continue;
      if (Array.isArray(dep)) {
        for (const d of dep) if (!(d in obj)) out.push(`${at}: ${k} needs ${d}`);
      } else {
        check(dep as Schema, v, at, out);
      }
    }
  }
  for (const sub of schema.allOf ?? []) check(sub, v, at, out);
  if (schema.anyOf) {
    const ok = schema.anyOf.some((sub: Schema) => !cannotMatch(sub, v) && errorsFor(sub, v, at).length === 0);
    if (!ok) out.push(`${at}: matches none of anyOf (${bestBranch(schema.anyOf, v, at)})`);
  }
  if (schema.oneOf) {
    const passing = schema.oneOf.filter((sub: Schema) => !cannotMatch(sub, v) && errorsFor(sub, v, at).length === 0).length;
    if (passing !== 1) out.push(`${at}: matches ${passing} of oneOf${passing === 0 ? ` (${bestBranch(schema.oneOf, v, at)})` : ''}`);
  }
  if (schema.not !== undefined && errorsFor(schema.not, v, at).length === 0) out.push(`${at}: matches a "not" schema`);
}

const regexes = new Map<string, RegExp>();
const regex = (p: string): RegExp => {
  let r = regexes.get(p);
  if (!r) regexes.set(p, (r = new RegExp(p, 'u')));
  return r;
};

/**
 * Fast path for oneOf / anyOf over record types: a branch whose `object_type` or `type` is a
 * const (or enum) that the value does not have cannot match, so it is not evaluated in full.
 * Only skips; a branch that might match is always checked.
 */
function cannotMatch(branch: Schema, v: unknown): boolean {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return false;
  let s: Schema | undefined = branch;
  for (let hops = 0; s && typeof s === 'object' && s.$ref && hops < 5; hops += 1) {
    if (s.properties) break;
    s = byId.get(s.$ref);
  }
  if (!s || typeof s !== 'object' || !s.properties) return false;
  for (const key of ['object_type', 'type']) {
    const p = s.properties[key];
    const have = (v as Record<string, unknown>)[key];
    if (!p || typeof p !== 'object' || have === undefined) continue;
    if ('const' in p && p.const !== have) return true;
    if (Array.isArray(p.enum) && !p.enum.includes(have)) return true;
  }
  return false;
}

function errorsFor(schema: Schema, v: unknown, at: string): string[] {
  const out: string[] = [];
  check(schema, v, at, out);
  return out;
}

/** For oneOf over many object types: the errors of the branch whose `object_type` const matches, if any. */
function bestBranch(branches: Schema[], v: unknown, at: string): string {
  const live = branches.filter((b) => !cannotMatch(b, v));
  const all = (live.length ? live : branches).map((b) => errorsFor(b, v, at));
  all.sort((a, b) => a.length - b.length);
  return (all[0] ?? []).slice(0, 3).join('; ');
}

/** Errors of one OCF file against its official file schema ([] when valid). */
export function validateOcfFile(doc: unknown): string[] {
  const type = (doc as { file_type?: string })?.file_type;
  const rel = type ? FILE_SCHEMAS[type] : undefined;
  if (!rel) return [`unknown file_type ${String(type)}`];
  return errorsFor(byId.get(BASE + rel)!, doc, '$');
}
