/** Contracts for the pluggable UI layer: views, profiles, config and shell input. */
import type { CapTableInput, Investor, MetricsInput, RunwayInput, SentUpdate, UpdateNarrative } from '@founderkit/core';
import type { CapTableAuditView } from './cap-table-audit';
import type { FounderSplitView } from './founder-split';
import type { InvestorReturnsView } from './investor-returns';
import type { TermSheetDraftView } from './term-sheet';

/** The built-in views. */
export type KnownView = 'overview' | 'runway' | 'captable' | 'metrics' | 'pipeline' | 'update';

/**
 * A view id. Open-ended so a new view is one module plus one registration, with no
 * edit to this file; the `KnownView` members still autocomplete.
 */
export type View = KnownView | (string & {});

export type Density = 'comfortable' | 'compact';

export interface Workspace {
  isSample: boolean;
  company: { name: string; currency: string; stage?: string };
  runway: RunwayInput;
  capTable: CapTableInput;
  metrics: MetricsInput;
  pipeline: { roundName?: string; target: number | null; investors: Investor[] };
  /** Investor updates: the draft words and the updates recorded as sent (absent from older servers). */
  updates?: { draft: UpdateNarrative | null; sent: SentUpdate[] };
}

/** Workspace sections a what-if scenario (a model tool called with `save: false`) can change. */
export type DraftSection = 'runway' | 'capTable' | 'metrics';

export interface State {
  view: View;
  today: string;
  month: string;
  workspace: Workspace;
  /** A what-if scenario: the workspace on screen is not the saved one. */
  draft: boolean;
  /** The section the what-if changed, when known; "Keep" saves exactly this section. */
  draftSection?: DraftSection;
  /**
   * The server's revision of each section this copy is based on (see `ui/sync.ts`).
   * During a what-if these are the saved workspace's, so Keep is refused if the
   * section was saved elsewhere after the what-if was made. Absent from older servers.
   */
  revisions?: Partial<Record<'company' | 'runway' | 'capTable' | 'metrics' | 'pipeline', string>>;
}

/** Presentation preferences. Resolved from the URL, then local storage, then defaults. */
export interface UiConfig {
  /** Profile id from `profileRegistry`, e.g. `classic` or `briefing`. */
  profile: string;
  density: Density;
}

export interface UiContext {
  config: UiConfig;
  /** Exit value entered on the cap table view; kept outside the workspace on purpose. */
  exitValue: number;
  /**
   * How the exit value is split: a sale (a Liquidity Event, default) or a Dissolution Event (the company shuts
   * down; each SAFE before a priced round is paid its Purchase Amount back and never converts). View-only, like
   * exitValue; kept outside the workspace.
   */
  exitMode?: 'sale' | 'dissolution';
  /**
   * YYYY-MM-DD the exit closes (view-only, like exitValue): before a priced round a convertible note is debt
   * repaid its principal plus interest accrued to this date. Empty: no interest is counted.
   */
  exitDate?: string;
  demo: boolean;
  /**
   * False when the host said it cannot take a message from the view (its capabilities have no `message`):
   * buttons that ask the assistant are hidden and the wording says to type instead. Undefined = unknown (shown).
   */
  canAsk?: boolean;
  /** Label of an undoable change ("Removed Maya (CEO)"); the footer offers Undo when set. */
  undoLabel?: string;
  /** A read-only snapshot link the founder asked for; the footer shows it until closed. */
  shareLink?: string;
  /** Term sheet comparison: whose payout (a holder's name; empty = founders) and the sale prices to table. */
  compareFocus?: string;
  compareExits?: number[];
  /** The sale price the counter-offers are worked out at (undefined: the engine's default). */
  compareMatchAt?: number;
  /** Compare the sale after the saved later rounds, not just after the offer's round. */
  compareAfterLater?: boolean;
  /** The draft term sheet the assistant last showed (`term_sheet_draft`); view-only, like the exit value. */
  termSheet?: TermSheetDraftView;
  /** The cap table audit the assistant last ran (`cap_table_audit`); view-only, like the term sheet. */
  capTableAudit?: CapTableAuditView;
  /** The investor returns the assistant last showed (`investor_returns`); view-only, like the exit value. */
  investorReturns?: InvestorReturnsView;
  /** The cofounder split the assistant last showed (`cofounder_split`); view-only, like the exit value. */
  founderSplit?: FounderSplitView;
}

export interface BriefStat {
  label: string;
  value: string;
  sub?: string;
  /** A `g-*` tone class (`g-great`, `g-good`, `g-ok`, `g-poor`); anything else is dropped. */
  tone?: string;
}

/** A one-screen summary a profile such as `briefing` can render above the full view. */
export interface Brief {
  headline: string;
  sub?: string;
  stats: BriefStat[];
}

/**
 * One tab/section of the product. A view owns everything it draws; the shell
 * (profile) decides where it goes and what chrome surrounds it.
 */
export interface ViewDefinition {
  id: View;
  label: string;
  render(state: State, ctx: UiContext): string;
  /** Optional summary; profiles that do not want it simply ignore it. */
  brief?(state: State, ctx: UiContext): Brief | null;
}

/** Everything a layout needs to draw a full screen. */
export interface ShellInput {
  state: State;
  ctx: UiContext;
  views: readonly ViewDefinition[];
  /** Registered profiles, so the shell can offer a layout switch. */
  profiles: readonly UiProfile[];
  status: string;
}

/**
 * A layout. Profiles are the switchable outer layer: they arrange views and
 * shared chrome, and may use `ViewDefinition.brief`. Adding a profile means
 * registering one object; no view code changes.
 */
export interface UiProfile {
  id: string;
  label: string;
  /** One line shown in the layout switch's tooltip. */
  description: string;
  shell(input: ShellInput): string;
}
