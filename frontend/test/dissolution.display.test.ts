/**
 * Dissolution Event in the cap table view and the assistant's text (2026-12-23): the Event select (sale or
 * dissolution), a SAFE before a priced round paid its Purchase Amount back and never converting (YC post-money
 * safe, Dissolution Event), the note and the footer, and the text and view agreeing on random cap tables.
 */
import { describe, expect, it } from 'vitest';
import { exitLines } from '../../backend/src/summaries';
import { randomInput, rng } from '../../code/test/review/random';
import { computeCapTable } from '@founderkit/core';
import type { State, UiContext, Workspace } from '../src/ui/types';
import captable from '../src/ui/views/captable';

const base = (capTable: Workspace['capTable']): Workspace => ({
  isSample: false,
  company: { name: 'Co', currency: 'USD' },
  runway: { cash: 0, monthlyRevenue: 0, revenueGrowthPct: 0, grossMarginPct: 80, monthlyPayroll: 0, monthlyOpex: 0, hires: [], raises: [], oneOffs: [], horizonMonths: 36 },
  capTable,
  metrics: { mrr: 0 },
  pipeline: { target: null, investors: [] },
});
const state = (w: Workspace): State => ({ view: 'captable', today: '2026-12-23', month: '2026-12', workspace: w, draft: false });
const ctx = (exitValue: number, exitMode?: 'sale' | 'dissolution'): UiContext => ({ config: { profile: 'classic', density: 'comfortable' }, exitValue, exitMode, demo: false });

// Founders 8M common; Seed fund 2M preferred shares bought for $2M (1x non-participating); SAFE $1M post-money
// at a $10M cap (a 10% post-money stake). No priced round.
const mixed: Workspace['capTable'] = {
  holders: [
    { id: 'f', name: 'Founders', kind: 'founder', shares: 8_000_000 },
    { id: 'seed', name: 'Seed fund', kind: 'investor', shares: 2_000_000, preferred: { invested: 2_000_000, series: 'Seed' } },
  ],
  safes: [{ id: 's1', investor: 'Safe holder', amount: 1_000_000, cap: 10_000_000 }],
};

function table(html: string, caption: string): string[][] {
  const start = html.indexOf(`<caption class='sr-only'>${caption}</caption>`);
  expect(start, caption).toBeGreaterThan(-1);
  const body = html.slice(start, html.indexOf('</table>', start));
  return body
    .split(/<tr[^>]*>/)
    .slice(2)
    .map((row) =>
      row
        .split(/<t[hd][^>]*>/)
        .slice(1)
        .map((cell) => cell.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim()),
    );
}

