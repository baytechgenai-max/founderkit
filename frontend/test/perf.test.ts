/**
 * Render budget tests.
 *
 * Every edit re-renders a view as one plain string, so render cost is latency the
 * chat shell pays on each keystroke and save. These tests warm each renderer once,
 * then time a fixed number of iterations and assert a deliberately generous
 * ceiling. They exist to catch accidental bloat — a join that turns quadratic, a
 * table that grows without bound — not to police microseconds on a given machine,
 * so a failure here is worth looking at before it is worth tuning.
 *
 * Determinism: no Date.now() and no Math.random. The sample workspace and the
 * "today" date are fixed, the iteration count is fixed (never a time-based loop), and
 * the order renderers are timed in is shuffled with a fixed-seed mulberry32 PRNG so that
 * no renderer permanently pays the cold-start cost of going first. Measured durations
 * are of course machine-dependent; the budgets are loose enough that this is fine.
 *
 * What is timed: the time the rendering thread is busy, taken per render as the smaller
 * of two clocks, the CPU time of this process (`process.cpuUsage()`) and the wall-clock
 * time (`performance.now()`). Each overstates the render in its own way, and neither can
 * be less than the rendering thread's own CPU time, so the smaller is the tighter bound:
 *
 * - Wall-clock time includes waiting for a core. On a machine with a load average far
 *   above its core count, a 1 ms render can wait 30 ms, and the wall-clock p95 failed for
 *   exactly that reason (28–43 ms against 25 ms at load 200–400 on 18 cores, 2026-12-11)
 *   while the render itself had not changed. CPU time does not count that wait.
 * - Process CPU time includes V8's helper threads, which run beside the render. On Node 20
 *   (ubuntu CI, 2026-12-15) the scaling check failed at 10.0–10.4x for the cap table on
 *   process CPU because of them: fifteen 256x renders took 223–275 ms of process CPU but
 *   138–160 ms on the rendering thread (in-process profile), against 55–63 and 51–54 ms
 *   for fifteen 64x renders. The render work itself grows about 3x: Node 22 2.3–3.5x, and
 *   Node 20 3.1x with `--no-parallel-scavenge` or `--no-concurrent-recompilation` (3 of 3
 *   runs each; turning off concurrent marking or sweeping did not help). The exit
 *   waterfall alone grows 1.1x. Per process it was all or nothing: either every 256x
 *   render paid the helper threads or none did. Linux thread clocks
 *   (`process.threadCpuUsage()`, /proc/thread-self/schedstat) were tried and are
 *   tick-granular there: sub-millisecond renders read 0.
 *
 * With this bound, CI (13 runs per Node) measured the cap table at 3.4–5.4x on Node 20
 * (process CPU up to 10.9x for the same samples) and 2.6–3.6x on Node 22. Diagnostic runs
 * and data: logs/2026-12-15-render-scaling.md. The bound still counts what the render makes
 * the rendering thread do, garbage collection included. Vitest's default `forks` pool runs
 * each test file in its own process. All three figures are logged.
 *
 * The sample company is small, so it cannot show a render that grows faster than its
 * input. The scaling test renders the list-heavy views at 1x and 4x the rows and bounds
 * both the output growth (exact) and the rendering-time growth: linear work grows about 4x,
 * a quadratic join 16x. A canary with a deliberate quadratic join is timed the same way
 * and must exceed the bound (14.0–15.2x on CI), so the check is shown to still see one.
 */
import { describe, expect, it } from 'vitest';
import sample from '../../data/sample-workspace.json';
import { esc } from '../src/ui/components';
import { briefingProfile, classicProfile, onePagerProfile } from '../src/ui/profiles';
import { profileRegistry, viewRegistry } from '../src/ui/registry';
import type { ShellInput, State, UiContext, Workspace } from '../src/ui/types';
import captable from '../src/ui/views/captable';
import '../src/ui/views';
import metrics from '../src/ui/views/metrics';
import overview from '../src/ui/views/overview';
import pipeline from '../src/ui/views/pipeline';
import runway from '../src/ui/views/runway';

