/**
 * A large, realistic-shaped workspace for size and performance checks: 200 shareholders,
 * 12 SAFEs and a priced round; a 60-month runway with 40 hires, 30 one-offs and 2 raises;
 * 300 investors with notes. About 165 KB as compact JSON.
 */
export function largeWorkspace() {
  const stages = ['target', 'contacted', 'meeting', 'diligence', 'term-sheet', 'committed', 'passed'] as const;
  return {
    version: 1 as const,
    isSample: false,
    company: { name: 'Bigco', currency: 'USD', stage: 'Series A' },
    runway: {
      cash: 4_000_000,
      monthlyRevenue: 120_000,
      revenueGrowthPct: 5,
      grossMarginPct: 78,
      monthlyPayroll: 300_000,
      monthlyOpex: 80_000,
      opexGrowthPct: 1,
      hires: Array.from({ length: 40 }, (_, i) => ({ month: 1 + (i % 60), title: `Hire ${i + 1}`, monthlyCost: 12_000 + i * 100 })),
      raises: [
        { month: 12, amount: 8_000_000, label: 'Series A' },
        { month: 36, amount: 20_000_000, label: 'Series B' },
      ],
      oneOffs: Array.from({ length: 30 }, (_, i) => ({ month: 1 + ((i * 2) % 60), amount: 10_000 + i * 500, label: `One-off ${i + 1}` })),
      horizonMonths: 60,
    },
    capTable: {
      holders: Array.from({ length: 200 }, (_, i) => ({
        id: `h-${i}`,
        name: i < 2 ? `Founder ${i + 1}` : `Holder ${i + 1}`,
        kind: i < 2 ? 'founder' : i % 5 === 0 ? 'advisor' : 'employee',
        shares: i < 2 ? 4_000_000 : 5_000 + i * 37,
      })),
      optionsGranted: 900_000,
      optionPoolAvailable: 1_100_000,
      safes: Array.from({ length: 12 }, (_, i) => ({
        id: `s-${i}`,
        investor: `SAFE investor ${i + 1}`,
        amount: 100_000 + i * 25_000,
        kind: i % 3 === 0 ? 'pre-money' : 'post-money',
        ...(i % 4 === 3 ? {} : { cap: 8_000_000 + i * 1_000_000 }),
        discountPct: i % 2 ? 20 : 0,
      })),
      round: { name: 'Series A', investor: 'Lead', preMoney: 40_000_000, investment: 10_000_000, targetPoolPct: 12 },
    },
    metrics: {
      mrr: 120_000,
      newMrr: 9_000,
      expansionMrr: 2_000,
      churnedMrr: 2_500,
      contractionMrr: 500,
      customers: 300,
      newCustomers: 25,
      salesMarketingSpend: 90_000,
      grossMarginPct: 78,
      netBurn: 260_000,
    },
    pipeline: {
      roundName: 'Series A',
      target: 10_000_000,
      investors: Array.from({ length: 300 }, (_, i) => ({
        id: `inv-${i}`,
        name: `Investor ${i + 1}`,
        firm: `Firm ${i % 40}`,
        stage: stages[i % 7],
        checkSize: 250_000 + (i % 9) * 50_000,
        lastContact: '2026-11-20',
        nextStep: 'Send the updated data room and the Q3 metrics deck',
        nextStepBy: '2026-12-20',
        notes:
          'Met at the seed summit. Interested in vertical SaaS, wants to see net revenue retention above 110% and a clear path to 3M ARR within 18 months.',
        intro: 'Warm intro via a portfolio founder',
        createdAt: '2026-10-01T10:00:00.000Z',
        updatedAt: '2026-11-20T10:00:00.000Z',
      })),
    },
    updatedAt: '2026-12-01T00:00:00.000Z',
  };
}