describe('cap table view: dissolution event', () => {
  it('a sale at $15M converts the SAFE ($1.5M); the dissolution pays its Purchase Amount back ($1M)', () => {
    // Hand-computed in code/test/waterfall.dissolution.test.ts: sale: SAFE $1.5M, Seed $2.7M, founders
    // $10.8M; dissolution: SAFE $1M, Seed $2.8M, founders $11.2M.
    const sale = captable.render(state(base(mixed)), ctx(15_000_000));
    expect(table(sale, 'Exit payouts')).toEqual([
      ['Founders', '72%', 'Common', '$10.8M'],
      ['Seed fund', '18%', 'Converts', '$2.7M'],
      ['Safe holder', '10%', 'Converts', '$1.5M'],
      ['Total', '100%', '', '$15M'],
    ]);
    expect(sale).not.toContain('Dissolution Event');
    const diss = captable.render(state(base(mixed)), ctx(15_000_000, 'dissolution'));
    expect(table(diss, 'Exit payouts')).toEqual([
      ['Founders', '72%', 'Common', '$11.2M'],
      ['Seed fund', '18%', 'Converts', '$2.8M'],
      ['Safe holder', '10%', 'Purchase Amount back', '$1M'],
      ['Total', '100%', '', '$15M'],
    ]);
    expect(diss).toContain('Dissolution Event: the company shuts down and distributes what is left');
    expect(diss).toContain('Each SAFE holder is paid its Purchase Amount back and never converts (YC post-money safe, Dissolution Event).');
    expect(diss).toContain('In a dissolution each SAFE holder is paid its Purchase Amount only (YC post-money safe, Dissolution Event), not the as-converted amount a sale can pay.');
    expect(diss).toContain('Amount left to distribute');
    // The Event select, with the current mode chosen.
    expect(diss).toContain(`<select data-s='exit' data-k='mode' aria-label='Sale or dissolution'>`);
    expect(diss).toMatch(/<option value='dissolution' selected>Dissolution \(wind-down\)<\/option>/);
    expect(sale).toMatch(/<option value='sale' selected>Sale \(Liquidity Event\)<\/option>/);
    // The SAFE has no conversion breakpoint in a dissolution (it never converts).
    expect(diss).not.toContain('Safe holder converts above');
  });

  it('a short dissolution: the preferences share what is left pari passu', () => {
    // $2.5M < $1M + $2M: SAFE 1/3 = $833,333.33, Seed 2/3 = $1,666,666.67, founders nothing.
    const rows = table(captable.render(state(base(mixed)), ctx(2_500_000, 'dissolution')), 'Exit payouts');
    expect(rows).toEqual([
      ['Founders', '72%', 'Common', '$0'],
      ['Seed fund', '18%', 'Preference', '$1.67M'],
      ['Safe holder', '10%', 'Purchase Amount back', '$833K'],
      ['Total', '100%', '', '$2.5M'],
    ]);
  });

  it('the discount-only SAFE warning is about a sale; in a dissolution the SAFE gets its Purchase Amount', () => {
    const w = base({ holders: [{ id: 'f', name: 'Founders', kind: 'founder', shares: 1_000_000 }], safes: [{ id: 's', investor: 'Discount safe', amount: 500_000, discountPct: 20 }] });
    const sale = captable.render(state(w), ctx(10_000_000));
    expect(sale).toContain('Warning: Discount safe: in a sale before a priced round this discount-only SAFE can take more than its $500K');
    const diss = captable.render(state(w), ctx(10_000_000, 'dissolution'));
    expect(diss).not.toContain('discount-only SAFE can take more');
    expect(table(diss, 'Exit payouts')[0]).toEqual(['Founders', '100%', 'Common', '$9.5M']);
    expect(table(diss, 'Exit payouts')[1]).toEqual(['Discount safe', '0%', 'Purchase Amount back', '$500K']);
  });

  it('after a priced round the SAFEs are preferred stock: the dissolution is the same table as a sale', () => {
    const w = base({
      holders: [{ id: 'f', name: 'Founders', kind: 'founder', shares: 8_000_000 }],
      safes: [{ id: 's', investor: 'Safe holder', amount: 500_000, cap: 8_000_000 }],
      round: { name: 'Series A', investor: 'A fund', preMoney: 20_000_000, investment: 5_000_000 },
    });
    const sale = captable.render(state(w), ctx(10_000_000));
    const diss = captable.render(state(w), ctx(10_000_000, 'dissolution'));
    expect(table(diss, 'Exit payouts')).toEqual(table(sale, 'Exit payouts'));
    expect(diss).not.toContain('Purchase Amount back');
    expect(diss).not.toContain('Each SAFE holder is paid its Purchase Amount back');
    expect(diss).toContain('Dissolution Event: the company shuts down and distributes what is left (creditors and debt first).');
    // After a round the split is a sale's, so the sale sentence stands and no SAFE clause is added.
    expect(diss).toContain('Preferred is paid first, by seniority; each series then takes the greater of its preference or its as-converted share.');
    expect(diss).not.toContain('each SAFE before a round takes its Purchase Amount only');
  });

  it('before a round the note says a SAFE takes its Purchase Amount only, not the greater of preference or as-converted', () => {
    const sale = captable.render(state(base(mixed)), ctx(15_000_000));
    expect(sale).toContain('Preferred is paid first, by seniority; each series then takes the greater of its preference or its as-converted share.');
    const diss = captable.render(state(base(mixed)), ctx(15_000_000, 'dissolution'));
    expect(diss).toContain('Debt is repaid first, then preferences by seniority; preferred stock takes the greater of its preference or its as-converted share, and each SAFE before a round takes its Purchase Amount only.');
    expect(diss).not.toContain('each series then takes the greater of its preference or its as-converted share');
  });

  it('only notes: the note says debt is repaid first and the footer says the notes are debt', () => {
    const w = base({ holders: [{ id: 'f', name: 'Founders', kind: 'founder', shares: 1_000_000 }], notes: [{ id: 'n', investor: 'Note holder', principal: 300_000 }] });
    const diss = captable.render(state(w), ctx(500_000, 'dissolution'));
    expect(table(diss, 'Exit payouts')).toEqual([
      ['Founders', '100%', 'Common', '$200K'],
      ['Note holder', '0%', 'Debt', '$300K'],
      ['Total', '100%', '', '$500K'],
    ]);
    expect(diss).toContain('Debt is repaid first, then preferences by seniority; preferred stock takes the greater of its preference or its as-converted share.');
    expect(diss).not.toContain('each SAFE before a round takes its Purchase Amount only');
    expect(diss).toContain('The convertible notes are debt here: their principal is repaid first, without interest (set an exit date to include interest accrued to it).');
  });

  it('a sale before a round with a note and preferred stock says debt is repaid first, not "Preferred is paid first"', () => {
    // Round 28 QA: mixed + a $500,000 note at 8% from 2025-01-01; exit date 2026-01-01 -> debt 540,000.
    // Sale at $5M: note 540,000; Seed 2M; SAFE 1M; founders 1.46M. Dissolution at $3M: note 540,000;
    // Seed and the SAFE share 2.46M by preference (2M : 1M): 1.64M and 820K; founders 0.
    const w = base({ ...mixed, notes: [{ id: 'n', investor: 'Note holder', principal: 500_000, interestRatePct: 8, issueDate: '2025-01-01' }] });
    const withDate = (exitValue: number, exitMode?: 'sale' | 'dissolution'): UiContext => ({ ...ctx(exitValue, exitMode), exitDate: '2026-01-01' });
    const sale = captable.render(state(w), withDate(5_000_000));
    expect(table(sale, 'Exit payouts')).toEqual([
      ['Founders', '72%', 'Common', '$1.46M'],
      ['Seed fund', '18%', 'Preference', '$2M'],
      ['Safe holder', '10%', 'Preference', '$1M'],
      ['Note holder', '0%', 'Debt', '$540K'],
      ['Total', '100%', '', '$5M'],
    ]);
    expect(sale).toContain('Debt and liquidation preferences total $3.54M');
    expect(sale).toContain('Debt is repaid first, then preferences by seniority; preferred stock takes the greater of its preference or its as-converted share.');
    expect(sale).not.toContain('Preferred is paid first, by seniority');
    expect(sale).toContain('The convertible notes are debt here: their principal plus interest accrued to 2026-01-01 is repaid first.');
    expect(sale).toContain('Note holder: interest accrued to 2026-01-01 is $40K over 365 days, so the debt repaid ahead of all stock is $540K.');
    const diss = captable.render(state(w), withDate(3_000_000, 'dissolution'));
    expect(table(diss, 'Exit payouts')).toEqual([
      ['Founders', '72%', 'Common', '$0'],
      ['Seed fund', '18%', 'Preference', '$1.64M'],
      ['Safe holder', '10%', 'Purchase Amount back', '$820K'],
      ['Note holder', '0%', 'Debt', '$540K'],
      ['Total', '100%', '', '$3M'],
    ]);
    expect(diss).toContain('Debt is repaid first, then preferences by seniority; preferred stock takes the greater of its preference or its as-converted share, and each SAFE before a round takes its Purchase Amount only.');
    // The assistant's text names the same take ("debt") and the same numbers.
    expect(exitLines(w, 5_000_000, { exitDate: '2026-01-01' })[0]).toBe('Exit at $5M through the liquidation waterfall: Seed fund $2M (preference), Founders $1.46M (common), Safe holder $1M (preference), Note holder $540K (debt).');
    expect(exitLines(w, 3_000_000, { dissolution: true, exitDate: '2026-01-01' })[0]).toBe('Dissolution at $3M through the liquidation waterfall: Seed fund $1.64M (preference), Safe holder $820K (Purchase Amount back), Note holder $540K (debt), Founders $0 (common).');
  });
});

