/**
 * The cap table audit panel: when the assistant calls `cap_table_audit`, the cap table view shows the health check
 * it ran — the counts (errors, warnings, info) and the findings grouped by severity, each with its message, code
 * and the holder or field it concerns, or "No problems found" when the audit is clean. Close hides it; any other
 * model result clears it, as it does for the draft term sheet panel.
 *
 * The payload is read strictly: a malformed result (or another tool's result, or a text-only result with no
 * structuredContent) never reaches the panel and leaves the view as it was. Unit-tested in
 * `frontend/test/cap-table-audit-panel.test.ts`.
 */
import type { AuditCounts, AuditFinding, AuditSeverity } from '@founderkit/core';
import { esc, tile } from './components';

/** The fields the `cap_table_audit` result carries (structuredContent); no workspace copy needed. */
export interface CapTableAuditView {
  ok: boolean;
  empty: boolean;
  counts: AuditCounts;
  findings: AuditFinding[];
}

/** The id of the panel and the shell action that closes it. */
export const CAP_TABLE_AUDIT_ID = 'cap-table-audit';
export const CAP_TABLE_AUDIT_DISMISS_ACTION = 'audit-dismiss';

const SEVERITIES: readonly string[] = ['error', 'warning', 'info'];
const GROUPS: ReadonlyArray<[AuditSeverity, string, string]> = [
  ['error', 'Errors', 'audit-error'],
  ['warning', 'Warnings', 'audit-warning'],
  ['info', 'Info', 'audit-info'],
];

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const isStr = (v: unknown): v is string => typeof v === 'string';
const isCount = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v) && v >= 0;

function readFinding(v: unknown): AuditFinding | null {
  if (!isObj(v)) return null;
  const { severity, code, message, holder, field } = v;
  if (!isStr(severity) || !SEVERITIES.includes(severity)) return null;
  if (!isStr(code) || code.length === 0) return null;
  if (!isStr(message) || message.length === 0) return null;
  if (holder !== undefined && !isStr(holder)) return null;
  if (field !== undefined && !isStr(field)) return null;
  return {
    severity: severity as AuditSeverity,
    code,
    message,
    ...(holder !== undefined ? { holder } : {}),
    ...(field !== undefined ? { field } : {}),
  };
}

/**
 * Reads a `cap_table_audit` result (its structuredContent) into the audit the panel draws, or null when it is not
 * one or is malformed (missing fields, wrong types, counts that do not match the findings). Never throws.
 */
export function capTableAuditFromPayload(payload: unknown): CapTableAuditView | null {
  if (!isObj(payload)) return null;
  const { ok, counts: rawCounts, findings: rawFindings, empty } = payload;
  if (typeof ok !== 'boolean') return null;
  if (empty !== undefined && typeof empty !== 'boolean') return null;
  if (!isObj(rawCounts)) return null;
  const { error, warning, info } = rawCounts;
  if (!isCount(error) || !isCount(warning) || !isCount(info)) return null;
  if (!Array.isArray(rawFindings)) return null;
  const findings: AuditFinding[] = [];
  for (const row of rawFindings) {
    const read = readFinding(row);
    if (!read) return null;
    findings.push(read);
  }
  const tally = { error: 0, warning: 0, info: 0 };
  for (const f of findings) tally[f.severity] += 1;
  if (tally.error !== error || tally.warning !== warning || tally.info !== info) return null;
  return { ok, empty: empty === true, counts: { error, warning, info }, findings };
}

/**
 * What the panel shows after a tool result: a valid `cap_table_audit` payload replaces the audit, any other
 * structured result (a new model answer) clears it, and a result with no structuredContent (text only) is ignored,
 * leaving whatever is on screen. The view's own saves (`fromView`) never change it.
 */
export function capTableAuditAfterResult(current: CapTableAuditView | null, payload: unknown, fromView = false): CapTableAuditView | null {
  if (fromView) return current;
  if (payload === null || payload === undefined) return current;
  return capTableAuditFromPayload(payload);
}

/**
 * The cap table audit panel for the cap table view: empty when there is no audit. Every value is escaped; the
 * findings are grouped errors, warnings, info, and a clean audit says "No problems found".
 */
export function capTableAuditPanel(a: CapTableAuditView | null | undefined): string {
  if (!a) return '';
  const c = a.counts;
  const counts = [
    tile('Errors', String(c.error), c.error ? 'fix before sharing' : 'none', c.error ? 'g-poor' : ''),
    tile('Warnings', String(c.warning), c.warning ? 'review before sharing' : 'none', c.warning ? 'g-ok' : ''),
    tile('Info', String(c.info), c.info ? 'worth a look' : 'none'),
  ].join('');
  let body: string;
  if (a.findings.length === 0) {
    body = a.empty
      ? `<p class='audit-clean' id='audit-clean'>The cap table is empty: nothing to audit yet. Add holders, SAFEs, notes, option grants or a priced round first.</p>`
      : `<p class='audit-clean' id='audit-clean'><b>No problems found</b> <span class='muted'>No errors, warnings or information to review.</span></p>`;
  } else {
    body = GROUPS.map(([severity, label, cls]) => {
      const group = a.findings.filter((f) => f.severity === severity);
      if (group.length === 0) return '';
      const items = group
        .map((f) => {
          const meta: string[] = [];
          if (f.holder !== undefined) meta.push(`Holder: ${esc(f.holder)}`);
          if (f.field !== undefined) meta.push(`Field: ${esc(f.field)}`);
          return `<li class='${cls}'><span class='audit-msg'>${esc(f.message)}</span><span class='audit-meta'><code>${esc(f.code)}</code>${meta.length ? ` · ${meta.join(' · ')}` : ''}</span></li>`;
        })
        .join('');
      return `<h3>${label} (${group.length})</h3><ul class='audit-findings'>${items}</ul>`;
    }).join('');
  }
  return `<section class='audit-panel' id='${CAP_TABLE_AUDIT_ID}' aria-label='Cap table audit'>
    <div class='audit-head'><h2>Cap table audit</h2><button type='button' data-act='${CAP_TABLE_AUDIT_DISMISS_ACTION}' id='audit-dismiss' aria-label='Close the cap table audit'>Close</button></div>
    <p class='muted'>A read-only health check of your saved cap table (planning model, not legal advice). Built when the assistant called cap_table_audit; ask again after changing the numbers.</p>
    <div class='tiles audit-counts'>${counts}</div>
    ${body}
  </section>`;
}
