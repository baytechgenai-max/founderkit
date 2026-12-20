import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { promises as fsp } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { Store, emptyWorkspace, repairWorkspace, sampleWorkspace, sectionRevisions, type Workspace } from '../src/store';

// ---------------------------------------------------------------------------
// Seeded PRNG (mulberry32). No Math.random and no wall clock in test inputs:
// every corruption, every garbage string and every interleaving is reproducible
// from the literals below.
// ---------------------------------------------------------------------------

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const pick = <T>(rnd: () => number, xs: readonly T[]): T => xs[Math.floor(rnd() * xs.length)]!;

// ---------------------------------------------------------------------------
// Temp dirs under os.tmpdir(), all removed after the run.
// ---------------------------------------------------------------------------

const dirs: string[] = [];
const tmp = (): string => {
  const d = mkdtempSync(path.join(os.tmpdir(), 'fk-fuzz-store-'));
  dirs.push(d);
  return d;
};
afterAll(() => {
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});

const tmpFilesLeft = (dir: string): string[] => readdirSync(dir).filter((f) => f.endsWith('.tmp'));

// ---------------------------------------------------------------------------
// The documented shape of a repaired workspace. Returns a list of problems so
// a fuzz failure shows every violation at once instead of stopping at the first.
// ---------------------------------------------------------------------------

const HOLDER_KINDS = new Set(['founder', 'investor', 'employee', 'advisor', 'other']);
const SAFE_KINDS = new Set(['post-money', 'pre-money']);
const STAGES = new Set(['target', 'contacted', 'meeting', 'diligence', 'term-sheet', 'committed', 'passed']);
const NON_NEGATIVE_METRICS = [
  'newMrr',
  'expansionMrr',
  'churnedMrr',
  'contractionMrr',
  'customers',
  'newCustomers',
  'salesMarketingSpend',
] as const;

