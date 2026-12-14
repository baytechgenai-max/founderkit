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
 * Determinism: no wall clock and no Math.random. The sample workspace and the
 * "today" date are fixed, the iteration count is fixed, and the order renderers
 * are timed in is shuffled with a fixed-seed mulberry32 PRNG so that no renderer
 * permanently pays the cold-start cost of going first. Measured durations are of
 * course machine-dependent; the budgets are loose enough that this is fine.
 *
 * What is timed: the budgets are checked against the CPU time this process spends
 * rendering (`process.cpuUsage()`), not wall-clock time. On a machine with a load
 * average far above its core count, a 1 ms render can wait 30 ms for a core, and the
 * wall-clock p95 failed for exactly that reason (28–43 ms against 25 ms at load
 * 200–400 on 18 cores, 2026-12-11) while the render itself had not changed. CPU time
 * does not count that wait, so the same budgets now measure the renderer, not the
 * scheduler. Vitest's default `forks` pool runs each test file in its own process; under
 * a thread pool the figure would also include other files' work, which can only make the
 * check stricter. Wall-clock figures are still logged for comparison.
 *
 * The sample company is small, so it cannot show a render that grows faster than its
 * input. The scaling test renders the list-heavy views at 1x and 4x the rows and bounds
 * both the output growth (exact) and the CPU-time growth: linear work grows about 4x,
 * a quadratic join 16x.
 */
import { describe, expect, it } from 'vitest';
import sample from '../../data/sample-workspace.json';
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
const AVG_BUDGET_MS = 10;
const P95_BUDGET_MS = 25;
/** Cap table on the sample company is the heaviest render; 200 KB is a bloat alarm, not a target. */
const HEAVIEST_MAX_BYTES = 200 * 1024;

const SHUFFLE_SEED = 0x5eed_1234;

/** Scaling check: the sample's lists repeated SCALE_BASE times, then SCALE times as many. */
const SCALE_BASE = 64;
const SCALE = 4;
/** Linear work grows about SCALE x (less, with fixed costs); quadratic work SCALE² = 16x. */
const MAX_CPU_GROWTH = 10;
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

/** CPU time (user + system) of this process, in ms. Microsecond resolution. */
const cpuNow: (() => number) | undefined =
  typeof process !== 'undefined' && typeof process.cpuUsage === 'function'
    ? () => {
        const u = process.cpuUsage();
        return (u.user + u.system) / 1000;
      }
    : undefined;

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

