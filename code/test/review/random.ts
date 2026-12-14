/** Seeded random cap tables for the review sweeps (code and view/text agreement). */
import type { CapTableInput, LiquidationTerms } from '../../src/captable';

/** Mulberry32: a small seeded generator, so a failure names a reproducible case. */
export function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function randomInput(r: () => number): CapTableInput {
  const pick = <T,>(xs: T[]): T => xs[Math.floor(r() * xs.length)]!;
  const holders: CapTableInput['holders'] = [];
  const nCommon = 1 + Math.floor(r() * 3);
  for (let i = 0; i < nCommon; i++) holders.push({ id: `c${i}`, name: `C${i}`, kind: 'founder', shares: Math.round(1e5 + r() * 1e7) });
  const nSeries = Math.floor(r() * 4);
  for (let k = 0; k < nSeries; k++) {
    const price = pick([0.1, 0.5, 1, 1.37, 2, 5, 12.5]);
    const t: LiquidationTerms = {
      multiple: pick([0, 0.5, 1, 1, 1, 1.5, 2, 3]),
      participating: r() < 0.35,
      participationCap: pick([0, 0, 1.5, 2, 3, 5]),
      seniority: pick([0, 0, 1, 2]),
    };
    if (t.participationCap! > 0 && t.participationCap! < t.multiple!) t.participationCap = t.multiple! + 1;
    const holdersInSeries = 1 + Math.floor(r() * 2);
    for (let j = 0; j < holdersInSeries; j++) {
      const shares = Math.round(1e5 + r() * 5e6);
      holders.push({ id: `p${k}-${j}`, name: `P${k}-${j}`, kind: 'investor', shares, preferred: { ...t, invested: shares * price, series: `S${k}` } });
    }
  }
  const safes: NonNullable<CapTableInput['safes']> = [];
  const nSafes = Math.floor(r() * 4);
  for (let i = 0; i < nSafes; i++) {
    safes.push({
      id: `s${i}`,
      investor: `Safe ${i}`,
      amount: pick([50_000, 100_000, 250_000, 500_000, 1e6]),
      kind: r() < 0.7 ? 'post-money' : 'pre-money',
      cap: pick([0, 3e6, 5e6, 8e6, 15e6, 30e6]),
      discountPct: pick([0, 0, 10, 20]),
    });
  }
  const withRound = r() < 0.55;
  return {
    holders,
    optionsGranted: r() < 0.6 ? Math.round(r() * 2e6) : 0,
    optionPoolAvailable: r() < 0.5 ? Math.round(r() * 2e6) : 0,
    safes,
    round: withRound
      ? {
          preMoney: pick([5e6, 10e6, 20e6, 50e6]),
          investment: pick([1e6, 2e6, 5e6, 10e6]),
          targetPoolPct: pick([0, 10, 15]),
          liquidation: {
            multiple: pick([1, 1, 1, 1.5, 2]),
            participating: r() < 0.3,
            participationCap: pick([0, 2, 3]),
            seniority: pick([0, 0, 1, 3]),
          },
        }
      : null,
  };
}

