/**
 * The workspace file (2026-12-28, round 48): the whole FounderKit workspace as one JSON document — the file an
 * install keeps at ~/.founderkit/workspace.json and the file the web demo's Export downloads. `export_workspace`
 * and `import_workspace` (and the web demo's Import) read and write it.
 *
 * These tests pin: the file name (`founderkit-<company>-<date>.json`), the bytes (two-space indented JSON ending
 * in a newline, the same text the store writes), the counts shown in the summary, and what `parseWorkspaceFile`
 * accepts and refuses before the store's own repair (`repairWorkspace`) makes a hand-edited or older file whole.
 */
import { describe, expect, it } from 'vitest';
import type { WorkspaceFileData } from '../src/workspace-file';
import {
  MAX_WORKSPACE_CHARS,
  WORKSPACE_FILE_VERSION,
  describeWorkspaceFileCounts,
  exportWorkspaceFile,
  parseWorkspaceFile,
  workspaceFileCounts,
  workspaceFileName,
  workspaceFileSlug,
} from '../src/workspace-file';

/** A workspace with at least one row of every list a workspace file carries. */
const FULL: WorkspaceFileData = {
  version: 1,
  isSample: false,
  company: { name: 'Acme Robotics', currency: 'USD', stage: 'seed' },
  runway: {
    cash: 500_000,
    monthlyRevenue: 20_000,
    revenueGrowthPct: 5,
    grossMarginPct: 80,
    monthlyPayroll: 60_000,
    monthlyOpex: 10_000,
    hires: [{ id: 'hr1', month: 2, monthlyCost: 8_000, title: 'Engineer' }],
    raises: [{ id: 'r1', month: 6, amount: 1_000_000, label: 'Bridge' }],
    oneOffs: [
      { id: 'o1', month: 3, amount: 5_000, label: 'Audit' },
      { id: 'o2', month: 9, amount: 2_000 },
    ],
    horizonMonths: 24,
  },
  capTable: {
    holders: [
      { id: 'h1', name: 'Ada', kind: 'founder', shares: 8_000_000 },
      { id: 'h2', name: 'Seed Fund', kind: 'investor', shares: 1_000_000, preferred: { invested: 1_000_000, series: 'Seed' }, proRataPct: 50 },
    ],
    optionGrants: [{ id: 'g1', holder: 'Alice', shares: 200_000, strikePrice: 0.1, exercised: 50_000, grantDate: '2026-01-01', totalMonths: 48, cliffMonths: 12 }],
    optionPoolAvailable: 800_000,
    safes: [{ id: 's1', investor: 'Angel', amount: 250_000, cap: 10_000_000 }],
    notes: [{ id: 'n1', investor: 'Note holder', principal: 100_000, interestRatePct: 6 }],
    round: { name: 'Seed', investor: 'Harbor Ventures', preMoney: 18_000_000, investment: 4_000_000 },
  },
  metrics: { mrr: 20_000, customers: 12 },
  pipeline: { roundName: 'Seed', target: 2_000_000, investors: [{ id: 'i1', name: 'Priya', firm: 'Northwind', stage: 'meeting' }] },
  updates: {
    draft: { highlights: ['Shipped billing'] },
    sent: [
      {
        id: 'u1',
        date: '2026-11-01',
        period: 'November 2026',
        text: 'Hello investors',
        figures: {
          month: '2026-10',
          currency: 'USD',
          cash: 520_000,
          netBurn: 70_000,
          runwayMonths: 7.4,
          cashOut: '2027-06',
          status: 'default-alive',
          horizonMonths: 36,
          mrr: 18_000,
          growthPct: 6,
          customers: 11,
          burnMultiple: 2.5,
          committed: 1_000_000,
          target: 2_000_000,
          roundName: 'Seed',
        },
      },
    ],
  },
  updatedAt: '2026-12-28T10:00:00.000Z',
};

describe('workspace file name', () => {
  it('is founder-kit-<slug>-<date>.json, as the web demo names its Export', () => {
    expect(workspaceFileSlug('Acme Robotics')).toBe('acme-robotics');
    expect(workspaceFileSlug('  Lumen Labs, Inc.  ')).toBe('lumen-labs-inc');
    expect(workspaceFileSlug('A/B Testing Co.')).toBe('a-b-testing-co');
    expect(workspaceFileName('Acme Robotics', '2026-12-28')).toBe('founderkit-acme-robotics-2026-12-28.json');
  });

  it('falls back to company for a name with no Latin letters or digits, and stops at 40 characters', () => {
    expect(workspaceFileSlug('')).toBe('company');
    expect(workspaceFileSlug('   ')).toBe('company');
    expect(workspaceFileSlug('***')).toBe('company');
    expect(workspaceFileSlug('安可机器人')).toBe('company');
    expect(workspaceFileSlug('a'.repeat(60))).toBe('a'.repeat(40));
    expect(workspaceFileName('', '2026-01-02')).toBe('founderkit-company-2026-01-02.json');
  });
});

