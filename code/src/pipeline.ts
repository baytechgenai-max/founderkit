/** Fundraising pipeline: stages, statistics and follow-up nudges. */
import { fmtAmount, fmtProgressPct } from './format';

export const STAGES = ['target', 'contacted', 'meeting', 'diligence', 'term-sheet', 'committed', 'passed'] as const;
export type Stage = (typeof STAGES)[number];

export const STAGE_LABELS: Record<Stage, string> = {
  target: 'Target',
  contacted: 'Contacted',
  meeting: 'Meeting',
  diligence: 'Diligence',
  'term-sheet': 'Term sheet',
  committed: 'Committed',
  passed: 'Passed',
};

/** Rough odds of closing from each stage, used only for the weighted total. */
export const STAGE_PROBABILITY: Record<Stage, number> = {
  target: 0.02,
  contacted: 0.05,
  meeting: 0.15,
  diligence: 0.35,
  'term-sheet': 0.7,
  committed: 1,
  passed: 0,
};

const ACTIVE: Stage[] = ['contacted', 'meeting', 'diligence', 'term-sheet'];

export interface Investor {
  id: string;
  name: string;
  firm?: string;
  stage: Stage;
  /** Expected cheque size. */
  checkSize?: number;
  /** ISO date (YYYY-MM-DD) of the last touch. */
  lastContact?: string;
  nextStep?: string;
  /** ISO date (YYYY-MM-DD) by which the next step should happen. */
  nextStepBy?: string;
  notes?: string;
  /** Who can make the warm intro. */
  intro?: string;
  createdAt?: string;
  updatedAt?: string;
}

export interface StageSummary {
  stage: Stage;
  label: string;
  count: number;
  amount: number;
}

export interface PipelineStats {
  total: number;
  active: number;
  byStage: StageSummary[];
  committed: number;
  weighted: number;
  target: number | null;
  /** Committed as a percent of target. */
  committedPct: number | null;
  /** Weighted pipeline as a percent of target. */
  coveragePct: number | null;
  remaining: number | null;
  /** Active conversations with no touch in `staleDays`. */
  stale: Investor[];
  /** Unfinished conversations whose next-step date has passed. */
  overdue: Investor[];
  insights: string[];
}

export function isStage(v: unknown): v is Stage {
  return typeof v === 'string' && (STAGES as readonly string[]).includes(v);
}

const DAY = /^(\d{4})-(\d{1,2})-(\d{1,2})(?:$|[T ])/;

/**
 * The calendar day a date names, as a day number, read the same in every time zone:
 * "2026-12-05", an unpadded "2026-12-5" from a hand-edited file, or a timestamp's date as
 * written ("2026-12-05T23:30:00-05:00" is the 5th). Date.parse read the unpadded form as
 * local midnight, so staleness moved with the machine's time zone, and the overdue check
 * compared strings, so "2026-9-5" was never before "2026-10-01". Day 29 to 31 of a shorter
 * month rolls over as Date.parse does ("2026-02-30" is 2 March). Null when unreadable.
 */
function dayOf(s: string | undefined): number | null {
  const m = typeof s === 'string' ? DAY.exec(s.trim()) : null;
  if (!m) return null;
  const month = Number(m[2]);
  const day = Number(m[3]);
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  return Date.UTC(Number(m[1]), month - 1, day) / 86_400_000;
}

export function pipelineStats(
  investors: Investor[],
  opts: { target?: number | null; today?: string; staleDays?: number; currency?: string } = {},
): PipelineStats {
  const currency = opts.currency || 'USD';
  const staleDays = opts.staleDays ?? 10;
  const byStage: StageSummary[] = STAGES.map((stage) => ({ stage, label: STAGE_LABELS[stage], count: 0, amount: 0 }));
  let committed = 0;
  let weighted = 0;
  let active = 0;
  const stale: Investor[] = [];
  const overdue: Investor[] = [];
  const today = dayOf(opts.today);

  for (const inv of investors) {
    const stage = isStage(inv.stage) ? inv.stage : 'target';
    const amount = typeof inv.checkSize === 'number' && Number.isFinite(inv.checkSize) ? Math.max(0, inv.checkSize) : 0;
    const row = byStage[STAGES.indexOf(stage)]!;
    row.count += 1;
    row.amount += amount;
    weighted += amount * STAGE_PROBABILITY[stage];
    if (stage === 'committed') committed += amount;
    if (ACTIVE.includes(stage)) {
      active += 1;
      if (today !== null) {
        // No readable last contact counts as stale: someone should follow up.
        const last = dayOf(inv.lastContact);
        if (last === null || today - last >= staleDays) stale.push(inv);
      }
    }
    // An unreadable deadline cannot be judged overdue.
    const due = dayOf(inv.nextStepBy);
    if (today !== null && due !== null && stage !== 'passed' && due < today) {
      overdue.push(inv);
    }
  }

  const target = typeof opts.target === 'number' && opts.target > 0 ? opts.target : null;
  // Checks in cents do not add up exactly in binary: 657,688.94 + 778,026.61 against a target
  // of 1,435,715.55 left 99.99999999999999% coverage, so a fully committed round read "covers
  // 100%" and "does not cover the target yet". Within float error of the target is the target.
  const pctOf = (amount: number): number | null =>
    target ? (Math.abs(amount - target) <= Math.max(amount, target) * 1e-12 ? 100 : (amount / target) * 100) : null;
  const committedPct = pctOf(committed);
  const coveragePct = pctOf(weighted);
  const remaining = target ? (committedPct === 100 ? 0 : Math.max(0, target - committed)) : null;

  const insights: string[] = [];
  if (investors.length === 0) {
    insights.push('The pipeline is empty. Most rounds take 50 to 100 investor conversations, so start with a long target list.');
  } else {
    if (target) {
      insights.push(
        `${fmtAmount(committed, currency)} committed of the ${fmtAmount(target, currency)} target (${fmtProgressPct(committedPct ?? 0)}); weighted pipeline covers ${fmtProgressPct(coveragePct ?? 0)}.`,
      );
      if ((coveragePct ?? 0) < 100) {
        insights.push('The weighted pipeline does not cover the target yet. Add more investors at the top of the funnel.');
      }
    } else {
      insights.push(`${fmtAmount(committed, currency)} committed; ${fmtAmount(weighted, currency)} weighted pipeline. Set a target to track coverage.`);
    }
    // Five names, then a count: "A, B, C, D, E and 12 more." (not "E, ....").
    const more = (n: number): string => (n > 5 ? ` and ${n - 5} more` : '');
    if (stale.length > 0) {
      const names = stale.slice(0, 5).map((i) => i.name).join(', ');
      insights.push(`${stale.length} active conversation${stale.length === 1 ? '' : 's'} with no touch in ${staleDays}+ days: ${names}${more(stale.length)}.`);
    }
    if (overdue.length > 0) {
      const names = overdue.slice(0, 5).map((i) => `${i.name} (${i.nextStepBy})`).join(', ');
      insights.push(`${overdue.length} overdue next step${overdue.length === 1 ? '' : 's'}: ${names}${more(overdue.length)}.`);
    }
    const termSheets = byStage[STAGES.indexOf('term-sheet')]!.count;
    if (termSheets > 0) insights.push(`${termSheets} term sheet${termSheets === 1 ? '' : 's'} in play. Use the deadline to speed up everyone in diligence.`);
  }

  return {
    total: investors.length,
    active,
    byStage,
    committed,
    weighted,
    target,
    committedPct,
    coveragePct,
    remaining,
    stale,
    overdue,
    insights,
  };
}
