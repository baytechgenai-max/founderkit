/**
 * The cap table view's exit waterfall (2026-12-15): who takes what at the exit value, how
 * (common, preference, converts), the breakpoints, and the round's liquidation fields.
 */
import { describe, expect, it } from 'vitest';
import type { State, UiContext, Workspace } from '../src/ui/types';
import captable from '../src/ui/views/captable';

const ws = (): Workspace => ({
  isSample: false,
  company: { name: 'Prefco', currency: 'USD' },
  runway: { cash: 0, monthlyRevenue: 0, revenueGrowthPct: 0, grossMarginPct: 80, monthlyPayroll: 0, monthlyOpex: 0, hires: [], raises: [], oneOffs: [], horizonMonths: 36 },
  // Founders 8M common, 1M options; Series A $3M at $9M pre: $1.00 a share, 3M shares (25%).
  capTable: {
    holders: [{ id: 'f', name: 'Founders', kind: 'founder', shares: 8_000_000 }],
    optionsGranted: 1_000_000,
    optionPoolAvailable: 0,
    safes: [],
    round: { name: 'Series A', investor: 'Lead', preMoney: 9_000_000, investment: 3_000_000 },
  },
  metrics: { mrr: 0 },
  pipeline: { target: null, investors: [] },
});
const state = (w: Workspace): State => ({ view: 'captable', today: '2026-12-15', month: '2026-12', workspace: w, draft: false });
const ctx = (exitValue: number): UiContext => ({ config: { profile: 'classic', density: 'comfortable' }, exitValue, demo: false });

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

describe('cap table view: exit waterfall', () => {
  it('a small exit: the investor takes its preference, common shares the rest', () => {
    const html = captable.render(state(ws()), ctx(6_000_000));
    // $6M: Lead $3M preference; $3M over 9M common shares.
    expect(table(html, 'Exit payouts')).toEqual([
      ['Founders', '66.7%', 'Common', '$2.67M'],
      ['Options granted', '8.3%', 'Common', '$333K'],
      ['Lead (Series A)', '25%', 'Preference', '$3M'],
      ['Total', '100%', '', '$6M'],
    ]);
    expect(html).toContain('Liquidation preferences total $3M (1x non-participating).');
    expect(html).toContain('Lead (Series A) converts above $12M.');
    expect(html).not.toContain('no choice is stable');
  });

  it('a large exit: everyone converts and the split is pro rata', () => {
    const rows = table(captable.render(state(ws()), ctx(20_000_000)), 'Exit payouts');
    expect(rows.map((r) => r[2])).toEqual(['Common', 'Common', 'Converts', '']);
    expect(rows.map((r) => r[3])).toEqual(['$13.3M', '$1.67M', '$5M', '$20M']);
  });

  it('shows the round terms as fields, the cap only for participating preferred', () => {
    const plain = captable.render(state(ws()), ctx(6_000_000));
    expect(plain).toContain("data-k='liquidation.multiple'");
    expect(plain).toMatch(/data-k='liquidation.multiple'[^>]*value='1'/);
    expect(plain).toContain("<option value='0' selected>Non-participating</option>");
    expect(plain).not.toContain("data-k='liquidation.participationCap'");
    const w = ws();
    w.capTable.round!.liquidation = { multiple: 2, participating: true, participationCap: 3, seniority: 1 };
    const html = captable.render(state(w), ctx(6_000_000));
    expect(html).toContain("<option value='1' selected>Participating</option>");
    expect(html).toMatch(/data-k='liquidation.participationCap'[^>]*value='3'/);
    expect(html).toContain('2x participating capped at 3x, seniority 1');
    // $6M: $6M preference (2x $3M) takes all of it.
    expect(table(html, 'Exit payouts').at(-2)).toEqual(['Lead (Series A)', '25%', 'Preference + share', '$6M']);
  });

  it('says so when no preferences exist', () => {
    const w = ws();
    w.capTable.round = null;
    expect(captable.render(state(w), ctx(6_000_000))).toContain('No liquidation preferences: everyone is paid by ownership.');
  });
});