function workspaceShapeProblems(ws: unknown): string[] {
  const out: string[] = [];
  const bad = (msg: string): void => {
    out.push(msg);
  };
  const isObj = (v: unknown): v is Record<string, unknown> =>
    v !== null && typeof v === 'object' && !Array.isArray(v);
  const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
  const optStr = (v: unknown): boolean => v === undefined || typeof v === 'string';

  if (!isObj(ws)) return [`workspace is not an object (${typeof ws})`];
  const w = ws;

  if (w.version !== 1) bad(`version is ${String(w.version)}, expected 1`);
  if (typeof w.isSample !== 'boolean') bad('isSample is not a boolean');
  if (typeof w.updatedAt !== 'string') bad('updatedAt is not a string');

  // company
  if (!isObj(w.company)) {
    bad('company is not an object');
  } else {
    const c = w.company;
    if (typeof c.name !== 'string' || c.name.length === 0) bad('company.name is not a non-empty string');
    if (typeof c.currency !== 'string' || c.currency.length === 0) bad('company.currency is not a non-empty string');
    if (!optStr(c.stage)) bad('company.stage is neither a string nor undefined');
  }

  // runway
  if (!isObj(w.runway)) {
    bad('runway is not an object');
  } else {
    const r = w.runway;
    if (!finite(r.cash)) bad('runway.cash is not a finite number');
    if (!(finite(r.monthlyRevenue) && r.monthlyRevenue >= 0)) bad('runway.monthlyRevenue is not a finite number >= 0');
    if (!finite(r.revenueGrowthPct)) bad('runway.revenueGrowthPct is not a finite number');
    if (!(finite(r.grossMarginPct) && r.grossMarginPct >= 0 && r.grossMarginPct <= 100)) {
      bad('runway.grossMarginPct is not within 0..100');
    }
    if (!(finite(r.monthlyPayroll) && r.monthlyPayroll >= 0)) bad('runway.monthlyPayroll is not a finite number >= 0');
    if (!(finite(r.monthlyOpex) && r.monthlyOpex >= 0)) bad('runway.monthlyOpex is not a finite number >= 0');
    if (r.opexGrowthPct !== undefined && !finite(r.opexGrowthPct)) bad('runway.opexGrowthPct is present but not a finite number');
    if (!(Number.isInteger(r.horizonMonths) && (r.horizonMonths as number) >= 1 && (r.horizonMonths as number) <= 120)) {
      bad('runway.horizonMonths is not an integer within 1..120');
    }
    if (!optStr(r.startMonth)) bad('runway.startMonth is neither a string nor undefined');

    const cashEvents = (name: 'raises' | 'oneOffs', list: unknown): void => {
      if (!Array.isArray(list)) {
        bad(`runway.${name} is not an array`);
        return;
      }
      list.forEach((e, i) => {
        if (!isObj(e)) {
          bad(`runway.${name}[${i}] is not an object`);
          return;
        }
        if (!(Number.isInteger(e.month) && (e.month as number) >= 1 && (e.month as number) <= 120)) {
          bad(`runway.${name}[${i}].month is not an integer within 1..120`);
        }
        if (!(finite(e.amount) && e.amount >= 0)) bad(`runway.${name}[${i}].amount is not a finite number >= 0`);
        if (!optStr(e.label)) bad(`runway.${name}[${i}].label is neither a string nor undefined`);
      });
    };
    cashEvents('raises', r.raises);
    cashEvents('oneOffs', r.oneOffs);

    if (!Array.isArray(r.hires)) {
      bad('runway.hires is not an array');
    } else {
      (r.hires as unknown[]).forEach((h, i) => {
        if (!isObj(h)) {
          bad(`runway.hires[${i}] is not an object`);
          return;
        }
        if (!(Number.isInteger(h.month) && (h.month as number) >= 1 && (h.month as number) <= 120)) {
          bad(`runway.hires[${i}].month is not an integer within 1..120`);
        }
        if (!(finite(h.monthlyCost) && h.monthlyCost >= 0)) bad(`runway.hires[${i}].monthlyCost is not a finite number >= 0`);
        if (!optStr(h.title)) bad(`runway.hires[${i}].title is neither a string nor undefined`);
      });
    }
  }

  // capTable
  if (!isObj(w.capTable)) {
    bad('capTable is not an object');
  } else {
    const c = w.capTable;
    if (!Array.isArray(c.holders)) {
      bad('capTable.holders is not an array');
    } else {
      (c.holders as unknown[]).forEach((h, i) => {
        if (!isObj(h)) {
          bad(`capTable.holders[${i}] is not an object`);
          return;
        }
        if (!optStr(h.id)) bad(`capTable.holders[${i}].id is neither a string nor undefined`);
        if (typeof h.name !== 'string' || h.name.length > 80) bad(`capTable.holders[${i}].name is not a string of at most 80 chars`);
        if (!HOLDER_KINDS.has(String(h.kind))) bad(`capTable.holders[${i}].kind is not a known holder kind`);
        if (!(finite(h.shares) && h.shares >= 0)) bad(`capTable.holders[${i}].shares is not a finite number >= 0`);
      });
    }
    if (!Array.isArray(c.safes)) {
      bad('capTable.safes is not an array');
    } else {
      (c.safes as unknown[]).forEach((s, i) => {
        if (!isObj(s)) {
          bad(`capTable.safes[${i}] is not an object`);
          return;
        }
        if (!optStr(s.id)) bad(`capTable.safes[${i}].id is neither a string nor undefined`);
        if (typeof s.investor !== 'string' || s.investor.length > 80) {
          bad(`capTable.safes[${i}].investor is not a string of at most 80 chars`);
        }
        if (!(finite(s.amount) && s.amount >= 0)) bad(`capTable.safes[${i}].amount is not a finite number >= 0`);
        if (!SAFE_KINDS.has(String(s.kind))) bad(`capTable.safes[${i}].kind is not post-money or pre-money`);
        if (s.cap !== undefined && !(finite(s.cap) && s.cap >= 0)) {
          bad(`capTable.safes[${i}].cap is present but not a finite number >= 0`);
        }
        if (s.discountPct !== undefined && !(finite(s.discountPct) && s.discountPct >= 0 && s.discountPct <= 90)) {
          bad(`capTable.safes[${i}].discountPct is present but not within 0..90`);
        }
      });
    }
    if (!(finite(c.optionsGranted) && c.optionsGranted >= 0)) bad('capTable.optionsGranted is not a finite number >= 0');
    if (!(finite(c.optionPoolAvailable) && c.optionPoolAvailable >= 0)) {
      bad('capTable.optionPoolAvailable is not a finite number >= 0');
    }
    if (c.round !== null) {
      if (!isObj(c.round)) {
        bad('capTable.round is neither null nor an object');
      } else {
        const r = c.round;
        if (!optStr(r.name)) bad('capTable.round.name is neither a string nor undefined');
        if (!optStr(r.investor)) bad('capTable.round.investor is neither a string nor undefined');
        if (!(finite(r.preMoney) && r.preMoney > 0)) bad('capTable.round.preMoney is not a finite number > 0');
        if (!(finite(r.investment) && r.investment > 0)) bad('capTable.round.investment is not a finite number > 0');
        if (!(finite(r.targetPoolPct) && r.targetPoolPct >= 0 && r.targetPoolPct <= 50)) {
          bad('capTable.round.targetPoolPct is not within 0..50');
        }
      }
    }
  }

  // metrics
  if (!isObj(w.metrics)) {
    bad('metrics is not an object');
  } else {
    const m = w.metrics;
    if (!(finite(m.mrr) && m.mrr >= 0)) bad('metrics.mrr is not a finite number >= 0');
    for (const key of NON_NEGATIVE_METRICS) {
      if (m[key] !== undefined && !(finite(m[key]) && (m[key] as number) >= 0)) {
        bad(`metrics.${key} is present but not a finite number >= 0`);
      }
    }
    if (m.grossMarginPct !== undefined && !(finite(m.grossMarginPct) && m.grossMarginPct >= 0 && m.grossMarginPct <= 100)) {
      bad('metrics.grossMarginPct is present but not within 0..100');
    }
    if (m.netBurn !== undefined && !finite(m.netBurn)) bad('metrics.netBurn is present but not a finite number');
  }

  // pipeline
  if (!isObj(w.pipeline)) {
    bad('pipeline is not an object');
  } else {
    const p = w.pipeline;
    if (!optStr(p.roundName)) bad('pipeline.roundName is neither a string nor undefined');
    if (!(p.target === null || (finite(p.target) && p.target > 0))) bad('pipeline.target is neither null nor a finite number > 0');
    if (!Array.isArray(p.investors)) {
      bad('pipeline.investors is not an array');
    } else {
      (p.investors as unknown[]).forEach((inv, i) => {
        if (!isObj(inv)) {
          bad(`pipeline.investors[${i}] is not an object`);
          return;
        }
        if (typeof inv.id !== 'string' || inv.id.length === 0) bad(`pipeline.investors[${i}].id is not a non-empty string`);
        if (typeof inv.name !== 'string' || inv.name.length > 80) {
          bad(`pipeline.investors[${i}].name is not a string of at most 80 chars`);
        }
        if (!STAGES.has(String(inv.stage))) bad(`pipeline.investors[${i}].stage is not a known stage (${String(inv.stage)})`);
        if (inv.checkSize !== undefined && !(finite(inv.checkSize) && inv.checkSize >= 0)) {
          bad(`pipeline.investors[${i}].checkSize is present but not a finite number >= 0`);
        }
        for (const key of ['firm', 'lastContact', 'nextStep', 'nextStepBy', 'notes', 'intro', 'createdAt', 'updatedAt']) {
          if (!optStr(inv[key])) bad(`pipeline.investors[${i}].${key} is neither a string nor undefined`);
        }
      });
    }
  }

  try {
    JSON.parse(JSON.stringify(w));
  } catch {
    bad('workspace is not JSON-serializable');
  }
  return out;
}