describe('exportWorkspaceFile: the bytes of the workspace file', () => {
  const e = exportWorkspaceFile(FULL, { asOf: '2026-12-28' });

  it('writes the workspace as two-space indented JSON ending in a newline (what the store writes)', () => {
    expect(e.text).toBe(`${JSON.stringify(FULL, null, 2)}\n`);
    expect(e.fileName).toBe('founderkit-acme-robotics-2026-12-28.json');
    expect(e.counts).toEqual({ holders: 2, optionGrants: 1, safes: 1, notes: 1, hires: 1, raises: 1, oneOffs: 2, investors: 1, sentUpdates: 1 });
  });

  it('counts bytes in UTF-8, not characters', () => {
    expect(e.bytes).toBe(new TextEncoder().encode(e.text).length);
    const named = exportWorkspaceFile({ ...FULL, company: { name: 'Café Robotics', currency: 'USD' } }, { asOf: '2026-12-28' });
    expect(named.bytes).toBeGreaterThan(named.text.length);
  });

  it('round-trips: parseWorkspaceFile reads the exported text back to the same workspace', () => {
    const parsed = parseWorkspaceFile(e.text);
    expect(parsed.ok).toBe(true);
    if (parsed.ok) expect(parsed.file).toEqual(FULL);
  });

  it('counts an empty workspace as no rows and describes it plainly', () => {
    const empty = exportWorkspaceFile({ version: 1, company: { name: 'My company', currency: 'USD' } }, { asOf: '2026-12-28' });
    expect(empty.counts).toEqual({ holders: 0, optionGrants: 0, safes: 0, notes: 0, hires: 0, raises: 0, oneOffs: 0, investors: 0, sentUpdates: 0 });
    expect(describeWorkspaceFileCounts(empty.counts)).toBe('no rows yet');
  });

  it('describes every list in words, with singular and plural', () => {
    expect(describeWorkspaceFileCounts(workspaceFileCounts(FULL))).toBe(
      '2 shareholders, 1 option grant, 1 SAFE, 1 convertible note, 1 hire, 1 raise, 2 one-off costs, 1 investor, 1 sent update',
    );
    const many = { holders: 3, optionGrants: 4, safes: 2, notes: 2, hires: 5, raises: 2, oneOffs: 1, investors: 3, sentUpdates: 2 };
    expect(describeWorkspaceFileCounts(many)).toBe(
      '3 shareholders, 4 option grants, 2 SAFEs, 2 convertible notes, 5 hires, 2 raises, 1 one-off cost, 3 investors, 2 sent updates',
    );
  });
});

