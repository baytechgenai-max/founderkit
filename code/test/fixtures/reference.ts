/**
 * Independent reference calculations for the real-data tests.
 *
 * Nothing here imports the engine. Each function is written from first principles
 * (closed-form algebra, not iteration) so that a bug in `code/src` cannot be copied
 * into the expected numbers:
 *
 * - Cap table: YC post-money SAFE definitions (Safe Price = Post-Money Valuation Cap /
 *   Company Capitalization; Discount Price = round price x (1 - discount); the SAFE
 *   takes whichever gives more shares), with a priced round whose pre-money covers the
 *   converted SAFEs and the post-round option pool ("pool shuffle").
 * - Runway: geometric-series sums for revenue and opex, step sums for payroll, so cash
 *   at the end of any month comes from one formula instead of a month-by-month loop.
 */

// ---------------------------------------------------------------------------
// Cap table
// ---------------------------------------------------------------------------

export interface RefSafe {
  investor: string;
  amount: number;
  cap: number;
  discountPct: number;
}

export interface RefCapInput {
  /** Issued shares + granted options + unissued pool, before anything converts. */
  fullyDilutedBefore: number;
  poolAvailable: number;
  safes: RefSafe[];
  round: { preMoney: number; investment: number; targetPoolPct: number } | null;
}

export interface RefCapResult {
  /** Company Capitalization for the SAFE cap price: everything before the round plus all SAFE shares. */
  companyCap: number;
  safeShares: number[];
  safeBasis: Array<'cap' | 'discount'>;
  price: number | null;
  poolTopUp: number;
  newInvestorShares: number;
  postFD: number;
}

/**
 * Closed-form solve for post-money SAFEs that each convert either at their cap or at
 * the discount price. The caller states which basis each SAFE uses (`basis`); the
 * function then checks that the stated basis really is the cheaper one, so a wrong
 * guess fails loudly instead of producing a plausible wrong number.
 *
 * Algebra (F = fully diluted before, A = unissued pool, t = target pool, I = investment,
 * Post = pre + I, f_i = amount_i / cap_i for cap SAFEs, k_j = amount_j / (Post (1 - d_j))
 * for discount SAFEs, D = 1 - t - I / Post):
 *
 *   companyCap = (F + Sd) / (1 - Sum f_i)          cap SAFEs own f_i of companyCap
 *   postFD     = (companyCap - A) / D              pool after = t postFD, investor = I/Post of postFD
 *   Sd         = Sum k_j * postFD                  discount SAFE shares = amount / (p (1 - d)), p = Post / postFD
 *
 *   => Sd = K (F - A (1 - Fc)) / (D (1 - Fc) - K), with Fc = Sum f_i and K = Sum k_j.
 */
export function referenceCapTable(input: RefCapInput, basis: Array<'cap' | 'discount'>): RefCapResult {
  const F = input.fullyDilutedBefore;
  const A = input.poolAvailable;
  const capIdx = basis.map((b, i) => (b === 'cap' ? i : -1)).filter((i) => i >= 0);
  const discIdx = basis.map((b, i) => (b === 'discount' ? i : -1)).filter((i) => i >= 0);
  const Fc = capIdx.reduce((a, i) => a + input.safes[i]!.amount / input.safes[i]!.cap, 0);

  if (!input.round) {
    if (discIdx.length) throw new Error('reference: a discount needs a priced round');
    const companyCap = F / (1 - Fc);
    const safeShares = input.safes.map((s) => (s.amount / s.cap) * companyCap);
    return { companyCap, safeShares, safeBasis: basis, price: null, poolTopUp: 0, newInvestorShares: 0, postFD: companyCap };
  }

  const { preMoney, investment, targetPoolPct } = input.round;
  const post = preMoney + investment;
  const t = targetPoolPct / 100;
  const D = 1 - t - investment / post;
  const K = discIdx.reduce((a, j) => a + input.safes[j]!.amount / (post * (1 - input.safes[j]!.discountPct / 100)), 0);
  const Sd = K === 0 ? 0 : (K * (F - A * (1 - Fc))) / (D * (1 - Fc) - K);
  const companyCap = (F + Sd) / (1 - Fc);
  const postFD = (companyCap - A) / D;
  const price = post / postFD;
  const safeShares = input.safes.map((s, i) =>
    basis[i] === 'cap' ? (s.amount / s.cap) * companyCap : s.amount / (price * (1 - s.discountPct / 100)),
  );

  // The stated basis must be the one that gives the SAFE the most shares.
  input.safes.forEach((s, i) => {
    const capPrice = s.cap / companyCap;
    const discountPrice = price * (1 - s.discountPct / 100);
    const want = capPrice <= discountPrice ? 'cap' : 'discount';
    if (want !== basis[i]) throw new Error(`reference: ${s.investor} converts at ${want}, not ${basis[i]}`);
  });

  return {
    companyCap,
    safeShares,
    safeBasis: basis,
    price,
    poolTopUp: t * postFD - A,
    newInvestorShares: investment / price,
    postFD,
  };
}

// ---------------------------------------------------------------------------
// Pre-money SAFEs (YC pre-money safe, 2013-2018 form)
// ---------------------------------------------------------------------------

