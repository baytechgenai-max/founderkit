/**
 * The FounderKit workspace file: the whole workspace as one JSON document — exactly the file an install keeps at
 * `~/.founderkit/workspace.json`, and the file the web demo's Export downloads and its Import reads back.
 *
 * - `exportWorkspaceFile` writes it: the workspace as two-space indented JSON ending in a newline (the same bytes
 *   the store writes), named `founderkit-<company>-<date>.json` (the web demo's name).
 * - `parseWorkspaceFile` checks that a text is a FounderKit workspace file before the server's `repairWorkspace`
 *   makes it whole: the same repair the store runs when it loads a hand-edited or older file. It refuses what is
 *   not a workspace file (not JSON, not an object, a version other than 1, no data section, a section that is not
 *   an object) and says why; the repair then fills in defaults and leaves out rows that are not valid (the server
 *   lists those).
 * - `workspaceFileCounts` / `describeWorkspaceFileCounts` summarise what a file holds for the export note and the
 *   import preview.
 *
 * Pure and dependency-free: the server's `export_workspace` / `import_workspace` tools use these, and so can the
 * view and the web demo.
 */
import type { CapTableInput } from './captable';
import { fmtNum } from './format';
import type { MetricsInput } from './metrics';
import type { Investor } from './pipeline';
import type { RunwayInput } from './runway';
import type { SentUpdate, UpdateNarrative } from './update';

/** The only workspace file version there is (the store writes `version: 1`). */
export const WORKSPACE_FILE_VERSION = 1;

/** Largest workspace file text accepted (5,000,000 characters): the web demo refuses files over 5 MB; a real workspace is tens of KB. */
export const MAX_WORKSPACE_CHARS = 5_000_000;

/**
 * A workspace file: the workspace's sections as they sit in the JSON file. Every section is optional here because
 * a hand-edited or older file may miss one; the store's repair fills them in. The sections' shapes are the
 * workspace's own (`RunwayInput`, `CapTableInput`, `MetricsInput`, ...).
 */
export interface WorkspaceFileData {
  version?: number;
  isSample?: boolean;
  company?: { name?: string; currency?: string; stage?: string };
  runway?: RunwayInput;
  capTable?: CapTableInput;
  metrics?: MetricsInput;
  pipeline?: { roundName?: string; target?: number | null; investors?: Investor[] };
  updates?: { draft?: UpdateNarrative | null; sent?: SentUpdate[] };
  updatedAt?: string;
}

/** The rows a workspace file carries, by list. */
export interface WorkspaceFileCounts {
  holders: number;
  optionGrants: number;
  safes: number;
  notes: number;
  hires: number;
  raises: number;
  oneOffs: number;
  investors: number;
  sentUpdates: number;
}

export interface WorkspaceFileExport {
  /** Suggested file name: `founderkit-<company>-<as of>.json` (the web demo's Export uses the same name). */
  fileName: string;
  /** The whole file: the workspace as JSON, two-space indented, ending in a newline. */
  text: string;
  /** Size of `text` in UTF-8 bytes. */
  bytes: number;
  counts: WorkspaceFileCounts;
}

export type WorkspaceFileParse = { ok: true; file: WorkspaceFileData } | { ok: false; errors: string[] };

const len = (v: unknown): number => (Array.isArray(v) ? v.length : 0);

/** How many rows of each list the workspace holds. */
export function workspaceFileCounts(ws: WorkspaceFileData): WorkspaceFileCounts {
  return {
    holders: len(ws.capTable?.holders),
    optionGrants: len(ws.capTable?.optionGrants),
    safes: len(ws.capTable?.safes),
    notes: len(ws.capTable?.notes),
    hires: len(ws.runway?.hires),
    raises: len(ws.runway?.raises),
    oneOffs: len(ws.runway?.oneOffs),
    investors: len(ws.pipeline?.investors),
    sentUpdates: len(ws.updates?.sent),
  };
}

/** The counts in words: "2 shareholders, 1 option grant, 1 SAFE, 4 investors, 2 sent updates" (zero lists left out; "no rows yet" when all are 0). */
export function describeWorkspaceFileCounts(c: WorkspaceFileCounts): string {
  const parts: string[] = [];
  const add = (n: number, one: string, many: string): void => {
    if (n > 0) parts.push(`${fmtNum(n)} ${n === 1 ? one : many}`);
  };
  add(c.holders, 'shareholder', 'shareholders');
  add(c.optionGrants, 'option grant', 'option grants');
  add(c.safes, 'SAFE', 'SAFEs');
  add(c.notes, 'convertible note', 'convertible notes');
  add(c.hires, 'hire', 'hires');
  add(c.raises, 'raise', 'raises');
  add(c.oneOffs, 'one-off cost', 'one-off costs');
  add(c.investors, 'investor', 'investors');
  add(c.sentUpdates, 'sent update', 'sent updates');
  return parts.length > 0 ? parts.join(', ') : 'no rows yet';
}

