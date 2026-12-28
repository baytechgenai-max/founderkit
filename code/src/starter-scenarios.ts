/**
 * Starter scenarios: a small set of named, ready-to-run what-if scenarios over the existing models.
 *
 * Each scenario is one complete workspace section (a cap table, a runway plan or a month of SaaS metrics)
 * an example founder might type in, plus a name, the question it answers and one thing to try in the view.
 * `starter_scenarios` (backend) loads one as an unsaved what-if draft and opens its view, so the existing
 * models (computeCapTable, simulateRunway, computeMetrics) show what FounderKit does with no setup.
 *
 * No maths of its own: the scenarios are plain input data; every number the founder sees is computed by the
 * same model as the saved workspace (the view and the text summaries).
 *
 * Decided in logs/2026-12-28-r47-founder-starter-scenarios.md.
 */
import type { CapTableInput } from './captable';
import type { MetricsInput } from './metrics';
import type { RunwayInput } from './runway';

/** The workspace sections a starter scenario can fill (one section and its view per scenario). */
export const STARTER_SCENARIO_SECTIONS = ['capTable', 'runway', 'metrics'] as const;
export type StarterScenarioSection = (typeof STARTER_SCENARIO_SECTIONS)[number];

/** The fields every starter scenario has: what it is called, what it shows, and how to try it. */
export interface StarterScenarioBase {
  /** Stable id the tool takes: short, lowercase words joined by hyphens. */
  id: string;
  /** Name shown in the list and in the view's note (e.g. "Seed round at $24M pre"). */
  name: string;
  /** The workspace section it replaces in the what-if draft. */
  section: StarterScenarioSection;
  /** One sentence: the numbers and the question they answer. */
  summary: string;
  /** The founder's question, in their own words. */
  question: string;
  /** One thing to try in the view once it is loaded (a field to change, a follow-up question). */
  tryThis: string;
}

/** A starter scenario: its description plus the section it loads (a full cap table, runway plan or metrics month). */
export type StarterScenario =
  | (StarterScenarioBase & { section: 'capTable'; data: CapTableInput })
  | (StarterScenarioBase & { section: 'runway'; data: RunwayInput })
  | (StarterScenarioBase & { section: 'metrics'; data: MetricsInput });

/** What the tool lists and returns about a scenario without the section data (the draft workspace carries that). */
export interface StarterScenarioInfo {
  id: string;
  name: string;
  section: StarterScenarioSection;
  summary: string;
  question: string;
  tryThis: string;
}

/** One scenario as listed (no data): its id, name, section, summary, question and what to try. */
export function starterScenarioInfo(sc: StarterScenario): StarterScenarioInfo {
  return { id: sc.id, name: sc.name, section: sc.section, summary: sc.summary, question: sc.question, tryThis: sc.tryThis };
}

/**
 * The six scenarios, in the order they are listed. All money is USD. The founders and companies are made
 * up; nothing here reads the saved workspace.
 */
