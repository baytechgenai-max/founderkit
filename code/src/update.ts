/**
 * The monthly investor update: the numbers from the workspace, what changed since the last update the
 * founder recorded as sent, what investors will ask about, and the email text. Pure and deterministic,
 * shared by the server (what the model reads) and the view, so both always say the same thing.
 *
 * The narrative (highlights, lowlights, asks) comes from the conversation: the assistant writes it from
 * what the founder said. Every number comes from here.
 */
import { fmtAmount, fmtMoney, fmtNum, fmtPct, fmtProgressPct, fmtRatio, RATIO_CEILING, toFixedSigned } from './format';
import { computeMetrics, type MetricsInput } from './metrics';
import { pipelineStats, type Investor } from './pipeline';
import { runwayWithOptionCash, simulateRunway, type RunwayInput, type RunwayStatus } from './runway';
import type { CapTableInput } from './captable';

/** The parts of a workspace an update reads. */
export interface UpdateWorkspace {
  company: { name: string; currency: string };
  runway: RunwayInput;
  metrics: MetricsInput;
  pipeline: { roundName?: string; target: number | null; investors: Investor[] };
  /** The cap table's option grants: the cash from exercises is added to the cash in the bank (as the Runway view does). */
  capTable?: Pick<CapTableInput, 'optionGrants'>;
}

/** The words of an update. Every list is optional; an empty one is left out of the text. */
export interface UpdateNarrative {
  /** Label of the period, e.g. "December 2026". Defaults to the month the update is drafted in. */
  period?: string;
  highlights?: string[];
  lowlights?: string[];
  asks?: string[];
  /** What the founder says they will do before the next update ("Hire an AE by January"). */
  goals?: string[];
  /**
   * What became of the goals and asks in the last update recorded as sent, in the founder's words.
   * `number` is the item's place in that update's list (1 = first); items without one are still open.
   */
  followUp?: FollowUp[];
  /** Who signs it, e.g. "Maya". */
  signoff?: string;
}

export type FollowUpKind = 'goal' | 'ask';
export const FOLLOW_UP_STATUSES = ['done', 'partly', 'not-done', 'dropped'] as const;
export type FollowUpStatus = (typeof FOLLOW_UP_STATUSES)[number];

/** What became of one goal or ask of the last update. */
export interface FollowUp {
  kind: FollowUpKind;
  /** 1-based place in the last update's goals or asks. */
  number: number;
  status: FollowUpStatus;
  /** The founder's words: "Sarah starts January 4", "2 intros came in". */
  note?: string;
}

/** How a status reads in the update: a goal is "done", an ask is "answered". */
export const FOLLOW_UP_LABELS: Record<FollowUpKind, Record<FollowUpStatus, string>> = {
  goal: { done: 'done', partly: 'partly done', 'not-done': 'not done', dropped: 'dropped' },
  ask: { done: 'answered', partly: 'partly answered', 'not-done': 'no answer yet', dropped: 'no longer needed' },
};

/** One goal or ask of the last update, with what became of it (null status: not said yet). */
export interface FollowUpItem {
  kind: FollowUpKind;
  number: number;
  /** The goal or ask as it was sent. */
  text: string;
  status: FollowUpStatus | null;
  /** "done", "answered", ...; null while open. */
  label: string | null;
  note: string;
}

/** The numbers of one update, as they were when it was drafted (and, once sent, as investors read them). */
export interface UpdateFigures {
  /** Calendar month the numbers are for, YYYY-MM (month 1 of the runway). */
  month: string;
  currency: string;
  cash: number;
  /** This month's net burn on the runway plan (negative: cash-flow positive). */
  netBurn: number;
  /** Months of runway, or null when cash does not run out inside the plan. */
  runwayMonths: number | null;
  /** Calendar month cash runs out (YYYY-MM), or null. */
  cashOut: string | null;
  status: RunwayStatus;
  /** Months the runway plan covers (a null cash-out means "not within this many months"). */
  horizonMonths: number;
  mrr: number;
  /** MoM MRR growth in percent; null until new and churned MRR are entered. */
  growthPct: number | null;
  /** Null when not entered. */
  customers: number | null;
  /** Null when it cannot be computed (no burn, or no net new MRR entered). */
  burnMultiple: number | null;
  /** Committed to the current round; null without investors or a target. */
  committed: number | null;
  target: number | null;
  roundName: string | null;
}

