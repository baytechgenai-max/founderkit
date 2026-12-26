/**
 * Accessibility, structure and theme invariants for every view and layout (round 39 QA hardening).
 *
 * Views and profiles are pure string builders, so these run in plain Node: they pin the contracts that
 * `frontend/scripts/browser-check.mjs` checks in headless Chrome, on sample, empty and long-name data:
 * - every table has a caption and a scoped header cell;
 * - every form control has an accessible name (a wrapping label, aria-label or aria-labelledby) and every
 *   button has text or an aria-label; overview cards (role=link) are in the tab order;
 * - every horizontally scrolling box is a named, focusable region; every SVG is labelled or hidden;
 * - ids are unique, ARIA references resolve, heading levels never jump, details start with a summary;
 * - the tab row keeps roving tabindex and one selected tab, and the panel is labelled by that tab;
 * - no undefined/NaN/Infinity or negative zero reaches a founder (sample, empty and 80-character names);
 * - the light and dark themes define the same CSS custom properties, and no colour is hard-coded outside them.
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import sample from '../../data/sample-workspace.json';
import { briefingProfile, classicProfile, onePagerProfile } from '../src/ui/profiles';
import { profileRegistry, viewRegistry } from '../src/ui/registry';
import type { State, UiContext, Workspace } from '../src/ui/types';
import '../src/ui/views';

const here = path.dirname(fileURLToPath(import.meta.url));
const css = readFileSync(path.join(here, '..', 'src', 'style.css'), 'utf8');

const SAMPLE = sample as unknown as Workspace;
const CTX: UiContext = { config: { profile: 'classic', density: 'comfortable' }, exitValue: 100_000_000, demo: false };

const EMPTY: Workspace = {
  isSample: false,
  company: { name: 'My company', currency: 'USD' },
  runway: { cash: 0, monthlyRevenue: 0, revenueGrowthPct: 0, grossMarginPct: 80, monthlyPayroll: 0, monthlyOpex: 0, hires: [], raises: [], oneOffs: [], horizonMonths: 36 },
  capTable: { holders: [], optionsGranted: 0, optionPoolAvailable: 0, safes: [], round: null },
  metrics: { mrr: 0 },
  pipeline: { target: null, investors: [] },
};

const LONG = 'W'.repeat(80);

/** Every name the founder can type as long as the schemas allow, with no spaces, on the sample numbers. */
function longNames(): Workspace {
  const ws = structuredClone(SAMPLE);
  ws.company.name = LONG;
  ws.capTable.holders = [
    { id: 'h1', name: LONG, kind: 'founder', shares: 4_000_000 },
    { id: 'h2', name: `${'V'.repeat(70)} Ventures`, kind: 'investor', shares: 2_000_000 },
  ];
  ws.capTable.safes = [{ id: 's1', investor: LONG, amount: 500_000, kind: 'post-money', cap: 8_000_000 }];
  ws.capTable.round = { name: LONG, investor: LONG, preMoney: 10_000_000, investment: 2_000_000, targetPoolPct: 10, closeDate: '2027-01-15' };
  ws.capTable.offers = [
    { name: LONG, preMoney: 20_000_000, investment: 5_000_000, targetPoolPct: 15 },
    { name: 'Beta', preMoney: 16_000_000, investment: 5_000_000, targetPoolPct: 10 },
  ];
  ws.capTable.laterRounds = [{ name: LONG, preMoney: 40_000_000, investment: 10_000_000 }];
  ws.pipeline.investors = [{ id: 'i1', name: LONG, firm: LONG, stage: 'meeting', nextStep: LONG, intro: LONG }];
  ws.pipeline.roundName = LONG;
  return ws;
}

const state = (ws: Workspace, view: string): State => ({ view, today: '2026-12-05', month: '2026-12', workspace: ws, draft: false });
const views = viewRegistry.list();
const profiles = profileRegistry.list();
const CASES: Array<[string, Workspace]> = [
  ['sample', SAMPLE],
  ['empty', EMPTY],
  ['long names', longNames()],
];

const stripTags = (s: string): string => s.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();