const SPECS: readonly StarterScenario[] = [
  {
    id: 'seed-round',
    name: 'Seed round at $24M pre',
    section: 'capTable',
    summary: 'A $6M seed at a $24M pre-money with a 10% option pool top-up, one converting post-money SAFE and two founders.',
    question: 'What happens to our ownership if we raise $6M at $24M pre?',
    tryThis: 'Change the pre-money or the amount in the Round section, then look at what the founders keep.',
    data: {
      holders: [
        { id: 'founder-1', name: 'Alex (CEO)', kind: 'founder', shares: 4_500_000 },
        { id: 'founder-2', name: 'Sam (CTO)', kind: 'founder', shares: 3_500_000 },
        { id: 'advisor-1', name: 'Advisors', kind: 'advisor', shares: 100_000 },
      ],
      optionsGranted: 600_000,
      optionPoolAvailable: 400_000,
      safes: [{ id: 'safe-1', investor: 'Angel SAFE', amount: 500_000, kind: 'post-money', cap: 8_000_000 }],
      round: { name: 'Seed', investor: 'Seed lead', preMoney: 24_000_000, investment: 6_000_000, targetPoolPct: 10 },
    },
  },
  {
    id: 'safe-conversion',
    name: 'SAFE converting in a seed',
    section: 'capTable',
    summary: 'Two founders and two post-money SAFEs convert in a $4M seed at $12M pre with a 10% pool: the $500K at an $8M cap binds at its cap, the $1M at a $12M cap with a 20% discount at its discount.',
    question: 'What do our SAFEs convert into when the seed closes at $12M pre?',
    tryThis: 'Change the pre-money in the Round section to $24M and watch which SAFE price binds.',
    data: {
      holders: [
        { id: 'founder-1', name: 'Alex (CEO)', kind: 'founder', shares: 4_500_000 },
        { id: 'founder-2', name: 'Sam (CTO)', kind: 'founder', shares: 4_500_000 },
      ],
      safes: [
        { id: 'safe-1', investor: 'Angel SAFE', amount: 500_000, kind: 'post-money', cap: 8_000_000 },
        { id: 'safe-2', investor: 'Bridge SAFE', amount: 1_000_000, kind: 'post-money', cap: 12_000_000, discountPct: 20 },
      ],
      round: { name: 'Seed', investor: 'Seed lead', preMoney: 12_000_000, investment: 4_000_000, targetPoolPct: 10 },
    },
  },
  {
    id: 'two-round-path',
    name: 'Seed now, Series A later',
    section: 'capTable',
    summary: 'Two founders raise a $4M seed at $16M pre and then a $10M Series A at $40M pre, with a 10% pool at each round: how far the founders\' stake falls.',
    question: 'What do we own after a seed and then a Series A?',
    tryThis: 'Change the Series A pre-money under Later rounds and see how the founders\' final stake moves.',
    data: {
      holders: [
        { id: 'founder-1', name: 'Alex (CEO)', kind: 'founder', shares: 5_000_000 },
        { id: 'founder-2', name: 'Sam (CTO)', kind: 'founder', shares: 4_000_000 },
      ],
      round: { name: 'Seed', investor: 'Seed lead', preMoney: 16_000_000, investment: 4_000_000, targetPoolPct: 10 },
      laterRounds: [{ name: 'Series A', investor: 'Series A lead', preMoney: 40_000_000, investment: 10_000_000, targetPoolPct: 10 }],
    },
  },
  {
    id: 'hire-two-engineers',
    name: 'Hiring two engineers',
    section: 'runway',
    summary: 'A company with $1.5M in the bank, $42K monthly revenue growing 6% a month and $155K of monthly costs hires two senior engineers at $16K a month each, in months 2 and 4.',
    question: 'How much runway does hiring two engineers cost us?',
    tryThis: 'Change the start month or the salary of a hire and watch the cash-out month move.',
    data: {
      cash: 1_500_000,
      monthlyRevenue: 42_000,
      revenueGrowthPct: 6,
      grossMarginPct: 80,
      monthlyPayroll: 130_000,
      monthlyOpex: 25_000,
      opexGrowthPct: 1,
      hires: [
        { id: 'hire-1', month: 2, title: 'Senior engineer', monthlyCost: 16_000 },
        { id: 'hire-2', month: 4, title: 'Senior engineer', monthlyCost: 16_000 },
      ],
      raises: [],
      oneOffs: [],
      horizonMonths: 36,
    },
  },
  {
    id: 'bridge-raise',
    name: 'Bridge round extends runway',
    section: 'runway',
    summary: 'A company with $600K in the bank, $55K monthly revenue growing 10% a month and $170K of monthly costs adds one $13K a month hire and a $1.5M bridge round in month 4.',
    question: 'Does a $1.5M bridge in month 4 keep us alive past the next year?',
    tryThis: 'Move the bridge month or change its size and see when the cash runs out.',
    data: {
      cash: 600_000,
      monthlyRevenue: 55_000,
      revenueGrowthPct: 10,
      grossMarginPct: 80,
      monthlyPayroll: 140_000,
      monthlyOpex: 30_000,
      opexGrowthPct: 1,
      hires: [{ id: 'hire-1', month: 3, title: 'Account executive', monthlyCost: 13_000 }],
      raises: [{ id: 'raise-1', month: 4, amount: 1_500_000, label: 'Bridge round' }],
      oneOffs: [],
      horizonMonths: 36,
    },
  },
  {
    id: 'saas-scorecard',
    name: 'SaaS metrics scorecard',
    section: 'metrics',
    summary: 'One month of SaaS numbers: $50K MRR, $6K of new and $1.8K of churned MRR, 120 customers and $35K of sales and marketing spend.',
    question: 'How healthy do our SaaS metrics look this month?',
    tryThis: 'Change churn or the sales and marketing spend and see which grades move.',
    data: {
      mrr: 50_000,
      newMrr: 6_000,
      expansionMrr: 1_200,
      churnedMrr: 1_800,
      contractionMrr: 400,
      customers: 120,
      newCustomers: 12,
      salesMarketingSpend: 35_000,
      grossMarginPct: 80,
      netBurn: 95_000,
    },
  },
];

/** Every starter scenario, in list order (fresh copies: callers may change them). */
export function starterScenarios(): StarterScenario[] {
  return structuredClone(SPECS) as StarterScenario[];
}

/** The ids of the starter scenarios, in list order (kept as a literal so the frontend bundle drops this module; a test checks it equals the list). */
export const STARTER_SCENARIO_IDS: readonly string[] = ['seed-round', 'safe-conversion', 'two-round-path', 'hire-two-engineers', 'bridge-raise', 'saas-scorecard'];

/**
 * One starter scenario by id (trimmed, case-insensitive), as a fresh copy, or undefined when there is none.
 * Ids are fixed (`STARTER_SCENARIO_IDS`): no saved workspace is read.
 */
export function starterScenario(id: string): StarterScenario | undefined {
  const key = id.trim().toLowerCase();
  const found = SPECS.find((s) => s.id === key);
  return found ? (structuredClone(found) as StarterScenario) : undefined;
}