// ---------------------------------------------------------------------------
// Seed-driven corruption of a valid workspace.
// ---------------------------------------------------------------------------

type PathSeg = string | number;

/** Every path to a nested value (objects and array elements). */
function collectPaths(
  value: unknown,
  prefix: PathSeg[] = [],
  out: PathSeg[][] = [],
  seen: WeakSet<object> = new WeakSet(),
): PathSeg[][] {
  if (value === null || typeof value !== 'object') return out;
  if (seen.has(value as object)) return out;
  seen.add(value as object);
  for (const key of Object.keys(value as Record<string, unknown>)) {
    const seg: PathSeg = Array.isArray(value) ? Number(key) : key;
    const p = [...prefix, seg];
    out.push(p);
    // Never walk the prototype machinery; it is not part of a JSON document.
    if (seg === '__proto__' || seg === 'constructor' || seg === 'prototype') continue;
    collectPaths((value as Record<PathSeg, unknown>)[seg], p, out, seen);
  }
  return out;
}

const JUNK: readonly unknown[] = [
  // wrong-typed scalars
  'nope',
  '',
  '123',
  'null',
  'true',
  '9'.repeat(64),
  0,
  -1,
  -99999,
  3.5,
  1e21,
  -1e21,
  Number.MAX_SAFE_INTEGER,
  1e-9,
  true,
  false,
  null,
  // arrays where objects/numbers are expected, objects where arrays are expected
  [],
  [1, 2, 3],
  ['x', null],
  [{}],
  [[]],
  {},
  { nested: { deep: [1, null, 'x'] } },
  { length: 3 },
];