/** Problems with the controls, buttons, links, tables, scroll boxes and SVGs in one rendered HTML string. */
function structureProblems(html: string): string[] {
  const out: string[] = [];
  const open = (re: RegExp): RegExpMatchArray[] => [...html.matchAll(re)];

  for (const m of open(/<(input|select|textarea)\b([^>]*)>/g)) {
    const [tag, , attrs = ''] = m;
    if (/type='(hidden|submit)'/.test(attrs)) continue;
    if (/aria-label='[^']+'|aria-labelledby='[^']+'/.test(attrs)) continue;
    const before = html.slice(0, m.index);
    const labelStart = before.lastIndexOf('<label');
    if (labelStart < 0 || before.lastIndexOf('</label>') > labelStart) {
      out.push(`control without a name: ${tag.slice(0, 90)}`);
      continue;
    }
    const labelText = stripTags(html.slice(labelStart, m.index));
    if (!labelText) out.push(`control inside an empty label: ${tag.slice(0, 90)}`);
  }
  for (const m of open(/<button\b([^>]*)>([\s\S]*?)<\/button>/g)) {
    const [, attrs = '', body = ''] = m;
    if (!/aria-label='[^']+'/.test(attrs) && !stripTags(body)) out.push(`button without a name: ${m[0].slice(0, 90)}`);
  }
  for (const m of open(/<(\w+)\b([^>]*role='link'[^>]*)>/g)) {
    if (!/tabindex='0'/.test(m[2]!)) out.push(`link role outside the tab order: ${m[0].slice(0, 90)}`);
  }
  for (const m of open(/<svg\b([^>]*)>/g)) {
    const attrs = m[1]!;
    if (!/aria-hidden='true'/.test(attrs) && !(/role='img'/.test(attrs) && /aria-label='[^']+'/.test(attrs))) out.push(`unlabelled svg: ${m[0].slice(0, 90)}`);
  }
  for (const m of open(/<table\b[\s\S]*?<\/table>/g)) {
    const t = m[0];
    if (!/<caption\b/.test(t)) out.push(`table without a caption: ${stripTags(t.slice(0, 120)).slice(0, 50)}`);
    for (const th of t.match(/<th\b[^>]*>/g) ?? []) if (!/scope='(col|row)'/.test(th)) out.push(`th without scope: ${th.slice(0, 70)}`);
  }
  for (const m of open(/<div class='scroll'([^>]*)>/g)) {
    const attrs = m[1]!;
    if (!/tabindex='0'/.test(attrs) || !/role='region'/.test(attrs) || !/aria-label='[^']*scrollable'/.test(attrs)) {
      out.push(`scroll box is not a focusable named region: ${m[0]}`);
    }
  }
  for (const m of open(/<details\b[^>]*>([\s\S]*?)<\/details>/g)) {
    if (!/^\s*<summary\b/.test(m[1]!)) out.push(`details without a leading summary: ${m[0].slice(0, 80)}`);
  }
  return out;
}

/** Duplicate ids, dangling ARIA references and heading jumps in a whole rendered screen. */
function relationProblems(html: string): string[] {
  const out: string[] = [];
  const ids = [...html.matchAll(/\bid='([^']+)'/g)].map((m) => m[1]!);
  const seen = new Set<string>();
  for (const id of ids) {
    if (seen.has(id)) out.push(`duplicate id '${id}'`);
    seen.add(id);
  }
  for (const m of html.matchAll(/\b(aria-labelledby|aria-describedby|aria-controls)='([^']*)'/g)) {
    for (const ref of m[2]!.split(/\s+/).filter(Boolean)) if (!seen.has(ref)) out.push(`dangling ${m[1]}='${ref}'`);
  }
  let last = 0;
  for (const m of html.matchAll(/<h([1-6])\b/g)) {
    const level = Number(m[1]);
    if (last && level > last + 1) out.push(`heading jump h${last} to h${level}`);
    last = level;
  }
  return out;
}

