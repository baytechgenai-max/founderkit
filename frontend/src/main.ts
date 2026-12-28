/**
 * FounderKit view: the composition root.
 *
 * All rendering lives in `./ui`: views register themselves in
 * `ui/views/index.ts`, layouts in `ui/profiles.ts`. This file owns state,
 * the MCP App connection, events and configuration.
 */
import { App } from '@modelcontextprotocol/ext-apps';
import {
  auditCapTable,
  buildTermSheetDraft,
  cofounderSplit,
  cofounderSplitMarkdown,
  computeRoundPath,
  encodeSnapshot,
  investorReturns,
  fmtMoney,
  fmtNum,
  financialsPlan,
  importOcf,
  exportOcf,
  exportOcfZip,
  exportSummaryHtml,
  exportInvestorUpdate,
  bytesToBase64,
  readFinancials,
  readSubscriptionExport,
  subscriptionPlan,
  type SubscriptionImport,
  type SubscriptionSource,
  type FinancialsImport,
  looksLikeZip,
  MAX_OFFERS,
  exportCapTableCsv,
  isCapTableCsv,
  parseCapTableCsv,
  parseHoldersCsv,
  plausibleDate,
  unzipJsonFiles,
  type OcfImport,
  type OcfExport,
  type SummaryHtmlExport,
  type InvestorUpdateExport,
  snapshotOf,
  pipelineStats,
  sampleSentUpdate,
  simulateRunway,
  runwayWithOptionCash,
  type Investor,
  type OptionGrant,
  type PricedRound,
  type SampleLastUpdate,
  type SecondarySale,
  type Stage,
} from '@founderkit/core';
import sample from '../../data/sample-workspace.json';
import { RESERVED_ACTIONS, runAction, type ActionApi, type StatusTone } from './ui/actions';
import { clampMessages, clampTo } from './ui/bounds';
import { adoptedStatus, esc, localIso } from './ui/components';
import { persistUiConfig, resolveUiConfigState } from './ui/config';
import { isEventList, LIST_KEYS, type EventList } from './ui/event-lists';
import { paintFieldMessages, type FieldMessage } from './ui/field-errors';
import './ui/profiles'; // registers the built-in layouts
import { profileRegistry, viewRegistry } from './ui/registry';
import { roundWorkspaceShares, shareRoundingStatus, shareRoundingText, wholeShareCount } from './ui/share-rounding';
import type { State, UiConfig, UiContext, View, Workspace } from './ui/types';
import './ui/views'; // registers the built-in views
import {
  absorbRevisions,
  changedSections,
  clearField,
  fieldBases,
  guardedSection,
  isSelfChecked,
  mergeDelta,
  newRowId,
  rowChanges,
  SECTION_LABELS,
  SectionEpochs,
  touchedSections,
  withSyncArgs,
  type Delta,
  type Revisions,
  type Section,
} from './ui/sync';
import { ocfBlocker, ocfExportHtml, ocfPreviewHtml } from './ui/ocf';
import { summaryExportHtml } from './ui/summary';
import { capTableAuditAfterResult, CAP_TABLE_AUDIT_DISMISS_ACTION, type CapTableAuditView } from './ui/cap-table-audit';
import { founderSplitAfterResult, founderSplitFileName, FOUNDER_SPLIT_DOWNLOAD_ACTION, type FounderSplitView } from './ui/founder-split';
import { addGrantRow, getGrantPlannerState, GRANT_PLANNER_KEEP, resetGrantPlanner, seedGrantPlannerFromResult } from './ui/grant-planner';
import { investorReturnsAfterResult, type InvestorReturnsView } from './ui/investor-returns';
import { termSheetAfterResult, termSheetFileName, type TermSheetDraftView } from './ui/term-sheet';
import { updateExportNotes } from './ui/update-export';
import { financialsPreviewHtml } from './ui/financials';
import { renderSubscriptionPreview, subscriptionPreviewModel, SUBSCRIPTION_HELP, SUBSCRIPTION_SOURCES_MENU } from './ui/subscriptions';
import { callFailureText, isRefusedCall, readToolResult } from './ui/tool-result';
import { nextLaterRound } from './ui/views/captable';
import { nextOffer, roundFromOffer } from './ui/views/offers';
import { planRoundEdit, ROUND_NOT_SAVED_STATUS, ROUND_NOT_SAVED_YET, roundIsPriced, withPendingRound } from './ui/round-draft';
import { resetUpdateConfirm } from './ui/views/update';
import { draftSectionFor } from './ui/whatif'; // also registers the what-if Keep / Discard actions

const root = document.getElementById('app')!;
const live = document.getElementById('live');
const app = new App({ name: 'FounderKit', version: '0.1.0' }, {}, { autoResize: true });
/** Opened directly in a browser (no MCP host): run on sample data, save nothing. */
const demo = window.parent === window || new URLSearchParams(location.search).has('demo');

type RowList = 'holders' | 'safes' | EventList;
type Row = Record<string, unknown>;

let state: State | null = null;
let status = '';
let statusTone: StatusTone = 'info';
let exitValue = 100_000_000;
/** How the exit value is split: a sale (default) or a Dissolution Event (cap_table_modeler's dissolution). */
let exitMode: 'sale' | 'dissolution' = 'sale';
/** YYYY-MM-DD the exit closes (view-only): before a priced round, notes accrue interest to it. */
let exitDate = '';
/** Term sheet comparison: whose payout ('' = the founders) and the sale prices to table (the assistant's last ask). */
let compareFocus = '';
let compareExits: number[] | undefined;
let compareMatchAt: number | undefined;
let compareAfterLater = false;
/** The draft term sheet the assistant last showed (`term_sheet_draft`), drawn at the top of the cap table view. */
let termSheetDraft: TermSheetDraftView | null = null;
/** The cap table audit the assistant last ran (`cap_table_audit`), drawn at the top of the cap table view. */
let capTableAudit: CapTableAuditView | null = null;
/** The investor returns the assistant last showed (`investor_returns`), drawn at the top of the cap table view. */
let investorReturnsView: InvestorReturnsView | null = null;
/** The cofounder split the assistant last showed (`cofounder_split`), drawn at the top of the cap table view. */
let founderSplitView: FounderSplitView | null = null;
let contextTimer: ReturnType<typeof setTimeout> | undefined;
/** Half-typed CSV survives tab switches and re-renders. */
let csvDraft = '';
/** Import mode and a second-click confirmation for replacing an existing cap table. */
let csvMode: 'replace' | 'append' = 'replace';
let pendingReplace: string | null = null;
/** The last "Download OCF package": the export and how it was handed over, shown under the button. */
let ocfExported: { result: OcfExport; how: string } | null = null;
/** The last "Download company summary (HTML)": the export and how it was handed over, shown under the button. */
let summaryExported: { result: SummaryHtmlExport; how: string } | null = null;
/** The last "Download investor update (HTML / Markdown)": the export and how it was handed over, shown under the buttons. */
let updateExported: { result: InvestorUpdateExport; how: string } | null = null;
/** The optional company fields of the OCF export, kept across renders. */
let ocfFormed = '';
let ocfCountry = '';
/** An OCF package read and previewed, waiting for "Replace cap table" (or Cancel). */
let ocfPreview: { files: Array<{ name: string; text: string }>; result: OcfImport; source: string } | null = null;
/** Accounting exports read and previewed, waiting for "Save these numbers" (or Cancel). */
let finPreview: { files: Array<{ name: string; text: string }>; result: FinancialsImport; source: string; decimal?: '.' | ',' } | null = null;
/** A subscriptions export (Stripe, Paddle, Lemon Squeezy, Polar, Recurly or RevenueCat) read and previewed, waiting for "Save these numbers" (or Cancel). */
let subPreview: { text: string; source: string; kind: SubscriptionSource; result: SubscriptionImport } | null = null;
/** The billing system the import panel is set to, and its choices: whether Stripe's Amount is per unit, and how coupons count ("" = refuse). */
let subSource: SubscriptionSource = 'stripe';
let subAmount: '' | 'per-unit' | 'total' = '';
let subCoupons: '' | 'list-price' = '';
/** The decimal mark chosen for the accounting exports ("" = read it from the file). */
let finDecimal: '' | '.' | ',' = '';
/** "Start empty" wipes the workspace, so it takes a second click. */
let pendingReset = false;
/**
 * A priced round with no pre-money or investment yet: the store saves no such round (`ui/round-draft.ts`), so the
 * view keeps it on screen until both amounts are entered, and puts it back after each of its own saves.
 */
let pendingRound: PricedRound | null = null;
/** Half-typed investor survives saves elsewhere, view switches and layout changes. */
let investorDraft = { name: '', firm: '', check: '' };
/** Field committed by a change event; used only when focus has left the view entirely. */
let pendingFocus: string | null = null;
/** A focus target chosen by an action (new row, row after a delete, invalid field). Wins over the captured one. */
let forceFocus: { selector: string; select?: boolean } | null = null;
/** Open/closed state of `details[data-keep]` panels, by id, across re-renders and view switches. */
const panels = new Map<string, boolean>();
/** The last row deletion, undoable from the footer. */
let undo: { label: string; restore: () => void } | null = null;
/** Monotonic save id: only the latest response is applied, so an older one cannot flash stale numbers. */
let requestSeq = 0;
/**
 * Server calls go out one at a time, so each save carries the revision the previous one
 * produced (two saves of one section in flight would otherwise refuse each other).
 */
let callChain: Promise<unknown> = Promise.resolve();
/** Bumped per section when its copy is replaced from outside; see `ui/sync.ts`. */
const epochs = new SectionEpochs();
/** A reload of the saved workspace is already queued. */
let refreshQueued = false;
const initialUi = resolveUiConfigState(location.search);
let uiConfig: UiConfig = initialUi.config;
// A stored preference from another schema version: migrated (old key moved to the current
// one) or refused (newer/unknown key). Say so in the status line instead of ignoring it.
if (initialUi.notice) {
  status = initialUi.notice;
  statusTone = 'warn';
  announce(initialUi.notice);
}
/**
 * Inline messages under fields (refused, clamped or rejected input), keyed by the
 * field's selector. Painted after every render; see `ui/field-errors.ts`.
 */
const fieldMessages = new Map<string, FieldMessage>();

function setFieldMessage(selector: string | null, message: FieldMessage | null): void {
  if (!selector) return;
  if (message) fieldMessages.set(selector, message);
  else if (!fieldMessages.delete(selector)) return;
  paintFieldMessages(root, fieldMessages);
}

/** Drops messages whose selector contains `part` (all of them without it). Painted on the next render. */
function dropFieldMessages(part?: string): void {
  for (const key of [...fieldMessages.keys()]) if (!part || key.includes(part)) fieldMessages.delete(key);
}

// ---------------------------------------------------------------------------
// Status and announcements
// ---------------------------------------------------------------------------

let liveTimer: ReturnType<typeof setTimeout> | undefined;

/**
 * Speaks through the persistent `#live` region (outside the re-rendered tree). The
 * region is cleared first and filled on the next task, so a message identical to the
 * previous one ("Saved", then "Saved") is still announced.
 */
function announce(text: string): void {
  if (!live || !text) return;
  clearTimeout(liveTimer);
  live.textContent = '';
  liveTimer = setTimeout(() => {
    live.textContent = text;
  }, 60);
}

function paintStatus(): void {
  const line = root.querySelector<HTMLElement>('[data-status]');
  if (!line) return;
  line.textContent = status;
  line.dataset.tone = statusTone;
}

/** Updates the visual status line and announces it, without a re-render. "Saving..." is shown, not spoken. */
function setStatus(text: string, tone: StatusTone = 'info'): void {
  status = text;
  statusTone = tone;
  paintStatus();
  if (tone !== 'busy') announce(text);
}

// ---------------------------------------------------------------------------
// Render scheduling
// ---------------------------------------------------------------------------

/**
 * A committed edit fires `change` while the pointer press or the Tab that caused it is
 * still in flight. Replacing the DOM at that moment swallows the click (mouseup lands
 * on a new node) or the Tab (focus moves from a detached node). So renders caused by
 * a change wait for the next task, and never run while a pointer button is down.
 */
let pointerDown = false;
let pointerSafety: ReturnType<typeof setTimeout> | undefined;
let renderPending = false;
let renderTimer: ReturnType<typeof setTimeout> | undefined;

function scheduleRender(): void {
  clearTimeout(renderTimer);
  renderTimer = setTimeout(() => {
    if (renderPending) render();
  }, 0);
}

function requestRender(): void {
  renderPending = true;
  if (!pointerDown) scheduleRender();
}

const releasePointer = (): void => {
  pointerDown = false;
  clearTimeout(pointerSafety);
  // The click that belongs to this press is dispatched in the current task; render after it.
  if (renderPending) scheduleRender();
};
document.addEventListener(
  'pointerdown',
  () => {
    pointerDown = true;
    clearTimeout(pointerSafety);
    // A press released outside the frame never reports pointerup; do not hold renders forever.
    pointerSafety = setTimeout(releasePointer, 1500);
  },
  true,
);
document.addEventListener('pointerup', releasePointer, true);
document.addEventListener('pointercancel', releasePointer, true);

// ---------------------------------------------------------------------------
// State and the server
// ---------------------------------------------------------------------------

/** What a tool result can carry: the whole workspace, or (the view's own saves) a compact delta. */
type Reply = Partial<State> & {
  workspace?: Workspace;
  delta?: Delta;
  revisions?: Revisions;
  conflict?: { section?: string };
  /** A row-level save landed on a section that had changed elsewhere; the reply carries the merged section. */
  merged?: boolean;
  /** This save adopted the sample in place: the workspace is the founder's now. */
  adopted?: boolean;
  /** A panel to open, scroll into sight and focus (import_financials with no files: 'financials'). */
  open?: string;
  /** With open 'subscriptions': the billing system to choose (import_subscriptions with no csv). */
  source?: string;
};

/** Panels a tool result can open (`open`): the `details[data-keep]` id and the control to focus in it. */
const OPENABLE: Record<string, string> = { financials: '#fin-file', subscriptions: '#sub-file' };
/** Set by a result that opens a panel; the next render opens it, scrolls it into sight and focuses its control. */
let reveal: string | null = null;

/**
 * Applies a tool result. `fromView`: the view asked for it, so the founder's current tab wins.
 * A whole workspace replaces the copy; a delta (the view's own saves) is merged into it.
 */
