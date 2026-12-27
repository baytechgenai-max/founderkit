/**
 * The investor update view: what it shows on the sample company (last month's update as the baseline), the
 * hand-computed case of code/test/update.test.ts, agreement with the assistant's text (updateLines) on seeded
 * random workspaces, escaping of the founder's words, and the brief.
 */
import { describe, expect, it } from 'vitest';
import sample from '../../data/sample-workspace.json';
import { updateLines } from '../../backend/src/summaries';
import { sampleWorkspace } from '../../backend/src/store';
import { periodLabel, type SentUpdate } from '@founderkit/core';
import type { State, UiContext, Workspace } from '../src/ui/types';
import '../src/ui/views';
import update, { resetUpdateConfirm } from '../src/ui/views/update';
import { runAction, type ActionApi } from '../src/ui/actions';

const ctx: UiContext = { config: { profile: 'classic', density: 'comfortable' }, exitValue: 0, demo: false };
const state = (ws: Workspace, today = '2026-12-20'): State => ({ view: 'update', today, month: today.slice(0, 7), workspace: ws, draft: false });

const unescape = (s: string): string => s.replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)));
const textOf = (html: string): string => unescape(/<textarea id='upd-text'[^>]*>([\s\S]*?)<\/textarea>/.exec(html)?.[1] ?? '');

function rows(html: string): Map<string, string[]> {
  const start = html.indexOf("<table class='upd-table");
  const body = html.slice(start, html.indexOf('</table>', start));
  const out = new Map<string, string[]>();
  for (const row of body.split(/<tr[^>]*>/).slice(2)) {
    const cells = row
      .split(/<t[hd][^>]*>/)
      .slice(1)
      .map((c) => unescape(c.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim()));
    out.set(cells[0]!, cells.slice(1));
  }
  return out;
}

const base = (over: Partial<Workspace> = {}): Workspace =>
  ({
    isSample: false,
    company: { name: 'Acme', currency: 'USD' },
    runway: { cash: 1_250_000, monthlyPayroll: 80_000, monthlyOpex: 20_000, horizonMonths: 36 },
    capTable: { holders: [], optionsGranted: 0, optionPoolAvailable: 0, safes: [], round: null },
    metrics: { mrr: 0 },
    pipeline: { roundName: 'Seed', target: 2_000_000, investors: [{ id: 'a', name: 'A', stage: 'committed', checkSize: 500_000 }] },
    ...over,
  }) as Workspace;

const prev: SentUpdate = {
  id: 'u1',
  date: '2026-11-15',
  period: 'November 2026',
  text: 'Subject: Acme investor update, November 2026',
  figures: {
    month: '2026-11',
    currency: 'USD',
    cash: 1_400_000,
    netBurn: 90_000,
    runwayMonths: 15.56,
    cashOut: '2028-02',
    status: 'default-dead',
    horizonMonths: 36,
    mrr: 0,
    growthPct: null,
    customers: null,
    burnMultiple: null,
    committed: 200_000,
    target: 2_000_000,
    roundName: 'Seed',
  },
};