/** Fixed iterations, never a time-based loop: a slow machine must not measure fewer renders. */
const ITERATIONS = 50;
// Raised on 2026-12-24 after the macOS Intel CI runner (macos-15-intel) measured the cap table at
// 9.3 ms average and 30.0 ms p95 of busy time (it was 3–5 ms on Apple Silicon and Ubuntu): the
// runner is simply slower, the render did not change. The budgets still catch bloat (a quadratic
// join or a growing table is tens of times over).
const AVG_BUDGET_MS = 15;
const P95_BUDGET_MS = 40;
/** Cap table on the sample company is the heaviest render; 200 KB is a bloat alarm, not a target. */
const HEAVIEST_MAX_BYTES = 200 * 1024;

const SHUFFLE_SEED = 0x5eed_1234;

/** Scaling check: the sample's lists repeated SCALE_BASE times, then SCALE times as many. */
const SCALE_BASE = 64;
const SCALE = 8;
/**
 * Linear work grows about SCALE x (less, with fixed costs); quadratic work SCALE² = 64x. At SCALE 4 the
 * gap was too narrow on one CI runner (Ubuntu, Node 22): linear renders reached 5.1x while the quadratic
 * canary measured only 8.3x against a bound of 10. At SCALE 8 linear stays near 8x and quadratic far above 20.
 */
const MAX_GROWTH = 20;
/** Output is deterministic: every row renders once, so it cannot grow faster than the rows. */
const MAX_OUTPUT_GROWTH = SCALE + 0.5;
const SCALE_ROUNDS = 3;
const SCALE_ITERATIONS = 15;

/** mulberry32: tiny seeded PRNG. Same seed, same sequence, on every run and machine. */
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Fisher-Yates with a seeded PRNG, so the timing order is arbitrary but reproducible. */
function shuffled<T>(items: readonly T[], seed: number): T[] {
  const rng = mulberry32(seed);
  const out = [...items];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    const swap = out[i]!;
    out[i] = out[j]!;
    out[j] = swap;
  }
  return out;
}

const workspace = sample as unknown as Workspace;

const ctx: UiContext = {
  config: { profile: 'classic', density: 'comfortable' },
  exitValue: 100_000_000,
  demo: true,
};

/** Fixed dates keep pipeline ages and runway months identical on every run. */
const stateFor = (view: State['view']): State => ({
  view,
  today: '2026-12-05',
  month: '2026-12',
  workspace,
  draft: false,
});

const states = {
  overview: stateFor('overview'),
  runway: stateFor('runway'),
  captable: stateFor('captable'),
  metrics: stateFor('metrics'),
  pipeline: stateFor('pipeline'),
} satisfies Record<State['view'], State>;

/** Node 20 ships performance.now(); if it ever goes missing the suite must say so, not skip. */
const perfNow: (() => number) | undefined =
  typeof performance !== 'undefined' && typeof performance.now === 'function'
    ? () => performance.now()
    : undefined;

/** CPU time (user + system) of this process, all threads, in ms. Microsecond resolution. */
const cpuNow: (() => number) | undefined =
  typeof process !== 'undefined' && typeof process.cpuUsage === 'function'
    ? () => {
        const u = process.cpuUsage();
        return (u.user + u.system) / 1000;
      }
    : undefined;

/**
 * The CPU clock's step, in ms. It is microseconds on macOS and Linux, but one scheduler tick
 * (15.6 ms) on Windows, where a render under a tick reads as 0 and one tick later as 15 ms.
 * Measured once by spinning until the clock moves.
 */
const cpuStepMs: number = (() => {
  if (!cpuNow) return Infinity;
  let worst = 0;
  for (let k = 0; k < 3; k++) {
    const a = cpuNow();
    let b = a;
    const started = Date.now();
    while (b === a && Date.now() - started < 100) b = cpuNow();
    worst = Math.max(worst, b - a);
  }
  return worst;
})();
/** With a coarse CPU clock (over 1 ms per step) the wall clock alone is the measurement. */
const cpuIsCoarse = cpuStepMs > 1;

interface Renderer {
  name: string;
  render: () => string;
}

