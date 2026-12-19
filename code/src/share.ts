/**
 * Read-only snapshot links: the numbers travel inside the link, after the `#`, so sharing them needs
 * no server. Browsers do not send the part after `#` to the website, so the page that opens the link
 * (the web demo) reads the numbers in the reader's browser only.
 *
 * Format: `1.` + base64url(UTF-8 JSON of { v: 1, company, runway, capTable, metrics }). The investor
 * pipeline is never included: names, notes and cheque sizes of people the founder is talking to are
 * not the founder's to share. The receiver repairs the sections like a hand-edited workspace file.
 */

/** The sections a snapshot carries. */
export interface Snapshot {
  v: 1;
  company: { name: string; currency: string; stage?: string };
  runway: unknown;
  capTable: unknown;
  metrics: unknown;
}

/** A link longer than this is refused: some chat apps and browsers cut long URLs. */
export const MAX_SNAPSHOT_CHARS = 60_000;

const PREFIX = '1.';

function toBase64Url(bytes: Uint8Array): string {
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function fromBase64Url(s: string): Uint8Array {
  const b64 = s.replace(/-/g, '+').replace(/_/g, '/');
  const bin = atob(b64 + '='.repeat((4 - (b64.length % 4)) % 4));
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

/**
 * The snapshot of a workspace: company, runway, cap table and metrics; never the pipeline, and never the term sheets
 * being compared (`capTable.offers`): offers are usually confidential to the founder and the investor.
 */
export function snapshotOf(ws: { company: Snapshot['company']; runway: unknown; capTable: unknown; metrics: unknown }): Snapshot {
  const company = { name: ws.company.name, currency: ws.company.currency, ...(ws.company.stage ? { stage: ws.company.stage } : {}) };
  const capTable = ws.capTable && typeof ws.capTable === 'object' ? { ...(ws.capTable as Record<string, unknown>) } : ws.capTable;
  if (capTable && typeof capTable === 'object') delete (capTable as Record<string, unknown>).offers;
  return { v: 1, company, runway: ws.runway, capTable, metrics: ws.metrics };
}

/** Encodes a snapshot for the part of a link after `#s=`. Throws when the link would be too long. */
export function encodeSnapshot(snapshot: Snapshot): string {
  const text = PREFIX + toBase64Url(new TextEncoder().encode(JSON.stringify(snapshot)));
  if (text.length > MAX_SNAPSHOT_CHARS) {
    throw new Error(`This workspace is too large for a link (${text.length.toLocaleString('en-US')} characters, the limit is ${MAX_SNAPSHOT_CHARS.toLocaleString('en-US')}). Share the workspace file instead.`);
  }
  return text;
}

/** A cap table without its term sheets (a hand-made link could carry them; they are never shown from a link). */
function withoutOffers(capTable: unknown): unknown {
  if (!capTable || typeof capTable !== 'object' || Array.isArray(capTable)) return capTable;
  const { offers: _offers, ...rest } = capTable as Record<string, unknown>;
  return rest;
}

/** Reads a snapshot from a link's `#s=` part. Throws a plain sentence when it cannot be read. */
export function decodeSnapshot(text: string): Snapshot {
  const raw = text.trim();
  if (!raw.startsWith(PREFIX)) throw new Error('This link does not hold a FounderKit snapshot (or it is from a newer version).');
  if (raw.length > MAX_SNAPSHOT_CHARS) throw new Error('This snapshot link is too long to be a FounderKit link.');
  let parsed: unknown;
  try {
    parsed = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(fromBase64Url(raw.slice(PREFIX.length))));
  } catch {
    throw new Error('This snapshot link is damaged: part of it was probably cut off when it was copied.');
  }
  const s = parsed as Partial<Snapshot> | null;
  if (!s || typeof s !== 'object' || s.v !== 1 || !s.company || typeof s.company !== 'object') {
    throw new Error('This link does not hold a FounderKit snapshot (or it is from a newer version).');
  }
  return {
    v: 1,
    company: { name: String(s.company.name ?? 'Shared company').slice(0, 80), currency: String(s.company.currency ?? 'USD').slice(0, 5), ...(s.company.stage ? { stage: String(s.company.stage).slice(0, 40) } : {}) },
    runway: s.runway ?? {},
    capTable: withoutOffers(s.capTable ?? {}),
    metrics: s.metrics ?? {},
  };
}