/** An update the founder recorded as sent. */
export interface SentUpdate {
  id: string;
  /** The day it was recorded as sent, YYYY-MM-DD. */
  date: string;
  period: string;
  figures: UpdateFigures;
  /** The text as sent, so "what did we tell investors in October?" has an answer. */
  text: string;
  /** The goals and asks as sent, so the next update can say what became of them. */
  goals?: string[];
  asks?: string[];
  /**
   * All the words as recorded (highlights, lowlights, goals, asks, what became of the update before,
   * signoff), so a new draft for the same period starts from them instead of from nothing.
   */
  words?: UpdateNarrative;
  /** Part of the bundled sample company (dropped when the founder adopts the sample). */
  sample?: boolean;
}

export type RowKey = 'cash' | 'netBurn' | 'runway' | 'mrr' | 'growth' | 'customers' | 'burnMultiple' | 'committed';

/** One line of the key numbers: now, at the last update, and the change. */
export interface UpdateRow {
  key: RowKey;
  label: string;
  now: string;
  /** At the last recorded update; null without one, or when it did not have this figure. */
  before: string | null;
  /** "+$4.4K (+11.7%)", "1 month earlier"; null when there is nothing to compare. */
  change: string | null;
  /** Whether the change is good news for the company, bad news, or neither. */
  tone: 'good' | 'bad' | 'neutral';
  /** The exact change in the figure's own unit (money, months, points, customers, x); null if none. */
  delta: number | null;
}

export interface UpdateFlag {
  tone: 'warn' | 'good' | 'info';
  text: string;
}

export interface InvestorUpdate {
  period: string;
  figures: UpdateFigures;
  previous: SentUpdate | null;
  /** Days from the previous update to `today`; null without one or without a readable date. */
  daysSince: number | null;
  /** Months between the previous update's month and this one. */
  monthsSince: number | null;
  rows: UpdateRow[];
  /** What investors will notice, worst first. */
  flags: UpdateFlag[];
  subject: string;
  /** The whole email, plain text. */
  text: string;
  /** Narrative lists that are still empty ("highlights", ...). */
  missing: string[];
  /** The last update's goals, then its asks, with what became of each. Empty without them. */
  followUp: FollowUpItem[];
  /** An update already recorded for this same period: recording this one replaces it (it is never the baseline). */
  replaces: SentUpdate | null;
  /** Set when there was no draft: the words and follow-up statuses are those of `replaces`, to edit, not re-answer. */
  startedFrom: SentUpdate | null;
  /** The founder's words as they appear in the update (cleaned; an empty list is left out of the text). */
  highlights: string[];
  lowlights: string[];
  goals: string[];
  asks: string[];
  /** Who signs the update: the founder's signoff, or the company name. */
  signoff: string;
}

const MONTH_NAMES = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

const MONTH_RE = /^(\d{4})-(\d{2})$/;

/** "2026-12" to "December 2026"; anything else is returned as given. */
export function periodLabel(month: string): string {
  const m = MONTH_RE.exec(month);
  if (!m) return month;
  const i = Number(m[2]) - 1;
  return i >= 0 && i < 12 ? `${MONTH_NAMES[i]} ${m[1]}` : month;
}

/** Whole months from `a` to `b` (both YYYY-MM): 2026-11 to 2027-01 is 2. Null if either is unreadable. */
export function monthsBetween(a: string, b: string): number | null {
  const x = MONTH_RE.exec(a);
  const y = MONTH_RE.exec(b);
  if (!x || !y) return null;
  return Number(y[1]) * 12 + Number(y[2]) - (Number(x[1]) * 12 + Number(x[2]));
}

/** Whole days from `a` to `b` (YYYY-MM-DD), by calendar date. */
export function daysBetween(a: string, b: string): number | null {
  const d = (s: string): number | null => {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
    return m ? Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])) / 86_400_000 : null;
  };
  const x = d(a);
  const y = d(b);
  return x === null || y === null ? null : y - x;
}

const given = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