function measure(name: string, render: () => string, cpu: () => number, wall: () => number, iterations = ITERATIONS): Measurement {
  // One untimed render pays module-level lazy work (compiled regexes, formatters)
  // that the first timed iteration would otherwise absorb.
  const warm = render();
  const cpuSamples: number[] = [];
  const wallSamples: number[] = [];
  for (let i = 0; i < iterations; i++) {
    const w0 = wall();
    const c0 = cpu();
    render();
    cpuSamples.push(cpu() - c0);
    wallSamples.push(wall() - w0);
  }
  return { name, ...stats(cpuSamples), wall: stats(wallSamples), chars: warm.length };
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

describe('render budget', () => {
  it('can measure at all: performance.now() is available', () => {
    expect(perfNow, 'performance.now() is unavailable, so render budgets cannot be measured').toBeTypeOf('function');
  });

  it('can measure at all: process.cpuUsage() is available', () => {
    expect(cpuNow, 'process.cpuUsage() is unavailable, so render budgets cannot be measured').toBeTypeOf('function');
  });

  it(`renders every view and all three shells under ${AVG_BUDGET_MS} ms average and ${P95_BUDGET_MS} ms p95 of CPU time`, () => {
    // Fail loudly rather than silently pass if a clock vanished between tests.
    if (!perfNow || !cpuNow) throw new Error('a clock is unavailable; refusing to report unmeasured render budgets');

    const results = shuffled(renderers, SHUFFLE_SEED).map((r) => measure(r.name, r.render, cpuNow, perfNow));

    for (const r of results) {
      console.log(
        `render budget: ${r.name.padEnd(26)} cpu avg ${r.avgMs.toFixed(3)} ms · p95 ${r.p95Ms.toFixed(3)} ms · max ${r.maxMs.toFixed(3)} ms | wall avg ${r.wall.avgMs.toFixed(3)} · p95 ${r.wall.p95Ms.toFixed(3)} · ${r.chars} chars`,
      );
    }
    const slowest = [...results].sort((a, b) => b.avgMs - a.avgMs)[0]!;
    console.log(`render budget: slowest is ${slowest.name} at ${slowest.avgMs.toFixed(3)} ms CPU average over ${ITERATIONS} renders`);

    expect(results).toHaveLength(renderers.length);
    for (const r of results) {
      expect(r.chars, `${r.name} produced no output`).toBeGreaterThan(100);
      expect(r.avgMs, `${r.name} average render CPU time (${r.avgMs.toFixed(3)} ms; wall ${r.wall.avgMs.toFixed(3)} ms)`).toBeLessThan(AVG_BUDGET_MS);
      expect(r.p95Ms, `${r.name} p95 render CPU time (${r.p95Ms.toFixed(3)} ms; wall ${r.wall.p95Ms.toFixed(3)} ms)`).toBeLessThan(P95_BUDGET_MS);
    }
  });

  it(`grows at most linearly: ${SCALE}x the rows costs under ${MAX_CPU_GROWTH}x the CPU time and ${MAX_OUTPUT_GROWTH}x the output`, () => {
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
      // Alternate small and large rounds and keep each side's best median, so a slow
      // patch on a loaded machine lands on both sides or on neither.
      let smallMs = Infinity;
      let largeMs = Infinity;
      let smallChars = 0;
      let largeChars = 0;
      for (let round = 0; round < SCALE_ROUNDS; round++) {
        const s = measure(c.name, () => c.render(small), cpuNow, perfNow, SCALE_ITERATIONS);
        const l = measure(c.name, () => c.render(large), cpuNow, perfNow, SCALE_ITERATIONS);
        smallMs = Math.min(smallMs, s.medianMs);
        largeMs = Math.min(largeMs, l.medianMs);
        smallChars = s.chars;
        largeChars = l.chars;
      }
      // Sub-microsecond medians are below the clock's resolution; floor them so the ratio means something.
      const cpuGrowth = largeMs / Math.max(smallMs, 0.05);
      const outputGrowth = largeChars / smallChars;
      console.log(
        `render scaling: ${c.name.padEnd(10)} ${SCALE_BASE}x ${smallMs.toFixed(3)} ms / ${smallChars} chars → ${SCALE_BASE * SCALE}x ${largeMs.toFixed(3)} ms / ${largeChars} chars (cpu ${cpuGrowth.toFixed(2)}x, output ${outputGrowth.toFixed(2)}x)`,
      );
      expect(outputGrowth, `${c.name} output growth for ${SCALE}x the rows`).toBeLessThan(MAX_OUTPUT_GROWTH);
      expect(cpuGrowth, `${c.name} CPU-time growth for ${SCALE}x the rows`).toBeLessThan(MAX_CPU_GROWTH);
    }
  }, 60_000); // The budget is CPU time; wall time under load (review 2026-12-13) only needs a generous cap.

  it('keeps cap table HTML under 200 KB on sample data', () => {
    const html = captable.render(states.captable, ctx);
    const bytes = new TextEncoder().encode(html).length;
    console.log(`render budget: cap table ${html.length} chars · ${bytes} bytes (limit ${HEAVIEST_MAX_BYTES})`);
    expect(html.length, 'cap table characters').toBeGreaterThan(100);
    expect(bytes, 'cap table UTF-8 bytes').toBeLessThan(HEAVIEST_MAX_BYTES);
    expect(html.length, 'cap table characters').toBeLessThan(HEAVIEST_MAX_BYTES);
  });
});
