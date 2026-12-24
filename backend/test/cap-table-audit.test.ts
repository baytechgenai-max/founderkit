/**
 * The cap table audit tool's schema and the workspace report (2026-12-24, round 37): cap_table_audit takes an
 * optional asOf (no save field) and lists the saved cap table's problems by severity with a one-line summary;
 * structuredContent is { ok, counts, findings }. The numbers are the hand-checked ones of
 * code/test/cap-table-audit.test.ts.
 */
import { describe, expect, it } from 'vitest';
import type { CapTableInput } from '@founderkit/core';
import { auditSummaryLine, capTableAuditReport } from '../src/summaries';
import { emptyWorkspace, sampleWorkspace, type Workspace } from '../src/store';
import { capTableAuditSchema, describeIssue } from '../src/tools/schemas';

const NOW = new Date('2026-12-24T12:00:00Z');
const OPTS = { asOf: '2026-12-24' };

const workspace = (capTable: CapTableInput, currency = 'USD'): Workspace => {
  const ws = emptyWorkspace(NOW);
  ws.company.currency = currency;
  ws.capTable = capTable;
  return ws;
};

// Clean: 6,000,000 + 4,000,000 shares, a 1,000,000 unissued pool and a $2.5M seed at $10M pre: price 10M / 11M,
// new shares 2,750,000, total after 13,750,000, pool 1,000,000 / 13,750,000 = 7.2727% (above the 1% floor).
const clean: CapTableInput = {
  holders: [
    { name: 'Maya Chen', kind: 'founder', shares: 6_000_000 },
    { name: 'Jonas Park', kind: 'founder', shares: 4_000_000 },
  ],
  optionPoolAvailable: 1_000_000,
  round: { name: 'Seed', investor: 'Harbor Ventures', preMoney: 10_000_000, investment: 2_500_000 },
};

// 2 errors (Ghost 0 shares; optionsGranted 500,000 vs grants 300,000), 1 warning (Ann's note matured 2026-06-30
// before 2026-12-24), 3 info (Maya/maya; Northwind's $4M cap below the $10M pre-money; Bob's grant fully vested).
const dirty: CapTableInput = {
  holders: [
    { name: 'Maya', kind: 'founder', shares: 5_000_000 },
    { name: 'Ghost', kind: 'founder', shares: 0 },
    { name: 'maya', kind: 'founder', shares: 1_000_000 },
  ],
  optionsGranted: 500_000,
  optionGrants: [{ holder: 'Bob', shares: 300_000, strikePrice: 0.5 }],
  optionPoolAvailable: 1_000_000,
  safes: [{ investor: 'Northwind', amount: 500_000, kind: 'post-money', cap: 4_000_000 }],
  notes: [{ investor: 'Ann', principal: 100_000, issueDate: '2025-01-01', maturityDate: '2026-06-30' }],
  round: { name: 'Seed', preMoney: 10_000_000, investment: 2_000_000 },
};

describe('cap_table_audit fields in the tool schema', () => {
  const bad = (args: Record<string, unknown>) => describeIssue(capTableAuditSchema.safeParse(args).error!.issues[0]);

  it('accepts an empty object and an asOf date', () => {
    expect(capTableAuditSchema.safeParse({}).success).toBe(true);
    expect(capTableAuditSchema.safeParse({ asOf: '2026-12-24' }).success).toBe(true);
    expect(capTableAuditSchema.safeParse({ asOf: '1970-01-01' }).success).toBe(true);
  });

  it('has no save field: save and other unknown fields are refused naming the valid fields', () => {
    expect(bad({ save: false })).toBe('Unknown field save. Valid fields: asOf.');
    expect(bad({ poolFloorPct: 5 })).toBe('Unknown field poolFloorPct. Valid fields: asOf.');
    expect(bad({ asOf: '2026-12-24', save: true })).toBe('Unknown field save. Valid fields: asOf.');
  });

  it('refuses a bad asOf date and names the field', () => {
    expect(bad({ asOf: '2026-2-1' })).toBe('asOf: Use YYYY-MM-DD');
    expect(bad({ asOf: '2026-02-30' })).toBe('asOf: Not a calendar date');
    expect(bad({ asOf: '2200-01-01' })).toBe('asOf: Use a date from 1970-01-01 to 2100-12-31 (check the year)');
    expect(bad({ asOf: '1969-12-31' })).toBe('asOf: Use a date from 1970-01-01 to 2100-12-31 (check the year)');
    expect(bad({ asOf: 20261224 })).toBe('asOf: Invalid input: expected string, received number');
  });

  it('keeps the asOf description in the JSON schema the model sees and requires nothing', () => {
    const std = capTableAuditSchema['~standard'] as unknown as { jsonSchema: { input: (o: { target: string }) => any } };
    const json = std.jsonSchema.input({ target: 'draft-2020-12' });
    expect(json.type).toBe('object');
    expect(json.additionalProperties).toBe(false);
    expect(json.required ?? []).toEqual([]);
    expect(json.properties.asOf.type).toBe('string');
    expect(json.properties.asOf.maxLength).toBe(10);
    expect(json.properties.asOf.description).toContain('YYYY-MM-DD');
    expect(json.properties.asOf.description).toContain('Default today');
  });
});