/** The numbers an update reports for `month`, from the same engines the other views use. */
export function updateFigures(ws: UpdateWorkspace, month: string, today?: string): UpdateFigures {
  const currency = ws.company.currency || 'USD';
  const r = simulateRunway({ ...runwayWithOptionCash(ws.runway, ws.capTable), startMonth: month, currency });
  const m = computeMetrics({ ...ws.metrics, currency });
  const metric = (key: string): number | null => m.metrics.find((x) => x.key === key)?.value ?? null;
  const target = given(ws.pipeline.target) && ws.pipeline.target > 0 ? ws.pipeline.target : null;
  const investors = ws.pipeline.investors ?? [];
  const p = pipelineStats(investors, { target, today, currency });
  return {
    month,
    currency,
    cash: r.input.cash,
    netBurn: r.currentNetBurn,
    runwayMonths: r.runwayMonths,
    cashOut: r.cashOutLabel !== null && MONTH_RE.test(r.cashOutLabel) ? r.cashOutLabel : null,
    status: r.status,
    horizonMonths: r.input.horizonMonths,
    mrr: Math.max(0, given(ws.metrics.mrr) ? ws.metrics.mrr : 0),
    growthPct: metric('growth'),
    customers: given(ws.metrics.customers) ? ws.metrics.customers : null,
    burnMultiple: metric('burnMultiple'),
    committed: investors.length > 0 || target !== null ? p.committed : null,
    target,
    roundName: ws.pipeline.roundName?.trim() || null,
  };
}

const plural = (n: number, one: string, many = `${one}s`): string => `${n} ${Math.abs(n) === 1 ? one : many}`;

/** "+$4.4K", "-$130K", "no change". */
function moneyChange(d: number, currency: string): string {
  if (fmtMoney(Math.abs(d), currency) === fmtMoney(0, currency)) return 'no change';
  return d > 0 ? `+${fmtMoney(d, currency)}` : fmtMoney(d, currency);
}

/** ", +11.7%" of the earlier value; empty when that was 0 or the change rounds to 0.0%. Past 1,000%: ", over 1,000%". */
function relChange(now: number, before: number): string {
  if (before === 0) return '';
  const pct = ((now - before) / Math.abs(before)) * 100;
  if (Math.abs(pct) > RATIO_CEILING) return `, ${fmtPct(pct)}`;
  const s = toFixedSigned(pct, 1);
  return Number(s) === 0 ? '' : `, ${pct > 0 ? '+' : ''}${s}%`;
}

/** "+2.0 points", "-5.0 points", or "over 1,000 points" / "below -1,000 points" past the ceiling. */
function pointsChange(delta: number): string {
  return Math.abs(delta) > RATIO_CEILING ? fmtRatio(delta, ' points', 1) : `${delta > 0 ? '+' : ''}${toFixedSigned(delta, 1)} points`;
}

/** "+0.25x", "-0.25x", or "over 1,000x" / "below -1,000x" past the ceiling. */
function multipleChange(delta: number): string {
  return Math.abs(delta) > RATIO_CEILING ? fmtRatio(delta, 'x', 2) : `${delta > 0 ? '+' : ''}${toFixedSigned(delta, 2)}x`;
}

const burnText = (n: number, c: string): string => (n < 0 ? `cash-flow positive by ${fmtMoney(-n, c)}/month` : `${fmtMoney(n, c)}/month`);

/** The runway line: "13.3 months, cash out in January 2028", "profitable", "no cash-out within 36 months". */
export function runwayText(f: Pick<UpdateFigures, 'runwayMonths' | 'cashOut' | 'status' | 'horizonMonths'>): string {
  if (f.runwayMonths !== null && f.cashOut) return `${toFixedSigned(f.runwayMonths, 1)} months, cash out in ${periodLabel(f.cashOut)}`;
  if (f.status === 'profitable') return 'profitable';
  if (f.status === 'default-alive') return 'default alive, breakeven before the cash runs out';
  if (f.status === 'not-started') return 'not set up';
  return `no cash-out within ${f.horizonMonths} months`;
}