const EXTRA_KEYS = ['evil', 'extra', 'unexpected', '0', '__proto__', 'toJSON'] as const;

/** Apply one random corruption in place; returns a label for diagnostics. */
function corruptOnce(root: Record<string, unknown>, rnd: () => number): string {
  const paths = collectPaths(root);
  if (paths.length === 0) return 'no-paths';
  const p = pick(rnd, paths);
  // Object.prototype wiring is not something a JSON file can contain; skip it
  // so the fuzzer only produces documents the store could actually see.
  if (p.some((seg) => seg === '__proto__' || seg === 'constructor' || seg === 'prototype')) return 'skip-proto';
  let parent: unknown = root;
  for (const seg of p.slice(0, -1)) {
    if (parent === null || typeof parent !== 'object') return 'no-parent';
    parent = (parent as Record<PathSeg, unknown>)[seg];
  }
  if (parent === null || typeof parent !== 'object') return 'no-parent';
  const last = p[p.length - 1]!;
  const action = rnd();

  if (action < 0.12 && !Array.isArray(parent)) {
    delete (parent as Record<PathSeg, unknown>)[last];
    return `delete ${p.join('.')}`;
  }
  if (action < 0.22) {
    const key = pick(rnd, EXTRA_KEYS);
    try {
      Object.defineProperty(parent, key, {
        // Fresh copy every time: a shared junk object would be mutated later and
        // could end up referring to itself, which is not a JSON document.
        value: structuredClone(pick(rnd, JUNK)),
        enumerable: true,
        configurable: true,
        writable: true,
      });
    } catch {
      // ignored: the label still describes what we tried
    }
    return `extra ${key} in ${p.join('.')}`;
  }

  const junk = structuredClone(pick(rnd, JUNK));
  try {
    (parent as Record<PathSeg, unknown>)[last] = junk;
  } catch {
    return `set-failed ${p.join('.')}`;
  }
  return `set ${p.join('.')} = ${JSON.stringify(junk) ?? 'undefined'}`;
}

const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T;

// ---------------------------------------------------------------------------
// repairWorkspace fuzz
// ---------------------------------------------------------------------------

describe('repairWorkspace fuzz (seeded)', () => {
  it('never throws and returns the documented shape for 200 random corruptions', async () => {
    const rnd = mulberry32(0xc0ffee);
    const bases: Workspace[] = [sampleWorkspace(new Date(0)), emptyWorkspace(new Date(0))];
    const problems: string[] = [];

    for (let i = 0; i < 200; i++) {
      const corrupted = clone(bases[i % bases.length]!);
      const ops: string[] = [];
      const corruptions = 1 + Math.floor(rnd() * 4);
      for (let k = 0; k < corruptions; k++) ops.push(corruptOnce(corrupted as unknown as Record<string, unknown>, rnd));

      // Occasionally replace the whole document with a non-object or a nested wrapper.
      let input: unknown = corrupted;
      const roll = rnd();
      if (roll < 0.05) input = null;
      else if (roll < 0.1) input = 42;
      else if (roll < 0.15) input = 'workspace';
      else if (roll < 0.2) input = [corrupted];

      let ws: Workspace;
      try {
        ws = repairWorkspace(input);
      } catch (err) {
        problems.push(`#${i} [${ops.join('; ')}]: repairWorkspace threw: ${String(err)}`);
        continue;
      }
      const found = workspaceShapeProblems(ws);
      if (found.length > 0) problems.push(`#${i} [${ops.join('; ')}]: ${found.join('; ')}`);

      // Every fifth case also travels through the real load() path (JSON on disk).
      if (i % 5 === 0) {
        const dir = tmp();
        const store = new Store(dir);
        const text = JSON.stringify(input) ?? 'null';
        writeFileSync(store.file, text);
        try {
          const loaded = await store.load();
          const foundOnLoad = workspaceShapeProblems(loaded);
          if (foundOnLoad.length > 0) problems.push(`#${i} loaded [${ops.join('; ')}]: ${foundOnLoad.join('; ')}`);
          JSON.parse(readFileSync(store.file, 'utf8'));
        } catch (err) {
          problems.push(`#${i} [${ops.join('; ')}]: store.load() threw: ${String(err)}`);
        }
      }
    }

    expect(problems).toEqual([]);
  });

  // Round 3: a repaired workspace must survive a save and a reload unchanged. If it did not,
  // the revision a save returns would differ from the one the next load computes, and the
  // view's next edit would be refused as "changed elsewhere" although nothing changed.
  it('is a fixed point: repairing a saved, reloaded workspace changes nothing, revisions included (300 corruptions)', () => {
    const rnd = mulberry32(0x5eed3);
    const bases: Workspace[] = [sampleWorkspace(new Date(0)), emptyWorkspace(new Date(0))];
    const problems: string[] = [];
    for (let i = 0; i < 300; i++) {
      const corrupted = clone(bases[i % bases.length]!);
      const ops: string[] = [];
      const corruptions = 1 + Math.floor(rnd() * 5);
      for (let k = 0; k < corruptions; k++) ops.push(corruptOnce(corrupted as unknown as Record<string, unknown>, rnd));
      const once = repairWorkspace(corrupted);
      const twice = repairWorkspace(JSON.parse(JSON.stringify(once)));
      if (JSON.stringify(twice) !== JSON.stringify(once)) problems.push(`#${i} [${ops.join('; ')}]: second repair changed the workspace`);
      const [a, b] = [sectionRevisions(once), sectionRevisions(twice)];
      for (const section of Object.keys(a) as Array<keyof typeof a>) {
        if (a[section] !== b[section]) problems.push(`#${i} [${ops.join('; ')}]: ${section} revision moved after a reload`);
      }
    }
    expect(problems).toEqual([]);
  });

  it('treats non-object documents as an empty workspace', () => {
    for (const input of [null, undefined, 0, '', 'x', true, [], () => 1, Symbol('s')]) {
      const ws = repairWorkspace(input);
      expect(workspaceShapeProblems(ws)).toEqual([]);
      expect(ws.version).toBe(1);
      expect(ws.isSample).toBe(false);
    }
  });
});

