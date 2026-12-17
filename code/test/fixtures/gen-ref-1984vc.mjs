// Regenerates ref-1984vc.json from @1984vc/cap-table, an independent cap table engine (npm, MIT).
// The library is not a dependency of FounderKit. In an empty folder outside this repository:
//   npm pack @1984vc/cap-table@0.4.0 && tar xzf 1984vc-cap-table-0.4.0.tgz
//   node <this file> "$PWD/package/dist/index.js" <repo>/code/test/fixtures/ref-1984vc.json
// The output is one scenario per line; the inputs come from a seeded generator, so a run with the same
// library version gives the same file.
const [, , pkgPath, outPath] = process.argv;
if (!pkgPath || !outPath) throw new Error('usage: node gen-ref-1984vc.mjs <path to package/dist/index.js> <output json>');
const lib = await import(pkgPath);
const { fitConversion, CapTableRowType } = lib;
let seed = 1984;
const EXACT = { roundDownShares: false, roundShares: false, roundPPSPlaces: -1 };
let refused = 0;
let seed2 = 2026;
const rand2 = () => { seed2 = (seed2 * 1103515245 + 12345) % 2 ** 31; return seed2 / 2 ** 31; };
const rand = () => { seed = (seed * 1103515245 + 12345) % 2 ** 31; return seed / 2 ** 31; };
const pick = (xs) => xs[Math.floor(rand() * xs.length)];
const scenarios = [];
let tries = 0;
while (scenarios.length < 250 && tries < 2000) {
  tries++;
  const founders = Math.round(5e6 + rand() * 1e7);
  const granted = pick([0, Math.round(rand() * 2e6)]);
  const unused = pick([0, Math.round(rand() * 2e6)]);
  const safes = Array.from({ length: Math.floor(rand() * 5) }, (_, i) => {
    const kind = pick(['post', 'post', 'pre']);
    const capped = rand() < 0.85;
    return { investor: `SAFE ${i + 1}`, amount: Math.round(50e3 + rand() * 15e5), kind, cap: capped ? Math.round(3e6 + rand() * 27e6) : 0, discountPct: pick([0, 0, 10, 15, 20]) };
  }).filter((s) => s.cap > 0 || s.discountPct > 0);
  const round = { preMoney: Math.round(8e6 + rand() * 52e6), investment: Math.round(1e6 + rand() * 14e6), targetPoolPct: pick([0, 5, 10, 12.5, 15]) };
  const notes = safes.map((s) => ({ type: CapTableRowType.Safe, name: s.investor, investment: s.amount, cap: s.cap, discount: s.discountPct / 100, conversionType: s.kind }));
  try {
    const fit = fitConversion(round.preMoney, founders + granted, notes, unused, round.targetPoolPct / 100, [round.investment], EXACT);
    // Later rounds (FounderKit's dilution path), chained the way that library's README says: "use its
    // final shares as the opening snapshot for a later round". A separate generator keeps the
    // scenarios above the same as before later rounds were added.
    const later = Array.from({ length: 1 + Math.floor(rand2() * 3) }, (_, i) => ({
      name: `Series ${'ABC'[i]}`,
      preMoney: Math.round(2e7 * (i + 2) * (0.5 + rand2())),
      investment: Math.round(5e6 * (i + 1) * (0.5 + rand2())),
      targetPoolPct: [0, 8, 10, 12, 15, 20][Math.floor(rand2() * 6)],
    }));
    const laterRef = [];
    let held = fit.totalShares - fit.totalOptions; // every share but the unissued pool
    let pool = fit.totalOptions;
    for (const r of later) {
      const next = fitConversion(r.preMoney, held, [], pool, r.targetPoolPct / 100, [r.investment], EXACT);
      laterRef.push({ pps: next.pps, seriesShares: next.seriesShares, additionalOptions: next.additionalOptions, totalShares: next.totalShares });
      held = next.totalShares - next.totalOptions;
      pool = next.totalOptions;
    }
    scenarios.push({
      input: { founders, granted, unused, safes, round, later },
      ref: {
        pps: fit.pps,
        safeShares: fit.safeConversions.map((c) => c.shares),
        safePps: fit.safeConversions.map((c) => c.pps),
        controlling: fit.safeConversions.map((c) => c.controllingTerm),
        seriesShares: fit.seriesShares,
        additionalOptions: fit.additionalOptions,
        totalShares: fit.totalShares,
        later: laterRef,
      },
    });
  } catch (e) {
    refused++; if (refused < 4) console.error(String(e.message).slice(0,160));
  }
}
const fs = await import('node:fs');
const meta = {
  source: '@1984vc/cap-table 0.4.0 (npm, MIT), fitConversion with rounding turned off ({ roundDownShares: false, roundShares: false, roundPPSPlaces: -1 }), so both engines keep the math exact',
  generated: '2026-12-17',
  generator: 'seeded (1984); founders, granted options, unused pool, 0-4 post- and pre-money SAFEs with caps and discounts, one priced round with a pool target, then 1-3 later rounds chained from the shares the round before leaves',
};
fs.writeFileSync(
  outPath,
  `{"source":${JSON.stringify(meta.source)},\n"generated":${JSON.stringify(meta.generated)},\n"generator":${JSON.stringify(meta.generator)},\n"scenarios":[\n${scenarios.map((s) => JSON.stringify(s)).join(',\n')}\n]}\n`,
);
console.log('scenarios', scenarios.length, 'tries', tries, 'refused', refused);