function committedText(f: UpdateFigures): string {
  const c = f.currency;
  if (f.committed === null) return '';
  // Stated amounts (cheques, the round's target) never read "$0" when they are not 0 (optimize call 10).
  if (f.target === null) return `${fmtAmount(f.committed, c)} committed`;
  return `${fmtAmount(f.committed, c)} committed of ${fmtAmount(f.target, c)} (${fmtProgressPct((f.committed / f.target) * 100)})`;
}

/** Compares one update's figures with the previous one's. Money changes are left out across a currency change. */
export function updateRows(now: UpdateFigures, before: UpdateFigures | null): UpdateRow[] {
  const c = now.currency;
  const sameCurrency = before !== null && before.currency === now.currency;
  const rows: UpdateRow[] = [];
  const money = (key: RowKey, label: string, a: number, b: number | null, betterUp: boolean, show: (n: number, cur: string) => string): void => {
    const comparable = b !== null && sameCurrency;
    const d = comparable ? a - b : null;
    const unchanged = d === null || moneyChange(d, c) === 'no change';
    rows.push({
      key,
      label,
      now: show(a, c),
      before: b === null || before === null ? null : show(b, before.currency),
      change: d === null ? null : `${moneyChange(d, c)}${unchanged ? '' : relChange(a, b!)}`,
      tone: unchanged ? 'neutral' : (d! > 0) === betterUp ? 'good' : 'bad',
      delta: d,
    });
  };

  money('cash', 'Cash in bank', now.cash, before ? before.cash : null, true, fmtMoney);
  money('netBurn', 'Net burn', now.netBurn, before ? before.netBurn : null, false, burnText);

  // Runway: the change investors track is the cash-out month, not the months left (a month later,
  // one month less of runway with the same cash-out month is on plan).
  {
    let change: string | null = null;
    let tone: UpdateRow['tone'] = 'neutral';
    let delta: number | null = null;
    if (before) {
      if (now.cashOut && before.cashOut) {
        delta = monthsBetween(before.cashOut, now.cashOut);
        if (delta !== null) {
          change = delta === 0 ? 'same cash-out month' : `${plural(Math.abs(delta), 'month')} ${delta < 0 ? 'earlier' : 'later'}`;
          tone = delta < 0 ? 'bad' : delta > 0 ? 'good' : 'neutral';
        }
      } else if (now.cashOut && !before.cashOut) {
        change = 'no cash-out in the last update';
        tone = 'bad';
      } else if (!now.cashOut && before.cashOut) {
        change = 'no longer runs out';
        tone = 'good';
      }
    }
    rows.push({ key: 'runway', label: 'Runway', now: runwayText(now), before: before ? runwayText(before) : null, change, tone, delta });
  }

  money('mrr', 'MRR', now.mrr, before ? before.mrr : null, true, fmtMoney);

  {
    const b = before?.growthPct ?? null;
    const a = now.growthPct;
    const delta = a !== null && b !== null ? a - b : null;
    const flat = delta === null || Number(toFixedSigned(delta, 1)) === 0;
    rows.push({
      key: 'growth',
      label: 'MoM MRR growth',
      now: a === null ? 'not entered' : fmtPct(a),
      before: before ? (b === null ? 'not entered' : fmtPct(b)) : null,
      change: delta === null ? null : flat ? 'no change' : pointsChange(delta),
      tone: flat ? 'neutral' : delta! > 0 ? 'good' : 'bad',
      delta,
    });
  }

  if (now.customers !== null || before?.customers != null) {
    const a = now.customers;
    const b = before?.customers ?? null;
    const delta = a !== null && b !== null ? a - b : null;
    rows.push({
      key: 'customers',
      label: 'Customers',
      now: a === null ? 'not entered' : fmtNum(a),
      before: before ? (b === null ? 'not entered' : fmtNum(b)) : null,
      change: delta === null ? null : Math.round(delta) === 0 ? 'no change' : `${delta > 0 ? '+' : ''}${fmtNum(delta)}`,
      tone: delta === null || Math.round(delta) === 0 ? 'neutral' : delta > 0 ? 'good' : 'bad',
      delta,
    });
  }

  if (now.burnMultiple !== null || before?.burnMultiple != null) {
    const a = now.burnMultiple;
    const b = before?.burnMultiple ?? null;
    const delta = a !== null && b !== null ? a - b : null;
    const flat = delta === null || Number(toFixedSigned(delta, 2)) === 0;
    rows.push({
      key: 'burnMultiple',
      label: 'Burn multiple',
      now: a === null ? 'n/a' : fmtRatio(a, 'x', 2),
      before: before ? (b === null ? 'n/a' : fmtRatio(b, 'x', 2)) : null,
      change: delta === null ? null : flat ? 'no change' : multipleChange(delta),
      // A lower burn multiple is better.
      tone: flat ? 'neutral' : delta! < 0 ? 'good' : 'bad',
      delta,
    });
  }

  if (now.committed !== null) {
    const b = before && sameCurrency ? before.committed : null;
    const d = b !== null ? now.committed - b : null;
    const unchanged = d === null || moneyChange(d, c) === 'no change';
    rows.push({
      key: 'committed',
      label: now.roundName ?? 'Fundraising',
      now: committedText(now),
      before: before ? (before.committed === null ? 'not tracked' : committedText(before)) : null,
      change: d === null ? null : unchanged ? 'no change' : `${moneyChange(d, c)} committed`,
      tone: unchanged ? 'neutral' : d! > 0 ? 'good' : 'bad',
      delta: d,
    });
  }
  return rows;
}

