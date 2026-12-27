/**
 * A priced round that is only partly filled in (no positive pre-money or investment yet).
 *
 * The store keeps no such round: an unpriced round is no round at all (`canonicalField` maps it to null and
 * `repairWorkspace` drops it), so a round saved while partly typed was silently lost at the next cap table save
 * or reload — the view said "Saved" and the next reply showed an empty round name. The view therefore holds a
 * partly filled round on screen as a pending round:
 *
 * - it is not saved while unpriced;
 * - it stays across the view's own saves (put back after each reply) and across view switches;
 * - it is saved whole (`capTable.round`) once both amounts are positive;
 * - a priced round edited down to no amount is cleared on the server (`{ round: null }`), so the view and the
 *   saved workspace agree, while the typed terms stay on screen to be filled back in;
 * - a new result from the assistant replaces it (the assistant's numbers win).
 *
 * Pure and plain data: unit-tested in `frontend/test/round-draft.test.ts`.
 */
import type { PricedRound } from '@founderkit/core';
import type { Workspace } from './types';

/** Whether a round has the two amounts the model prices it with: a positive pre-money and investment. */
export function roundIsPriced(
  r: Pick<PricedRound, 'preMoney' | 'investment'> | null | undefined,
): r is Pick<PricedRound, 'preMoney' | 'investment'> {
  return !!r && Number(r.preMoney) > 0 && Number(r.investment) > 0;
}

/** What one edit of the priced round should do. */
export interface RoundEditPlan {
  /** What to save on the server: the round (now priced), `null` (it was priced and no longer is), or nothing. */
  save: 'round' | 'clear' | null;
  /** The round the view keeps on screen, or null when nothing is pending (a priced round lives in the workspace). */
  pending: PricedRound | null;
}

/** What a round edit does: save a priced round, clear one that stopped being priced, or hold an unpriced one. */
export function planRoundEdit(before: PricedRound | null | undefined, next: PricedRound): RoundEditPlan {
  if (roundIsPriced(next)) return { save: 'round', pending: null };
  if (roundIsPriced(before)) return { save: 'clear', pending: next };
  return { save: null, pending: next };
}

/** The workspace to show after one of the view's own saves: a pending round is put back while none is priced. */
export function withPendingRound(ws: Workspace, pending: PricedRound | null | undefined): Workspace {
  if (!pending || roundIsPriced(ws.capTable.round)) return ws;
  return { ...ws, capTable: { ...ws.capTable, round: { ...pending } } };
}

/** The message under the field, and in the status line, while a round has no price. */
export const ROUND_NOT_SAVED_YET = 'Not saved yet: enter both a pre-money valuation and a new investment.';
export const ROUND_NOT_SAVED_STATUS = 'Priced round not saved yet: enter both a pre-money valuation and a new investment.';