function accept(payload: unknown, fromView = false): string | null {
  const p = payload as Reply | null | undefined;
  if (!p) return null;
  // New numbers or answers from the conversation: nothing half-confirmed in the view carries over.
  if (!fromView) {
    pendingReset = false;
    pendingReplace = null;
    resetUpdateConfirm();
  }
  // term_sheet_draft: a valid draft replaces the panel's copy, any other model result clears it, a text-only
  // result is ignored; the view's own saves never touch it.
  const nextTermSheet = termSheetAfterResult(termSheetDraft, p, fromView);
  const termSheetChanged = nextTermSheet !== termSheetDraft;
  termSheetDraft = nextTermSheet;
  // cap_table_audit: a valid audit replaces the panel's copy, any other model result clears it, a text-only
  // result is ignored; the view's own saves never touch it.
  const nextAudit = capTableAuditAfterResult(capTableAudit, p, fromView);
  const auditChanged = nextAudit !== capTableAudit;
  capTableAudit = nextAudit;
  // investor_returns: the same rules for the investor returns panel: a valid result replaces it, any other
  // structured result clears it, a text-only result is ignored, and the view's own saves never touch it.
  const nextReturns = investorReturnsAfterResult(investorReturnsView, p, fromView);
  const returnsChanged = nextReturns !== investorReturnsView;
  investorReturnsView = nextReturns;
  // cofounder_split: the same rules for the founder split panel: a valid result replaces it, any other
  // structured result clears it, a text-only result is ignored, and the view's own saves never touch it.
  const nextSplit = founderSplitAfterResult(founderSplitView, p, fromView);
  const splitChanged = nextSplit !== founderSplitView;
  founderSplitView = nextSplit;
  // equity_grant_planner: a valid plan seeds the grant planner's rows (the cap table view's panel) and opens it;
  // any other result leaves the founder's own plan alone (the planner is an editable draft, not a result panel).
  if (!fromView && seedGrantPlannerFromResult(p)) panels.set(GRANT_PLANNER_KEEP, true);
  let workspace: Workspace;
  let revisions: Revisions | undefined;
  let stale: Section[] = [];
  if (p.workspace) {
    workspace = p.workspace;
    revisions = p.revisions;
    // Sections whose copy was just replaced: edits queued against the old copy must not be sent.
    epochs.bump(changedSections(state?.revisions, revisions));
  } else if (p.delta && state) {
    workspace = mergeDelta(state.workspace, p.delta);
    ({ revisions, stale } = absorbRevisions(state.revisions, p.revisions, touchedSections(p.delta)));
  } else {
    // A draft, audit, investor returns or founder split result without a workspace still opens its panel; nothing
    // else changes.
    if ((termSheetChanged || auditChanged || returnsChanged || splitChanged) && state) render();
    return null;
  }
  const now = new Date();
  // The model asked about one sale price (cap_table_modeler's exitValue): show the same one.
  const asked = (p as { exitValue?: unknown }).exitValue;
  if (!fromView && typeof asked === 'number' && Number.isFinite(asked) && asked >= 0) exitValue = asked;
  // A dissolution question (cap_table_modeler's dissolution: true) splits the exit as a Dissolution Event; any
  // other result from the model goes back to a sale.
  if (!fromView) exitMode = (p as { dissolution?: unknown }).dissolution === true ? 'dissolution' : 'sale';
  // An exit date question (cap_table_modeler's exitDate): show the same date; any other model result clears it.
  const askedDate = (p as { exitDate?: unknown }).exitDate;
  if (!fromView) exitDate = typeof askedDate === 'string' && plausibleDate(askedDate) ? askedDate.trim() : '';
  // compare_term_sheets: show the comparison for the same holder and sale prices the assistant used.
  const compare = (p as { compare?: { focus?: unknown; exits?: unknown; matchAt?: unknown; afterLaterRounds?: unknown } }).compare;
  if (!fromView && compare && typeof compare === 'object') {
    compareFocus = typeof compare.focus === 'string' ? compare.focus : '';
    compareExits = Array.isArray(compare.exits) && compare.exits.every((x) => typeof x === 'number' && Number.isFinite(x) && x >= 0) ? (compare.exits as number[]) : undefined;
    compareMatchAt = typeof compare.matchAt === 'number' && Number.isFinite(compare.matchAt) && compare.matchAt > 0 ? compare.matchAt : undefined;
    compareAfterLater = compare.afterLaterRounds === true;
  }
  const requested = typeof p.view === 'string' && viewRegistry.has(p.view) ? p.view : undefined;
  const draft = p.draft === true;
  if (!fromView && typeof p.open === 'string' && Object.hasOwn(OPENABLE, p.open)) {
    panels.set(p.open, true);
    reveal = p.open;
    if (p.open === 'subscriptions' && SUBSCRIPTION_SOURCES_MENU.some((s) => s.value === p.source)) {
      subSource = p.source as SubscriptionSource;
      subPreview = null;
    }
  }
  state = {
    view: fromView && state ? state.view : (requested ?? state?.view ?? 'overview'),
    today: p.today ?? state?.today ?? localIso(now),
    month: p.month ?? state?.month ?? localIso(now).slice(0, 7),
    workspace,
    draft,
    draftSection: draft ? draftSectionFor(p.view) : undefined,
    revisions,
  };
  // A partly filled priced round is not saved (the store keeps no unpriced round): keep it on screen across the
  // view's own saves, unless the saved workspace now has a priced round (one set elsewhere, or just completed).
  // New numbers from the assistant replace it (the assistant's numbers win).
  if (!fromView) pendingRound = null;
  else if (pendingRound && roundIsPriced(state.workspace.capTable.round)) pendingRound = null;
  else if (pendingRound) state.workspace = withPendingRound(state.workspace, pendingRound);
  // Another section changed elsewhere since this view loaded it: show the saved numbers.
  if (stale.length) refreshSaved(`Saved. The ${stale.map((s) => SECTION_LABELS[s]).join(' and ')} changed elsewhere and ${stale.length === 1 ? 'was' : 'were'} reloaded.`, 'ok');
  // New numbers from the conversation: messages about the old ones no longer apply.
  if (!fromView) dropFieldMessages();
  // Whole shares are a property of the state, not only of a typed edit (2026-12-26): a workspace that
  // arrives with a fractional share count (a host result from an older server, a hand-made result, a demo
  // state) is rounded the same way a typed fraction is, and the notes go under the fields and in the status.
  const roundedShares = roundWorkspaceShares(state.workspace);
  let roundingNote: string | null = null;
  if (roundedShares.notes.length > 0) {
    state.workspace = roundedShares.workspace;
    for (const n of roundedShares.notes) fieldMessages.set(n.selector, { text: n.message, kind: 'note' });
    roundingNote = shareRoundingStatus(roundedShares.notes);
  }
  let message: string | null = null;
  const meta = p as { import?: { warnings?: string[]; errors?: string[]; totals?: unknown } };
  if (meta.import?.totals) {
    // An OCF import: the caller's own summary is the status.
  } else if (meta.import) {
    const skipped = meta.import.errors?.length ?? 0;
    const notes = meta.import.warnings?.length ?? 0;
    const total = state.workspace.capTable.holders?.length ?? 0;
    message = `Imported: ${total} shareholder${total === 1 ? '' : 's'} now${skipped ? `, ${skipped} row(s) skipped` : ''}${notes ? `, ${notes} note(s)` : ''}.`;
  }
  if (roundingNote) {
    // A host tool result does not go through send(), which is what usually sets the status; say it here.
    if (!fromView) setStatus(roundingNote, 'info');
    message = message ? `${message} ${roundingNote}` : roundingNote;
  }
  render();
  return message;
}

interface CallOptions {
  /** Status to show and announce on success, instead of "Saved". */
  ok?: string;
  /** Runs on success before the response is rendered (e.g. clear a draft). */
  onSuccess?: () => void;
  /** Selector of the field that caused the call: a server refusal is shown under it too. */
  field?: string | null;
  /** Tone of the `ok` status (default `ok`). */
  okTone?: StatusTone;
}

async function call(name: string, args: Record<string, unknown>, opts: CallOptions = {}): Promise<boolean> {
  if (demo) {
    // Demo callers apply their change locally; nothing to confirm here.
    setStatus(opts.ok ? `${opts.ok} (demo, not saved)` : 'Demo mode: changes are not saved');
    return false;
  }
  const id = ++requestSeq;
  // Do not re-render just to say "Saving": that would drop focus and caret mid-edit.
  setStatus('Saving...', 'busy');
  // The edit was made on the current copy of this section; remember which copy.
  const section = guardedSection(name, args);
  const epoch = section ? epochs.get(section) : 0;
  const job = callChain.then(() => send(id, name, args, opts, section, epoch));
  callChain = job.catch(() => undefined);
  return job;
}

async function send(id: number, name: string, args: Record<string, unknown>, opts: CallOptions, section: Section | undefined, epoch: number): Promise<boolean> {
  const replaced = section !== undefined && epochs.get(section) !== epoch;
  if (replaced && !isSelfChecked(name, args)) {
    // Sending it now would overwrite the numbers that replaced the copy it was made on.
    const text = `Not saved: the ${SECTION_LABELS[section]} was replaced by newer saved numbers before this edit was sent. Make the change again if it still applies.`;
    setFieldMessage(opts.field ?? null, { text, kind: 'error' });
    setStatus(text, 'error');
    return false;
  }
  try {
    // A row- or field-level save made on a replaced copy still goes out, without the
    // revision: the server then checks each row or field it touches against the value the
    // edit was made on.
    const res = await app.callServerTool({ name, arguments: withSyncArgs(name, args, state?.revisions, { unverified: replaced }) });
    const reply = res.structuredContent as Reply | undefined;
    // The reply may carry rows saved elsewhere (merged, or checked without a revision):
    // edits queued on the copy before it must be checked against them (row-level) or
    // dropped (whole fields), as after a reload.
    if (!res.isError && (reply?.merged || replaced) && section) epochs.bump([section]);
    // A newer call is queued; its response carries this change too. Keep this save's
    // revisions, so the next one is checked against it and not against the one before.
    if (id !== requestSeq) {
      if (!res.isError && reply?.delta && state) {
        state.revisions = absorbRevisions(state.revisions, reply.revisions, touchedSections(reply.delta)).revisions;
      }
      return !res.isError;
    }
    if (res.isError) {
      const first = (res.content as Array<{ type: string; text?: string }> | undefined)?.[0];
      const text = first?.text ?? 'Save failed';
      setFieldMessage(opts.field ?? null, { text: `Not saved: ${text}`, kind: 'error' });
      if (reply?.conflict && state?.draft) {
        // Keep the what-if on screen; Discard shows the saved numbers.
        setStatus(`${text} Discard the what-if to see the saved numbers.`, 'error');
      } else if (reply?.conflict) {
        setStatus(`${text} Loading the saved numbers.`, 'error');
        refreshSaved('Showing the saved numbers. Your last edit was not saved; make it again if it still applies.', 'warn');
      } else {
        setStatus(text, 'error');
      }
      return false;
    }
    opts.onSuccess?.();
    if (name === 'fk_import_holders') csvDraft = '';
    const merged = reply?.merged && section ? `${opts.ok ?? 'Saved'}. Also showing changes made elsewhere to the ${SECTION_LABELS[section]}.` : opts.ok;
    const ok = reply?.adopted ? adoptedStatus(merged) : merged;
    status = ok ?? 'Saved';
    statusTone = opts.okTone ?? 'ok';
    const message = accept(res.structuredContent, true);
    // accept() may have queued a reload (another section changed elsewhere); its note says what happened.
    if (!refreshQueued) setStatus(message ?? ok ?? 'Saved', opts.okTone ?? 'ok');
    scheduleContext();
    return true;
  } catch (err) {
    if (id === requestSeq) {
      const text = callFailureText(err);
      // A refused save leaves the typed value in the field: say there that it was not saved.
      if (isRefusedCall(err) && opts.field) setFieldMessage(opts.field, { text: 'Not saved: the chat app refused the call.', kind: 'error' });
      setStatus(text, 'error');
    }
    return false;
  }
}

/** Queues one reload of the saved workspace (keeping the current view); `note` is the status once it lands. */
function refreshSaved(note: string, tone: StatusTone): void {
  if (refreshQueued || demo || !state) return;
  refreshQueued = true;
  const known = ['overview', 'runway', 'captable', 'metrics', 'pipeline'].includes(state.view);
  void call('fk_get_state', known ? { view: state.view } : {}, { ok: note, okTone: tone }).finally(() => {
    refreshQueued = false;
  });
}

/**
 * Saves fields of one section. `base`: the value each field had before the edit
 * (`fieldBases()`), so the save merges with changes made elsewhere to other fields or
 * rows of the section instead of being refused. Without it the section must be unchanged.
 */
function save(section: string, data: Record<string, unknown>, note?: string, field?: string | null, base?: Record<string, unknown>): void {
  if (!state) return;
  if (state.draft) {
    setStatus('What-if scenario: edits are not saved', 'warn');
    requestRender();
    return;
  }
  void call('fk_save_section', { section, data, ...(base ? { base } : {}), view: state.view }, { ...(note ? { ok: note } : {}), field });
}

/** Keep the model aware of what the founder changed, without triggering a reply. */
function scheduleContext(): void {
  if (demo || !state) return;
  clearTimeout(contextTimer);
  contextTimer = setTimeout(() => {
    if (!state) return;
    const ws = state.workspace;
    const c = ws.company.currency;
    const r = simulateRunway({ ...runwayWithOptionCash(ws.runway, { ...ws.capTable, asOf: state.today }), startMonth: state.month, currency: c });
    const p = pipelineStats(ws.pipeline.investors, { target: ws.pipeline.target, today: state.today, currency: c });
    const sampleNote = ws.isSample ? ', SAMPLE data' : '';
    const text = [
      `FounderKit (${ws.company.name}${sampleNote}), founder is on the ${state.view} view${state.draft ? ' (a what-if scenario that was not saved)' : ''}.`,
      `Runway: ${r.runwayMonths === null ? 'beyond horizon' : `${r.runwayMonths.toFixed(1)} months`} (${r.status}), net burn ${fmtMoney(r.currentNetBurn, c)}/month.`,
      `Pipeline: ${fmtMoney(p.committed, c)} committed, ${p.active} active conversations.`,
    ].join(' ');
    app.updateModelContext({ content: [{ type: 'text', text }] }).catch(() => undefined);
  }, 800);
}

// ---------------------------------------------------------------------------
// Rendering
// ---------------------------------------------------------------------------

