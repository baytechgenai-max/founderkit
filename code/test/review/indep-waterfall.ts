/**
 * Independent exit-waterfall calculator, written for the 2026-12-15 review from first principles,
 * before reading `code/src/waterfall.ts`. It shares no code with the engine (no imports from src/).
 *
 * Method: brute force. Every series (and every SAFE in a sale before a priced round) either takes
 * its liquidation claim or converts to common. For every combination of choices the proceeds are
 * split mechanically; the answer is a combination where no series gains by switching on its own
 * (a Nash equilibrium of the conversion choices). With up to ~10 deciders that is 1024 splits.
 *
 * Mechanical split for a fixed set of choices:
 * 1. Claims: each non-converting preferred series claims multiple x invested; each non-converting
 *    pre-round SAFE claims its Purchase Amount (YC safe "Cash-Out Amount"). Claims are paid from the
 *    highest seniority down; within one seniority level pro rata to the claim (pari passu).
 * 2. The rest is shared per as-converted share among: common (incl. granted options, treated as
 *    exercised with no strike), converting series, converting pre-round SAFEs, and participating
 *    non-converting series. A participating series' total (claim + share) stops at cap x invested;
 *    what it cannot take goes pro rata to the others (water-filling).
 * 3. Pre-round SAFE conversion shares (YC Liquidity Price = cap / Liquidity Capitalization):
 *    - post-money: shares = (amount/cap) x LC, where LC = every as-converted share that shares in
 *      step 2 (common, options, converting preferred, all converting SAFEs incl. this one);
 *    - pre-money: shares = (amount/cap) x LCpre, where LCpre is the same set without any SAFE.
 *    Participating preferred that keeps its preference is in both (it also takes as-converted money), unless its cap
 *    is at or below its preference multiple (then it never takes as-converted money; round 13).
 */

export interface PrefClass {
  id: string;
  /** Series key: rows with the same key decide together. */
  series: string;
  shares: number;
  invested: number;
  multiple: number;
  participating: boolean;
  /** Total-return cap as a multiple of invested; Infinity = uncapped (or n/a). */
  cap: number;
  seniority: number;
}

export interface CommonClass {
  id: string;
  shares: number;
}

export interface LiquiditySafe {
  id: string;
  amount: number;
  /** 0 = uncapped: cash-out only. */
  cap: number;
  kind: 'post-money' | 'pre-money';
  seniority: number;
}

export interface Scenario {
  common: CommonClass[];
  preferred: PrefClass[];
  safes?: LiquiditySafe[];
  exit: number;
}

export interface IndepResult {
  payout: Record<string, number>;
  converted: Set<string>;
  /** Number of distinct equilibria (by payout vector) found. */
  equilibria: number;
  /** Every distinct equilibrium payout (several only at exact ties). */
  all: Record<string, number>[];
}