describe('dissolution: assistant text and view agree', () => {
  const HOW: Record<string, string> = { common: 'Common', preference: 'Preference', converts: 'Converts', 'preference + share': 'Preference + share', 'Purchase Amount back': 'Purchase Amount back', debt: 'Debt' };
  function viewRows(html: string): Map<string, [string, string]> {
    const rows = new Map<string, [string, string]>();
    for (const cells of table(html, 'Exit payouts')) if (cells[0] !== 'Total') rows.set(cells[0]!, [cells[2]!, cells[3]!]);
    return rows;
  }
  it('40 random cap tables x 2 exit values', () => {
    const r = rng(1223);
    let compared = 0;
    for (let n = 0; n < 40; n++) {
      const input = randomInput(r);
      try {
        computeCapTable(input);
      } catch {
        continue;
      }
      const ws = base(input);
      for (const exit of [1e6 * 10 ** (r() * 2.5), 50e6]) {
        const text = exitLines(ws, exit, { dissolution: true })[0]!;
        expect(text.startsWith('Dissolution at ')).toBe(true);
        const html = captable.render(state(ws), ctx(exit, 'dissolution'));
        const rows = viewRows(html);
        const list = text.slice(text.indexOf(': ') + 2, -1).split(', ');
        for (const item of list) {
          const m = /^(.*) (\S+) \(([^)]*)\)$/.exec(item);
          if (!m) continue;
          const [, name, money, how] = m;
          expect(rows.get(name!), `${name} in ${text}`).toEqual([HOW[how!], money]);
          compared++;
        }
      }
    }
    expect(compared).toBeGreaterThan(150);
  });
});