describe('investor update view', () => {
  it('shows the hand-computed changes: cash -$150K (-10.7%), cash-out 2 months earlier, +$300K committed', () => {
    const html = update.render(state(base({ updates: { draft: null, sent: [prev] } })), ctx);
    const r = rows(html);
    expect(r.get('Cash in bank')).toEqual(['$1.25M', '$1.4M', '-$150K, -10.7%']);
    expect(r.get('Runway')).toEqual(['12.5 months, cash out in December 2027', '15.6 months, cash out in February 2028', '2 months earlier']);
    expect(r.get('Seed')).toEqual(['$500K committed of $2M (25%)', '$200K committed of $2M (10%)', '+$300K committed']);
    expect(html).toContain('Compared with the update you recorded as sent on 2026-11-15 (November 2026).');
    expect(unescape(html)).toContain('Cash-out moved 2 months earlier since your November 2026 update: February 2028 then, December 2027 now.');
    expect(html).toContain("<td data-col='Change' class='g-poor'>2 months earlier</td>");
    // At phone width each figure stacks its three values, each named (style.css, table.upd-compare).
    expect(html).toContain("<table class='upd-table upd-compare'>");
    expect(html).toContain("<td data-col='Now'>$1.25M</td><td data-col='November 2026'>$1.4M</td>");
    expect(html).toContain('Updates you sent');
  });

  it('the sample company opens with last month\'s update as the baseline: default alive then, a cash-out now', () => {
    const ws = sampleWorkspace(new Date(2026, 11, 20)) as unknown as Workspace;
    const html = update.render(state(ws), ctx);
    expect(html).toContain('Investor update, December 2026');
    expect(html).toContain('(November 2026)');
    const r = rows(html);
    expect(r.get('Runway')?.[0]).toBe('13.3 months, cash out in January 2028');
    expect(r.get('Runway')?.[2]).toBe('no cash-out in the last update');
    expect(r.get('MRR')).toEqual(['$42K', '$37.6K', '+$4,400, +11.7%']);
    expect(unescape(html)).toContain('Your November 2026 update showed no cash-out on the plan; now cash runs out in January 2028 (13.3 months).');
  });

  it('the view and the assistant read the same draft text, on 40 seeded random workspaces', () => {
    let seed = 0x5eed;
    const rnd = (): number => {
      seed = (seed * 1_103_515_245 + 12_345) % 2 ** 31;
      return seed / 2 ** 31;
    };
    for (let i = 0; i < 40; i++) {
      const pick = <T,>(xs: T[]): T => xs[Math.floor(rnd() * xs.length)]!;
      const ws = base({
        company: { name: pick(['Acme', 'Zoë & Co', 'O"Brien <Labs>']), currency: pick(['USD', 'EUR', 'JPY']) },
        runway: { cash: Math.round(rnd() * 5e6), monthlyRevenue: Math.round(rnd() * 1e5), revenueGrowthPct: pick([0, 5, 12]), grossMarginPct: 80, monthlyPayroll: Math.round(rnd() * 2e5), monthlyOpex: Math.round(rnd() * 5e4), horizonMonths: 36 },
        metrics: pick([{ mrr: 0 }, { mrr: 40_000, newMrr: 5_000, churnedMrr: 1_000, customers: 80, netBurn: 90_000 }]),
        updates: {
          draft: pick([
            null,
            { highlights: ['Closed <b>Globex</b>'], asks: ["Intros to CFOs & VPs of 'Finance'"] },
            { goals: ['Ship <SSO>'], followUp: [{ kind: 'goal' as const, number: pick([1, 2]), status: pick(['done', 'partly', 'not-done', 'dropped'] as const), note: "It's \"live\"" }, { kind: 'ask' as const, number: 1, status: 'done' as const }] },
          ]),
          sent: pick([[], [prev], [{ ...prev, goals: ['Hire an <AE>', 'Ship SSO'], asks: ['Intros & more'] }], [{ ...prev, figures: { ...prev.figures, currency: 'EUR', cashOut: null, runwayMonths: null, status: 'profitable' as const } }]]),
        },
      });
      const today = pick(['2026-12-20', '2027-03-01']);
      const viewText = textOf(update.render(state(ws, today), ctx));
      const model = updateLines(ws as never, today).join('\n');
      const quoted = /"""\n([\s\S]*)\n"""/.exec(model)?.[1];
      expect(viewText, `workspace ${i}`).toBe(quoted);
      expect(viewText).toContain(`investor update, ${periodLabel(today.slice(0, 7))}`);
    }
  });

  it('escapes the founder\'s words and shows them in the editors one per line', () => {
    const ws = base({ updates: { draft: { highlights: ['<img src=x onerror=alert(1)>', 'Second'], period: "Q4 '26" }, sent: [] } });
    const html = update.render(state(ws), ctx);
    expect(html).not.toContain('<img src=x');
    expect(html).toContain('&#60;img src=x onerror=alert(1)&#62;\nSecond</textarea>');
    expect(html).toContain('Investor update, Q4 &#39;26');
    expect(html).toContain('No update recorded yet');
    expect(html).toContain('Still empty: lowlights, goals, asks.');
  });

  it('lists last update\'s goals and asks with what became of each, escaped, open ones marked', () => {
    const ws = base({
      updates: {
        draft: { followUp: [{ kind: 'goal', number: 2, status: 'done', note: 'Live for <b>all</b>' }] },
        sent: [{ ...prev, goals: ['Hire an AE by January', 'Ship <SSO>'], asks: ['Intros to heads of finance'] }],
      },
    });
    const html = update.render(state(ws), ctx);
    expect(html).toContain('<h2>Since your November 2026 update</h2>');
    expect(html).toContain('Still open: 2.');
    expect(html).not.toContain('<SSO>');
    expect(html).toContain("<tr class='upd-open'><th scope='row'>Goal 1: Hire an AE by January</th>");
    expect(html).toContain("<tr class=''><th scope='row'>Goal 2: Ship &#60;SSO&#62;</th>");
    expect(html).toMatch(/id='upd-fu-goal-2-status'[^>]*>.*<option value='done' selected>done<\/option>/);
    expect(html).toContain("value='Live for &#60;b&#62;all&#60;/b&#62;'");
    // An ask's statuses read as answers.
    expect(html).toMatch(/id='upd-fu-ask-1-status'[^>]*><option value='' selected>No status yet<\/option><option value='done'>answered<\/option>/);
    expect(unescape(textOf(html))).toContain('Goals from our November 2026 update:\n- Ship <SSO>: done. Live for <b>all</b>');
    // No section without a previous update, or when it had no goals or asks.
    expect(update.render(state(base({ updates: { draft: null, sent: [prev] } })), ctx)).not.toContain('Since your');
  });

  it('marks a what-if on screen, and briefs the count of things to explain', () => {
    const ws = base({ updates: { draft: null, sent: [prev] } });
    expect(update.render({ ...state(ws), draft: true }, ctx)).toContain('unsaved what-if');
    const brief = update.brief!(state(ws), ctx)!;
    expect(brief.headline).toBe('Update for December 2026');
    expect(brief.stats[0]).toMatchObject({ label: 'To explain', value: '1', tone: 'g-poor' });
    expect(brief.stats[2]).toMatchObject({ label: 'Runway', sub: '2 months earlier' });
  });

  it('with only this month recorded, never also says no update is recorded (stranger QA, round 8)', () => {
    const dec: SentUpdate = { ...prev, id: 'u2', date: '2026-12-05', period: 'December 2026', figures: { ...prev.figures, month: '2026-12' }, highlights: ['Shipped SSO'] };
    const ws = base({ updates: { draft: null, sent: [dec] } });
    const html = update.render(state(ws), ctx);
    expect(html).toContain('Your December 2026 update is already recorded (2026-12-05)');
    expect(html).not.toContain('No update recorded yet');
    expect(update.brief!(state(ws), ctx)!.sub).toBe('December 2026 recorded');
  });

  it('with a host that takes no messages, hides "Ask the assistant" and says to type the words (round 8)', () => {
    const ws = base({ updates: { draft: null, sent: [prev] } });
    const withAssistant = update.render(state(ws), ctx);
    expect(withAssistant).toContain("data-act='upd:ask'");
    expect(withAssistant).toContain('tell your assistant how the month went');
    const typed = update.render(state(ws), { ...ctx, canAsk: false });
    expect(typed).not.toContain("data-act='upd:ask'");
    expect(typed).not.toMatch(/assistant/i);
    expect(typed).toContain('Type them here, one item per line: each one goes into the update below');
    // Unknown (a host that has not said, or an older one): the button stays.
    expect(update.render(state(ws), { ...ctx, canAsk: undefined })).toContain("data-act='upd:ask'");
  });

  it('renders the raw sample file (no updates key, as an older server sends) without errors', () => {
    const html = update.render(state(sample as unknown as Workspace), ctx);
    expect(html).toContain('No update recorded yet');
    expect(html).not.toMatch(/undefined|NaN/);
  });
});