function split(sc: Scenario, conv: Set<string>): Record<string, number> {
  const out: Record<string, number> = {};
  for (const c of sc.common) out[c.id] = 0;
  for (const p of sc.preferred) out[p.id] = 0;
  for (const s of sc.safes ?? []) out[s.id] = 0;

  // 1. claims by seniority
  type Claim = { id: string; amount: number; seniority: number };
  const claims: Claim[] = [];
  for (const p of sc.preferred) {
    if (!conv.has(p.series)) claims.push({ id: p.id, amount: p.multiple * p.invested, seniority: p.seniority });
  }
  for (const s of sc.safes ?? []) {
    if (!conv.has(s.id)) claims.push({ id: s.id, amount: s.amount, seniority: s.seniority });
  }
  let left = sc.exit;
  const levels = [...new Set(claims.map((c) => c.seniority))].sort((a, b) => b - a);
  for (const lv of levels) {
    const at = claims.filter((c) => c.seniority === lv);
    const want = at.reduce((a, c) => a + c.amount, 0);
    if (want <= 0) continue;
    const pay = Math.min(left, want);
    for (const c of at) out[c.id] += (pay * c.amount) / want;
    left -= pay;
  }
  if (left <= 0) return out;

  // 3. as-converted shares
  const sharers: { id: string; shares: number; headroom: number }[] = [];
  for (const c of sc.common) sharers.push({ id: c.id, shares: c.shares, headroom: Infinity });
  for (const p of sc.preferred) {
    if (conv.has(p.series)) sharers.push({ id: p.id, shares: p.shares, headroom: Infinity });
    else if (p.participating) {
      sharers.push({ id: p.id, shares: p.shares, headroom: p.cap === Infinity ? Infinity : Math.max(0, p.cap * p.invested - out[p.id]!) });
    }
  }
  const convSafes = (sc.safes ?? []).filter((s) => conv.has(s.id) && s.cap > 0);
  if (convSafes.length) {
    // LCpre: common + options + converting preferred + participating preferred. Participating
    // preferred takes its preference *and* an as-converted share, not one "in lieu of" the other,
    // so the YC exclusion does not reach it (first draft excluded it; see the review, finding R2). Except a cap at or
    // below the preference multiple (the cap includes the preference): such a series never gets an as-converted share,
    // it is paid its preference "in lieu of" one, so it is left out (round 13, logs/2026-12-21-r13-waterfall.md).
    const lcPre =
      sc.common.reduce((a, c) => a + c.shares, 0) +
      sc.preferred.filter((p) => conv.has(p.series) || (p.participating && p.cap > p.multiple)).reduce((a, p) => a + p.shares, 0);
    const preShares = convSafes.filter((s) => s.kind === 'pre-money').map((s) => ({ id: s.id, shares: (s.amount / s.cap) * lcPre }));
    const base = lcPre + preShares.reduce((a, s) => a + s.shares, 0);
    const F = convSafes.filter((s) => s.kind === 'post-money').reduce((a, s) => a + s.amount / s.cap, 0);
    const lc = base / (1 - F);
    for (const s of preShares) sharers.push({ id: s.id, shares: s.shares, headroom: Infinity });
    for (const s of convSafes.filter((x) => x.kind === 'post-money')) sharers.push({ id: s.id, shares: (s.amount / s.cap) * lc, headroom: Infinity });
  }
  // 2. water-fill
  let active = sharers.filter((s) => s.shares > 0);
  while (left > 1e-9 && active.length) {
    const tot = active.reduce((a, s) => a + s.shares, 0);
    const pps = left / tot;
    const capped = active.filter((s) => s.shares * pps > s.headroom + 1e-12);
    if (!capped.length) {
      for (const s of active) out[s.id] += s.shares * pps;
      left = 0;
      break;
    }
    for (const s of capped) {
      out[s.id] += s.headroom;
      left -= s.headroom;
    }
    active = active.filter((s) => !capped.includes(s));
  }
  // anything left with nobody to take it (everyone capped, no common) stays undistributed
  return out;
}

export function indepWaterfall(sc: Scenario): IndepResult {
  const deciders = [...new Set([...sc.preferred.map((p) => p.series), ...(sc.safes ?? []).filter((s) => s.cap > 0).map((s) => s.id)])];
  const members = (d: string): string[] => [...sc.preferred.filter((p) => p.series === d).map((p) => p.id), ...(sc.safes ?? []).filter((s) => s.id === d).map((s) => s.id)];
  const n = deciders.length;
  const total = (pay: Record<string, number>, d: string): number => members(d).reduce((a, id) => a + pay[id]!, 0);
  const eq: { conv: Set<string>; pay: Record<string, number> }[] = [];
  const cache = new Map<number, Record<string, number>>();
  const at = (mask: number): Record<string, number> => {
    let r = cache.get(mask);
    if (!r) {
      r = split(sc, new Set(deciders.filter((_, i) => mask & (1 << i))));
      cache.set(mask, r);
    }
    return r;
  };
  for (let mask = 0; mask < 1 << n; mask++) {
    const pay = at(mask);
    let stable = true;
    for (let i = 0; i < n && stable; i++) {
      const dev = at(mask ^ (1 << i));
      const tol = 1e-9 * Math.max(1, sc.exit);
      // A decider deviates only for a strict gain; ties keep the preference (not converting) by
      // breaking them towards the lower mask below.
      if (total(dev, deciders[i]!) > total(pay, deciders[i]!) + tol) stable = false;
    }
    if (stable) eq.push({ conv: new Set(deciders.filter((_, i) => mask & (1 << i))), pay });
  }
  // No stable combination (choices that chase each other in a circle): report none.
  if (!eq.length) return { payout: {}, converted: new Set(), equilibria: 0, all: [] };
  const distinct: Record<string, number>[] = [];
  for (const e of eq) {
    if (!distinct.some((d) => Object.keys(d).every((k) => Math.abs(d[k]! - e.pay[k]!) <= 0.01))) distinct.push(e.pay);
  }
  return { payout: eq[0]!.pay, converted: eq[0]!.conv, equilibria: distinct.length, all: distinct };
}