/**
 * What investors will notice, worst first. `recorded`: some update is already recorded (for this same period,
 * so it is not `prev`); then "no update recorded yet" would contradict the note that says it is.
 */
export function updateFlags(now: UpdateFigures, prev: SentUpdate | null, today?: string, recorded = false): UpdateFlag[] {
  const flags: UpdateFlag[] = [];
  const c = now.currency;
  if (!prev) {
    if (!recorded) flags.push({ tone: 'info', text: 'No update recorded yet. Record this one as sent, and the next update shows what changed since.' });
  } else {
    const before = prev.figures;
    const since = `since your ${prev.period} update`;
    if (now.cashOut && before.cashOut) {
      const d = monthsBetween(before.cashOut, now.cashOut);
      if (d !== null && d < 0) {
        flags.push({
          tone: 'warn',
          text: `Cash-out moved ${plural(-d, 'month')} earlier ${since}: ${periodLabel(before.cashOut)} then, ${periodLabel(now.cashOut)} now. Investors compare this with what you told them; say why (new hires, higher costs, slower revenue) and what you will do.`,
        });
      } else if (d !== null && d > 0) {
        flags.push({ tone: 'good', text: `Cash-out moved ${plural(d, 'month')} later ${since}: ${periodLabel(before.cashOut)} then, ${periodLabel(now.cashOut)} now.` });
      }
    } else if (now.cashOut && !before.cashOut) {
      flags.push({
        tone: 'warn',
        text: `Your ${prev.period} update showed no cash-out on the plan; now cash runs out in ${periodLabel(now.cashOut)} (${toFixedSigned(now.runwayMonths ?? 0, 1)} months). Investors will ask what changed (new hires, higher costs, slower revenue) and what you will do.`,
      });
    } else if (!now.cashOut && before.cashOut) {
      flags.push({ tone: 'good', text: `Cash no longer runs out on the plan; your ${prev.period} update said ${periodLabel(before.cashOut)}.` });
    }
    if (before.currency === now.currency && now.mrr < before.mrr && fmtMoney(before.mrr - now.mrr, c) !== fmtMoney(0, c)) {
      flags.push({ tone: 'warn', text: `MRR fell by ${fmtMoney(before.mrr - now.mrr, c)}${relChange(now.mrr, before.mrr)} ${since}. Say what happened (churn, a lost customer) before investors ask.` });
    }
    if (before.currency !== now.currency) {
      flags.push({ tone: 'info', text: `Your ${prev.period} update was in ${before.currency}, this one is in ${now.currency}: money figures are not compared.` });
    }
  }
  if (now.runwayMonths !== null && now.runwayMonths < 6) {
    flags.push({ tone: 'warn', text: `Under 6 months of runway (${toFixedSigned(now.runwayMonths, 1)}). Say how you will extend it: a raise usually takes 3 to 6 months.` });
  }
  const days = prev && today ? daysBetween(prev.date, today) : null;
  if (days !== null && days > 45) {
    flags.push({ tone: 'info', text: `Your last recorded update went out ${plural(days, 'day')} ago (${prev!.date}). Monthly updates keep investors ready to help.` });
  }
  if (days !== null && days >= 0 && days < 7 && prev && monthsBetween(prev.figures.month, now.month) === 0) {
    flags.push({ tone: 'info', text: `You recorded an update ${days === 0 ? 'today' : `${plural(days, 'day')} ago`}; this one is compared with it.` });
  }
  const order = { warn: 0, good: 1, info: 2 } as const;
  return flags.map((f, i) => ({ f, i })).sort((a, b) => order[a.f.tone] - order[b.f.tone] || a.i - b.i).map(({ f }) => f);
}