const shellInput: ShellInput = {
  state: states.runway,
  ctx,
  views: viewRegistry.list(),
  profiles: profileRegistry.list(),
  status: 'Saved',
};

const renderers: Renderer[] = [
  { name: 'view: overview', render: () => overview.render(states.overview, ctx) },
  { name: 'view: runway', render: () => runway.render(states.runway, ctx) },
  { name: 'view: cap table', render: () => captable.render(states.captable, ctx) },
  { name: 'view: metrics', render: () => metrics.render(states.metrics, ctx) },
  { name: 'view: pipeline', render: () => pipeline.render(states.pipeline, ctx) },
  { name: 'shell: classic (runway)', render: () => classicProfile.shell(shellInput) },
  { name: 'shell: briefing (runway)', render: () => briefingProfile.shell(shellInput) },
  // Computes every view's brief in one render, so it is the shell most likely to grow.
  { name: 'shell: one-pager', render: () => onePagerProfile.shell(shellInput) },
];

interface Stats {
  avgMs: number;
  p95Ms: number;
  medianMs: number;
  maxMs: number;
}

interface Measurement extends Stats {
  name: string;
  /** Wall-clock figures for the same renders, logged only. */
  wall: Stats;
  /** Process CPU figures (helper threads included) for the same renders, logged only. */
  cpu: Stats;
  chars: number;
}

/** Nearest-rank percentile over the sorted samples. */
const percentile = (sorted: readonly number[], p: number): number =>
  sorted[Math.min(sorted.length - 1, Math.max(0, Math.ceil(p * sorted.length) - 1))]!;

function stats(samples: readonly number[]): Stats {
  const sorted = [...samples].sort((a, b) => a - b);
  return {
    avgMs: samples.reduce((sum, x) => sum + x, 0) / samples.length,
    p95Ms: percentile(sorted, 0.95),
    medianMs: percentile(sorted, 0.5),
    maxMs: sorted[sorted.length - 1]!,
  };
}

/**
 * Times `render`: the checked figures (`avgMs`, `p95Ms`, ...) are, per render, the smaller of
 * process CPU time and wall-clock time (see the header); both are also kept for the log.
 */
function measure(name: string, render: () => string, cpu: () => number, wall: () => number, iterations = ITERATIONS): Measurement {
  // One untimed render pays module-level lazy work (compiled regexes, formatters)
  // that the first timed iteration would otherwise absorb.
  const warm = render();
  const busySamples: number[] = [];
  const cpuSamples: number[] = [];
  const wallSamples: number[] = [];
  for (let i = 0; i < iterations; i++) {
    const w0 = wall();
    const c0 = cpu();
    render();
    const c = cpu() - c0;
    const w = wall() - w0;
    cpuSamples.push(c);
    wallSamples.push(w);
    busySamples.push(cpuIsCoarse ? w : Math.min(c, w));
  }
  return { name, ...stats(busySamples), cpu: stats(cpuSamples), wall: stats(wallSamples), chars: warm.length };
}

/**
 * A copy of the sample with its shareholder and investor lists repeated `times` times (fresh
 * ids and names). SAFEs stay as they are: hundreds of copies would convert into most of the
 * company, and the cap table would time its warning path instead of its tables.
 */
function scaled(times: number): Workspace {
  const ws = structuredClone(workspace) as Workspace & Record<string, any>;
  const repeat = <T extends Record<string, unknown>>(rows: T[] | undefined, key: string): T[] =>
    Array.from({ length: times }, (_, k) =>
      (rows ?? []).map((r, i) => ({ ...r, id: `${String(r.id ?? key)}-${k}-${i}`, [key]: `${String(r[key])} ${k + 1}` })),
    ).flat();
  ws.capTable.holders = repeat(ws.capTable.holders as any, 'name');
  ws.pipeline.investors = repeat(ws.pipeline.investors as any, 'name');
  return ws;
}

interface Growth {
  /** Growth of the median rendering time (the checked figure). */
  busy: number;
  output: number;
}

/**
 * Times `small` and `large` in alternating rounds and keeps each side's best median, so a slow
 * patch on a loaded machine lands on both sides or on neither. Logs all three clocks.
 */