describe('the audit report on the bundled sample workspace', () => {
  const ws = sampleWorkspace(NOW);
  const r = capTableAuditReport(ws, OPTS);

  it('finds three info items (SAFE caps below the pre-money; Harbor has a cap and a discount) and no errors', () => {
    expect(r.ok).toBe(true);
    expect(r.empty).toBe(false);
    expect(r.counts).toEqual({ error: 0, warning: 0, info: 3 });
    expect(r.findings.map((f) => f.code)).toEqual(['cap_below_premoney', 'cap_below_premoney', 'cap_and_discount_both_set']);
    expect(r.findings.map((f) => f.holder)).toEqual(['Cedar Angels', 'Harbor Capital', 'Harbor Capital']);
    expect(r.findings[0]).toMatchObject({ severity: 'info', field: 'cap' });
    expect(r.findings[0]!.message).toBe(
      "Cedar Angels: the post-money SAFE cap ($8M) is below the Series A pre-money ($24M); it converts at its cap, at a price below the round's.",
    );
    expect(r.findings[2]!.message).toContain('both a valuation cap ($12M) and a 20% discount are set on this SAFE.');
    expect(r.findings[2]!.message).toContain('The cap gives the lower price here.');
  });

  it('groups the text by severity with a one-line summary, agreeing with the structured findings', () => {
    expect(r.lines[0]).toBe('Cap table audit (USD; planning model, not legal advice):');
    expect(r.lines).toContain('Info (3):');
    expect(r.lines.some((l) => l.startsWith('Errors ('))).toBe(false);
    expect(r.lines.some((l) => l.startsWith('Warnings ('))).toBe(false);
    for (const f of r.findings) expect(r.lines).toContain(`  - [${f.code}] ${f.message}`);
    expect(r.lines[r.lines.length - 1]).toBe('0 errors, 0 warnings, 3 info — no errors or warnings');
    expect(r.lines).not.toContain('No problems found');
  });

  it('does not mutate the workspace', () => {
    const before = structuredClone(ws);
    capTableAuditReport(ws, OPTS);
    expect(ws).toEqual(before);
  });
});

describe('a clean cap table', () => {
  const r = capTableAuditReport(workspace(clean), OPTS);

  it('says "No problems found" with ok true and no findings', () => {
    expect(r.ok).toBe(true);
    expect(r.empty).toBe(false);
    expect(r.counts).toEqual({ error: 0, warning: 0, info: 0 });
    expect(r.findings).toEqual([]);
    expect(r.lines).toEqual(['Cap table audit (USD; planning model, not legal advice):', '', 'No problems found']);
  });
});

describe('an empty workspace', () => {
  const r = capTableAuditReport(emptyWorkspace(NOW), OPTS);

  it('says the cap table is empty and is ok with no findings', () => {
    expect(r.empty).toBe(true);
    expect(r.ok).toBe(true);
    expect(r.counts).toEqual({ error: 0, warning: 0, info: 0 });
    expect(r.findings).toEqual([]);
    expect(r.lines[0]).toBe('Cap table audit (USD; planning model, not legal advice):');
    expect(r.lines).toContain(
      'The cap table is empty: no holders, SAFEs, notes, option grants, option pool or priced round to audit. Add the cap table in cap_table_modeler first.',
    );
    expect(r.lines).not.toContain('No problems found');
  });
});