// ---------------------------------------------------------------------------
// Unparseable files: backup + fresh sample
// ---------------------------------------------------------------------------

const parseThrows = (text: string): boolean => {
  try {
    JSON.parse(text);
    return false;
  } catch {
    return true;
  }
};

describe('unparseable workspace files (seeded)', () => {
  it('reads each garbage file as the sample without touching it; the first save backs it up as workspace.json.corrupt-*', async () => {
    const rnd = mulberry32(0xbadf00d);
    const valid = JSON.stringify(sampleWorkspace(new Date(0)), null, 2);
    const GARBAGE_CHARS = Array.from('{}[]",:0123456789abcdefNULL\n\t \u0000\u0001é世界💥');
    const known = ['{ not json', '', '   ', '\u0000', '{"a":', 'null null', 'undefined', '<html></html>', 'NaN', 'tru', '{} trailing'];

    const garbage: string[] = [];
    const seen = new Set<string>();
    let attempts = 0;
    while (garbage.length < 12 && attempts < 500) {
      attempts++;
      const kind = rnd();
      let text: string;
      if (kind < 0.4) {
        // Truncated valid JSON (a strict prefix of an object/array document can never parse).
        const cut = Math.max(1, Math.floor(valid.length * (0.02 + rnd() * 0.9)));
        text = valid.slice(0, cut);
      } else if (kind < 0.7) {
        const len = 5 + Math.floor(rnd() * 60);
        let s = '';
        for (let i = 0; i < len; i++) s += GARBAGE_CHARS[Math.floor(rnd() * GARBAGE_CHARS.length)];
        text = s;
      } else if (kind < 0.9) {
        text = pick(rnd, known);
      } else {
        // Valid JSON with a syntax error spliced in.
        const at = Math.floor(rnd() * valid.length);
        text = `${valid.slice(0, at)}${pick(rnd, [',,', ':', '}', '"', '{', '\\'])}${valid.slice(at)}`;
      }
      if (!parseThrows(text) || seen.has(text)) continue;
      seen.add(text);
      garbage.push(text);
    }
    expect(garbage.length).toBe(12);

    for (const text of garbage) {
      const dir = tmp();
      const store = new Store(dir);
      await store.update(() => undefined); // a saved workspace first, like a real corrupted one
      writeFileSync(store.file, text, 'utf8');

      const ws = await store.load();
      expect(workspaceShapeProblems(ws)).toEqual([]);
      expect(ws.isSample).toBe(true);
      expect(ws.pipeline.investors.length).toBeGreaterThan(0);
      // A read leaves the file as it is.
      expect(readdirSync(dir)).toEqual(['workspace.json']);
      expect(readFileSync(store.file).equals(Buffer.from(text, 'utf8'))).toBe(true);

      await store.update(() => undefined);
      const backups = readdirSync(dir).filter((f) => f.startsWith('workspace.json.corrupt-'));
      expect(backups).toHaveLength(1);
      expect(readFileSync(path.join(dir, backups[0]!)).equals(Buffer.from(text, 'utf8'))).toBe(true);

      const fresh = JSON.parse(readFileSync(store.file, 'utf8'));
      expect(fresh.isSample).toBe(true);
      expect(workspaceShapeProblems(repairWorkspace(fresh))).toEqual([]);
      expect(tmpFilesLeft(dir)).toEqual([]);
    }
  });
});

