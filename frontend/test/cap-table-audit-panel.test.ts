/**
 * The cap table audit panel in the cap table view (round 38): the view shows what `cap_table_audit` returned
 * (structuredContent: ok, empty, counts, findings; plus the saved workspace and view: 'captable' from payload()) —
 * a "Cap table audit" panel at the top of the cap table view with the counts (errors, warnings, info), the findings
 * grouped by severity with their messages, code and holder/field, a clean "No problems found" state (or "The cap
 * table is empty" on an empty cap table), and a Close button. The audit itself comes from `auditCapTable` in
 * @founderkit/core (code/test/cap-table-audit.test.ts), the same function the tool runs.
 */
import { describe, expect, it } from 'vitest';
import { auditCapTable, type CapTableInput } from '@founderkit/core';
import sample from '../../data/sample-workspace.json';
import { actionRegistry, RESERVED_ACTIONS, runAction, type ActionApi } from '../src/ui/actions';
import {
  CAP_TABLE_AUDIT_DISMISS_ACTION,
  CAP_TABLE_AUDIT_ID,
  capTableAuditAfterResult,
  capTableAuditFromPayload,
  capTableAuditPanel,
  type CapTableAuditView,
} from '../src/ui/cap-table-audit';
import { viewRegistry } from '../src/ui/registry';
import type { State, UiContext, Workspace } from '../src/ui/types';
import '../src/ui/views';
import captable from '../src/ui/views/captable';

const WS = sample as unknown as Workspace;
const ctx: UiContext = { config: { profile: 'classic', density: 'comfortable' }, exitValue: 100_000_000, demo: false };
const state = (view: State['view'] = 'captable'): State => ({ view, today: '2026-12-24', month: '2026-12', workspace: WS, draft: false });
const OPTS = { asOf: '2026-12-24' };

// Clean: 6,000,000 + 4,000,000 shares, a 1,000,000 unissued pool and a $2.5M seed at $10M pre (pool 7.27%, above 1%).
const clean: CapTableInput = {
  holders: [
    { name: 'Maya Chen', kind: 'founder', shares: 6_000_000 },
    { name: 'Jonas Park', kind: 'founder', shares: 4_000_000 },
  ],
  optionPoolAvailable: 1_000_000,
  round: { name: 'Seed', investor: 'Harbor Ventures', preMoney: 10_000_000, investment: 2_500_000 },
};

// 2 errors (Ghost 0 shares; optionsGranted 500,000 vs grants 300,000), 1 warning (Ann's note matured), 3 info
// (Maya/maya; Northwind's $4M cap below the $10M pre-money; Bob's grant fully vested).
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

const wsOf = (capTable: CapTableInput, name = 'Audit Co', currency = 'USD'): Workspace =>
  ({ ...WS, isSample: false, company: { name, currency }, capTable }) as unknown as Workspace;

const auditOf = (capTable: CapTableInput, asOf = OPTS.asOf) => auditCapTable({ company: { name: 'Audit Co', currency: 'USD' }, capTable }, { asOf });

/** What the server's `cap_table_audit` result carries in structuredContent (payload() adds view, workspace, ...). */
function payloadOf(a: { ok: boolean; empty: boolean; counts: { error: number; warning: number; info: number }; findings: unknown[] }, ws: Workspace = WS): Record<string, unknown> {
  return {
    view: 'captable',
    today: '2026-12-24',
    month: '2026-12',
    workspace: ws,
    ok: a.ok,
    empty: a.empty,
    counts: a.counts,
    findings: a.findings,
  };
}