function scaling(name: string, small: () => string, large: () => string, cpu: () => number, wall: () => number): Growth {
  const best = { s: Infinity, l: Infinity, sCpu: Infinity, lCpu: Infinity, sWall: Infinity, lWall: Infinity };
  let smallChars = 0;
  let largeChars = 0;
  for (let round = 0; round < SCALE_ROUNDS; round++) {
    const s = measure(name, small, cpu, wall, SCALE_ITERATIONS);
    const l = measure(name, large, cpu, wall, SCALE_ITERATIONS);
    best.s = Math.min(best.s, s.medianMs);
    best.l = Math.min(best.l, l.medianMs);
    best.sCpu = Math.min(best.sCpu, s.cpu.medianMs);
    best.lCpu = Math.min(best.lCpu, l.cpu.medianMs);
    best.sWall = Math.min(best.sWall, s.wall.medianMs);
    best.lWall = Math.min(best.lWall, l.wall.medianMs);
    smallChars = s.chars;
    largeChars = l.chars;
  }
  // Sub-microsecond medians are below the clock's resolution; floor them so the ratio means something.
  const growth = (lo: number, hi: number): number => hi / Math.max(lo, 0.05);
  const busy = growth(best.s, best.l);
  const output = largeChars / smallChars;
  console.log(
    `render scaling: ${name.padEnd(10)} ${SCALE_BASE}x ${best.s.toFixed(3)} ms / ${smallChars} chars → ${SCALE_BASE * SCALE}x ${best.l.toFixed(3)} ms / ${largeChars} chars (busy ${busy.toFixed(2)}x, output ${output.toFixed(2)}x; logged only: cpu ${growth(best.sCpu, best.lCpu).toFixed(2)}x, wall ${growth(best.sWall, best.lWall).toFixed(2)}x)`,
  );
  return { busy, output };
}