/**
 * The company name as a file-name part: lowercase Latin letters and digits, runs of anything else as one dash,
 * no dash at either end, at most 40 characters; "company" when nothing is left (a name with no Latin letters).
 */
export function workspaceFileSlug(name: string): string {
  return (
    name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 40) || 'company'
  );
}

/** `founderkit-<company>-<as of>.json`, the same name the web demo's Export downloads. */
export function workspaceFileName(companyName: string, asOf: string): string {
  return `founderkit-${workspaceFileSlug(companyName)}-${asOf}.json`;
}

/**
 * The workspace as a file: two-space indented JSON ending in a newline — the same text the store writes to
 * `workspace.json` — with the file name, its UTF-8 byte size and the counts of what it holds. Pure: `ws` is read,
 * never changed.
 */
export function exportWorkspaceFile(ws: WorkspaceFileData, options: { asOf: string }): WorkspaceFileExport {
  const text = `${JSON.stringify(ws, null, 2)}\n`;
  return {
    fileName: workspaceFileName(ws.company?.name ?? '', options.asOf),
    text,
    bytes: new TextEncoder().encode(text).length,
    counts: workspaceFileCounts(ws),
  };
}

/** The JSON type of a value, for the refusal message ("an array", "null", "a string"...). */
function kindOf(v: unknown): string {
  if (v === null) return 'null';
  if (Array.isArray(v)) return 'an array';
  if (typeof v === 'object') return 'an object';
  if (typeof v === 'string') return 'a string';
  if (typeof v === 'number') return 'a number';
  if (typeof v === 'boolean') return 'a boolean';
  return 'missing';
}

/** The sections of a workspace file that must be JSON objects when they are present. */
const SECTIONS = ['company', 'runway', 'capTable', 'metrics', 'pipeline', 'updates'] as const;
/** A workspace file must carry at least one of these (a file with only a pipeline or only updates is not one). */
const DATA_SECTIONS = ['company', 'runway', 'capTable', 'metrics'] as const;

const NOT_A_WORKSPACE = 'This is not a FounderKit workspace file: the file must be a JSON object with company, runway, capTable and metrics sections.';
const NO_SECTIONS = 'This is not a FounderKit workspace file: it has no company, runway, cap table or metrics section.';

/**
 * Reads a workspace file's text and checks that it is a FounderKit workspace file. On success `file` is the parsed
 * JSON object (the store's `repairWorkspace` makes it whole); on failure `errors` says everything wrong with it,
 * and nothing should be imported. Pure: never throws.
 */
export function parseWorkspaceFile(text: string): WorkspaceFileParse {
  if (text.length > MAX_WORKSPACE_CHARS) {
    return {
      ok: false,
      errors: [`The workspace file is larger than ${MAX_WORKSPACE_CHARS.toLocaleString('en-US')} characters (${text.length.toLocaleString('en-US')} characters); nothing was imported.`],
    };
  }
  // A leading UTF-8 BOM (Windows Notepad saves one) is not part of the JSON: stripped like the CSV, YAML and OCF
  // importers do. A BOM with nothing after it is an empty file.
  const json = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
  if (json.trim() === '') return { ok: false, errors: ['The workspace file is empty.'] };
  let raw: unknown;
  try {
    raw = JSON.parse(json);
  } catch {
    // No parser detail: JSON.parse's message quotes a snippet of the input, which could be part of a secret in a
    // file the founder picked by mistake (round 49).
    return { ok: false, errors: ['That is not valid JSON: check for a missing quote, comma or bracket.'] };
  }
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) return { ok: false, errors: [NOT_A_WORKSPACE] };
  const obj = raw as Record<string, unknown>;
  const has = (key: string): boolean => Object.prototype.hasOwnProperty.call(obj, key);
  if (has('version') && obj.version !== WORKSPACE_FILE_VERSION) {
    return { ok: false, errors: [`This workspace file has version ${JSON.stringify(obj.version)}; this FounderKit reads version ${WORKSPACE_FILE_VERSION}.`] };
  }
  if (!DATA_SECTIONS.some(has)) return { ok: false, errors: [NO_SECTIONS] };
  const errors: string[] = [];
  for (const section of SECTIONS) {
    if (!has(section) || obj[section] === undefined) continue;
    const v = obj[section];
    if (v === null || typeof v !== 'object' || Array.isArray(v)) {
      errors.push(`The ${section} section must be a JSON object (found ${kindOf(v)}).`);
    }
  }
  if (errors.length > 0) return { ok: false, errors };
  return { ok: true, file: obj as WorkspaceFileData };
}
