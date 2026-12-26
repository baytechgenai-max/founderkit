/**
 * Whole share counts in the view (optimize call 9, 2026-12-12).
 *
 * Share counts are whole numbers from 0 to 10^13: the server's schemas refuse a fraction and
 * the store rounds a hand-edited one on load. The view rounded only in its DOM `change`
 * handler, so a fraction typed in a field was rounded and explained, while a workspace that
 * arrived with a fraction from anywhere else (a host result, a reload, a demo state) was
 * shown as it came.
 *
 * This module makes the rounding a function of the workspace state: `roundWorkspaceShares()`
 * returns a rounded copy and one note per field that changed. `main.ts` runs it whenever a
 * tool result, a reload or a demo state replaces the workspace, as well as in the `change`
 * handler, and both paths use `shareRoundingText()`, so a typed edit and a state change show
 * the same message.
 */
import type { CapTableInput, Holder, OptionGrant, PricedRound, SecondarySale } from '@founderkit/core';
import { SHARES } from './bounds';
import type { Workspace } from './types';

/** One share count that was not a whole share in 0..10^13, and where the view shows it. */
export interface ShareRoundingNote {
  /** Selector of the input in the cap table view, as `selectorOf()` in `main.ts` builds it. */
  selector: string;
  /** What the count is, for the status line: "Ada's shares", "Pool top-up shares, later round 1". */
  label: string;
  from: number;
  to: number;
  /**
   * The message under the input: "Shares are whole numbers; saved 3.", "Shares are limited to
   * 0 to 10000000000000; saved 10000000000000." or "Can't be negative; saved 0.".
   */
  message: string;
}

export interface ShareRoundingResult {
  /** The workspace with every share count a whole share (the same object when nothing changed). */
  workspace: Workspace;
  /** One note per count that changed, in the cap table's order. */
  notes: ShareRoundingNote[];
}

/**
 * The message for a share count rounded (or clamped) to a whole share from 0 to 10^13: the
 * text a typed edit has shown since call 9, shared with the state path so both say the same.
 */
export function shareRoundingText(from: number, to: number): string {
  if (from > SHARES.max) return `Shares are limited to 0 to ${SHARES.max}; saved ${to}.`;
  if (from < 0) return `Can't be negative; saved ${to}.`;
  return `Shares are whole numbers; saved ${to}.`;
}

/** The status line for a state change that rounded share counts: "Share counts are whole numbers: Ada's shares 2.5 → 3." */
export function shareRoundingStatus(notes: readonly ShareRoundingNote[]): string {
  if (notes.length === 0) return '';
  return `Share counts are whole numbers: ${notes.map((n) => `${n.label} ${n.from} → ${n.to}`).join('; ')}.`;
}

/** A share count as a whole share from 0 to 10^13. */
export function wholeShareCount(value: number): number {
  return Math.min(SHARES.max, Math.max(0, Math.round(value)));
}

/** Rounds one present count; adds a note and returns the whole value when it changed, else null. */
function roundAt(raw: unknown, selector: string, label: string, notes: ShareRoundingNote[]): number | null {
  if (typeof raw !== 'number' || !Number.isFinite(raw)) return null;
  const to = wholeShareCount(raw);
  if (to === raw) return null;
  notes.push({ selector, label, from: raw, to, message: shareRoundingText(raw, to) });
  return to;
}

/** Rounds one round's pool top-up shares; null when the round is unchanged. */
function roundPoolTopUp(round: PricedRound, selector: string, label: string, notes: ShareRoundingNote[]): PricedRound | null {
  const topUp = round.poolTopUp;
  if (!topUp || typeof topUp !== 'object') return null;
  const to = roundAt(topUp.shares, selector, label, notes);
  if (to === null) return null;
  const next: PricedRound = { ...round };
  // A top-up of 0 shares is no top-up, as entering 0 in the view clears it.
  if (to > 0) next.poolTopUp = { ...topUp, shares: to };
  else delete next.poolTopUp;
  return next;
}