const quote = (v: string): string => v.replace(/['\\]/g, '\\$&');

/** A stable selector for the elements main.ts wires events to (id, else every data hook it carries). */
/** Adds a later round (a default to edit) or removes one; the list is saved as one field. */
function addOrDeleteLaterRound(el: HTMLElement): void {
  if (!state) return;
  if (state.draft) {
    setStatus('What-if scenario: changes are not saved.', 'warn');
    return;
  }
  const ws = state.workspace;
  const base = fieldBases(ws.capTable, { laterRounds: true });
  const rounds = [...(ws.capTable.laterRounds ?? [])];
  let note: string;
  let focus: string;
  if (el.dataset.act === 'add-later') {
    const next = nextLaterRound(ws);
    if (!next) {
      setStatus('Set the priced round first: later rounds start from it.', 'warn');
      return;
    }
    rounds.push(next);
    note = `Added ${next.name}: edit its valuation and investment`;
    focus = `[data-s='later'][data-i='${rounds.length - 1}'][data-k='preMoney']`;
  } else {
    const index = Number(el.dataset.i);
    const [gone] = rounds.splice(index, 1);
    if (!gone) return;
    note = `Removed ${gone.name || 'the round'}`;
    focus = rounds.length ? `[data-act='del-later'][data-i='${Math.min(index, rounds.length - 1)}']` : `[data-act='add-later']`;
  }
  dropFieldMessages(`[data-s='later']`);
  forceFocus = { selector: focus, select: el.dataset.act === 'add-later' };
  ws.capTable.laterRounds = rounds;
  requestRender();
  save('capTable', { laterRounds: rounds }, note, null, base);
}

/** Adds a term sheet (a copy to edit), removes one, or makes one the priced round. Saved as one list, like later rounds. */
function offerAction(el: HTMLElement): void {
  if (!state) return;
  if (state.draft) {
    setStatus('What-if scenario: changes are not saved.', 'warn');
    return;
  }
  const ws = state.workspace;
  const offers = [...(ws.capTable.offers ?? [])];
  const index = Number(el.dataset.i);
  if (el.dataset.act === 'use-offer') {
    const o = offers[index];
    if (!o) return;
    const base = fieldBases(ws.capTable, { round: true });
    const current = ws.capTable.round;
    // The round keeps its name, close date and its investors' pro rata; the offer brings its money and terms
    // (and its pool target replaces any pool top-up the round had). See `roundFromOffer`.
    const round = roundFromOffer(o, current);
    pendingRound = null;
    dropFieldMessages("[data-s='round']");
    ws.capTable.round = round;
    forceFocus = { selector: `[data-act='use-offer'][data-i='${index}']` };
    requestRender();
    save('capTable', { round }, `The priced round now uses ${o.name}'s terms`, null, base);
    return;
  }
  const base = fieldBases(ws.capTable, { offers: true });
  let note: string;
  let focus: string;
  if (el.dataset.act === 'add-offer') {
    if (offers.length >= MAX_OFFERS) return;
    const next = nextOffer(ws);
    offers.push(next);
    note = `Added ${next.name}: edit its terms`;
    focus = `[data-s='offer'][data-i='${offers.length - 1}'][data-k='name']`;
  } else {
    const [gone] = offers.splice(index, 1);
    if (!gone) return;
    note = `Removed ${gone.name}`;
    focus = offers.length ? `[data-act='del-offer'][data-i='${Math.min(index, offers.length - 1)}']` : `[data-act='add-offer']`;
  }
  dropFieldMessages(`[data-s='offer']`);
  forceFocus = { selector: focus, select: el.dataset.act === 'add-offer' };
  ws.capTable.offers = offers;
  requestRender();
  save('capTable', { offers }, note, null, base);
}

/** Adds a convertible note (a default to edit) or removes one; the notes are saved as one list, like later rounds. */
function addOrDeleteNote(el: HTMLElement): void {
  if (!state) return;
  if (state.draft) {
    setStatus('What-if scenario: changes are not saved.', 'warn');
    return;
  }
  const ws = state.workspace;
  const base = fieldBases(ws.capTable, { notes: true });
  const notes = [...(ws.capTable.notes ?? [])];
  let note: string;
  let focus: string;
  if (el.dataset.act === 'add-note') {
    if (notes.length >= 100) {
      setStatus('Up to 100 convertible notes.', 'warn');
      return;
    }
    notes.push({ id: newNoteId(), investor: 'New note', principal: 0, interestRatePct: 0, cap: 0, discountPct: 0 });
    note = 'Added a convertible note: enter its principal, rate and dates';
    focus = `[data-s='notes'][data-i='${notes.length - 1}'][data-k='investor']`;
  } else {
    const index = Number(el.dataset.i);
    const [gone] = notes.splice(index, 1);
    if (!gone) return;
    note = `Removed the note from ${gone.investor || 'an investor'}`;
    focus = notes.length ? `[data-act='del-note'][data-i='${Math.min(index, notes.length - 1)}']` : `[data-act='add-note']`;
  }
  dropFieldMessages(`[data-s='notes']`);
  forceFocus = { selector: focus, select: el.dataset.act === 'add-note' };
  ws.capTable.notes = notes;
  requestRender();
  save('capTable', { notes }, note, null, base);
}

/** A note id the server keeps (the store derives one only for rows that come without). */
const newNoteId = (): string => `note-${Math.random().toString(36).slice(2, 10)}`;

/** Adds a secondary sale (a default to edit) or removes one; the sales are saved as one list, like notes. */
function addOrDeleteSecondary(el: HTMLElement): void {
  if (!state) return;
  if (state.draft) {
    setStatus('What-if scenario: changes are not saved.', 'warn');
    return;
  }
  const ws = state.workspace;
  const base = fieldBases(ws.capTable, { secondaries: true });
  const sales = [...(ws.capTable.secondaries ?? [])];
  let note: string;
  let focus: string;
  if (el.dataset.act === 'add-secondary') {
    if (sales.length >= 50) {
      setStatus('Up to 50 secondary sales.', 'warn');
      return;
    }
    const first = ws.capTable.holders?.[0];
    const round = ws.capTable.round;
    const hasRound = !!round && (round.preMoney ?? 0) > 0 && (round.investment ?? 0) > 0;
    // A new sale starts at the first holder, 0 shares (ignored until filled in), priced at the round when there is one.
    sales.push({
      id: `secondary-${Math.random().toString(36).slice(2, 10)}`,
      seller: first?.id ?? '',
      shares: 0,
      ...(hasRound ? { atRoundPrice: true } : { pricePerShare: 0 }),
      buyer: { name: 'Secondary buyer', kind: 'investor' },
    });
    note = 'Added a secondary sale: choose the seller, shares and price';
    focus = `[data-s='secondary'][data-i='${sales.length - 1}'][data-k='shares']`;
  } else {
    const index = Number(el.dataset.i);
    const [gone] = sales.splice(index, 1);
    if (!gone) return;
    note = 'Removed the secondary sale';
    focus = sales.length ? `[data-act='del-secondary'][data-i='${Math.min(index, sales.length - 1)}']` : `[data-act='add-secondary']`;
  }
  dropFieldMessages(`[data-s='secondary']`);
  forceFocus = { selector: focus, select: el.dataset.act === 'add-secondary' };
  ws.capTable.secondaries = sales;
  requestRender();
  save('capTable', { secondaries: sales }, note, null, base);
}

/** Adds an option grant (a default to edit) or removes one; the grants are saved as one list, like notes. */
function addOrDeleteGrant(el: HTMLElement): void {
  if (!state) return;
  if (state.draft) {
    setStatus('What-if scenario: changes are not saved.', 'warn');
    return;
  }
  const ws = state.workspace;
  const grants = [...(ws.capTable.optionGrants ?? [])];
  const extra: Record<string, unknown> = {};
  let note: string;
  let focus: string;
  if (el.dataset.act === 'add-grant') {
    if (grants.length >= 200) {
      setStatus('Up to 200 option grants.', 'warn');
      return;
    }
    // The first grant replaces the plain total: when grants are listed they are the granted options.
    if (grants.length === 0 && (ws.capTable.optionsGranted ?? 0) > 0) {
      extra.optionsGranted = 0;
      note = 'Added an option grant: the plain options granted total is now 0 (grants are the granted options)';
    } else note = 'Added an option grant: enter the holder, options, strike and any exercised shares';
    grants.push({ id: `grant-${Math.random().toString(36).slice(2, 10)}`, holder: 'Option holder', shares: 0, strikePrice: 0 });
    focus = `[data-s='grant'][data-i='${grants.length - 1}'][data-k='shares']`;
  } else {
    const index = Number(el.dataset.i);
    const [gone] = grants.splice(index, 1);
    if (!gone) return;
    note = `Removed the option grant for ${gone.holder || 'an option holder'}`;
    focus = grants.length ? `[data-act='del-grant'][data-i='${Math.min(index, grants.length - 1)}']` : `[data-act='add-grant']`;
  }
  const base = fieldBases(ws.capTable, { optionGrants: true, ...extra });
  dropFieldMessages(`[data-s='grant']`);
  forceFocus = { selector: focus, select: el.dataset.act === 'add-grant' };
  ws.capTable.optionGrants = grants;
  if (extra.optionsGranted !== undefined) ws.capTable.optionsGranted = 0;
  requestRender();
  save('capTable', { optionGrants: grants, ...extra }, note, null, base);
}

function selectorOf(el: HTMLElement): string | null {
  if (el.id) return `#${CSS.escape(el.id)}`;
  const d = el.dataset;
  const parts = (['act', 'tool', 'inv', 'l', 'i', 'k', 's', 'view'] as const)
    .filter((k) => d[k] !== undefined)
    .map((k) => `[data-${k}='${quote(d[k]!)}']`);
  return parts.length ? parts.join('') : null;
}

/** Reads caret bounds without throwing on input types that do not support them. */
function safeSelection(el: HTMLInputElement | HTMLTextAreaElement): [number, number] | null {
  try {
    return el.selectionStart === null || el.selectionEnd === null ? null : [el.selectionStart, el.selectionEnd];
  } catch {
    return null;
  }
}

/** Whether the host takes messages from the view (ui/message): undefined until it says, so nothing is hidden early. */
function hostCanAsk(): boolean | undefined {
  if (demo) return undefined;
  const caps = app.getHostCapabilities();
  return caps ? caps.message !== undefined : undefined;
}

function uiContext(): UiContext {
  return { config: uiConfig, exitValue, exitMode, exitDate: exitDate || undefined, demo, canAsk: hostCanAsk(), undoLabel: undo?.label, shareLink: shareLink ?? undefined, compareFocus: compareFocus || undefined, compareExits, compareMatchAt, compareAfterLater, termSheet: termSheetDraft ?? undefined, capTableAudit: capTableAudit ?? undefined, investorReturns: investorReturnsView ?? undefined, founderSplit: founderSplitView ?? undefined };
}

/** Where read-only links open: the public web demo, which reads the numbers from the link in the reader's browser. */
const SHARE_BASE = 'https://founderkit-a48.pages.dev/';
/** The link the founder asked for, shown in the footer until closed; rebuilt from the numbers on each request. */
let shareLink: string | null = null;

function shareAction(act: string): void {
  if (!state) return;
  if (act === 'share') {
    try {
      shareLink = `${SHARE_BASE}#s=${encodeSnapshot(snapshotOf(state.workspace))}`;
      forceFocus = { selector: '#share-link', select: true };
      render();
      announce('Read-only link ready. It holds the runway, cap table and metrics, not the investor pipeline.');
    } catch (err) {
      setStatus(err instanceof Error ? err.message : String(err), 'error');
    }
    return;
  }
  if (act === 'share-close') {
    shareLink = null;
    forceFocus = { selector: "[data-act='share']" };
    render();
    return;
  }
  if (act === 'share-copy' && shareLink) {
    const link = shareLink;
    const manual = (): void => {
      const input = document.getElementById('share-link') as HTMLInputElement | null;
      input?.focus();
      input?.select();
      setStatus('Copy the selected link with Ctrl+C (Cmd+C on a Mac).', 'warn');
    };
    // Sandboxed chat views often may not write the clipboard: then select the link for a manual copy.
    if (navigator.clipboard?.writeText) navigator.clipboard.writeText(link).then(() => setStatus('Link copied.', 'ok'), manual);
    else manual();
  }
}

function render(): void {
  if (pointerDown && state) {
    renderPending = true;
    return;
  }
  renderPending = false;
  clearTimeout(renderTimer);
  if (!state) {
    root.innerHTML = `<p class='muted'>${esc(status || 'Loading FounderKit...')}</p>`;
    return;
  }
  const profile = profileRegistry.get(uiConfig.profile) ?? profileRegistry.get('classic') ?? profileRegistry.list()[0];
  const views = viewRegistry.list();
  if (!profile || views.length === 0) {
    root.innerHTML = `<p class='muted'>${esc(status || 'This build has no UI profiles registered.')}</p>`;
    return;
  }
  // An unknown ?ui= or stored id falls back; keep the config honest so the layout menu shows what is on screen.
  if (profile.id !== uiConfig.profile) uiConfig = { ...uiConfig, profile: profile.id };
  if (!viewRegistry.has(state.view)) state.view = views[0]!.id;
  document.body.dataset.ui = profile.id;
  document.body.dataset.density = uiConfig.density;
  document.title = `${viewRegistry.get(state.view)?.label ?? 'Dashboard'} · FounderKit`;
  // Keep the caret and focus across the wholesale re-render.
  const active = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  const focusHere = active && root.contains(active) ? selectorOf(active) : null;
  const selection =
    active instanceof HTMLInputElement || active instanceof HTMLTextAreaElement ? safeSelection(active) : null;
  const forced = forceFocus;
  const restoreTo = forced?.selector ?? focusHere ?? pendingFocus;
  forceFocus = null;
  pendingFocus = null;
  const scrolls = [...root.querySelectorAll<HTMLElement>('[role=region][aria-label]')].map((el) => [el.getAttribute('aria-label'), el.scrollLeft] as const);
  root.innerHTML = profile.shell({
    state,
    ctx: uiContext(),
    views,
    profiles: profileRegistry.list(),
    status,
  });
  paintStatus();
  for (const panel of root.querySelectorAll<HTMLDetailsElement>('details[data-keep]')) {
    const open = panels.get(panel.dataset.keep ?? '');
    if (open !== undefined && panel.open !== open) panel.open = open;
  }
  for (const [label, left] of scrolls) {
    if (!left || !label) continue;
    const el = [...root.querySelectorAll<HTMLElement>('[role=region][aria-label]')].find((x) => x.getAttribute('aria-label') === label);
    if (el) el.scrollLeft = left;
  }
  const area = root.querySelector<HTMLTextAreaElement>('#csv-text');
  if (area && csvDraft) area.value = csvDraft;
  const csvSelect = root.querySelector<HTMLSelectElement>('#csv-mode');
  if (csvSelect) csvSelect.value = csvMode;
  const ocfBox = root.querySelector<HTMLElement>('#ocf-preview');
  if (ocfBox && ocfPreview && state) {
    ocfBox.innerHTML = ocfPreviewHtml(ocfPreview.result, {
      source: ocfPreview.source,
      workspaceCurrency: state.workspace.company.currency,
      existingHolders: state.workspace.capTable.holders?.length ?? 0,
      canAsk: hostCanAsk(),
    });
  }
  const formed = root.querySelector<HTMLInputElement>('#ocf-formed');
  if (formed && ocfFormed) formed.value = ocfFormed;
  const country = root.querySelector<HTMLInputElement>('#ocf-country');
  if (country && ocfCountry) country.value = ocfCountry;
  const exportBox = root.querySelector<HTMLElement>('#ocf-export-notes');
  if (exportBox && ocfExported) exportBox.innerHTML = ocfExportHtml(ocfExported.result, ocfExported.how);
  const summaryBox = root.querySelector<HTMLElement>('#summary-export-notes');
  if (summaryBox && summaryExported) summaryBox.innerHTML = summaryExportHtml(summaryExported.result, summaryExported.how);
  const updateBox = root.querySelector<HTMLElement>('#update-export-notes');
  if (updateBox && updateExported) updateBox.innerHTML = updateExportNotes(updateExported.result, updateExported.how);
  const finBox = root.querySelector<HTMLElement>('#fin-preview');
  if (finBox && finPreview && state) {
    finBox.innerHTML = financialsPreviewHtml(finPreview.result, financialsPlan(finPreview.result, finBase()), {
      source: finPreview.source,
      currency: state.workspace.company.currency,
      replacesSample: state.workspace.isSample === true,
    });
  }
  const subBox = root.querySelector<HTMLElement>('#sub-preview');
  if (subBox && subPreview && state) {
    const model = subscriptionPreviewModel(subPreview.result, subscriptionPlan(subPreview.result, finBase()), {
      source: subPreview.source,
      currency: state.workspace.company.currency,
      replacesSample: state.workspace.isSample === true,
    });
    subBox.replaceChildren(renderSubscriptionPreview(document, model));
  }
  const subSourceSelect = root.querySelector<HTMLSelectElement>('#sub-source');
  if (subSourceSelect) subSourceSelect.value = subSource;
  const subHelp = root.querySelector<HTMLElement>('#sub-help');
  if (subHelp) subHelp.textContent = SUBSCRIPTION_HELP[subSource];
  // The options that mean something for the chosen source only: Amount per unit is a Stripe question; Paddle's and
  // Polar's amounts are already net of discounts and RevenueCat's feed has no discount column, so they have no coupon
  // choice. Recurly has no coupon column at all, so it keeps the coupon choice (list prices must be chosen before it imports).
  const subAmountSelect = root.querySelector<HTMLSelectElement>('#sub-amount');
  if (subAmountSelect) {
    subAmountSelect.value = subAmount;
    (subAmountSelect.closest('label') as HTMLElement | null)?.toggleAttribute('hidden', subSource !== 'stripe');
  }
  const subCouponSelect = root.querySelector<HTMLSelectElement>('#sub-coupons');
  if (subCouponSelect) {
    subCouponSelect.value = subCoupons;
    (subCouponSelect.closest('label') as HTMLElement | null)?.toggleAttribute('hidden', NO_COUPON_CHOICE.includes(subSource));
  }
  const finSelect = root.querySelector<HTMLSelectElement>('#fin-decimal');
  if (finSelect) finSelect.value = finDecimal;
  for (const [id, value] of [
    ['nv-name', investorDraft.name],
    ['nv-firm', investorDraft.firm],
    ['nv-check', investorDraft.check],
  ] as const) {
    const input = root.querySelector<HTMLInputElement>(`#${id}`);
    if (input && value) input.value = value;
  }
  // Before focus is restored, so the field is announced with its message.
  paintFieldMessages(root, fieldMessages);
  if (reveal) {
    const panel = root.querySelector<HTMLDetailsElement>(`details[data-keep='${reveal}']`);
    const selector = OPENABLE[reveal]!;
    const control = panel?.querySelector<HTMLElement>(selector);
    reveal = null;
    if (panel && control) {
      panel.open = true;
      // Into sight (scrolling the host page too), even when the host gave the frame no focus. The focus goes to
      // the control only when the frame has it, as below: never pull it from the chat box.
      const intoSight = (): void => panel.scrollIntoView({ block: 'start' });
      intoSight();
      // The host then resizes the frame to this render's height (size-changed); a frame that was shorter loses
      // its own scroll with that, and the panel slides back down. So again after each resize, for a moment.
      window.addEventListener('resize', intoSight);
      setTimeout(() => window.removeEventListener('resize', intoSight), 1500);
      const take = (): void => {
        window.removeEventListener('focus', take);
        // A render since then replaced the control: focus the one on screen now.
        root.querySelector<HTMLElement>(selector)?.focus({ preventScroll: true });
      };
      if (document.hasFocus()) take();
      else {
        // The host's focus can reach this frame (another process) just after the result does.
        window.addEventListener('focus', take);
        setTimeout(() => window.removeEventListener('focus', take), 1500);
      }
      return;
    }
  }
  // Never pull focus into the frame when the founder is typing somewhere else (the chat box).
  if (restoreTo && document.hasFocus()) {
    const el = root.querySelector<HTMLElement>(restoreTo);
    if (el && el !== document.activeElement) {
      el.focus({ preventScroll: !forced });
      try {
        if (forced?.select) (el as HTMLInputElement).select();
        else if (selection) (el as HTMLInputElement | HTMLTextAreaElement).setSelectionRange(selection[0], selection[1]);
      } catch {
        // Number inputs do not support a selection range.
      }
    }
  }
}

// ---------------------------------------------------------------------------
// Actions
// ---------------------------------------------------------------------------

function dropUrlParam(name: string): void {
  // An explicit choice must stick: a ?ui= or ?density= left in the URL would override it on reload.
  try {
    const url = new URL(location.href);
    if (!url.searchParams.has(name)) return;
    url.searchParams.delete(name);
    history.replaceState(history.state, '', url);
  } catch {
    // Opaque-origin sandboxes can refuse replaceState; the stored preference still applies.
  }
}

function setProfile(id: string): void {
  uiConfig = { ...uiConfig, profile: id };
  persistUiConfig(uiConfig);
  dropUrlParam('ui');
}

/** Switch view (and optionally layout, for `data-ui` links), announce it and start at the top. */
function navigate(view: View, ui?: string): void {
  if (!state || !viewRegistry.has(view)) return;
  if (ui && ui !== uiConfig.profile && profileRegistry.has(ui)) setProfile(ui);
  state.view = view;
  pendingReset = false;
  pendingReplace = null;
  resetUpdateConfirm();
  status = '';
  dropFieldMessages();
  render();
  window.scrollTo?.({ top: 0 });
  announce(`${viewRegistry.get(view)?.label ?? view} view`);
  scheduleContext();
}

function rowsOf(list: RowList): Row[] {
  if (!state) return [];
  const ws = state.workspace;
  const src = list === 'holders' || list === 'safes' ? ws.capTable[list] : ws.runway[list];
  return [...((src ?? []) as unknown as Row[])];
}

/**
 * Replaces a row list locally and saves it. `field`: the edited input, for an inline server error.
 * Sends only the rows that changed, each with the row it was based on, so an edit made
 * while another window changed a different row of the list is merged, not refused.
 * Rows without ids (an older server) fall back to saving the whole list.
 */
function commitRows(list: RowList, rows: Row[], note?: string, field?: string | null): void {
  if (!state) return;
  const section = list === 'holders' || list === 'safes' ? 'capTable' : 'runway';
  const changes = rowChanges(list, rowsOf(list), rows);
  (state.workspace[section] as unknown as Record<string, unknown>)[list] = rows;
  requestRender();
  if (!changes || changes.length === 0) {
    save(section, { [list]: rows }, note, field);
    return;
  }
  if (state.draft) {
    setStatus('What-if scenario: edits are not saved', 'warn');
    return;
  }
  void call('fk_save_section', { section, rows: changes, view: state.view }, { ...(note ? { ok: note } : {}), field });
}

/** The input that names a row: where focus goes after adding or deleting. */
const labelKeyOf = (list: RowList): string =>
  list === 'holders' ? 'name' : list === 'safes' ? 'investor' : LIST_KEYS[list].labelKey;

function describeRow(list: RowList, row: Row): string {
  const name = String(row[labelKeyOf(list)] ?? '').trim();
  const noun = { holders: 'shareholder', safes: 'SAFE', hires: 'hire', raises: 'raise', oneOffs: 'one-off cost' }[list];
  return name ? `${noun} ${name}` : noun;
}

function addOrDeleteRow(el: HTMLElement): void {
  if (!state) return;
  if (state.draft) {
    setStatus('What-if scenario: changes are not saved.', 'warn');
    return;
  }
  const list = el.dataset.l;
  if (list !== 'holders' && list !== 'safes' && !isEventList(list)) return;
  const rows = rowsOf(list);
  const key = labelKeyOf(list);
  // The empty cap table's editor starts open by attribute, not by a click, so it has no entry in `panels`: keep
  // it open across the first holder (or SAFE) added from it, or the new row and its focus would be hidden.
  if (list === 'holders' || list === 'safes') panels.set('cap-editors', true);
  // Row indexes shift: messages about this list's rows would land on the wrong row.
  dropFieldMessages(`[data-l='${list}']`);
  if (el.dataset.act === 'del-row') {
    const index = Number(el.dataset.i);
    const [removed] = rows.splice(index, 1);
    if (!removed) return;
    const label = `Removed ${describeRow(list, removed)}`;
    undo = {
      label,
      restore: () => {
        const now = rowsOf(list);
        now.splice(Math.min(index, now.length), 0, removed);
        forceFocus = { selector: `[data-l='${list}'][data-i='${Math.min(index, now.length - 1)}'][data-k='${key}']` };
        commitRows(list, now, `Restored ${describeRow(list, removed)}`);
      },
    };
    // Focus the row that moved into this slot, or the Add button when the list is now shorter.
    forceFocus = {
      selector: index < rows.length ? `[data-l='${list}'][data-i='${index}'][data-k='${key}']` : `[data-act='add-row'][data-l='${list}']`,
    };
    commitRows(list, rows, label);
    return;
  }
  undo = null;
  const id = newRowId(list);
  if (list === 'holders') rows.push({ id, name: 'New shareholder', kind: 'other', shares: 0 });
  else if (list === 'safes') rows.push({ id, investor: 'New SAFE', amount: 0, kind: 'post-money', cap: 0, discountPct: 0 });
  else if (list === 'hires') rows.push({ id, month: 1, title: '', monthlyCost: 0 });
  else rows.push({ id, month: 1, label: '', amount: 0 });
  // Land in the new row's name, selected, so typing replaces the placeholder.
  forceFocus = { selector: `[data-l='${list}'][data-i='${rows.length - 1}'][data-k='${key}']`, select: true };
  commitRows(list, rows);
}

function addInvestor(): void {
  if (!state) return;
  const value = (id: string): string => (document.getElementById(id) as HTMLInputElement | null)?.value ?? '';
  const name = value('nv-name').trim();
  const firm = value('nv-firm').trim();
  const check = Number(value('nv-check'));
  if (!name) {
    setFieldMessage('#nv-name', { text: "Enter the investor's name.", kind: 'error' });
    document.getElementById('nv-name')?.focus();
    setStatus("Enter the investor's name first.", 'error');
    return;
  }
  if (state.draft) {
    setStatus('What-if scenario: changes are not saved.', 'warn');
    return;
  }
  // Adding a name that already exists would move that investor back to Target.
  if (state.workspace.pipeline.investors.some((i) => i.name.trim().toLowerCase() === name.toLowerCase())) {
    setFieldMessage('#nv-name', { text: 'Already in the pipeline. Change their stage on their card instead.', kind: 'error' });
    document.getElementById('nv-name')?.focus();
    setStatus(`${name} is already in the pipeline. Change their stage on their card instead.`, 'warn');
    return;
  }
  // `base: null`: a new investor. If one with this name was added elsewhere meanwhile, the server refuses.
  const args: Record<string, unknown> = { name, stage: 'target', base: null };
  if (firm) args.firm = firm;
  if (check > 0) args.checkSize = check;
  const clearDraft = (): void => {
    investorDraft = { name: '', firm: '', check: '' };
    forceFocus = { selector: '#nv-name' };
    fieldMessages.delete('#nv-name');
  };
  if (demo) {
    state.workspace.pipeline.investors.push({ id: `demo-${Date.now()}`, name, firm: firm || undefined, stage: 'target', checkSize: check > 0 ? check : undefined });
    clearDraft();
    render();
  }
  void call('fk_save_investor', args, { ok: `Added ${name} to Target.`, onSuccess: clearDraft, field: '#nv-name' });
}

function importCsv(): void {
  if (!state) return;
  const csv = (document.getElementById('csv-text') as HTMLTextAreaElement | null)?.value ?? '';
  const mode = ((document.getElementById('csv-mode') as HTMLSelectElement | null)?.value as 'replace' | 'append' | undefined) ?? csvMode;
  csvMode = mode;
  csvDraft = csv;
  if (!csv.trim()) {
    setFieldMessage('#csv-text', { text: 'Paste a CSV here or choose a file first.', kind: 'error' });
    setStatus('Paste a CSV or choose a file first.', 'error');
    return;
  }
  setFieldMessage('#csv-text', null);
  if (state.draft) {
    setStatus('What-if scenario: changes are not saved.', 'warn');
    return;
  }
  // A cap table CSV exported from "Download cap table CSV" (or export_cap_table_csv) carries shareholders and
  // option grants: it replaces both exactly, never appends, and any bad row is refused as a whole.
  const roundTrip = isCapTableCsv(csv);
  if (roundTrip && mode === 'append') {
    setStatus('A cap table CSV replaces the shareholders and option grants; it cannot be appended. Choose Replace all.', 'error');
    setFieldMessage('#csv-mode', { text: 'Choose Replace all for a cap table CSV.', kind: 'error' });
    return;
  }
  if (mode === 'replace') {
    const existing = state.workspace.capTable.holders ?? [];
    const existingGrants = state.workspace.capTable.optionGrants ?? [];
    const count = roundTrip ? existing.length + existingGrants.length : existing.length;
    if (count > 0 && pendingReplace !== csv) {
      pendingReplace = csv;
      const what = roundTrip ? `${existing.length} shareholder${existing.length === 1 ? '' : 's'} and ${existingGrants.length} option grant${existingGrants.length === 1 ? '' : 's'}` : `all ${existing.length} shareholders`;
      setStatus(`This replaces ${what}. Click Import CSV again to confirm.`, 'warn');
      return;
    }
  }
  pendingReplace = null;
  undo = null;
  if (demo) {
    if (roundTrip) {
      const parsed = parseCapTableCsv(csv);
      if (!parsed.ok) {
        const why = parsed.errors[0] ?? 'Could not read that CSV.';
        setFieldMessage('#csv-text', { text: why, kind: 'error' });
        setStatus(why, 'error');
        return;
      }
      state.workspace.capTable = { ...state.workspace.capTable, holders: parsed.holders };
      if (parsed.optionGrants.length > 0) state.workspace.capTable.optionGrants = parsed.optionGrants;
      else delete state.workspace.capTable.optionGrants;
      csvDraft = '';
      render();
      const nh = parsed.holders.length;
      const ng = parsed.optionGrants.length;
      setStatus(`Imported ${nh} shareholder${nh === 1 ? '' : 's'} and ${ng} option grant${ng === 1 ? '' : 's'} (demo, not saved).`, 'ok');
      return;
    }
    const result = parseHoldersCsv(csv);
    if (result.holders.length === 0) {
      const why = result.errors[0] ?? 'Could not read that CSV.';
      setFieldMessage('#csv-text', { text: why, kind: 'error' });
      setStatus(why, 'error');
      return;
    }
    const current = state.workspace.capTable.holders ?? [];
    state.workspace.capTable.holders = mode === 'append' ? [...current, ...result.holders] : result.holders;
    csvDraft = '';
    render();
    setStatus(`Imported ${result.holders.length} shareholders (demo, not saved)${result.errors.length ? `; ${result.errors.length} row(s) skipped` : ''}.`, 'ok');
    return;
  }
  if (roundTrip) {
    void call('fk_import_holders', { capTableCsv: csv }, { field: '#csv-text' });
    return;
  }
  void call('fk_import_holders', { csv, mode }, { field: '#csv-text' });
}

/** Reads an OCF package (one .ocf.zip, or its JSON files), previews the import and waits for a click. */
async function readOcf(chosen: File[]): Promise<void> {
  const total = chosen.reduce((n, f) => n + f.size, 0);
  if (total > 20 * 1024 * 1024) {
    setFieldMessage('#ocf-file', { text: 'Those files are larger than 20 MB together.', kind: 'error' });
    setStatus('That OCF package is larger than 20 MB.', 'error');
    return;
  }
  setFieldMessage('#ocf-file', null);
  setStatus('Reading the OCF package...', 'busy');
  try {
    const files: Array<{ name: string; text: string }> = [];
    for (const file of chosen) {
      const bytes = new Uint8Array(await file.arrayBuffer());
      if (looksLikeZip(bytes)) files.push(...(await unzipJsonFiles(bytes)));
      else files.push({ name: file.name, text: new TextDecoder().decode(bytes) });
    }
    const result = importOcf(files);
    const source = chosen.length === 1 ? chosen[0]!.name : `${chosen.length} files`;
    ocfPreview = { files, result, source };
    render();
    const blocker = state ? ocfBlocker(result, state.workspace.company.currency, hostCanAsk()) : null;
    if (blocker) setStatus(blocker, 'error');
    else setStatus(`Read ${source}: ${result.totals.holderRows} shareholder rows, ${fmtNum(result.totals.options)} options, ${result.totals.safes} SAFEs, ${result.totals.notes} notes${result.excluded.length ? `, ${result.excluded.length} item(s) not imported` : ''}. Check the summary, then Replace cap table.`, 'warn');
  } catch (err) {
    ocfPreview = null;
    const text = `Could not read that package: ${err instanceof Error ? err.message : String(err)}`;
    setFieldMessage('#ocf-file', { text, kind: 'error' });
    setStatus(text, 'error');
  }
}

/** What an import changes: the saved numbers, or, on the untouched sample, a blank workspace (the import replaces the sample, as any number given to a tool does). */
function finBase(): { runway: import('@founderkit/core').RunwayInput; metrics: import('@founderkit/core').MetricsInput } {
  const ws = state!.workspace;
  return ws.isSample ? { runway: { cash: 0 }, metrics: { mrr: 0 } } : ws;
}

/** Reads accounting exports (CSV), previews what they change in the runway and metrics, and waits for a click. */
async function readFinancialsFiles(chosen: File[]): Promise<void> {
  if (chosen.reduce((n, f) => n + f.size, 0) > 4 * 1024 * 1024 || chosen.length > 4) {
    setFieldMessage('#fin-file', { text: 'Choose up to 4 CSV files, under 4 MB together.', kind: 'error' });
    setStatus('Too many or too large files for an accounting import.', 'error');
    return;
  }
  setFieldMessage('#fin-file', null);
  const files: Array<{ name: string; text: string }> = [];
  for (const file of chosen) files.push({ name: file.name, text: await file.text() });
  previewFinancials(files, chosen.length === 1 ? chosen[0]!.name : `${chosen.length} files`);
}

function previewFinancials(files: Array<{ name: string; text: string }>, source: string): void {
  if (!state) return;
  const decimal = finDecimal || undefined;
  const result = readFinancials(files, { currentMonth: state.month, ...(decimal ? { decimal } : {}) });
  finPreview = { files, result, source, ...(decimal ? { decimal } : {}) };
  render();
  if (!result.ok) {
    setStatus(`Nothing can be imported from ${source}: ${result.errors[0]}`, 'error');
    return;
  }
  const n = financialsPlan(result, finBase()).changes.length;
  setStatus(n ? `Read ${source}: ${n} number${n === 1 ? '' : 's'} would change. Check them, then Save these numbers.` : `Read ${source}: these numbers are already saved.`, 'warn');
}

/** Saves the previewed financials import through import_financials (the same reading, on the server). */
function applyFinancials(): void {
  if (!state || !finPreview || !finPreview.result.ok) return;
  if (state.draft) {
    setStatus('What-if scenario: changes are not saved. Keep or discard the scenario first.', 'warn');
    return;
  }
  const { result, files, decimal } = finPreview;
  const plan = financialsPlan(result, finBase());
  undo = null;
  const summary = `Imported ${plan.changes.length} number${plan.changes.length === 1 ? '' : 's'} for ${result.month} from ${finPreview.source}`;
  if (demo) {
    state.workspace.runway = { ...state.workspace.runway, ...plan.runway };
    if (plan.metrics.mrr !== undefined) state.workspace.metrics.mrr = plan.metrics.mrr;
    finPreview = null;
    render();
    setStatus(`${summary} (demo, not saved).`, 'ok');
    return;
  }
  void call('import_financials', { files, month: result.month, ...(decimal ? { decimal } : {}), save: true }, { ok: summary, field: '#fin-file', onSuccess: () => (finPreview = null) });
}

/** Reads a subscriptions export (CSV) from the chosen billing system, previews what it changes in the scorecard, and waits for a click. */
async function readSubscriptionFile(file: File): Promise<void> {
  const name = SUBSCRIPTION_SOURCES_MENU.find((s) => s.value === subSource)!.label;
  if (file.size > 4 * 1024 * 1024) {
    setFieldMessage('#sub-file', { text: 'Choose a CSV file under 4 MB.', kind: 'error' });
    setStatus(`The ${name} export is too large to import here.`, 'error');
    return;
  }
  setFieldMessage('#sub-file', null);
  previewSubscriptions(await file.text(), file.name);
}

/** Sources with no coupon choice: Paddle's and Polar's amounts are already after discounts; RevenueCat's feed has no discount column. */
const NO_COUPON_CHOICE: readonly SubscriptionSource[] = ['paddle', 'polar', 'revenuecat'];

/** The options the chosen source takes (amountIs is Stripe's; Paddle's and Polar's amounts are already net of discounts; Recurly needs coupons set to count at list prices). */
function subOptions(kind: SubscriptionSource = subSource): { amountIs?: 'per-unit' | 'total'; coupons?: 'list-price' } {
  return {
    ...(kind === 'stripe' && subAmount ? { amountIs: subAmount } : {}),
    ...(!NO_COUPON_CHOICE.includes(kind) && subCoupons ? { coupons: subCoupons } : {}),
  };
}

function previewSubscriptions(text: string, source: string, kind: SubscriptionSource = subSource): void {
  if (!state) return;
  const result = readSubscriptionExport(kind, text, source, { currentMonth: state.month, currency: state.workspace.company.currency, ...subOptions(kind) });
  subPreview = { text, source, kind, result };
  render();
  if (!result.ok) {
    setStatus(`Nothing can be imported from ${source}: ${result.errors[0]}`, 'error');
    return;
  }
  const n = subscriptionPlan(result, finBase()).changes.length;
  setStatus(n ? `Read ${source}: ${n} metric${n === 1 ? '' : 's'} would change. Check them, then Save these numbers.` : `Read ${source}: these numbers are already saved.`, 'warn');
}

/** Saves the previewed subscriptions import through import_subscriptions (the same reading, on the server). */
function applySubscriptions(): void {
  if (!state || !subPreview || !subPreview.result.ok) return;
  if (state.draft) {
    setStatus('What-if scenario: changes are not saved. Keep or discard the scenario first.', 'warn');
    return;
  }
  const { result, text, source, kind } = subPreview;
  const plan = subscriptionPlan(result, finBase());
  undo = null;
  const summary = `Imported ${plan.changes.length} metric${plan.changes.length === 1 ? '' : 's'} for ${result.month} from ${source}`;
  if (demo) {
    state.workspace.metrics = { ...state.workspace.metrics, ...plan.metrics };
    subPreview = null;
    render();
    setStatus(`${summary} (demo, not saved).`, 'ok');
    return;
  }
  void call('import_subscriptions', { source: kind, csv: text, month: result.month, ...subOptions(kind), save: true }, { ok: summary, field: '#sub-file', onSuccess: () => (subPreview = null) });
}

/**
 * "Download OCF package": builds the package from the workspace the view shows (the same `exportOcf` as the
 * server's export_ocf tool), then asks the host to save it (MCP Apps `ui/download-file`) when the host offers that,
 * and otherwise saves it from the page (the web demo, a browser tab). Nothing is sent anywhere else.
 */
async function downloadOcf(): Promise<void> {
  if (!state) return;
  if (ocfCountry.trim() && !/^[A-Za-z]{2}$/.test(ocfCountry.trim())) {
    setFieldMessage('#ocf-country', { text: 'Use the two-letter country code (US, GB, DE...), or leave it empty.', kind: 'error' });
    setStatus('The country is not a two-letter code; nothing was downloaded.', 'error');
    return;
  }
  const formationDate = /^\d{4}-\d{2}-\d{2}$/.test(ocfFormed) ? ocfFormed : undefined;
  let result: OcfExport;
  let bytes: Uint8Array;
  try {
    result = exportOcf(state.workspace, { formationDate, country: ocfCountry.trim() || undefined, asOf: state.today });
    bytes = exportOcfZip(result);
  } catch (err) {
    setStatus(`The OCF package could not be built: ${err instanceof Error ? err.message : String(err)}`, 'error');
    return;
  }
  let how = 'saved from this page';
  const caps = demo ? undefined : app.getHostCapabilities();
  if (caps?.downloadFile !== undefined) {
    try {
      const res = await app.downloadFile({ contents: [{ type: 'resource', resource: { uri: `file:///${result.fileName}`, mimeType: 'application/zip', blob: bytesToBase64(bytes) } }] });
      if (res.isError) {
        setStatus('The download was cancelled or refused by the host. Nothing was saved.', 'warn');
        return;
      }
      how = 'handed to the host to save';
    } catch {
      saveFromPage(bytes, result.fileName);
    }
  } else {
    saveFromPage(bytes, result.fileName);
  }
  ocfExported = { result, how };
  render();
  setStatus(`Downloaded ${result.fileName}: ${result.notCarried.length} thing${result.notCarried.length === 1 ? '' : 's'} OCF does not carry and ${result.assumed.length} filled in, listed under the button.`, 'ok');
}

/**
 * "Download cap table CSV": the holders CSV built in the view by the same `exportCapTableCsv` as the server's
 * export_cap_table_csv tool, saved through the host when it offers file downloads and from the page otherwise.
 */
async function downloadCapTableCsv(): Promise<void> {
  if (!state) return;
  const result = exportCapTableCsv(state.workspace, { asOf: state.today });
  const bytes = new TextEncoder().encode(result.text);
  const caps = demo ? undefined : app.getHostCapabilities();
  if (caps?.downloadFile !== undefined) {
    try {
      const res = await app.downloadFile({ contents: [{ type: 'resource', resource: { uri: `file:///${result.fileName}`, mimeType: 'text/csv', blob: bytesToBase64(bytes) } }] });
      if (res.isError) {
        setStatus('The download was cancelled or refused by the host. Nothing was saved.', 'warn');
        return;
      }
    } catch {
      saveFromPage(bytes, result.fileName, 'text/csv');
    }
  } else {
    saveFromPage(bytes, result.fileName, 'text/csv');
  }
  const nh = result.counts.holders;
  const ng = result.counts.optionGrants;
  setStatus(`Downloaded ${result.fileName}: ${nh} shareholder${nh === 1 ? '' : 's'} and ${ng} option grant${ng === 1 ? '' : 's'}. "Import from CSV" imports it back here.`, 'ok');
}

/**
 * "Download company summary (HTML)": builds the printable one-page summary from the workspace the view shows
 * (the same `exportSummaryHtml` as the server's export_summary tool), then hands it to the host to save when
 * the host offers that, and otherwise saves it from the page. Nothing is sent anywhere else.
 */
async function downloadSummary(): Promise<void> {
  if (!state) return;
  let result: SummaryHtmlExport;
  try {
    result = exportSummaryHtml(state.workspace, { asOf: state.today, startMonth: state.month });
  } catch (err) {
    setStatus(`The company summary could not be built: ${err instanceof Error ? err.message : String(err)}`, 'error');
    return;
  }
  const bytes = new TextEncoder().encode(result.html);
  let how = 'saved from this page';
  const caps = demo ? undefined : app.getHostCapabilities();
  if (caps?.downloadFile !== undefined) {
    try {
      const res = await app.downloadFile({ contents: [{ type: 'resource', resource: { uri: `file:///${result.fileName}`, mimeType: 'text/html', blob: bytesToBase64(bytes) } }] });
      if (res.isError) {
        setStatus('The download was cancelled or refused by the host. Nothing was saved.', 'warn');
        return;
      }
      how = 'handed to the host to save';
    } catch {
      saveFromPage(bytes, result.fileName, 'text/html');
    }
  } else {
    saveFromPage(bytes, result.fileName, 'text/html');
  }
  summaryExported = { result, how };
  render();
  setStatus(`Downloaded ${result.fileName}: a one-page company summary (${result.counts.ownershipRows} ownership rows, ${result.counts.metrics} key metrics).`, 'ok');
}

/**
 * "Download investor update (HTML / Markdown)": builds the update from the workspace the view shows (the same
 * `exportInvestorUpdate` as the server's export_investor_update tool, from the same `buildInvestorUpdate` as the
 * update on screen), then hands it to the host to save when the host offers that, and otherwise saves it from the
 * page. Nothing is sent anywhere else.
 */
async function downloadUpdate(format: 'html' | 'markdown'): Promise<void> {
  if (!state) return;
  let result: InvestorUpdateExport;
  try {
    result = exportInvestorUpdate(state.workspace, { format, asOf: state.today, month: state.month });
  } catch (err) {
    setStatus(`The investor update could not be exported: ${err instanceof Error ? err.message : String(err)}`, 'error');
    return;
  }
  const bytes = new TextEncoder().encode(result.content);
  let how = 'saved from this page';
  const caps = demo ? undefined : app.getHostCapabilities();
  if (caps?.downloadFile !== undefined) {
    try {
      const res = await app.downloadFile({ contents: [{ type: 'resource', resource: { uri: `file:///${result.fileName}`, mimeType: result.mimeType, blob: bytesToBase64(bytes) } }] });
      if (res.isError) {
        setStatus('The download was cancelled or refused by the host. Nothing was saved.', 'warn');
        return;
      }
      how = 'handed to the host to save';
    } catch {
      saveFromPage(bytes, result.fileName, result.mimeType);
    }
  } else {
    saveFromPage(bytes, result.fileName, result.mimeType);
  }
  updateExported = { result, how };
  render();
  setStatus(`Downloaded ${result.fileName}: the ${result.period} investor update (${result.counts.numbers} key numbers).`, 'ok');
}

/**
 * "Download .md" on the draft term sheet panel: the exact Markdown the assistant drafted (structuredContent.markdown),
 * handed to the host to save when the host offers file downloads and saved from the page otherwise.
 */
async function downloadTermSheet(): Promise<void> {
  if (!state || !termSheetDraft) return;
  const fileName = termSheetFileName(termSheetDraft.company);
  const bytes = new TextEncoder().encode(termSheetDraft.markdown);
  const caps = demo ? undefined : app.getHostCapabilities();
  if (caps?.downloadFile !== undefined) {
    try {
      const res = await app.downloadFile({ contents: [{ type: 'resource', resource: { uri: `file:///${fileName}`, mimeType: 'text/markdown', blob: bytesToBase64(bytes) } }] });
      if (res.isError) {
        setStatus('The download was cancelled or refused by the host. Nothing was saved.', 'warn');
        return;
      }
    } catch {
      saveFromPage(bytes, fileName, 'text/markdown');
    }
  } else {
    saveFromPage(bytes, fileName, 'text/markdown');
  }
  setStatus(`Downloaded ${fileName}: the draft term sheet in Markdown.`, 'ok');
}

/**
 * "Download .md" on the founder split panel: the exact Markdown the assistant's split carries
 * (structuredContent.markdown), handed to the host to save when the host offers file downloads and saved from
 * the page otherwise.
 */
async function downloadFounderSplit(): Promise<void> {
  if (!state || !founderSplitView) return;
  const fileName = founderSplitFileName(state.workspace.company.name);
  const bytes = new TextEncoder().encode(founderSplitView.markdown);
  const caps = demo ? undefined : app.getHostCapabilities();
  if (caps?.downloadFile !== undefined) {
    try {
      const res = await app.downloadFile({ contents: [{ type: 'resource', resource: { uri: `file:///${fileName}`, mimeType: 'text/markdown', blob: bytesToBase64(bytes) } }] });
      if (res.isError) {
        setStatus('The download was cancelled or refused by the host. Nothing was saved.', 'warn');
        return;
      }
    } catch {
      saveFromPage(bytes, fileName, 'text/markdown');
    }
  } else {
    saveFromPage(bytes, fileName, 'text/markdown');
  }
  setStatus(`Downloaded ${fileName}: the founder split in Markdown.`, 'ok');
}

function saveFromPage(bytes: Uint8Array, name: string, type = 'application/zip'): void {
  const url = URL.createObjectURL(new Blob([bytes as BlobPart], { type }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.rel = 'noopener';
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

/** Saves the previewed OCF import (the second step: the preview was the first). */
function applyOcf(): void {
  if (!state || !ocfPreview) return;
  if (state.draft) {
    setStatus('What-if scenario: changes are not saved. Keep or discard the scenario first.', 'warn');
    return;
  }
  const { result, files } = ocfPreview;
  const blocker = ocfBlocker(result, state.workspace.company.currency, hostCanAsk());
  if (blocker || !result.capTable) {
    setStatus(blocker ?? 'This package cannot be imported.', 'error');
    return;
  }
  undo = null;
  const summary = `Imported the cap table from OCF: ${result.totals.holderRows} shareholder rows, ${fmtNum(result.totals.options)} options, ${result.totals.safes} SAFEs, ${result.totals.notes} notes${result.excluded.length ? `; ${result.excluded.length} item(s) were not imported` : ''}`;
  if (demo) {
    state.workspace.capTable = { ...state.workspace.capTable, ...structuredClone(result.capTable) };
    ocfPreview = null;
    render();
    setStatus(`${summary} (demo, not saved).`, 'ok');
    return;
  }
  void call('fk_import_holders', { ocf: { files } }, { ok: summary, field: '#ocf-file', onSuccess: () => (ocfPreview = null) });
}

// ---------------------------------------------------------------------------
// Registered actions (ui/actions.ts): what a view may do without editing this file
// ---------------------------------------------------------------------------

function actionApi(el: HTMLElement, trigger: ActionApi['trigger']): ActionApi {
  const s = state!;
  // A server refusal is shown under the control that caused it, when that is a form field.
  const field = el instanceof HTMLInputElement || el instanceof HTMLSelectElement || el instanceof HTMLTextAreaElement ? selectorOf(el) : null;
  return {
    state: s,
    ctx: uiContext(),
    el,
    trigger,
    save: (section, data, note) => save(section, data, note, field),
    callTool: (name, args, opts) => call(name, args, { ...opts, field }),
    async reload(note) {
      if (demo) {
        accept({ view: s.view, workspace: demoWorkspace() }, true);
        setStatus(`${note ?? 'Reloaded the sample company.'} (demo)`, 'ok');
        return true;
      }
      const known = ['overview', 'runway', 'captable', 'metrics', 'pipeline', 'update'].includes(s.view);
      return call('fk_get_state', known ? { view: s.view } : {}, { ok: note ?? 'Reloaded.' });
    },
    render: requestRender,
    navigate: (view, layout) => navigate(view, layout),
    setStatus,
    focusAfterRender: (selector, select) => {
      forceFocus = { selector, select };
    },
    fieldError: (target, message) =>
      setFieldMessage(typeof target === 'string' ? target : selectorOf(target), message ? { text: message, kind: 'error' } : null),
    ask: (text) => {
      if (!demo) app.sendMessage({ role: 'user', content: [{ type: 'text', text }] }).catch(() => undefined);
    },
  };
}

/** Runs a registered (non-shell) action for `el`; false when `act` is not one. */
function dispatchRegistered(act: string | undefined, el: HTMLElement, trigger: ActionApi['trigger']): boolean {
  if (!act || !state || RESERVED_ACTIONS.has(act)) return false;
  return runAction(act, actionApi(el, trigger));
}

// ---------------------------------------------------------------------------
// Events
// ---------------------------------------------------------------------------

root.addEventListener('click', (ev) => {
  const el = (ev.target as HTMLElement).closest<HTMLElement>('[data-view],[data-act]');
  // closest() walks past #app; only hooks inside the view count.
  if (!el || !state || !root.contains(el)) return;
  // Form controls (the layout menu, registered inputs) act on change, not on the click that focuses them.
  if (el instanceof HTMLSelectElement || el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) return;
  const act = el.dataset.act;
  // A confirmation ("Start empty", "Import CSV" replacing, "Record as sent") belongs to the click that armed it:
  // any other click disarms it, so it cannot survive a view switch or another action unseen.
  if (act !== 'fresh') pendingReset = false;
  if (act !== 'import-csv') pendingReplace = null;
  if (act !== 'upd:record') resetUpdateConfirm();
  if (el.dataset.view !== undefined) {
    if (el.tagName === 'A') ev.preventDefault();
    navigate(el.dataset.view, el.dataset.ui);
    return;
  }
  if (act === 'ui-density') {
    uiConfig = { ...uiConfig, density: uiConfig.density === 'compact' ? 'comfortable' : 'compact' };
    persistUiConfig(uiConfig);
    dropUrlParam('density');
    render();
    announce(uiConfig.density === 'compact' ? 'Compact spacing' : 'Comfortable spacing');
    return;
  }
  if (act === 'ask') {
    const text = `Look at my ${state.view === 'captable' ? 'cap table' : state.view} in FounderKit and tell me the three most important things to do next.`;
    app.sendMessage({ role: 'user', content: [{ type: 'text', text }] }).catch(() => undefined);
    return;
  }
  if (act === 'sample') {
    if (demo) {
      // No server in demo mode: load the bundled sample locally instead of a dead-end message.
      accept({ view: 'overview', workspace: demoWorkspace() });
      setStatus('Loaded the sample company (demo, not saved).', 'ok');
      return;
    }
    void call('reset_workspace', { mode: 'sample' });
    return;
  }
  if (act === 'fresh') {
    if (!pendingReset) {
      pendingReset = true;
      setStatus('Start empty clears every number in this workspace, including edits made here. Click Start empty again to confirm.', 'warn');
      return;
    }
    pendingReset = false;
    undo = null;
    void call('reset_workspace', { mode: 'empty' }, { ok: 'Started an empty workspace.' });
    return;
  }
  if (act === 'import-csv') return importCsv();
  if (act === 'import-ocf') return applyOcf();
  if (act === 'export-ocf') return void downloadOcf();
  if (act === 'export-csv') return void downloadCapTableCsv();
  if (act === 'export-summary') return void downloadSummary();
  if (act === 'export-update-html') return void downloadUpdate('html');
  if (act === 'export-update-md') return void downloadUpdate('markdown');
  if (act === 'export-term-sheet') return void downloadTermSheet();
  if (act === FOUNDER_SPLIT_DOWNLOAD_ACTION) return void downloadFounderSplit();
  if (act === CAP_TABLE_AUDIT_DISMISS_ACTION) {
    if (!capTableAudit) return;
    capTableAudit = null;
    // The Close button goes away with the panel: put focus back on the tab the panel was shown in (classic and
    // briefing have the tab row; in the one-pager the panel is not drawn).
    forceFocus = { selector: `[data-nav] [data-view='${quote(state.view)}']` };
    render();
    setStatus('Closed the cap table audit.');
    return;
  }
  if (act === 'import-financials') return applyFinancials();
  if (act === 'import-subscriptions') return applySubscriptions();
  if (act === 'subscriptions-cancel') {
    subPreview = null;
    forceFocus = { selector: '#sub-file' };
    render();
    setStatus('Subscriptions import cancelled. Nothing was changed.');
    return;
  }
  if (act === 'financials-cancel') {
    finPreview = null;
    forceFocus = { selector: '#fin-file' };
    render();
    setStatus('Financials import cancelled. Nothing was changed.');
    return;
  }
  if (act === 'ocf-cancel') {
    ocfPreview = null;
    forceFocus = { selector: '#ocf-file' };
    render();
    setStatus('OCF import cancelled. Nothing was changed.');
    return;
  }
  if (act === 'add-row' || act === 'del-row') return addOrDeleteRow(el);
  if (act === 'add-later' || act === 'del-later') return addOrDeleteLaterRound(el);
  if (act === 'add-note' || act === 'del-note') return addOrDeleteNote(el);
  if (act === 'add-secondary' || act === 'del-secondary') return addOrDeleteSecondary(el);
  if (act === 'add-grant' || act === 'del-grant') return addOrDeleteGrant(el);
  if (act === 'add-offer' || act === 'del-offer' || act === 'use-offer') return offerAction(el);
  if (act === 'share' || act === 'share-copy' || act === 'share-close') return shareAction(act);
  if (act === 'add') return addInvestor();
  if (act === 'undo' && undo) {
    const { restore } = undo;
    undo = null;
    restore();
    return;
  }
  dispatchRegistered(act, el, 'click');
});

root.addEventListener('keydown', (ev) => {
  if (!state) return;
  const target = ev.target as HTMLElement;
  // Enter in any add-investor field adds the investor.
  if (ev.key === 'Enter' && target.id.startsWith('nv-')) {
    ev.preventDefault();
    addInvestor();
    return;
  }
  // Overview cards are links: Enter (and Space, as for buttons) opens them.
  const card = target.closest<HTMLElement>("[data-view][role='link']");
  if (card && (ev.key === 'Enter' || ev.key === ' ')) {
    ev.preventDefault();
    navigate(card.dataset.view!);
    return;
  }
  // Tabs: arrows move between them, Home/End jump to the ends. Modified keys belong to the host.
  const nav = target.closest<HTMLElement>('[data-nav]');
  if (!nav || ev.altKey || ev.metaKey || ev.ctrlKey || ev.shiftKey) return;
  if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(ev.key)) return;
  const buttons = [...nav.querySelectorAll<HTMLElement>('[data-view]')];
  if (buttons.length === 0) return;
  const current = buttons.findIndex((b) => b.dataset.view === state!.view);
  const next =
    ev.key === 'Home' ? 0
    : ev.key === 'End' ? buttons.length - 1
    : ev.key === 'ArrowRight' ? (current + 1) % buttons.length
    : (current + buttons.length - 1) % buttons.length;
  ev.preventDefault();
  const view = buttons[next]!.dataset.view!;
  forceFocus = { selector: `[data-nav] [data-view='${quote(view)}']` };
  navigate(view);
});

root.addEventListener('input', (ev) => {
  const el = ev.target as HTMLInputElement | HTMLTextAreaElement;
  if (el.id === 'csv-text') {
    csvDraft = el.value;
    pendingReplace = null;
    if (el.value.trim()) setFieldMessage('#csv-text', null);
  } else if (el.id === 'ocf-formed' || el.id === 'ocf-country') {
    if (el.id === 'ocf-formed') ocfFormed = el.value;
    else ocfCountry = el.value;
    setFieldMessage(`#${el.id}`, null);
  } else if (el.id === 'nv-name' || el.id === 'nv-firm' || el.id === 'nv-check') {
    investorDraft = { ...investorDraft, [el.id.slice(3)]: el.value };
    // The message said what was wrong with the name; editing it is the fix.
    if (el.id === 'nv-name') setFieldMessage('#nv-name', null);
  }
});

/** Panels remember being opened or closed, even across view switches. (`toggle` does not bubble.) */
root.addEventListener(
  'toggle',
  (ev) => {
    const d = ev.target;
    if (d instanceof HTMLDetailsElement && d.dataset.keep) panels.set(d.dataset.keep, d.open);
  },
  true,
);

/** A committed number, or null when the field is empty or unreadable (the browser reports both as ''). */
function numberFrom(el: HTMLInputElement | HTMLSelectElement): number | null {
  if (el instanceof HTMLInputElement && el.type === 'number' && (el.value.trim() === '' || el.validity.badInput)) return null;
  const n = Number(el.value);
  return Number.isFinite(n) ? n : null;
}

/** An `optionalField` left empty on purpose (not a half-typed number, which the browser also reports as ''). */
const isEmptied = (el: HTMLInputElement | HTMLSelectElement): boolean =>
  el instanceof HTMLInputElement && el.dataset.clear !== undefined && el.value.trim() === '' && !el.validity.badInput;

/** Refuse an edit: keep the old value (the re-render restores it), say why next to the field and in the status, and return to it. */
function refuse(el: HTMLElement, message: string, inline: string): void {
  const sel = selectorOf(el);
  if (sel) forceFocus = { selector: sel, select: true };
  if (sel) fieldMessages.set(sel, { text: inline, kind: 'error' });
  setStatus(message, 'error');
  requestRender();
}

/** A committed value was accepted: clear the field's message, or replace it with a note (clamped). */
function accepted(sel: string | null, note?: string): void {
  if (!sel) return;
  if (note) fieldMessages.set(sel, { text: note, kind: 'note' });
  else fieldMessages.delete(sel);
}

const fieldLabel = (el: HTMLElement): string =>
  el.closest('label')?.querySelector('span')?.textContent?.trim() || el.getAttribute('aria-label') || 'That value';

const NOT_A_NUMBER = 'Enter a number (0 is fine). The previous value is kept.';

root.addEventListener('change', (ev) => {
  const el = ev.target as HTMLInputElement | HTMLSelectElement;
  if (!state) return;
  // Any other edit disarms a pending confirmation (see the click handler).
  pendingReplace = null;
  resetUpdateConfirm();
  if (el.dataset.act === 'ui-profile' && el instanceof HTMLSelectElement) {
    const next = profileRegistry.get(el.value);
    if (!next) return;
    setProfile(next.id);
    render();
    window.scrollTo?.({ top: 0 });
    setStatus(`Layout: ${next.label}`);
    return;
  }
  // An input or select a view wired to a registered action (`data-act='kpis:goal'`).
  if (dispatchRegistered(el.dataset.act, el, 'change')) return;
  // Remember what was committed so the re-render can put the caret back.
  if (!(el instanceof HTMLInputElement && el.type === 'file')) {
    const sel = selectorOf(el);
    if (sel) pendingFocus = sel;
  }
  if (el.id === 'csv-mode' && el instanceof HTMLSelectElement) {
    csvMode = el.value === 'append' ? 'append' : 'replace';
    pendingReplace = null;
    pendingFocus = null;
    setFieldMessage('#csv-mode', null);
    return;
  }
  if (el.id === 'fin-file' && el instanceof HTMLInputElement && el.files?.length) {
    void readFinancialsFiles([...el.files]);
    return;
  }
  if (el.id === 'sub-file' && el instanceof HTMLInputElement && el.files?.[0]) {
    void readSubscriptionFile(el.files[0]);
    return;
  }
  if (el.id === 'sub-source' && el instanceof HTMLSelectElement) {
    // A file read as another system's export means nothing: the choice clears the preview, and the founder chooses the file again.
    if (SUBSCRIPTION_SOURCES_MENU.some((s) => s.value === el.value)) subSource = el.value as SubscriptionSource;
    subPreview = null;
    render();
    return;
  }
  if ((el.id === 'sub-amount' || el.id === 'sub-coupons') && el instanceof HTMLSelectElement) {
    if (el.id === 'sub-amount') subAmount = el.value === 'per-unit' || el.value === 'total' ? el.value : '';
    else subCoupons = el.value === 'list-price' ? 'list-price' : '';
    if (subPreview) previewSubscriptions(subPreview.text, subPreview.source, subPreview.kind);
    return;
  }
  if (el.id === 'fin-decimal' && el instanceof HTMLSelectElement) {
    finDecimal = el.value === '.' || el.value === ',' ? el.value : '';
    if (finPreview) previewFinancials(finPreview.files, finPreview.source);
    return;
  }
  if (el.id === 'ocf-file' && el instanceof HTMLInputElement && el.files?.length) {
    void readOcf([...el.files]);
    return;
  }
  if (el.id === 'csv-file' && el instanceof HTMLInputElement && el.files?.[0]) {
    const file = el.files[0];
    if (file.size > 1_000_000) {
      setFieldMessage('#csv-file', { text: 'That file is larger than 1 MB. Choose a smaller CSV.', kind: 'error' });
      setStatus('That CSV is larger than 1 MB.', 'error');
      return;
    }
    setFieldMessage('#csv-file', null);
    void file.text().then((text) => {
      csvDraft = text;
      pendingReplace = null;
      const area = document.getElementById('csv-text') as HTMLTextAreaElement | null;
      if (area) area.value = text;
      if (text.trim()) setFieldMessage('#csv-text', null);
      const rows = text.split(/\r?\n/).filter((l) => l.trim()).length;
      setStatus(`Loaded ${file.name} (${rows} line${rows === 1 ? '' : 's'}). Check it, then Import CSV.`);
    });
    return;
  }
  if (el.id.startsWith('nv-')) return;
  const ws = state.workspace;
  if (el.dataset.inv) {
    if (state.draft) {
      setStatus('What-if scenario: changes are not saved.', 'warn');
      requestRender();
      return;
    }
    const inv = ws.pipeline.investors.find((i) => i.id === el.dataset.inv);
    if (!inv) return;
    // The investor as it was: lets the save merge with changes to other investors made elsewhere.
    const base = { ...inv };
    inv.stage = el.value as Stage;
    void call('fk_save_investor', { id: inv.id, name: inv.name, stage: inv.stage, base });
    return;
  }
  const section = el.dataset.s;
  const key = el.dataset.k;
  const list = el.dataset.l;
  // A what-if workspace is read-only: block the mutation itself, not just the save.
  // (`exit` is a view-only number and stays editable.)
  if (state.draft && (list !== undefined || (section !== undefined && section !== 'exit' && section !== 'compare'))) {
    setStatus('What-if scenario: changes are not saved.', 'warn');
    requestRender();
    return;
  }
  const isNumber = el instanceof HTMLInputElement && el.type === 'number';
  const sel = selectorOf(el);
  if ((list === 'holders' || list === 'safes' || isEventList(list)) && key) {
    const rows = rowsOf(list);
    const index = Number(el.dataset.i);
    let value: string | number = el.value;
    let inline: string | undefined;
    if (isNumber) {
      const n = numberFrom(el);
      if (n === null) return refuse(el, `${fieldLabel(el)}: enter a number (0 is fine).`, NOT_A_NUMBER);
      value =
        key === 'discountPct' ? Math.min(90, Math.max(0, n))
        : key === 'proRataPct' ? Math.min(100, Math.max(0, n))
        : key === 'month' ? Math.min(120, Math.max(1, Math.round(n)))
        : key === 'shares' ? wholeShareCount(n)
        : Math.max(0, n);
      if (value !== n) {
        inline =
          key === 'shares' ? shareRoundingText(n, value as number)
          : key === 'discountPct' ? `Discounts are limited to 0 to 90%; saved ${value}.`
          : key === 'proRataPct' ? `Pro rata take-up is 0 to 100%; saved ${value}.`
          : key === 'month' ? `Months run from 1 to 120 (whole months); saved ${value}.`
          : `Can't be negative; saved ${value}.`;
      }
    } else if ((key === 'name' || key === 'investor') && value.trim() === '') {
      return refuse(el, "A name can't be empty.", "A name can't be empty. The previous name is kept.");
    }
    accepted(sel, inline);
    rows[index] = { ...rows[index], [key]: value };
    commitRows(list, rows, inline ? `${fieldLabel(el)}: ${inline}` : undefined, sel);
    return;
  }
  if (!section || !key) return;
  if (section === 'exit' && key === 'mode') {
    // View-only, like the exit value: a sale or a Dissolution Event (the company shuts down).
    exitMode = el.value === 'dissolution' ? 'dissolution' : 'sale';
    requestRender();
    return;
  }
  if (section === 'exit' && key === 'date') {
    // View-only: the date the exit closes; before a priced round, notes accrue interest to it.
    exitDate = el.value && plausibleDate(el.value) ? el.value : '';
    requestRender();
    return;
  }
  if (section === 'compare') {
    // View-only, like the exit value: whose payout the comparison shows, and the counter-offer's sale price.
    if (key === 'matchAt') {
      const n = numberFrom(el);
      compareMatchAt = n !== null && n > 0 ? Math.min(n, 1e15) : undefined;
    } else if (key === 'after') {
      compareAfterLater = el.value === '1';
    } else compareFocus = el.value;
    requestRender();
    return;
  }
  if (section === 'offer' && key === 'name' && el.value.trim() === '') {
    return refuse(el, "A name can't be empty.", "A name can't be empty. The previous name is kept.");
  }
  let value: string | number = el.value;
  let note: string | undefined;
  let inline: string | undefined;
  // Text and date inputs (a note's dates, the round's close date) are saved as strings; '' clears a date.
  const isDate = el instanceof HTMLInputElement && el.type === 'date';
  if (section === 'notes' && key === 'investor' && value.trim() === '') {
    return refuse(el, "A name can't be empty.", "A name can't be empty. The previous name is kept.");
  }
  // A note's anti-dilution and MFN selects, a round's pay-to-play select and ids, a secondary sale's
  // seller, price basis, buyer name and kind, and an option grant's holder, kind and After round select are
  // words, not numbers.
  const isNoteSelect = section === 'notes' && el instanceof HTMLSelectElement;
  const isP2PField = (section === 'round' || section === 'later' || section === 'offer') && (key === 'payToPlay' || key === 'payToPlayParticipating');
  const isSecondaryText = section === 'secondary' && (key === 'seller' || key === 'atRoundPrice' || key === 'buyerName' || key === 'buyerKind');
  const isGrantText = section === 'grant' && (key === 'holder' || key === 'kind' || key === 'afterRound');
  if (!isNoteSelect && !isP2PField && !isSecondaryText && !isGrantText && !(el instanceof HTMLInputElement && (el.type === 'text' || isDate))) {
    const n = numberFrom(el);
    if (n === null && section === 'metrics' && isEmptied(el)) {
      // An optional metric input emptied: back to "Not entered" (not refused, not 0).
      accepted(sel);
      const clear = clearField(ws.metrics, key);
      requestRender();
      if (clear) save('metrics', clear.data, `${fieldLabel(el)} cleared: not entered.`, sel, clear.base);
      return;
    }
    if (n === null) return refuse(el, `${fieldLabel(el)}: enter a number (0 is fine).`, NOT_A_NUMBER);
    const c = clampTo(section, key, n);
    value = c.value;
    // A whole-share field says the same as a row's Shares field and the state path (`ui/share-rounding.ts`).
    const isShareField = (section === 'capTable' && (key === 'optionsGranted' || key === 'optionPoolAvailable')) || ((section === 'round' || section === 'later') && key === 'poolTopUp.shares');
    if (isShareField && (c.clamped || c.rounded)) {
      const text = shareRoundingText(n, c.value);
      note = `${fieldLabel(el)}: ${text}`;
      inline = text;
    } else if (c.clamped) {
      const m = clampMessages(fieldLabel(el), c.bound, c.value, ws.company.currency);
      note = m.note;
      inline = m.inline;
    } else if (c.rounded) {
      const what = key === 'liquidation.seniority' ? 'whole numbers only' : 'shares are whole numbers';
      note = `${fieldLabel(el)}: ${what}; saved ${c.value}.`;
      inline = `${what.charAt(0).toUpperCase()}${what.slice(1)}; saved ${c.value}.`;
    }
  }
  accepted(sel, inline);
  if (section === 'exit') {
    exitValue = value as number;
    requestRender();
    if (note) setStatus(note, 'warn');
  } else if (section === 'notes') {
    // The notes are saved as one list; its base is the whole list before this edit.
    const index = Number(el.dataset.i);
    const notes = [...(ws.capTable.notes ?? [])];
    if (!notes[index]) return;
    const base = fieldBases(ws.capTable, { notes: true });
    const next: Record<string, unknown> = { ...notes[index]!, [key]: value };
    // 'none' and mfn off are the defaults: not stored, so the note stays as it was before these fields.
    if (key === 'antiDilution') {
      if (value === 'none') delete next.antiDilution;
      else next.antiDilution = value;
    } else if (key === 'mfn') {
      if (value === '1') next.mfn = true;
      else delete next.mfn;
    } else if (key === 'compounding') {
      if (value === 'annual') next.compounding = 'annual';
      else delete next.compounding;
    } else if (isDate && value === '') delete next[key];
    notes[index] = next as unknown as (typeof notes)[number];
    ws.capTable.notes = notes;
    requestRender();
    save('capTable', { notes }, note, sel, base);
  } else if (section === 'secondary') {
    // The secondary sales are saved as one list; its base is the whole list before this edit.
    const index = Number(el.dataset.i);
    const sales = [...(ws.capTable.secondaries ?? [])];
    if (!sales[index]) return;
    const base = fieldBases(ws.capTable, { secondaries: true });
    sales[index] = patchSecondary(sales[index]!, key, value);
    ws.capTable.secondaries = sales;
    requestRender();
    save('capTable', { secondaries: sales }, note, sel, base);
  } else if (section === 'grant') {
    // The option grants are saved as one list; its base is the whole list before this edit.
    const index = Number(el.dataset.i);
    const grants = [...(ws.capTable.optionGrants ?? [])];
    if (!grants[index]) return;
    const base = fieldBases(ws.capTable, { optionGrants: true });
    grants[index] = patchGrant(grants[index]!, key, value);
    ws.capTable.optionGrants = grants;
    requestRender();
    save('capTable', { optionGrants: grants }, note, sel, base);
  } else if (section === 'offer') {
    // The term sheets are saved as one list; its base is the whole list before this edit.
    const index = Number(el.dataset.i);
    const offers = [...(ws.capTable.offers ?? [])];
    if (!offers[index]) return;
    const base = fieldBases(ws.capTable, { offers: true });
    const current = offers[index]!;
    if (key.startsWith('liquidation.')) {
      // As for the round: a 0 cap is "no cap", so it is not stored.
      const term = key.slice('liquidation.'.length);
      const terms: Record<string, unknown> = { ...(current.liquidation ?? {}) };
      if (term === 'participating') terms.participating = value === 1;
      else if (term === 'participationCap' && value === 0) delete terms.participationCap;
      else terms[term] = value;
      offers[index] = { ...current, liquidation: terms };
    } else if (key === 'payToPlay' || key === 'payToPlayParticipating') {
      const p2p = patchPayToPlay(current.payToPlay, key, String(value));
      const next = { ...current };
      if (p2p) next.payToPlay = p2p;
      else delete next.payToPlay;
      offers[index] = next;
    } else {
      offers[index] = { ...current, [key]: key === 'name' ? String(value).trim().slice(0, 80) : value };
    }
    ws.capTable.offers = offers;
    requestRender();
    save('capTable', { offers }, note, sel, base);
  } else if (section === 'later') {
    // The later rounds are saved as one list; its base is the whole list before this edit.
    const index = Number(el.dataset.i);
    const rounds = [...(ws.capTable.laterRounds ?? [])];
    if (!rounds[index]) return;
    const base = fieldBases(ws.capTable, { laterRounds: true });
    if (isP2PField) {
      const p2p = patchPayToPlay(rounds[index]!.payToPlay, key!, String(value));
      rounds[index] = { ...rounds[index]! };
      if (p2p) rounds[index]!.payToPlay = p2p;
      else delete rounds[index]!.payToPlay;
    } else if (key === 'poolTopUp.shares' || key === 'poolTopUp.percentOfPost') {
      const next = { ...rounds[index]! };
      const n = Number(value);
      if (n > 0) next.poolTopUp = key === 'poolTopUp.shares' ? { shares: n } : { percentOfPost: n };
      else delete next.poolTopUp;
      delete next.targetPoolPct;
      rounds[index] = next;
    } else if (key === 'targetPoolPct') {
      const next = { ...rounds[index]!, targetPoolPct: value as number };
      delete next.poolTopUp;
      rounds[index] = next;
    } else rounds[index] = { ...rounds[index]!, [key]: value };
    ws.capTable.laterRounds = rounds;
    requestRender();
    save('capTable', { laterRounds: rounds }, note, sel, base);
  } else if (section === 'round') {
    // The round is saved as one value; its base is the whole round before this edit.
    const base = fieldBases(ws.capTable, { round: true });
    const current = { preMoney: 0, investment: 0, ...(ws.capTable.round ?? {}) } as PricedRound;
    let round: PricedRound;
    if (isP2PField) {
      const p2p = patchPayToPlay(current.payToPlay, key!, String(value));
      round = { ...current };
      if (p2p) round.payToPlay = p2p;
      else delete round.payToPlay;
    } else if (key === 'poolTopUp.shares' || key === 'poolTopUp.percentOfPost') {
      round = { ...current };
      const n = Number(value);
      if (n > 0) round.poolTopUp = key === 'poolTopUp.shares' ? { shares: n } : { percentOfPost: n };
      else delete round.poolTopUp;
      delete round.targetPoolPct;
    } else if (key === 'targetPoolPct') {
      round = { ...current, targetPoolPct: value as number };
      delete round.poolTopUp;
    } else if (key.startsWith('liquidation.')) {
      // Liquidation terms live in round.liquidation; a 0 cap is "no cap", so it is not stored.
      const term = key.slice('liquidation.'.length);
      const terms: Record<string, unknown> = { ...(current.liquidation ?? {}) };
      if (term === 'participating') terms.participating = value === 1;
      else if (term === 'participationCap' && value === 0) delete terms.participationCap;
      else terms[term] = value;
      round = { ...current, liquidation: terms };
    } else {
      round = { ...current, [key]: value };
      if (isDate && value === '') delete (round as unknown as Record<string, unknown>)[key];
    }
    const plan = planRoundEdit(ws.capTable.round, round);
    pendingRound = plan.pending;
    ws.capTable.round = round;
    requestRender();
    if (plan.save === 'round') {
      // A priced round: drop any "not saved yet" note left under another of its fields.
      for (const k of [...fieldMessages.keys()]) if (k.includes("[data-s='round']") && k !== sel) fieldMessages.delete(k);
      save('capTable', { round }, note, sel, base);
    } else {
      // Unpriced: the store keeps no such round (an unpriced round is no round at all), so it is not saved until
      // both amounts are entered. A round that just stopped being priced is cleared on the server, so the view
      // and the saved workspace agree, while the typed terms stay on screen as the pending round.
      if (!inline) accepted(sel, ROUND_NOT_SAVED_YET);
      if (plan.save === 'clear') save('capTable', { round: null }, 'Priced round cleared: it needs both a pre-money valuation and a new investment to be saved. Your terms stay on this screen.', sel, base);
      else setStatus(ROUND_NOT_SAVED_STATUS, 'warn');
    }
  } else if (section === 'pipeline') {
    const base = fieldBases(ws.pipeline, { target: true });
    ws.pipeline.target = (value as number) > 0 ? (value as number) : null;
    requestRender();
    save('pipeline', { target: ws.pipeline.target }, note, sel, base);
  } else if (section === 'runway' || section === 'metrics' || section === 'capTable') {
    const base = fieldBases(ws[section], { [key]: true });
    (ws[section] as unknown as Record<string, number>)[key] = value as number;
    requestRender();
    save(section, { [key]: value }, note, sel, base);
  }
});

function applyTheme(): void {
  const theme = app.getHostContext()?.theme;
  if (theme) document.documentElement.dataset.theme = String(theme);
}

app.addEventListener('toolresult', (params) => {
  const result = readToolResult(params);
  if (result.kind === 'error') {
    // A failed call the host passes on (bad arguments, a refusal): say so, instead of leaving the last
    // good numbers on screen as if they were the answer.
    setStatus(state ? `${result.text} (The numbers shown are the last ones that loaded.)` : result.text, 'error');
    if (!state) render();
    return;
  }
  accept(result.payload);
});
app.addEventListener('hostcontextchanged', () => applyTheme());

render();

// ---------------------------------------------------------------------------
// Demo mode (no host) and the recording autoplay
// ---------------------------------------------------------------------------

const AUTOPLAY_PROMPT =
  'We have $900K in the bank and burn $75K a month on $30K MRR growing 8%. How long is our runway?';

/** `?autoplay`: types a question, reveals the dashboard, then walks the views. For recording the demo. */
function startAutoplay(): void {
  const bar = document.createElement('div');
  bar.className = 'autoplay';
  bar.innerHTML = `<div class='autoplay-card'><span class='autoplay-dot' aria-hidden='true'></span><span class='autoplay-text'></span><i class='autoplay-cursor' aria-hidden='true'></i></div>`;
  document.body.appendChild(bar);
  document.body.classList.add('autoplay-on');
  const text = bar.querySelector('.autoplay-text') as HTMLElement;
  // Reduced motion: show the whole question at once instead of typing it out.
  const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
  let typed = reduced ? AUTOPLAY_PROMPT.length - 1 : 0;
  const timer = window.setInterval(() => {
    typed += 1;
    text.textContent = AUTOPLAY_PROMPT.slice(0, typed);
    if (typed < AUTOPLAY_PROMPT.length) return;
    window.clearInterval(timer);
    document.body.classList.remove('autoplay-waiting');
    const show = (view: View): void => {
      if (!state) return;
      state.view = view;
      render();
    };
    window.setTimeout(() => show('runway'), 1000);
    window.setTimeout(() => show('captable'), 4500);
    window.setTimeout(() => show('metrics'), 8000);
    window.setTimeout(() => show('pipeline'), 11_500);
  }, 30);
}

/** The bundled sample with pipeline dates made relative to today, as the server does. */
function demoWorkspace(): Workspace {
  const now = Date.now();
  type SampleInvestor = Investor & { lastContactDaysAgo?: number; nextStepDaysFromNow?: number };
  const raw = structuredClone(sample) as unknown as Omit<Workspace, 'pipeline'> & {
    pipeline: { roundName?: string; target: number | null; investors: SampleInvestor[] };
  };
  raw.pipeline.investors = raw.pipeline.investors.map((inv) => {
    const { lastContactDaysAgo, nextStepDaysFromNow, ...rest } = inv;
    return {
      ...rest,
      lastContact:
        typeof lastContactDaysAgo === 'number' ? localIso(new Date(now - lastContactDaysAgo * 86_400_000)) : rest.lastContact,
      nextStepBy:
        typeof nextStepDaysFromNow === 'number' ? localIso(new Date(now + nextStepDaysFromNow * 86_400_000)) : rest.nextStepBy,
    };
  });
  const last = (sample as unknown as { lastUpdate: SampleLastUpdate }).lastUpdate;
  const updates = { draft: null, sent: [sampleSentUpdate(raw.company, raw.pipeline.roundName, last, new Date(now))] };
  return { ...raw, isSample: true, updates };
}

if (demo) {
  // In demo mode the URL hash picks the tab (app.html#runway); ?ui=briefing picks a layout,
  // ?theme=dark forces a theme, ?empty shows the workspace a founder sees after "Start empty"
  // and ?whatif shows an unsaved what-if scenario.
  const hash = location.hash.slice(1);
  const params = new URLSearchParams(location.search);
  const theme = params.get('theme');
  if (theme === 'dark' || theme === 'light') document.documentElement.dataset.theme = theme;
  const autoplay = params.has('autoplay');
  if (autoplay) document.body.classList.add('autoplay-waiting');
  const emptyWs: Workspace = {
    isSample: false,
    company: { name: 'My company', currency: 'USD' },
    runway: { cash: 0, monthlyRevenue: 0, revenueGrowthPct: 0, grossMarginPct: 80, monthlyPayroll: 0, monthlyOpex: 0, hires: [], raises: [], oneOffs: [], horizonMonths: 36 },
    capTable: { holders: [], optionsGranted: 0, optionPoolAvailable: 0, safes: [], round: null },
    metrics: { mrr: 0 },
    pipeline: { target: null, investors: [] },
  };
  if (params.has('whatif')) {
    // ?whatif: the result of a `runway_simulator` call with save=false, to try Keep / Discard without a host.
    const whatIf = demoWorkspace();
    whatIf.runway.hires = [...(whatIf.runway.hires ?? []), { month: 2, title: 'Two engineers (what-if)', monthlyCost: 36_000 }];
    accept({ view: 'runway', workspace: whatIf, draft: true });
  } else if (params.has('fractional')) {
    // ?fractional: a state that arrives with fractional share counts (an older server's result), to see the
    // view round the shares it is handed and say so, as it does for a typed fraction.
    const ws = demoWorkspace();
    ws.capTable.holders![0]!.shares = 4500000.5;
    ws.capTable.optionsGranted = 600000.4;
    accept({ view: 'captable', workspace: ws });
  } else if (params.has('investorreturns')) {
    // ?investorreturns: the investor returns panel, as after an `investor_returns` call (the web demo's canned
    // question): the sample company at $5M, $10M, $25M and $50M.
    const ws = demoWorkspace();
    const prices = [5_000_000, 10_000_000, 25_000_000, 50_000_000];
    const path = computeRoundPath({ ...ws.capTable, currency: ws.company.currency, asOf: localIso(new Date()) });
    const returns = investorReturns(path.final, prices);
    accept({ view: 'captable', workspace: ws, exitPrices: returns.exitPrices, investors: returns.investors, common: returns.common });
  } else if (params.has('foundersplit')) {
    // ?foundersplit: the founder split panel, as after a `cofounder_split` call (the web demo's canned question):
    // three cofounders, role/commitment/idea weighted 40/35/25, a 12-month cliff over 48 months from 2026-01-01.
    const ws = demoWorkspace();
    const split = cofounderSplit({
      cofounders: [
        { name: 'Ana', title: 'CEO', scores: { role: 9, commitment: 10, idea: 8 } },
        { name: 'Ben', title: 'CTO', scores: { role: 7, commitment: 8, idea: 6 } },
        { name: 'Cy', title: 'Design', scores: { role: 5, commitment: 6, idea: 4 } },
      ],
      factorWeights: { role: 40, commitment: 35, idea: 25 },
      vesting: { startDate: '2026-01-01', cliffMonths: 12, totalMonths: 48 },
    });
    accept({ view: 'captable', workspace: ws, ...split, markdown: cofounderSplitMarkdown(split) });
  } else if (params.has('termsheet')) {
    // ?termsheet: the draft term sheet panel, as after a `term_sheet_draft` call (the web demo's canned question).
    const ws = demoWorkspace();
    const draft = buildTermSheetDraft(ws, {
      preMoney: 24_000_000,
      investment: 6_000_000,
      poolTopUp: { percentOfPost: 10 },
      investor: 'Lead investor',
      roundName: 'Series A',
      liquidation: { multiple: 1, participating: false },
      antiDilution: 'broad-based',
      boardSeats: { total: 3, investor: 1 },
      proRataPct: 100,
    });
    accept({ view: 'captable', workspace: ws, company: draft.company, round: draft.round, ownership: draft.ownership, terms: draft.terms, warnings: draft.warnings, markdown: draft.markdown });
  } else if (params.has('audit')) {
    // ?audit: the cap table audit panel, as after a `cap_table_audit` call (the web demo's canned question).
    const ws = demoWorkspace();
    const audit = auditCapTable({ company: ws.company, capTable: ws.capTable }, { asOf: localIso(new Date()) });
    accept({ view: 'captable', workspace: ws, ok: audit.ok, empty: audit.empty, counts: audit.counts, findings: audit.findings });
  } else if (params.has('grantplan')) {
    // ?grantplan: the grant planner panel opened on a sample plan (as an equity_grant_planner result seeds it):
    // a 0.25% grant and a 150,000-share grant over 24 months with a 6-month cliff.
    const ws = demoWorkspace();
    resetGrantPlanner();
    const plan = getGrantPlannerState();
    Object.assign(addGrantRow(plan), { name: 'Senior engineer', mode: 'pct', pct: '0.25' });
    Object.assign(addGrantRow(plan), { name: 'Designer', shares: '150000', months: '24', cliff: '6' });
    panels.set(GRANT_PLANNER_KEEP, true);
    accept({ view: 'captable', workspace: ws });
  } else {
    accept({
      view: viewRegistry.has(hash) ? hash : 'overview',
      workspace: params.has('empty') ? emptyWs : demoWorkspace(),
    });
  }
  if (autoplay) window.setTimeout(startAutoplay, 500);
} else {
  app
    .connect()
    .then(() => {
      applyTheme();
      // Some hosts re-mount a view without replaying the tool result; fetch the state ourselves.
      setTimeout(() => {
        if (state) return;
        app
          .callServerTool({ name: 'fk_get_state', arguments: {} })
          .then((res) => {
            // A tool result that came in while this reload was in flight already set the state: the fallback reload
            // must not replace it (it would switch back to the overview from the view the result opened).
            if (!state) accept(res.structuredContent);
          })
          .catch(() => undefined);
      }, 1500);
    })
    .catch((err) => {
      status = `Could not connect to the host: ${err instanceof Error ? err.message : String(err)}`;
      render();
    });
}

/** Edits one secondary sale from the view: the seller, shares, price basis and price, buyer name and kind. */
function patchSecondary(cur: SecondarySale, key: string, value: string | number): SecondarySale {
  const next: SecondarySale = { ...cur };
  if (key === 'seller') next.seller = String(value);
  else if (key === 'shares') next.shares = Number(value) || 0;
  else if (key === 'pricePerShare') next.pricePerShare = Number(value) || 0;
  else if (key === 'atRoundPrice') {
    if (value === '1') {
      next.atRoundPrice = true;
      delete next.pricePerShare;
    } else {
      delete next.atRoundPrice;
      next.pricePerShare = next.pricePerShare ?? 0;
    }
  } else if (key === 'buyerName') {
    const name = String(value).trim().slice(0, 80);
    next.buyer = { ...(next.buyer ?? {}), ...(name ? { name } : {}) };
    if (!name) delete next.buyer.name;
  } else if (key === 'buyerKind') {
    next.buyer = { ...(next.buyer ?? {}), kind: String(value) as NonNullable<SecondarySale['buyer']>['kind'] };
  }
  return next;
}

/** Edits one option grant from the view: holder, options, strike, exercised shares and the kind of the exercised shares. */
function patchGrant(cur: OptionGrant, key: string, value: string | number): OptionGrant {
  const next: OptionGrant = { ...cur };
  if (key === 'holder') next.holder = String(value).trim().slice(0, 80);
  else if (key === 'shares') next.shares = Number(value) || 0;
  else if (key === 'strikePrice') next.strikePrice = Number(value) || 0;
  else if (key === 'exercised') {
    const n = Number(value) || 0;
    if (n > 0) next.exercised = n;
    else delete next.exercised;
  } else if (key === 'kind') next.kind = String(value) as NonNullable<OptionGrant['kind']>;
  else if (key === 'afterRound') {
    if (String(value) === 'true') next.afterRound = true;
    else delete next.afterRound;
  } else if (key === 'grantDate') {
    const d = String(value).trim();
    if (d) next.grantDate = d;
    else delete next.grantDate;
  } else if (key === 'totalMonths') {
    const n = Math.round(Number(value) || 0);
    if (n > 0) next.totalMonths = n;
    else {
      // No vesting: the cliff goes with the period (it is only kept with totalMonths).
      delete next.totalMonths;
      delete next.cliffMonths;
    }
  } else if (key === 'cliffMonths') {
    const n = Math.round(Number(value) || 0);
    if (n > 0) next.cliffMonths = n;
    else delete next.cliffMonths;
  }
  return next;
}

/** Edits a round's pay-to-play from the view: the select picks common or a 0.5x shadow series; the ids field lists participants. */
function patchPayToPlay(cur: PricedRound['payToPlay'] | undefined, key: string, value: string): PricedRound['payToPlay'] | undefined {
  const next: NonNullable<PricedRound['payToPlay']> = { ...(cur ?? {}) };
  if (key === 'payToPlay') {
    if (value === '') return undefined;
    if (value === 'lesser') next.convertTo = { name: 'Shadow', multiple: 0.5 };
    else delete next.convertTo;
  } else {
    const ids = value.split(',').map((x) => x.trim()).filter(Boolean);
    if (ids.length) next.participating = ids;
    else delete next.participating;
  }
  return next;
}