describe('findings grouped by severity with counts and the summary line', () => {
  const r = capTableAuditReport(workspace(dirty), OPTS);

  it('orders Errors, Warnings and Info, and counts them', () => {
    expect(r.ok).toBe(false);
    expect(r.counts).toEqual({ error: 2, warning: 1, info: 3 });
    expect(r.findings.map((f) => f.severity)).toEqual(['error', 'error', 'warning', 'info', 'info', 'info']);
    expect(r.findings.map((f) => f.code)).toEqual([
      'holder_zero_shares',
      'options_total_mismatch',
      'note_matured',
      'duplicate_holder_name',
      'cap_below_premoney',
      'option_fully_vested',
    ]);
    const errorsAt = r.lines.indexOf('Errors (2):');
    const warningsAt = r.lines.indexOf('Warnings (1):');
    const infoAt = r.lines.indexOf('Info (3):');
    expect(errorsAt).toBeGreaterThan(0);
    expect(warningsAt).toBeGreaterThan(errorsAt);
    expect(infoAt).toBeGreaterThan(warningsAt);
    for (const f of r.findings) expect(r.lines).toContain(`  - [${f.code}] ${f.message}`);
    expect(r.lines[r.lines.length - 1]).toBe('2 errors, 1 warning, 3 info — fix the errors before sharing');
  });

  it('uses asOf for the note maturity warning', () => {
    const early = capTableAuditReport(workspace(dirty), { asOf: '2026-01-01' });
    expect(early.counts).toEqual({ error: 2, warning: 0, info: 3 });
    expect(early.findings.some((f) => f.code === 'note_matured')).toBe(false);
    expect(early.lines.some((l) => l.startsWith('Warnings ('))).toBe(false);
    expect(early.lines[early.lines.length - 1]).toBe('2 errors, 0 warnings, 3 info — fix the errors before sharing');
  });

  it('writes the one-line summary for every count shape', () => {
    expect(auditSummaryLine({ error: 2, warning: 1, info: 3 })).toBe('2 errors, 1 warning, 3 info — fix the errors before sharing');
    expect(auditSummaryLine({ error: 1, warning: 0, info: 0 })).toBe('1 error, 0 warnings, 0 info — fix the error before sharing');
    expect(auditSummaryLine({ error: 0, warning: 1, info: 2 })).toBe('0 errors, 1 warning, 2 info — review the warning before sharing');
    expect(auditSummaryLine({ error: 0, warning: 2, info: 0 })).toBe('0 errors, 2 warnings, 0 info — review the warnings before sharing');
    expect(auditSummaryLine({ error: 0, warning: 0, info: 3 })).toBe('0 errors, 0 warnings, 3 info — no errors or warnings');
  });

  it('keeps ok true when only warnings or info are found', () => {
    const warn = capTableAuditReport(workspace({ holders: [{ name: 'Maya', kind: 'founder', shares: 10_000_000 }], optionPoolAvailable: 50_000 }), OPTS);
    expect(warn.ok).toBe(true);
    expect(warn.counts).toEqual({ error: 0, warning: 1, info: 0 });
    expect(warn.lines[warn.lines.length - 1]).toBe('0 errors, 1 warning, 0 info — review the warning before sharing');
    const info = capTableAuditReport(workspace({ ...clean, holders: [...clean.holders, { name: 'maya chen', kind: 'founder', shares: 1_000_000 }] }), OPTS);
    expect(info.ok).toBe(true);
    expect(info.counts).toEqual({ error: 0, warning: 0, info: 1 });
    expect(info.lines[info.lines.length - 1]).toBe('0 errors, 0 warnings, 1 info — no errors or warnings');
  });
});

describe('errors, currency and a bad asOf', () => {
  it('reports a cap table the model cannot price as an Errors group', () => {
    const r = capTableAuditReport(
      workspace({
        holders: [{ name: 'Maya', kind: 'founder', shares: 1_000 }],
        optionPoolAvailable: 100,
        safes: [{ investor: 'Whale', amount: 1_000_000, cap: 1_000_000 }],
      }),
      OPTS,
    );
    expect(r.ok).toBe(false);
    expect(r.counts).toEqual({ error: 1, warning: 0, info: 0 });
    expect(r.findings[0]).toMatchObject({ severity: 'error', code: 'model_error', field: 'capTable' });
    expect(r.lines).toContain('Errors (1):');
    expect(r.lines.some((l) => l.includes('[model_error] The cap table cannot be computed: Post-money SAFEs would convert into 95% or more'))).toBe(true);
    expect(r.lines[r.lines.length - 1]).toBe('1 error, 0 warnings, 0 info — fix the error before sharing');
  });

  it('uses the workspace currency in the heading and money messages', () => {
    const r = capTableAuditReport(
      workspace(
        {
          holders: [{ name: 'Maya Chen', kind: 'founder', shares: 9_000_000 }],
          optionPoolAvailable: 1_000_000,
          safes: [{ investor: 'Northwind', amount: 500_000, cap: 4_000_000 }],
          round: { name: 'Seed', preMoney: 10_000_000, investment: 2_500_000 },
        },
        'EUR',
      ),
      OPTS,
    );
    expect(r.lines[0]).toBe('Cap table audit (EUR; planning model, not legal advice):');
    expect(r.findings[0]!.message).toContain('€4M');
    expect(r.findings[0]!.message).toContain('€10M');
  });

  it('turns a bad asOf into one error finding instead of throwing', () => {
    const r = capTableAuditReport(workspace(clean), { asOf: '2026-2-1' });
    expect(r.ok).toBe(false);
    expect(r.counts).toEqual({ error: 1, warning: 0, info: 0 });
    expect(r.findings).toEqual([{ severity: 'error', code: 'audit_error', message: 'Cap table audit: cannot be run (asOf must be a YYYY-MM-DD date.).' }]);
    expect(r.lines).toEqual(['Cap table audit: cannot be run (asOf must be a YYYY-MM-DD date.).']);
  });
});