const clean = (list: string[] | undefined): string[] =>
  (list ?? []).map((s) => (typeof s === 'string' ? s.replace(/\s+/g, ' ').trim() : '')).filter((s) => s.length > 0);

/** The previous update's goals, then its asks, each with the latest status given for it. */
export function followUpItems(previous: Pick<SentUpdate, 'goals' | 'asks'> | null, given: FollowUp[] | undefined): FollowUpItem[] {
  if (!previous) return [];
  const byKey = new Map<string, FollowUp>();
  for (const f of given ?? []) {
    if (f && (f.kind === 'goal' || f.kind === 'ask') && (FOLLOW_UP_STATUSES as readonly string[]).includes(f.status)) byKey.set(`${f.kind}:${f.number}`, f);
  }
  const items: FollowUpItem[] = [];
  for (const kind of ['goal', 'ask'] as const) {
    clean(kind === 'goal' ? previous.goals : previous.asks).forEach((text, i) => {
      const f = byKey.get(`${kind}:${i + 1}`);
      const note = f && typeof f.note === 'string' ? f.note.replace(/\s+/g, ' ').trim() : '';
      items.push({ kind, number: i + 1, text, status: f ? f.status : null, label: f ? FOLLOW_UP_LABELS[kind][f.status] : null, note: f ? note : '' });
    });
  }
  return items;
}

/** "Hire an AE by January: done. Sarah starts January 4." */
export function followUpLine(f: FollowUpItem): string {
  const what = f.text.replace(/[\s.;:,!]+$/, '');
  return `${what}: ${f.label ?? 'no status yet'}${f.note ? `. ${f.note}` : ''}`;
}

/** The open items as one short list for a sentence: "a; b; and 2 more". */
function shortList(items: FollowUpItem[]): string {
  const shown = items.slice(0, 3).map((f) => f.text.replace(/[\s.;:,!]+$/, ''));
  return `${shown.join('; ')}${items.length > 3 ? `; and ${items.length - 3} more` : ''}`;
}

/** Told when "record as sent" is asked for an update with no words (the founder's words are the update). */
export const NOTHING_TO_RECORD =
  'Nothing to record yet: this update has no words. Fill in at least one of highlights, lowlights, goals for next month or asks (what the founder said about the month), then record it as sent.';

/** Whether an update has any of the founder's words: highlights, lowlights, goals or asks. */
export function hasWords(n: UpdateNarrative | null | undefined): boolean {
  return [n?.highlights, n?.lowlights, n?.goals, n?.asks].some((l) => clean(l).length > 0);
}

/** "December 2026" and " december  2026" are the same period. */
export function samePeriod(a: string, b: string): boolean {
  const norm = (s: string): string => s.replace(/\s+/g, ' ').trim().toLowerCase();
  return norm(a) === norm(b);
}

/**
 * The update this one is compared with: the most recent one recorded for a different period. A period is
 * never compared with itself (an update recorded twice for December would show "no change" everywhere).
 */
export function updateBaseline(sent: SentUpdate[], period: string): SentUpdate | null {
  for (let i = sent.length - 1; i >= 0; i--) if (!samePeriod(sent[i]!.period, period)) return sent[i]!;
  return null;
}