describe('cap table audit panel (round 38)', () => {
  const sampleAudit = auditOf({ ...(WS.capTable as unknown as CapTableInput) });
  const samplePayload = payloadOf(sampleAudit);
  const parsedSample = capTableAuditFromPayload(samplePayload);
  const dirtyAudit = auditOf(dirty);
  const parsedDirty = capTableAuditFromPayload(payloadOf(dirtyAudit, wsOf(dirty)));

  it('reads the cap_table_audit structuredContent and ignores anything else', () => {
    expect(parsedSample).toEqual({ ok: true, empty: false, counts: { error: 0, warning: 0, info: 3 }, findings: sampleAudit.findings });
    expect(parsedDirty).toEqual({ ok: false, empty: false, counts: { error: 2, warning: 1, info: 3 }, findings: dirtyAudit.findings });
    // The result's own view/workspace fields are not part of the audit.
    expect(parsedSample).not.toHaveProperty('workspace');
    expect(parsedSample).not.toHaveProperty('view');
    // An older payload without `empty` still reads, as not empty.
    const { empty: _e, ...noEmpty } = samplePayload;
    expect(capTableAuditFromPayload(noEmpty)).toEqual(parsedSample);
  });

  it('renders the counts and the findings grouped by severity with their messages, code and holder/field at the top of the cap table view', () => {
    const html = captable.render(state(), { ...ctx, capTableAudit: parsedDirty! });
    expect(html.startsWith(`<section class='audit-panel' id='${CAP_TABLE_AUDIT_ID}'`)).toBe(true);
    expect(html).toContain("aria-label='Cap table audit'");
    expect(html).toContain("<h2>Cap table audit</h2>");
    // Counts as tiles, with a tone only where there is something to fix.
    expect(html).toContain('<div class=\'tiles audit-counts\'><div class=\'tile\'><span>Errors</span><b class=\'g-poor\'>2</b><small>fix before sharing</small></div><div class=\'tile\'><span>Warnings</span><b class=\'g-ok\'>1</b><small>review before sharing</small></div><div class=\'tile\'><span>Info</span><b class=\'\'>3</b><small>worth a look</small></div></div>');
    // Findings grouped errors, warnings, info, in that order.
    const errorsAt = html.indexOf('<h3>Errors (2)</h3>');
    const warningsAt = html.indexOf('<h3>Warnings (1)</h3>');
    const infoAt = html.indexOf('<h3>Info (3)</h3>');
    expect(errorsAt).toBeGreaterThan(0);
    expect(warningsAt).toBeGreaterThan(errorsAt);
    expect(infoAt).toBeGreaterThan(warningsAt);
    // Messages, codes and the holder / field each finding concerns.
    expect(html).toContain("<li class='audit-error'><span class='audit-msg'>Ghost has 0 shares: a holder with no shares is left out of the cap table;");
    expect(html).toContain("<code>holder_zero_shares</code> · Holder: Ghost · Field: shares</span></li>");
    expect(html).toContain("<code>options_total_mismatch</code> · Field: optionsGranted</span></li>");
    expect(html).toContain("<li class='audit-warning'><span class='audit-msg'>Ann: the note matured on 2026-06-30 (before 2026-12-24); it is due or overdue.");
    expect(html).toContain("<code>note_matured</code> · Holder: Ann · Field: maturityDate</span></li>");
    expect(html).toContain("<li class='audit-info'><span class='audit-msg'>");
    expect(html).toContain("<code>duplicate_holder_name</code>");
    expect(html).toContain("<code>cap_below_premoney</code>");
    expect(html).toContain("Holder: Northwind");
    expect(html).toContain("<code>option_fully_vested</code>");
    expect(html).toContain("Holder: Bob");
    // One list per group; no clean state.
    expect(html.match(/<ul class='audit-findings'>/g)).toHaveLength(3);
    expect(html).not.toContain('No problems found');
    // Close button with the shell action.
    expect(html).toContain(`<button type='button' data-act='${CAP_TABLE_AUDIT_DISMISS_ACTION}' id='audit-dismiss' aria-label='Close the cap table audit'>Close</button>`);
  });

  it('renders only the groups that have findings (sample: info only, 0 errors and 0 warnings)', () => {
    const html = captable.render(state(), { ...ctx, capTableAudit: parsedSample! });
    expect(html).toContain('<span>Errors</span><b class=\'\'>0</b><small>none</small>');
    expect(html).toContain('<span>Warnings</span><b class=\'\'>0</b><small>none</small>');
    expect(html).toContain('<span>Info</span><b class=\'\'>3</b><small>worth a look</small>');
    expect(html).not.toContain('<h3>Errors');
    expect(html).not.toContain('<h3>Warnings');
    expect(html).toContain('<h3>Info (3)</h3>');
    expect(html.match(/<ul class='audit-findings'>/g)).toHaveLength(1);
    expect(html).toContain('Cedar Angels: the post-money SAFE cap ($8M) is below the Series A pre-money ($24M)');
    expect(html).toContain("<code>cap_below_premoney</code> · Holder: Cedar Angels · Field: cap</span></li>");
    expect(html).toContain("<code>cap_and_discount_both_set</code> · Holder: Harbor Capital · Field: cap</span></li>");
  });

  it('shows "No problems found" on a clean cap table and says the cap table is empty on an empty one', () => {
    const cleanAudit = auditOf(clean);
    expect(cleanAudit.empty).toBe(false);
    expect(cleanAudit.findings).toEqual([]);
    const html = captable.render(state(), { ...ctx, capTableAudit: capTableAuditFromPayload(payloadOf(cleanAudit))! });
    expect(html).toContain(`id='${CAP_TABLE_AUDIT_ID}'`);
    expect(html).toContain('<span>Errors</span><b class=\'\'>0</b><small>none</small>');
    expect(html).toContain("<p class='audit-clean' id='audit-clean'><b>No problems found</b>");
    expect(html).toContain('No errors, warnings or information to review.');
    expect(html).not.toContain("class='audit-findings'");
    expect(html).not.toContain('<h3>Errors');
    // A payload with no `empty` field and no findings is the clean state.
    const legacy = capTableAuditFromPayload({ ok: true, counts: { error: 0, warning: 0, info: 0 }, findings: [] });
    expect(capTableAuditPanel(legacy)).toContain('<b>No problems found</b>');

    const emptyAudit = auditCapTable({ company: { name: 'Empty Co', currency: 'USD' }, capTable: { holders: [] } }, OPTS);
    expect(emptyAudit.empty).toBe(true);
    const emptyHtml = captable.render(state(), { ...ctx, capTableAudit: capTableAuditFromPayload(payloadOf(emptyAudit))! });
    expect(emptyHtml).toContain("The cap table is empty: nothing to audit yet. Add holders, SAFEs, notes, option grants or a priced round first.");
    expect(emptyHtml).not.toContain('No problems found');
    expect(emptyHtml).not.toContain("class='audit-findings'");
  });

  it('keeps every existing cap table section below the panel, and draws nothing without an audit', () => {
    const plain = captable.render(state(), ctx);
    expect(plain).not.toContain(`id='${CAP_TABLE_AUDIT_ID}'`);
    const withAudit = captable.render(state(), { ...ctx, capTableAudit: parsedSample! });
    for (const s of [
      "id='compare-term-sheets'",
      'Priced round',
      'Ownership after Series A',
      'Take the cap table with you',
      "data-act='export-ocf'",
      "data-act='export-csv'",
      'Exit waterfall',
      'Edit shareholders, option pool, SAFEs, notes, secondary sales and option grants',
    ]) {
      expect(withAudit, s).toContain(s);
      expect(plain, s).toContain(s);
    }
    // The panel is before the rest of the view.
    expect(withAudit.indexOf(`id='${CAP_TABLE_AUDIT_ID}'`)).toBeLessThan(withAudit.indexOf('Priced round'));
    // Without an audit the panel function draws nothing.
    expect(capTableAuditPanel(null)).toBe('');
    expect(capTableAuditPanel(undefined)).toBe('');
  });

  it('ignores malformed payloads, another tool result, and a text-only result', () => {
    const valid = samplePayload;
    const bad: unknown[] = [
      null,
      undefined,
      'Cap table audit (USD): ...',
      42,
      [],
      {},
      { view: 'captable', workspace: WS },
      { ...valid, ok: 'yes' },
      { ...valid, ok: undefined },
      { ...valid, empty: 'no' },
      { ...valid, counts: null },
      { ...valid, counts: { error: 0, warning: 0 } },
      { ...valid, counts: { error: 0, warning: 0, info: '3' } },
      { ...valid, counts: { error: -1, warning: 0, info: 4 } },
      { ...valid, counts: { error: 0, warning: 0, info: 3.5 } },
      { ...valid, counts: { error: Number.NaN, warning: 0, info: 0 } },
      // Counts that do not match the findings.
      { ...valid, counts: { error: 0, warning: 0, info: 2 } },
      { ...valid, counts: { error: 1, warning: 0, info: 3 } },
      { ...valid, findings: 'none' },
      { ...valid, counts: { error: 0, warning: 0, info: 1 }, findings: [null] },
      { ...valid, counts: { error: 0, warning: 0, info: 1 }, findings: [{ ...sampleAudit.findings[0]!, severity: 'fatal' }] },
      { ...valid, counts: { error: 0, warning: 0, info: 1 }, findings: [{ ...sampleAudit.findings[0]!, code: '' }] },
      { ...valid, counts: { error: 0, warning: 0, info: 1 }, findings: [{ ...sampleAudit.findings[0]!, code: 7 }] },
      { ...valid, counts: { error: 0, warning: 0, info: 1 }, findings: [{ ...sampleAudit.findings[0]!, message: '' }] },
      { ...valid, counts: { error: 0, warning: 0, info: 1 }, findings: [{ ...sampleAudit.findings[0]!, message: null }] },
      { ...valid, counts: { error: 0, warning: 0, info: 1 }, findings: [{ ...sampleAudit.findings[0]!, holder: 3 }] },
      { ...valid, counts: { error: 0, warning: 0, info: 1 }, findings: [{ ...sampleAudit.findings[0]!, holder: null }] },
      { ...valid, counts: { error: 0, warning: 0, info: 1 }, findings: [{ ...sampleAudit.findings[0]!, field: ['cap'] }] },
      // A term_sheet_draft payload is not an audit.
      { view: 'captable', workspace: WS, company: 'Lumen Labs', round: {}, ownership: [], terms: {}, warnings: [], markdown: '# Term Sheet' },
    ];
    for (const p of bad) expect(capTableAuditFromPayload(p), JSON.stringify(p)?.slice(0, 160)).toBeNull();
    // Extra unknown fields do not hurt a valid audit.
    expect(capTableAuditFromPayload({ ...valid, extra: true })).toEqual(parsedSample);
    // The panel draws nothing without an audit.
    expect(capTableAuditPanel(null)).toBe('');
  });

  it('keeps the audit across the view\'s own saves and text-only results, clears it on another model result', () => {
    const current = parsedSample!;
    // A text-only result (no structuredContent: the host passes the findings text only) is ignored.
    expect(capTableAuditAfterResult(current, undefined)).toBe(current);
    expect(capTableAuditAfterResult(current, null)).toBe(current);
    // The view's own save replies (fromView) never change it, even if they carry other data.
    expect(capTableAuditAfterResult(current, { delta: {} }, true)).toBe(current);
    expect(capTableAuditAfterResult(null, samplePayload, true)).toBeNull();
    // A new model result replaces the audit or clears it.
    expect(capTableAuditAfterResult(null, samplePayload)).toEqual(parsedSample);
    expect(capTableAuditAfterResult(current, { view: 'captable', workspace: WS })).toBeNull();
    expect(capTableAuditAfterResult(current, payloadOf(dirtyAudit, wsOf(dirty)))).toEqual(parsedDirty);
    // A malformed audit result is ignored: no panel, no throw.
    expect(capTableAuditAfterResult(current, { ...samplePayload, counts: {} })).toBeNull();
    expect(capTableAuditAfterResult(null, { ...samplePayload, findings: 3 })).toBeNull();
  });

  it('escapes messages, holders and fields from the payload', () => {
    const p = capTableAuditFromPayload({
      ok: false,
      empty: false,
      counts: { error: 1, warning: 0, info: 0 },
      findings: [
        {
          severity: 'error',
          code: 'x_<script>y</script>',
          message: '<b>Ghost</b> has <img src=x onerror=alert(1)> & </script>',
          holder: "<b>Ann</b> </textarea><img src=x onerror=alert(1)>",
          field: "<i>shares</i> & 'x'",
        },
      ],
    });
    const html = capTableAuditPanel(p);
    expect(html).not.toContain('<script>');
    expect(html).not.toContain('<img');
    expect(html).not.toContain('<b>Ghost</b>');
    expect(html).not.toContain('<b>Ann</b>');
    expect(html).not.toContain('<i>shares</i>');
    expect(html).toContain('&#60;b&#62;Ghost&#60;/b&#62; has &#60;img src=x onerror=alert(1)&#62; &#38; &#60;/script&#62;');
    expect(html).toContain('Holder: &#60;b&#62;Ann&#60;/b&#62; &#60;/textarea&#62;&#60;img src=x onerror=alert(1)&#62;');
    expect(html).toContain("Field: &#60;i&#62;shares&#60;/i&#62; &#38; &#39;x&#39;");
    expect(html).toContain('<code>x_&#60;script&#62;y&#60;/script&#62;</code>');
  });

  it('the Close button is a reserved shell action that cannot be replaced by a registered action', () => {
    expect(CAP_TABLE_AUDIT_DISMISS_ACTION).toBe('audit-dismiss');
    expect(RESERVED_ACTIONS.has(CAP_TABLE_AUDIT_DISMISS_ACTION)).toBe(true);
    expect(actionRegistry.get(CAP_TABLE_AUDIT_DISMISS_ACTION)).toBeUndefined();
    expect(runAction(CAP_TABLE_AUDIT_DISMISS_ACTION, {} as ActionApi)).toBe(false);
  });

  it('the audit panel is only on the cap table view, and every other view still renders', () => {
    const withAudit = { ...ctx, capTableAudit: parsedSample! };
    for (const v of viewRegistry.list()) {
      const html = v.render(state(v.id), withAudit);
      expect(html.length, v.id).toBeGreaterThan(0);
      if (v.id === 'captable') expect(html).toContain(`id='${CAP_TABLE_AUDIT_ID}'`);
      else expect(html, v.id).not.toContain(`id='${CAP_TABLE_AUDIT_ID}'`);
    }
  });
});