/**
 * Rounds every share count in the workspace to a whole share from 0 to 10^13, the same rule
 * the store's repair and a typed edit apply, and returns one note per count that changed.
 * Never mutates the workspace it is given; when nothing changed it returns it as is.
 */
export function roundWorkspaceShares(workspace: Workspace): ShareRoundingResult {
  const notes: ShareRoundingNote[] = [];
  const cap = workspace.capTable;
  const next: CapTableInput = { ...cap };
  let changed = false;

  const holders = Array.isArray(cap.holders) ? cap.holders : [];
  const holdersOut = holders.map((h: Holder, i) => {
    const name = typeof h.name === 'string' ? h.name.trim() : '';
    const label = name ? `${name}'s shares` : `Shareholder ${i + 1} shares`;
    const to = roundAt(h.shares, `[data-l='holders'][data-i='${i}'][data-k='shares']`, label, notes);
    return to === null ? h : { ...h, shares: to };
  });
  if (holdersOut.some((h, i) => h !== holders[i])) {
    next.holders = holdersOut;
    changed = true;
  }

  const optionsGranted = roundAt(cap.optionsGranted, `[data-k='optionsGranted'][data-s='capTable']`, 'Options already granted', notes);
  if (optionsGranted !== null) {
    next.optionsGranted = optionsGranted;
    changed = true;
  }

  const poolAvailable = roundAt(cap.optionPoolAvailable, `[data-k='optionPoolAvailable'][data-s='capTable']`, 'Unissued option pool', notes);
  if (poolAvailable !== null) {
    next.optionPoolAvailable = poolAvailable;
    changed = true;
  }

  const grants = Array.isArray(cap.optionGrants) ? cap.optionGrants : [];
  const grantsOut = grants.map((g: OptionGrant, i) => {
    const shares = roundAt(g.shares, `[data-i='${i}'][data-k='shares'][data-s='grant']`, `Options granted, option grant ${i + 1}`, notes);
    const exercised = roundAt(g.exercised, `[data-i='${i}'][data-k='exercised'][data-s='grant']`, `Shares exercised, option grant ${i + 1}`, notes);
    if (shares === null && exercised === null) return g;
    const row: OptionGrant = { ...g };
    if (shares !== null) row.shares = shares;
    if (exercised !== null) {
      // The store drops a 0 exercise and the editor clears it, so it is left out rather than stored as 0.
      if (exercised > 0) row.exercised = exercised;
      else delete row.exercised;
    }
    return row;
  });
  if (grantsOut.some((g, i) => g !== grants[i])) {
    next.optionGrants = grantsOut;
    changed = true;
  }

  const sales = Array.isArray(cap.secondaries) ? cap.secondaries : [];
  const salesOut = sales.map((s: SecondarySale, i) => {
    const shares = roundAt(s.shares, `[data-i='${i}'][data-k='shares'][data-s='secondary']`, `Shares sold, secondary sale ${i + 1}`, notes);
    return shares === null ? s : { ...s, shares };
  });
  if (salesOut.some((s, i) => s !== sales[i])) {
    next.secondaries = salesOut;
    changed = true;
  }

  if (cap.round) {
    const round = roundPoolTopUp(cap.round, `[data-k='poolTopUp.shares'][data-s='round']`, 'Pool top-up shares', notes);
    if (round) {
      next.round = round;
      changed = true;
    }
  }

  const later = Array.isArray(cap.laterRounds) ? cap.laterRounds : [];
  const laterOut = later.map(
    (r: PricedRound, i) =>
      roundPoolTopUp(r, `[data-i='${i}'][data-k='poolTopUp.shares'][data-s='later']`, `Pool top-up shares, later round ${i + 1}`, notes) ?? r,
  );
  if (laterOut.some((r, i) => r !== later[i])) {
    next.laterRounds = laterOut;
    changed = true;
  }

  return changed ? { workspace: { ...workspace, capTable: next }, notes } : { workspace, notes };
}