/** Adds an update recorded as sent; one already recorded for the same period is replaced (and returned). */
export function addSentUpdate(sent: SentUpdate[], entry: SentUpdate): { sent: SentUpdate[]; replaced: SentUpdate | null } {
  const same = sent.filter((x) => samePeriod(x.period, entry.period));
  return { sent: [...sent.filter((x) => !samePeriod(x.period, entry.period)), entry], replaced: same.length ? same[same.length - 1]! : null };
}

/** The most recent update recorded for `period` (the sample's never counts as the founder's). */
function recordedFor(sent: SentUpdate[], period: string): SentUpdate | null {
  return [...sent].reverse().find((x) => !x.sample && samePeriod(x.period, period)) ?? null;
}

/** The words of a recorded update, as a draft (older records kept only their goals and asks). */
export function recordedNarrative(u: SentUpdate): UpdateNarrative {
  const w = u.words ?? { goals: u.goals, asks: u.asks };
  const out: UpdateNarrative = {};
  if (w.period?.trim()) out.period = w.period;
  for (const k of ['highlights', 'lowlights', 'goals', 'asks'] as const) {
    const l = clean(w[k]);
    if (l.length) out[k] = l;
  }
  if (w.followUp?.length) out.followUp = w.followUp.map((f) => ({ ...f }));
  if (w.signoff?.trim()) out.signoff = w.signoff;
  return out;
}

/**
 * The draft to edit for `month`: the saved draft, or, when there is none and this month's update is
 * already recorded, that update's words and follow-up statuses (so the founder edits instead of re-answering).
 */
export function workingDraft(updates: { draft?: UpdateNarrative | null; sent?: SentUpdate[] } | null | undefined, month: string): UpdateNarrative | null {
  if (updates?.draft) return updates.draft;
  const rec = recordedFor(updates?.sent ?? [], periodLabel(month));
  return rec ? recordedNarrative(rec) : null;
}

/** Builds the update for `month` (YYYY-MM) against the most recent sent update in `sent` for another period. */
export function buildInvestorUpdate(
  ws: UpdateWorkspace,
  opts: { month: string; today?: string; narrative?: UpdateNarrative | null; sent?: SentUpdate[] },
): InvestorUpdate {
  const figures = updateFigures(ws, opts.month, opts.today);
  const sent = opts.sent ?? [];
  // No draft, but this period's update is already recorded: start from its words and follow-up statuses.
  const startedFrom = opts.narrative ? null : recordedFor(sent, periodLabel(opts.month));
  const narrative = opts.narrative ?? (startedFrom ? recordedNarrative(startedFrom) : {});
  const period = narrative.period?.trim() || periodLabel(opts.month);
  const previous = updateBaseline(sent, period);
  const replaces = [...sent].reverse().find((x) => samePeriod(x.period, period)) ?? null;
  const rows = updateRows(figures, previous ? previous.figures : null);
  const flags = updateFlags(figures, previous, opts.today, replaces !== null);
  if (replaces) {
    flags.push({
      tone: 'info',
      text: `You already recorded your ${replaces.period} update on ${replaces.date}. Recording this one replaces it; it is compared with ${previous ? `your ${previous.period} update` : 'nothing, as no earlier update is recorded'}.`,
    });
  }
  const followUp = followUpItems(previous, narrative.followUp);
  const open = followUp.filter((f) => f.status === null);
  if (previous && open.length) {
    const goals = open.filter((f) => f.kind === 'goal').length;
    const asks = open.length - goals;
    const what = [goals ? plural(goals, 'goal') : '', asks ? plural(asks, 'ask') : ''].filter(Boolean).join(' and ');
    // Placed after the warnings about the numbers, before the notes.
    const at = flags.findIndex((f) => f.tone !== 'warn');
    flags.splice(at < 0 ? flags.length : at, 0, {
      tone: 'warn',
      text: `${what} from your ${previous.period} update ${open.length === 1 ? 'has' : 'have'} no status yet: ${shortList(open)}. Investors remember what you said you would do and what you asked for; say what became of each.`,
    });
  }
  const company = ws.company.name?.trim() || 'Our company';
  const subject = `${company} investor update, ${period}`;

  const highlights = clean(narrative.highlights);
  const lowlights = clean(narrative.lowlights);
  const asks = clean(narrative.asks);
  const goals = clean(narrative.goals);
  const missing = [highlights.length ? '' : 'highlights', lowlights.length ? '' : 'lowlights', goals.length ? '' : 'goals', asks.length ? '' : 'asks'].filter(Boolean);

  const lines: string[] = [`Subject: ${subject}`, '', 'Hi all,', ''];
  lines.push(previous ? `Key numbers (change since our ${previous.period} update):` : 'Key numbers:');
  for (const r of rows) {
    if (r.key === 'growth' && r.now === 'not entered') continue;
    if (r.key === 'customers' && r.now === 'not entered') continue;
    if (r.key === 'burnMultiple' && r.now === 'n/a') continue;
    lines.push(`- ${r.label}: ${r.now}${r.change && r.change !== 'no change' ? ` (${r.change})` : ''}`);
  }
  const section = (title: string, items: string[]): void => {
    if (!items.length) return;
    lines.push('', `${title}:`, ...items.map((s) => `- ${s}`));
  };
  if (previous) {
    section(`Goals from our ${previous.period} update`, followUp.filter((f) => f.kind === 'goal' && f.status !== null).map(followUpLine));
    section(`Asks from our ${previous.period} update`, followUp.filter((f) => f.kind === 'ask' && f.status !== null).map(followUpLine));
  }
  section('Highlights', highlights);
  section('Lowlights', lowlights);
  section('Goals for next month', goals);
  section('Asks', asks);
  lines.push('', 'Thank you,', narrative.signoff?.trim() || company);

  const daysSince = previous && opts.today ? daysBetween(previous.date, opts.today) : null;
  const monthsSince = previous ? monthsBetween(previous.figures.month, opts.month) : null;
  return {
    period,
    figures,
    previous,
    daysSince,
    monthsSince,
    rows,
    flags,
    subject,
    text: lines.join('\n'),
    missing,
    followUp,
    replaces,
    startedFrom,
    highlights,
    lowlights,
    goals,
    asks,
    signoff: narrative.signoff?.trim() || company,
  };
}

