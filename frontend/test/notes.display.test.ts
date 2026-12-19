/**
 * Convertible notes and pro rata rights in the cap table view (2026-12-19): the notes table, the round
 * allocation, the editors, and the same figures as the assistant's text.
 */
import { describe, expect, it } from 'vitest';
import { summarize } from '../../backend/src/summaries';
import type { State, UiContext, Workspace } from '../src/ui/types';
import captable from '../src/ui/views/captable';

const wsOf = (capTable: unknown): Workspace =>
  ({
    isSample: false,
    company: { name: 'Co', currency: 'USD' },
    runway: { cash: 0, monthlyRevenue: 0, revenueGrowthPct: 0, grossMarginPct: 80, monthlyPayroll: 0, monthlyOpex: 0, hires: [], raises: [], oneOffs: [], horizonMonths: 36 },
    capTable,
    metrics: { mrr: 0 },
    pipeline: { target: null, investors: [] },
  }) as unknown as Workspace;

const render = (ws: Workspace): string =>
  captable.render({ view: 'captable', today: '2026-12-19', month: '2026-12', workspace: ws, draft: false } as State, {
    config: { profile: 'classic', density: 'comfortable' },
    exitValue: 10_000_000,
    demo: false,
  } as UiContext);

const text = (html: string): string => html.replace(/<[^>]+>/g, ' ').replace(/&#39;/g, "'").replace(/\s+/g, ' ');

describe('cap table view: convertible notes', () => {
  // Case 1 of code/test/captable.notes.test.ts: 540,000 converts at 0.50 into 1,080,000 shares, 7.8% of 13,850,000.
  const ws = wsOf({
    holders: [{ id: 'f', name: 'Founders', kind: 'founder', shares: 9_000_000 }],
    optionsGranted: 0,
    optionPoolAvailable: 1_000_000,
    safes: [],
    notes: [{ id: 'n', investor: 'Angel note', principal: 500_000, interestRatePct: 8, issueDate: '2025-01-01', maturityDate: '2025-12-01', cap: 5_000_000, discountPct: 20 }],
    round: { name: 'Seed', preMoney: 12_000_000, investment: 3_000_000, closeDate: '2026-01-01' },
  });

  it('shows principal, interest and days, what converts, the price, the basis and a past-maturity mark', () => {
    const t = text(render(ws));
    expect(t).toContain('Angel note past maturity $500K $40K 365 days $540K 1,080,000 USD 0.5000 Valuation cap 7.8%');
    expect(t).toContain("Warning: Angel note: the round closes after this note's maturity date (2025-12-01).");
    // The assistant reads the same ownership.
    expect(summarize('captable', ws, '2026-12-19', 'w.json')).toContain('Angel note 7.8%');
  });

  it('edits each note in place, dates as date inputs, with the round close date and pro rata fields', () => {
    const html = render(ws);
    expect(html).toContain("data-s='notes' data-i='0' data-k='issueDate' value='2025-01-01'");
    expect(html).toMatch(/type='date' min='1970-01-01' max='2100-12-31' data-s='notes' data-i='0' data-k='maturityDate'/);
    expect(html).toContain("data-act='add-note'");
    expect(html).toContain("data-act='del-note' data-i='0'");
    expect(html).toContain("data-s='round' data-k='closeDate' value='2026-01-01'");
    expect(html).toContain("data-k='proRataPct'");
    // Attribute values are escaped: a hostile name cannot break out of the input.
    const evil = render(wsOf({ ...ws.capTable, notes: [{ id: 'x', investor: "a' onfocus='alert(1)", principal: 1 }] }));
    expect(evil).not.toContain("onfocus='alert(1)'");
  });

  it('before a round says notes do not convert and are repaid first in a sale', () => {
    const t = text(render(wsOf({ ...ws.capTable, round: null })));
    expect(t).toContain('Without a priced round notes do not convert; in a sale they are repaid their principal ahead of all stock.');
  });
});

describe('cap table view: pro rata', () => {
  it("lists who buys the round: the angel's pro rata, then the lead (case 6)", () => {
    const ws = wsOf({
      holders: [
        { id: 'f', name: 'Founders', kind: 'founder', shares: 8_000_000 },
        { id: 'a', name: 'Angel', kind: 'investor', shares: 2_000_000, proRataPct: 100 },
      ],
      optionsGranted: 0,
      optionPoolAvailable: 0,
      safes: [],
      round: { name: 'Seed', investor: 'Lead', preMoney: 20_000_000, investment: 5_000_000 },
    });
    const t = text(render(ws));
    expect(t).toContain('Who buys Seed');
    expect(t).toContain('Angel pro rata 20% 100% $1M 500,000');
    expect(t).toContain('Lead (Seed) – – $4M 2,000,000');
    // In the ownership table the purchase is its own row, read as "pro rata".
    expect(t).toContain('Angel (pro rata, Seed) pro rata – 4%');
  });
});

describe('cap table view: the exit note says what it does with debt (QA 2026-12-19)', () => {
  const base = {
    holders: [{ id: 'f', name: 'Founders', kind: 'founder', shares: 9_000_000 }],
    optionsGranted: 0,
    optionPoolAvailable: 0,
    safes: [],
  };

  it('with notes and no round, the notes are repaid as debt, so it no longer says "ignores debt"', () => {
    const t = text(render(wsOf({ ...base, notes: [{ id: 'n', investor: 'Note', principal: 1_000_000 }], round: null })));
    expect(t).toContain('The convertible notes are debt here: repaid their principal first, without interest. Ignores option strike prices, taxes, other debt and deal costs.');
    expect(t).not.toContain('taxes, debt and deal costs');
  });

  it('without notes, or once they convert in a round, the old line stands', () => {
    expect(text(render(wsOf({ ...base, round: null })))).toContain('Ignores option strike prices, taxes, debt and deal costs.');
    const converted = text(render(wsOf({ ...base, notes: [{ id: 'n', investor: 'Note', principal: 1_000_000 }], round: { preMoney: 10_000_000, investment: 2_000_000 } })));
    expect(converted).toContain('Ignores option strike prices, taxes, debt and deal costs.');
  });

  it('date inputs are bounded to the dates the tools accept', () => {
    expect(render(wsOf({ ...base, round: { preMoney: 10_000_000, investment: 2_000_000 } }))).toContain("type='date' min='1970-01-01' max='2100-12-31' data-s='round' data-k='closeDate'");
  });
});