describe('"Record as sent" confirmation (QA round 46)', () => {
  const wsWithWords = (): Workspace => base({ updates: { draft: { highlights: ['Signed our biggest customer'] }, sent: [] } });
  const fake = (ws: Workspace) => {
    const calls: Array<[string, ...unknown[]]> = [];
    const api: ActionApi = {
      state: state(ws),
      ctx,
      el: {} as HTMLElement,
      trigger: 'click',
      save: () => undefined,
      callTool: async (...a) => (calls.push(['callTool', ...a]), true),
      reload: async () => true,
      render: () => void calls.push(['render']),
      navigate: () => undefined,
      setStatus: (...a) => void calls.push(['setStatus', ...a]),
      focusAfterRender: () => undefined,
      fieldError: () => undefined,
      ask: () => undefined,
    };
    return { api, calls };
  };
  const recorded = (calls: Array<[string, ...unknown[]]>): boolean =>
    calls.some((c) => c[0] === 'callTool' && c[1] === 'investor_update' && (c[2] as { record?: boolean } | undefined)?.record === true);

  it('another action (resetUpdateConfirm: a click, change, view switch or new result) disarms it, so one click after that never records', async () => {
    const { api, calls } = fake(wsWithWords());
    runAction('upd:record', api);
    expect(recorded(calls)).toBe(false);
    expect(calls).toContainEqual(['setStatus', expect.stringContaining('Click again to confirm'), 'warn']);
    // The shell disarms on any other action; this is what main.ts calls.
    resetUpdateConfirm();
    calls.length = 0;
    runAction('upd:record', api);
    expect(recorded(calls)).toBe(false);
    expect(calls).toContainEqual(['setStatus', expect.stringContaining('Click again to confirm'), 'warn']);
    calls.length = 0;
    runAction('upd:record', api);
    await Promise.resolve();
    expect(recorded(calls)).toBe(true);
  });

  it('still needs two clicks in a row when nothing else happens', async () => {
    const { api, calls } = fake(wsWithWords());
    runAction('upd:record', api);
    expect(recorded(calls)).toBe(false);
    runAction('upd:record', api);
    await Promise.resolve();
    expect(recorded(calls)).toBe(true);
  });
});
