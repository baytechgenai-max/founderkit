// Regenerates ref-1984vc-notes.json: convertible notes (and SAFEs beside them) through @1984vc/cap-table, an
// independent cap table engine (npm, MIT). The library is not a dependency of FounderKit. In an empty folder
// outside this repository:
//   npm pack @1984vc/cap-table@0.4.0 && tar xzf 1984vc-cap-table-0.4.0.tgz
//   node <this file> "$PWD/package/dist/index.js" <repo>/code/test/fixtures/ref-1984vc-notes.json
//
// That library has no convertible notes (no interest, no maturity). A note's conversion is a pre-money
// conversion of principal + interest, so each note goes in as a pre-money SAFE ("conversionType: pre") whose
// investment is the principal plus simple interest, Actual/365 Fixed, from the issue date to the round's close
// date, computed here from the calendar dates on their own (not with FounderKit's code). What the comparison
// checks: the note's conversion price (pre-money cap over the shares before the round plus the pool increase,
// discount, round price), its place in the post-money SAFEs' Company Capitalization, and the round price and
// pool increase around it. The interest formula itself is checked by hand in captable.notes.test.ts.
const [, , pkgPath, outPath] = process.argv;
if (!pkgPath || !outPath) throw new Error('usage: node gen-ref-1984vc-notes.mjs <path to package/dist/index.js> <output json>');
const lib = await import(pkgPath);
const { fitConversion, CapTableRowType } = lib;
const EXACT = { roundDownShares: false, roundShares: false, roundPPSPlaces: -1 };
let seed = 1219;
const rand = () => { seed = (seed * 1103515245 + 12345) % 2 ** 31; return seed / 2 ** 31; };
const pick = (xs) => xs[Math.floor(rand() * xs.length)];
const iso = (ms) => new Date(ms).toISOString().slice(0, 10);
const DAY = 86_400_000;
const scenarios = [];
let tries = 0;
let refused = 0;
while (scenarios.length < 200 && tries < 2000) {
  tries++;
  const founders = Math.round(5e6 + rand() * 1e7);
  const granted = pick([0, Math.round(rand() * 2e6)]);
  const unused = pick([0, Math.round(rand() * 2e6)]);
  const close = Date.UTC(2026, Math.floor(rand() * 12), 1 + Math.floor(rand() * 28));
  const notes = Array.from({ length: 1 + Math.floor(rand() * 3) }, (_, i) => {
    const days = 30 + Math.floor(rand() * 900);
    const principal = Math.round(50e3 + rand() * 15e5);
    const ratePct = pick([0, 2, 5, 6, 8, 10]);
    const capped = rand() < 0.8;
    return {
      investor: `Note ${i + 1}`,
      principal,
      interestRatePct: ratePct,
      issueDate: iso(close - days * DAY),
      cap: capped ? Math.round(3e6 + rand() * 27e6) : 0,
      discountPct: pick([0, 10, 15, 20, 25]),
      // Simple interest, Actual/365 Fixed, over the days between the two calendar dates.
      converts: principal + (principal * ratePct * days) / (100 * 365),
    };
  }).filter((n) => n.cap > 0 || n.discountPct > 0);
  const safes = Array.from({ length: Math.floor(rand() * 3) }, (_, i) => {
    const kind = pick(['post', 'post', 'pre']);
    return { investor: `SAFE ${i + 1}`, amount: Math.round(50e3 + rand() * 15e5), kind, cap: Math.round(3e6 + rand() * 27e6), discountPct: pick([0, 0, 10, 20]) };
  });
  const round = { preMoney: Math.round(8e6 + rand() * 52e6), investment: Math.round(1e6 + rand() * 14e6), targetPoolPct: pick([0, 5, 10, 12.5, 15]), closeDate: iso(close) };
  const conv = [
    ...notes.map((n) => ({ type: CapTableRowType.Safe, name: n.investor, investment: n.converts, cap: n.cap, discount: n.discountPct / 100, conversionType: 'pre' })),
    ...safes.map((s) => ({ type: CapTableRowType.Safe, name: s.investor, investment: s.amount, cap: s.cap, discount: s.discountPct / 100, conversionType: s.kind })),
  ];
  try {
    const fit = fitConversion(round.preMoney, founders + granted, conv, unused, round.targetPoolPct / 100, [round.investment], EXACT);
    scenarios.push({
      input: { founders, granted, unused, notes: notes.map(({ converts, ...n }) => n), safes, round },
      ref: {
        converts: notes.map((n) => n.converts),
        pps: fit.pps,
        noteShares: fit.safeConversions.slice(0, notes.length).map((c) => c.shares),
        notePps: fit.safeConversions.slice(0, notes.length).map((c) => c.pps),
        noteControlling: fit.safeConversions.slice(0, notes.length).map((c) => c.controllingTerm),
        safeShares: fit.safeConversions.slice(notes.length).map((c) => c.shares),
        seriesShares: fit.seriesShares,
        additionalOptions: fit.additionalOptions,
        totalShares: fit.totalShares,
      },
    });
  } catch (e) {
    refused++;
    if (refused < 4) console.error(String(e.message).slice(0, 160));
  }
}
const fs = await import('node:fs');
const meta = {
  source: '@1984vc/cap-table 0.4.0 (npm, MIT), fitConversion with rounding turned off ({ roundDownShares: false, roundShares: false, roundPPSPlaces: -1 }); each convertible note entered as a pre-money SAFE of principal + simple interest (Actual/365 Fixed, issue date to close date), because that library has no notes',
  generated: '2026-12-19',
  generator: 'seeded (1219); founders, granted options, unused pool, 1-3 notes (pre-money cap or none, discount, 0-10% interest, 30-930 days), 0-2 post- and pre-money SAFEs, one priced round with a pool target and a close date',
};
fs.writeFileSync(
  outPath,
  `{"source":${JSON.stringify(meta.source)},\n"generated":${JSON.stringify(meta.generated)},\n"generator":${JSON.stringify(meta.generator)},\n"scenarios":[\n${scenarios.map((s) => JSON.stringify(s)).join(',\n')}\n]}\n`,
);
console.log('scenarios', scenarios.length, 'tries', tries, 'refused', refused);
