/**
 * Input bounds the server's schemas enforce, mirrored for the view.
 *
 * `field()` turns these into `min`/`max` hints in markup and `main.ts` clamps to them
 * on commit, so the screen never shows a value the server would refuse (for example
 * a 150% gross margin). Keyed by `section.key`, the same pair as `data-s`/`data-k`.
 * Anything not listed is a non-negative number.
 */
import { fmtMoney } from '@founderkit/core';
export interface Bound {
  min: number;
  max: number;
  /** Whole numbers only (share counts): a fraction is rounded on commit. */
  whole?: boolean;
}

const MONEY: Bound = { min: -1e12, max: 1e12 };
const POSITIVE: Bound = { min: 0, max: 1e12 };
const GROWTH: Bound = { min: -100, max: 500 };
const PERCENT: Bound = { min: 0, max: 100 };
/** Share counts are whole numbers, as the server's schema requires (optimize call 9). */
export const SHARES: Bound = { min: 0, max: 1e13, whole: true };

const BOUNDS: Record<string, Bound> = {
  'runway.cash': MONEY,
  'runway.revenueGrowthPct': GROWTH,
  'runway.grossMarginPct': PERCENT,
  'metrics.grossMarginPct': PERCENT,
  'metrics.netBurn': MONEY,
  'round.targetPoolPct': { min: 0, max: 50 },
  'round.poolTopUp.shares': SHARES,
  'round.poolTopUp.percentOfPost': { min: 0, max: 50 },
  'round.proRataPct': PERCENT,
  'later.proRataPct': PERCENT,
  'notes.interestRatePct': PERCENT,
  'notes.discountPct': { min: 0, max: 90 },
  'notes.proRataPct': PERCENT,
  'later.targetPoolPct': { min: 0, max: 50 },
  'later.poolTopUp.shares': SHARES,
  'later.poolTopUp.percentOfPost': { min: 0, max: 50 },
  // A later round needs a positive pre-money and investment (one at 0 is not a round and is not saved).
  'later.preMoney': { min: 1, max: 1e12 },
  'later.investment': { min: 1, max: 1e12 },
  'round.liquidation.multiple': { min: 0, max: 10 },
  'round.liquidation.participationCap': { min: 0, max: 20 },
  'round.liquidation.seniority': { min: 0, max: 20, whole: true },
  // A term sheet needs a positive pre-money and investment, as a later round does.
  'offer.preMoney': { min: 1, max: 1e12 },
  'offer.investment': { min: 1, max: 1e12 },
  'offer.targetPoolPct': { min: 0, max: 50 },
  'offer.liquidation.multiple': { min: 0, max: 10 },
  'offer.liquidation.participationCap': { min: 0, max: 20 },
  'offer.liquidation.seniority': { min: 0, max: 20, whole: true },
  'capTable.optionsGranted': SHARES,
  'capTable.optionPoolAvailable': SHARES,
  'secondary.shares': SHARES,
  'secondary.pricePerShare': POSITIVE,
  'grant.shares': SHARES,
  'grant.strikePrice': POSITIVE,
  'grant.exercised': SHARES,
  'grant.totalMonths': { min: 0, max: 600, whole: true },
  'grant.cliffMonths': { min: 0, max: 600, whole: true },
};

export function boundFor(section: string, key: string): Bound {
  return BOUNDS[`${section}.${key}`] ?? POSITIVE;
}

/**
 * Clamp a committed number; `clamped` says whether the founder should be told it hit a bound,
 * `rounded` that a fraction of a share was rounded to a whole share.
 */
export function clampTo(
  section: string,
  key: string,
  value: number,
): { value: number; clamped: boolean; rounded: boolean; bound: Bound } {
  const bound = boundFor(section, key);
  const v = Math.min(bound.max, Math.max(bound.min, value));
  const w = bound.whole ? Math.round(v) : v;
  return { value: w, clamped: v !== value, rounded: w !== v, bound };
}

/**
 * The messages for a clamped number (QA round 46): a money bound reads "$1T", not "1000000000000", so
 * "Exit value is limited to $0 to $1T; saved $1T." When a money bound is hit every number in the message is
 * compact money (a minimum of 1 reads "$1"); percentage, multiple and month bounds stay plain ("0 to 100").
 */
export function clampMessages(label: string, bound: Bound, value: number, currency = 'USD'): { note: string; inline: string } {
  const money = [bound.min, bound.max, value].some((n) => Math.abs(n) >= 1e6);
  const [min, max, saved] = [bound.min, bound.max, value].map((n) => (money ? fmtMoney(n, currency) : String(n)));
  return {
    note: `${label} is limited to ${min} to ${max}; saved ${saved}.`,
    inline: `Limited to ${min} to ${max}; saved ${saved}.`,
  };
}