describe('parseWorkspaceFile: what is a FounderKit workspace file', () => {
  const errors = (text: string): string[] => {
    const r = parseWorkspaceFile(text);
    expect(r.ok).toBe(false);
    return r.ok ? [] : r.errors;
  };

  it('accepts the minimal file (one section), a file without a version, and extra top-level keys', () => {
    for (const file of [
      { company: { name: 'X', currency: 'USD' } },
      { version: 1, runway: { cash: 1000 } },
      { capTable: { holders: [] } },
      { metrics: { mrr: 500 } },
      { company: { name: 'X' }, lastUpdate: { month: '2026-11' } },
      { version: 1, company: {}, runway: {}, capTable: {}, metrics: {}, pipeline: {}, updates: {} },
    ]) {
      const r = parseWorkspaceFile(JSON.stringify(file));
      expect(r.ok, JSON.stringify(file)).toBe(true);
      if (r.ok) expect(r.file).toEqual(file);
    }
  });

  it('refuses an empty text, a non-JSON text and JSON that is not an object', () => {
    expect(errors('')).toEqual(['The workspace file is empty.']);
    expect(errors('  \n ')).toEqual(['The workspace file is empty.']);
    expect(errors('{ nope')[0]).toMatch(/^That is not valid JSON: /);
    expect(errors('hello')[0]).toMatch(/^That is not valid JSON: /);
    for (const text of ['[]', '[{"company":{}}]', '"workspace"', '42', 'null', 'true']) {
      expect(errors(text)).toEqual(['This is not a FounderKit workspace file: the file must be a JSON object with company, runway, capTable and metrics sections.']);
    }
  });

  it('refuses an object with none of the four data sections (and one with only a pipeline or updates)', () => {
    const msg = 'This is not a FounderKit workspace file: it has no company, runway, cap table or metrics section.';
    for (const text of ['{}', '{"foo":1}', '{"version":1}', '{"pipeline":{"investors":[]}}', '{"updates":{"sent":[]}}', '{"isSample":false}']) {
      expect(errors(text)).toEqual([msg]);
    }
  });

  it('refuses a version other than 1', () => {
    expect(errors('{"version":2,"company":{"name":"X"}}')).toEqual(['This workspace file has version 2; this FounderKit reads version 1.']);
    expect(errors('{"version":"1","company":{"name":"X"}}')).toEqual(['This workspace file has version "1"; this FounderKit reads version 1.']);
    expect(errors('{"version":0,"company":{}}')).toEqual(['This workspace file has version 0; this FounderKit reads version 1.']);
    expect(errors('{"version":null,"company":{}}')).toEqual(['This workspace file has version null; this FounderKit reads version 1.']);
    expect(errors('{"version":true,"company":{}}')).toEqual(['This workspace file has version true; this FounderKit reads version 1.']);
  });

  it('refuses a section that is not a JSON object and lists every one of them', () => {
    expect(errors('{"company":{},"capTable":[]}')).toEqual(['The capTable section must be a JSON object (found an array).']);
    expect(errors('{"company":"Acme","runway":null,"metrics":5,"capTable":[],"pipeline":true,"updates":"x"}')).toEqual([
      'The company section must be a JSON object (found a string).',
      'The runway section must be a JSON object (found null).',
      'The capTable section must be a JSON object (found an array).',
      'The metrics section must be a JSON object (found a number).',
      'The pipeline section must be a JSON object (found a boolean).',
      'The updates section must be a JSON object (found a string).',
    ]);
  });

  it('accepts a file saved with a UTF-8 BOM (Windows Notepad) and CRLF line endings, and a BOM alone is empty', () => {
    const text = exportWorkspaceFile(FULL, { asOf: '2026-12-28' }).text;
    const bom = `\uFEFF${text}`;
    const r = parseWorkspaceFile(bom);
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.file).toEqual(JSON.parse(text));
    expect(parseWorkspaceFile(bom.replace(/\n/g, '\r\n')).ok).toBe(true);
    expect(parseWorkspaceFile(bom.replace(/\n/g, '\r\n')).ok && parseWorkspaceFile(bom.replace(/\n/g, '\r\n'))).toEqual(r);
    // A BOM with nothing after it is an empty file, as is a BOM and spaces.
    expect(errors('\uFEFF')).toEqual(['The workspace file is empty.']);
    expect(errors('\uFEFF  \r\n')).toEqual(['The workspace file is empty.']);
    // Only a leading BOM is stripped: one inside the text is still not JSON.
    expect(errors(text.replace('{', '{\uFEFF'))[0]).toMatch(/^That is not valid JSON: /);
  });

  it('refuses an exported file cut off at any point, with one plain reason and never a throw', () => {
    // Every prefix that lost at least one character of content is refused; the full text minus only its final
    // newline is the whole document and still parses.
    const full = exportWorkspaceFile(FULL, { asOf: '2026-12-28' }).text;
    const text = full.replace(/\n$/, '');
    expect(parseWorkspaceFile(text).ok).toBe(true);
    for (let i = 1; i < text.length; i++) {
      let r: ReturnType<typeof parseWorkspaceFile> | undefined;
      expect(() => (r = parseWorkspaceFile(text.slice(0, i)))).not.toThrow();
      expect(r!.ok, `cut at ${i}`).toBe(false);
      if (r && !r.ok) {
        expect(r.errors, `cut at ${i}`).toHaveLength(1);
        expect(r.errors[0], `cut at ${i}`).toMatch(/^That is not valid JSON: /);
        // One plain sentence: no stack trace, no multi-line error.
        expect(r.errors[0], `cut at ${i}`).not.toMatch(/\n\s+at |Error:.*\n/);
      }
    }
  });

  it('pins the version and the size limit', () => {
    expect(WORKSPACE_FILE_VERSION).toBe(1);
    expect(MAX_WORKSPACE_CHARS).toBe(5_000_000);
  });
});