/**
 * Pre-money SAFEs that all convert at their cap, plus a priced round with a pool top-up.
 * The pre-money safe's Company Capitalization excludes every SAFE but includes the pool
 * "created or increased in connection with the Equity Financing", so with g_i = amount_i / cap_i:
 *
 *   SAFE_i shares = g_i (F + T)                      T = pool top-up
 *   preFD  = F + G (F + T) + T = (1 + G)(F + T)      G = Sum g_i
 *   postFD = preFD / (1 - I / Post),  T = t postFD - A
 *   => postFD = (1 + G)(F - A) / (1 - I / Post - t (1 + G))
 */
export function referencePreMoneyCapTable(
  F: number,
  A: number,
  safes: Array<{ amount: number; cap: number }>,
  round: { preMoney: number; investment: number; targetPoolPct: number },
) {
  const G = safes.reduce((a, s) => a + s.amount / s.cap, 0);
  const post = round.preMoney + round.investment;
  const t = round.targetPoolPct / 100;
  const postFD = ((1 + G) * (F - A)) / (1 - round.investment / post - t * (1 + G));
  const poolTopUp = t * postFD - A;
  const price = post / postFD;
  const safeShares = safes.map((s) => (s.amount / s.cap) * (F + poolTopUp));
  safes.forEach((s) => {
    if (s.cap / (F + poolTopUp) > price) throw new Error('reference: a pre-money SAFE would convert at the round price');
  });
  return { postFD, poolTopUp, price, safeShares, newInvestorShares: round.investment / price };
}

// ---------------------------------------------------------------------------
// Runway
// ---------------------------------------------------------------------------

export interface RefRunwayInput {
  cash: number;
  monthlyRevenue: number;
  revenueGrowthPct: number;
  grossMarginPct: number;
  monthlyPayroll: number;
  monthlyOpex: number;
  opexGrowthPct: number;
  hires: Array<{ month: number; monthlyCost: number }>;
  raises: Array<{ month: number; amount: number }>;
  oneOffs: Array<{ month: number; amount: number }>;
}

/** Sum of x * (1 + g)^(j - 1) for j = 1..m. */
const geomSum = (x: number, gPct: number, m: number): number => {
  const g = gPct / 100;
  return g === 0 ? x * m : (x * (Math.pow(1 + g, m) - 1)) / g;
};

const eventsThrough = (list: Array<{ month: number; amount: number }>, m: number): number =>
  list.filter((e) => e.month <= m).reduce((a, e) => a + e.amount, 0);

/** Cumulative payroll for months 1..m: base payroll every month, each hire from its start month on. */
const payrollThrough = (p: RefRunwayInput, m: number): number =>
  p.monthlyPayroll * m + p.hires.reduce((a, h) => a + h.monthlyCost * Math.max(0, m - h.month + 1), 0);

/** Closed-form cash at the end of month m (cash at month 0 is today's cash). */
export function refCashEnd(p: RefRunwayInput, m: number): number {
  if (m === 0) return p.cash;
  const grossProfit = (p.grossMarginPct / 100) * geomSum(p.monthlyRevenue, p.revenueGrowthPct, m);
  const opex = geomSum(p.monthlyOpex, p.opexGrowthPct, m);
  return p.cash + eventsThrough(p.raises, m) - eventsThrough(p.oneOffs, m) - payrollThrough(p, m) - opex + grossProfit;
}

/** One month's figures from the closed forms, by differencing. */
export function refMonth(p: RefRunwayInput, m: number) {
  const revenue = p.monthlyRevenue * Math.pow(1 + p.revenueGrowthPct / 100, m - 1);
  const grossProfit = revenue * (p.grossMarginPct / 100);
  const payroll = payrollThrough(p, m) - payrollThrough(p, m - 1);
  const opex = p.monthlyOpex * Math.pow(1 + p.opexGrowthPct / 100, m - 1);
  const oneOffs = eventsThrough(p.oneOffs, m) - eventsThrough(p.oneOffs, m - 1);
  const raised = eventsThrough(p.raises, m) - eventsThrough(p.raises, m - 1);
  const operatingBurn = payroll + opex - grossProfit;
  return { revenue, grossProfit, payroll, opex, oneOffs, raised, operatingBurn, netBurn: operatingBurn + oneOffs, cashEnd: refCashEnd(p, m) };
}

export interface RefRunwaySummary {
  cashOutMonth: number | null;
  /** Fractional: full months survived plus the share of the cash-out month's burn the cash covers. */
  runwayMonths: number | null;
  breakevenMonth: number | null;
  minCash: number;
  minCashMonth: number;
  endCash: number;
}

export function refRunwaySummary(p: RefRunwayInput, horizon: number): RefRunwaySummary {
  let cashOutMonth: number | null = null;
  let runwayMonths: number | null = null;
  let breakevenMonth: number | null = null;
  let minCash = p.cash;
  let minCashMonth = 0;
  for (let m = 1; m <= horizon; m++) {
    const mo = refMonth(p, m);
    if (cashOutMonth === null && mo.cashEnd < 0) {
      cashOutMonth = m;
      runwayMonths = m - 1 + (refCashEnd(p, m - 1) + mo.raised) / mo.netBurn;
    }
    if (breakevenMonth === null && mo.revenue > 0 && mo.operatingBurn <= 0) breakevenMonth = m;
    if (mo.cashEnd < minCash) {
      minCash = mo.cashEnd;
      minCashMonth = m;
    }
  }
  return { cashOutMonth, runwayMonths, breakevenMonth, minCash, minCashMonth, endCash: refCashEnd(p, horizon) };
}