describe('view accessibility and structure (plain-Node invariants)', () => {
  for (const [label, ws] of CASES) {
    for (const view of views) {
      it(`${view.id} (${label}): named controls, scoped tables, focusable regions, unique ids, heading order`, () => {
        const html = view.render(state(ws, view.id), CTX);
        expect(html.length).toBeGreaterThan(40);
        expect(structureProblems(html)).toEqual([]);
        expect(relationProblems(html)).toEqual([]);
        expect(html).not.toMatch(/undefined|NaN|Infinity|\[object Object\]/);
        // No negative zero reaches the founder ("-0%", "-0.0", "-$0").
        expect(html).not.toMatch(/-(?:0%|0\.0(?![1-9])|\$0(?![.,\d]))/);
        // Views are markup and data attributes only: no scripts, inline handlers or javascript: URLs.
        expect(html).not.toMatch(/<script\b|\son[a-z]+='|javascript:/i);
      });
    }
  }

  it('reports a real defect: an unlabelled input, an unscoped header and a duplicate id are flagged', () => {
    const planted = `<h1>x</h1><h3>skip</h3><table><tr><th>No scope</th></tr></table><input><button></button><div id='a'></div><span id='a'></span><div aria-labelledby='nope'></div><div class='scroll'><svg></svg></div>`;
    const props = [...structureProblems(planted), ...relationProblems(planted)].join('\n');
    for (const needle of ['control without a name', 'button without a name', 'table without a caption', 'th without scope', 'duplicate id', 'dangling aria-labelledby', 'heading jump', 'scroll box is not a focusable named region', 'unlabelled svg']) {
      expect(props, needle).toContain(needle);
    }
  });
});

describe('layouts: tabs, tab panel, landmarks and the one-pager', () => {
  for (const [label, ws] of CASES) {
    for (const view of views) {
      it(`classic + briefing + one-pager (${view.id}, ${label}): shell structure holds`, () => {
        for (const profile of [classicProfile, briefingProfile, onePagerProfile]) {
          const html = profile.shell({ state: state(ws, view.id), ctx: CTX, views, profiles, status: 'Saved' });
          const where = `${profile.id} / ${view.id} / ${label}`;
          expect(structureProblems(html), where).toEqual([]);
          expect(relationProblems(html), where).toEqual([]);
          expect(html, where).not.toMatch(/undefined|NaN|Infinity|\[object Object\]/);
          expect(html.match(/<main\b/g), where).toHaveLength(1);
          if (profile.id === 'one-pager') {
            const opened = [...html.matchAll(/data-view='([^']+)' data-ui='classic'/g)].map((m) => m[1]);
            expect(opened.length, where).toBeGreaterThanOrEqual(4);
            continue;
          }
          // The tab row: one selected tab in the tab order, the rest reachable by arrows, inside a tablist.
          const tabs = [...html.matchAll(/<button role='tab'[^>]*>/g)].map((m) => m[0]);
          expect(tabs.length, where).toBe(views.length);
          expect(tabs.filter((t) => /tabindex='0'/.test(t)).length, where).toBe(1);
          expect(tabs.filter((t) => /aria-selected='true'/.test(t)).length, where).toBe(1);
          expect(tabs.find((t) => /tabindex='0'/.test(t)), where).toContain(`data-view='${view.id}'`);
          expect(html, where).toContain("role='tablist'");
          expect(html, where).toContain(`aria-labelledby='tab-${view.id}'`);
          // Layout and density controls are named and announce their state.
          expect(html, where).toContain("<label class='ui-layout'><span>Layout</span>");
          expect(html, where).toMatch(/data-act='ui-density' aria-pressed='(true|false)'/);
        }
      });
    }
  }

  it('a view that throws is contained in an alert and the other chrome still renders', () => {
    const broken = { id: 'broken', label: 'Broken', render: () => { throw new Error('boom'); } };
    const html = classicProfile.shell({ state: state(SAMPLE, 'broken'), ctx: CTX, views: [...views, broken], profiles, status: '' });
    expect(html).toContain("role='alert'");
    expect(html).toContain('The Broken view could not be drawn: boom');
    expect(html).toContain("data-nav");
  });
});

describe('themes: light and dark define the same tokens, and colour lives only in them', () => {
  const block = (start: string): string => {
    const i = css.indexOf(start);
    expect(i, start).toBeGreaterThanOrEqual(0);
    const open = css.indexOf('{', i);
    const close = css.indexOf('}', open);
    return css.slice(open + 1, close);
  };
  const tokensOf = (body: string): string[] => [...body.matchAll(/(--[a-z0-9-]+)\s*:/g)].map((m) => m[1]!);

  const light = tokensOf(block(':root {'));
  const darkMedia = tokensOf(block("@media (prefers-color-scheme: dark) {\n  :root:not([data-theme='light']) {"));
  const darkAttr = tokensOf(block(":root[data-theme='dark'] {"));

  it('defines every light custom property in both dark blocks (media preference and explicit data-theme)', () => {
    expect(light.length).toBeGreaterThanOrEqual(10);
    expect([...darkMedia].sort()).toEqual([...light].sort());
    expect([...darkAttr].sort()).toEqual([...light].sort());
    expect(darkMedia.length).toBe(light.length);
  });

  it('hard-codes no colour outside the token blocks (the autoplay shadow is the one translucent exception)', () => {
    let rest = css;
    for (const start of [':root {', "@media (prefers-color-scheme: dark) {\n  :root:not([data-theme='light']) {", ":root[data-theme='dark'] {"]) {
      const i = rest.indexOf(start);
      const open = rest.indexOf('{', i);
      const close = rest.indexOf('}', open);
      rest = rest.slice(0, i) + rest.slice(close + 1);
    }
    expect(rest).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
    expect(rest.match(/\brgba?\([^)]*\)|\bhsla?\([^)]*\)/g) ?? []).toEqual(['rgb(0 0 0 / 18%)']);
  });
});