// ---------------------------------------------------------------------------
// Concurrent writes and atomic reads
// ---------------------------------------------------------------------------

describe('concurrent writes (seeded)', () => {
  it.each([
    [1],
    [7],
    [424242],
  ])('all 20 concurrent updates land exactly once (seed %i)', async (seed) => {
    const rnd = mulberry32(seed * 7919 + 13);
    const dir = tmp();
    const store = new Store(dir);
    await store.update((w) => {
      Object.assign(w, emptyWorkspace(new Date(0)));
    });

    const ids = Array.from({ length: 20 }, (_, i) => `s${seed}-inv-${i}`);
    await Promise.all(
      ids.map((id) =>
        store.update(async (w) => {
          // Random async work inside the mutator: only the store's queue keeps
          // these from interleaving, not the order they happen to resolve in.
          const spins = 1 + Math.floor(rnd() * 3);
          for (let s = 0; s < spins; s++) await Promise.resolve();
          await new Promise((resolve) => setTimeout(resolve, Math.floor(rnd() * 2)));
          w.pipeline.investors.push({ id, name: `Investor ${id}`, stage: 'target' });
          w.metrics.mrr = (w.metrics.mrr ?? 0) + 1;
        }).then(() => {
          // Atomicity smoke: right after an update resolves the file must parse.
          expect(() => JSON.parse(readFileSync(store.file, 'utf8'))).not.toThrow();
        }),
      ),
    );

    const onDisk = JSON.parse(readFileSync(store.file, 'utf8'));
    expect(onDisk.pipeline.investors).toHaveLength(20);
    const diskIds = onDisk.pipeline.investors.map((inv: { id: string }) => inv.id);
    expect(new Set(diskIds).size).toBe(20);
    expect([...diskIds].sort()).toEqual([...ids].sort());
    expect(onDisk.metrics.mrr).toBe(20);
    expect(typeof onDisk.updatedAt).toBe('string');
    expect(workspaceShapeProblems(repairWorkspace(onDisk))).toEqual([]);

    const reloaded = await store.load();
    expect(reloaded.pipeline.investors).toHaveLength(20);
    expect(reloaded.metrics.mrr).toBe(20);
    expect(tmpFilesLeft(dir)).toEqual([]);
  });

  it('never exposes a partially-written file to a concurrent reader', async () => {
    const dir = tmp();
    const store = new Store(dir);
    await store.update((w) => {
      Object.assign(w, emptyWorkspace(new Date(0)));
    });

    let finished = false;
    let reads = 0;
    const failures: string[] = [];
    const reader = (async () => {
      while (!finished) {
        try {
          const text = await fsp.readFile(store.file, 'utf8');
          reads++;
          JSON.parse(text);
        } catch (err) {
          if ((err as NodeJS.ErrnoException).code !== 'ENOENT') failures.push(String(err));
        }
        await new Promise((resolve) => setImmediate(resolve));
      }
    })();

    const writes = Array.from({ length: 25 }, (_, i) =>
      store.update((w) => {
        w.metrics.mrr = (w.metrics.mrr ?? 0) + 1;
        w.pipeline.investors.push({ id: `r-${i}`, name: `Reader ${i}`, stage: 'target' });
      }),
    );
    await Promise.all(writes);
    finished = true;
    await reader;

    expect(failures).toEqual([]);
    expect(reads).toBeGreaterThan(0);
    const onDisk = JSON.parse(readFileSync(store.file, 'utf8'));
    expect(onDisk.metrics.mrr).toBe(25);
    expect(onDisk.pipeline.investors).toHaveLength(25);
    expect(tmpFilesLeft(dir)).toEqual([]);
  });
});