describe('render budget', () => {
  it('can measure at all: performance.now() is available', () => {
    expect(perfNow, 'performance.now() is unavailable, so render budgets cannot be measured').toBeTypeOf('function');
  });

  it('can measure at all: process.cpuUsage() is available', () => {
    expect(cpuNow, 'process.cpuUsage() is unavailable, so render budgets cannot be measured').toBeTypeOf('function');
  });

  it(`renders every view and all three shells under ${AVG_BUDGET_MS} ms average and ${P95_BUDGET_MS} ms p95 of rendering time`, () => {
    // Fail loudly rather than silently pass if a clock vanished between tests.
    if (!perfNow || !cpuNow) throw new Error('a clock is unavailable; refusing to report unmeasured render budgets');

    const results = shuffled(renderers, SHUFFLE_SEED).map((r) => measure(r.name, r.render, cpuNow, perfNow));

    for (const r of results) {
      console.log(
        `render budget: ${r.name.padEnd(26)} busy avg ${r.avgMs.toFixed(3)} ms · p95 ${r.p95Ms.toFixed(3)} ms · max ${r.maxMs.toFixed(3)} ms | cpu avg ${r.cpu.avgMs.toFixed(3)} · p95 ${r.cpu.p95Ms.toFixed(3)} | wall avg ${r.wall.avgMs.toFixed(3)} · p95 ${r.wall.p95Ms.toFixed(3)} · ${r.chars} chars`,
      );
    }
    const slowest = [...results].sort((a, b) => b.avgMs - a.avgMs)[0]!;
    console.log(`render budget: slowest is ${slowest.name} at ${slowest.avgMs.toFixed(3)} ms average over ${ITERATIONS} renders`);

    expect(results).toHaveLength(renderers.length);
    for (const r of results) {
      expect(r.chars, `${r.name} produced no output`).toBeGreaterThan(100);
      expect(r.avgMs, `${r.name} average rendering time (${r.avgMs.toFixed(3)} ms; cpu ${r.cpu.avgMs.toFixed(3)} ms, wall ${r.wall.avgMs.toFixed(3)} ms)`).toBeLessThan(AVG_BUDGET_MS);
      expect(r.p95Ms, `${r.name} p95 rendering time (${r.p95Ms.toFixed(3)} ms; cpu ${r.cpu.p95Ms.toFixed(3)} ms, wall ${r.wall.p95Ms.toFixed(3)} ms)`).toBeLessThan(P95_BUDGET_MS);
    }
  });

  it(`grows at most linearly: ${SCALE}x the rows costs under ${MAX_GROWTH}x the rendering time and ${MAX_OUTPUT_GROWTH}x the output`, () => {
    if (!perfNow || !cpuNow) throw new Error('a clock is unavailable; refusing to report unmeasured render budgets');
    const small = scaled(SCALE_BASE);
    const large = scaled(SCALE_BASE * SCALE);
    const at = (ws: Workspace, view: State['view']): State => ({ ...stateFor(view), workspace: ws });
    const cases: Array<{ name: string; render: (ws: Workspace) => string }> = [
      { name: 'cap table', render: (ws) => captable.render(at(ws, 'captable'), ctx) },
      { name: 'pipeline', render: (ws) => pipeline.render(at(ws, 'pipeline'), ctx) },
      { name: 'overview', render: (ws) => overview.render(at(ws, 'overview'), ctx) },
      { name: 'one-pager', render: (ws) => onePagerProfile.shell({ ...shellInput, state: at(ws, 'overview') }) },
    ];
    for (const c of cases) {
      const g = scaling(c.name, () => c.render(small), () => c.render(large), cpuNow, perfNow);
      expect(g.output, `${c.name} output growth for ${SCALE}x the rows`).toBeLessThan(MAX_OUTPUT_GROWTH);
      expect(g.busy, `${c.name} rendering-time growth for ${SCALE}x the rows`).toBeLessThan(MAX_GROWTH);
    }
  }); // The check is on rendering time; wall time only has the hang ceiling in vitest.config.mjs.

  it(`would catch a quadratic join: the same measurement of one grows over ${MAX_GROWTH}x`, () => {
    if (!perfNow || !cpuNow) throw new Error('a clock is unavailable; refusing to report unmeasured render budgets');
    // A shareholder table where every row looks up its kind's head count by scanning all the
    // rows: the slip the scaling check exists for. If the bound or the clock stopped seeing
    // superlinear work, this canary would pass the check above, so it must fail it.
    const rowsOf = (ws: Workspace) => (ws.capTable.holders ?? []) as Array<{ name: string; kind?: string }>;
    const quadratic = (ws: Workspace): string => {
      const holders = rowsOf(ws);
      return holders
        .map((h) => {
          // Several checks per pair keep the quadratic part far above the per-row output, so
          // the canary grows close to SCALE² rather than being diluted toward SCALE.
          // Four passes keep even the small case well above the 0.05 ms floor in scaling(), which a
          // fast runner otherwise hits and which then caps the measured growth (8.3x on a CI run).
          let same = 0;
          for (let pass = 0; pass < 4; pass++) {
            for (const o of holders) if (o.kind === h.kind && o.name !== h.name && o.name.length >= h.name.length - 40) same++;
            for (const o of holders) if (o.kind !== h.kind && o.name.length > 0) same--;
          }
          return `<tr><th>${esc(h.name)}</th><td>${same}</td></tr>`;
        })
        .join('');
    };
    const small = scaled(SCALE_BASE);
    const large = scaled(SCALE_BASE * SCALE);
    const g = scaling('canary', () => quadratic(small), () => quadratic(large), cpuNow, perfNow);
    expect(g.busy, 'a quadratic join must fail the scaling bound').toBeGreaterThan(MAX_GROWTH);
  });

  it('keeps cap table HTML under 200 KB on sample data', () => {
    const html = captable.render(states.captable, ctx);
    const bytes = new TextEncoder().encode(html).length;
    console.log(`render budget: cap table ${html.length} chars · ${bytes} bytes (limit ${HEAVIEST_MAX_BYTES})`);
    expect(html.length, 'cap table characters').toBeGreaterThan(100);
    expect(bytes, 'cap table UTF-8 bytes').toBeLessThan(HEAVIEST_MAX_BYTES);
    expect(html.length, 'cap table characters').toBeLessThan(HEAVIEST_MAX_BYTES);
  });
});