/** The sample company's last investor update, as the sample file describes it: last month's numbers. */
export interface SampleLastUpdate {
  runway: RunwayInput;
  metrics: MetricsInput;
  pipeline: { target: number | null; committed: number };
  narrative: UpdateNarrative;
}

const pad2 = (n: number): string => String(n).padStart(2, '0');

/**
 * The sample company's update for last calendar month, on the day of that month that matches `now`
 * (at most the 28th, local time), so the sample always has a baseline about a month old. Its figures
 * and text come from the same engine as any update, applied to the sample's numbers as they were then.
 */
export function sampleSentUpdate(company: { name: string; currency: string }, roundName: string | undefined, last: SampleLastUpdate, now: Date): SentUpdate {
  const then = new Date(now.getFullYear(), now.getMonth() - 1, Math.min(now.getDate(), 28));
  const month = `${then.getFullYear()}-${pad2(then.getMonth() + 1)}`;
  const date = `${month}-${pad2(then.getDate())}`;
  const investors: Investor[] =
    last.pipeline.committed > 0 ? [{ id: 'sample-committed', name: 'Committed investors', stage: 'committed', checkSize: last.pipeline.committed }] : [];
  const built = buildInvestorUpdate(
    { company, runway: last.runway, metrics: last.metrics, pipeline: { roundName, target: last.pipeline.target, investors } },
    { month, today: date, narrative: last.narrative, sent: [] },
  );
  return { id: 'update-sample-1', date, period: built.period, figures: built.figures, text: built.text, ...sentLists(last.narrative), sample: true };
}

/** The goals and asks to keep with an update recorded as sent (left out when empty). */
export function sentLists(n: UpdateNarrative | null | undefined): Pick<SentUpdate, 'goals' | 'asks' | 'words'> {
  const out: Pick<SentUpdate, 'goals' | 'asks' | 'words'> = {};
  const goals = clean(n?.goals);
  const asks = clean(n?.asks);
  if (goals.length) out.goals = goals;
  if (asks.length) out.asks = asks;
  // Every word as recorded, so a new draft for the same period starts from them.
  if (n) {
    const words = recordedNarrative({ words: n } as SentUpdate);
    if (Object.keys(words).length) out.words = words;
  }
  return out;
}
