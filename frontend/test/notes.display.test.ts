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

/** Rows of the dilution path table: first cell -> the other cells. */
function pathTableOf(html: string): Map<string, string[]> {
  const start = html.indexOf('Fully diluted ownership after each round</caption>');
  if (start < 0) return new Map();
  const body = html.slice(start, html.indexOf('</table>', start));
  const out = new Map<string, string[]>();
  for (const row of body.split(/<tr[^>]*>/).slice(1)) {
    const cells = row
      .split(/<t[hd][^>]*>/)
      .slice(1)
      .map((c) => c.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim());
    out.set(cells[0]!, cells.slice(1));
  }
  return out;
}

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
    expect(t).toContain('Without a priced round notes do not convert; in a sale or dissolution they are repaid their principal ahead of all stock (no interest is counted without an exit date).');
  });

  it('with an exit date, before a round, shows the interest accrued to it and the debt repaid', () => {
    // $500,000 at 8% from 2025-01-01 to 2026-01-01 (365 days): $40,000 interest, debt $540,000.
    const debt = wsOf({ ...ws.capTable, round: null, notes: [{ id: 'n', investor: 'Angel note', principal: 500_000, interestRatePct: 8, issueDate: '2025-01-01' }] });
    const html = captable.render({ view: 'captable', today: '2026-12-19', month: '2026-12', workspace: debt, draft: false } as State, {
      config: { profile: 'classic', density: 'comfortable' },
      exitValue: 10_000_000,
      exitDate: '2026-01-01',
      demo: false,
    } as UiContext);
    const t = text(html);
    expect(t).toContain('Angel note $500K $40K 365 days $540K');
    // Before a round the table's fourth column is the debt (principal + interest), not what converts.
    expect(t).toContain('Investor Principal Interest Debt Shares');
    expect(t).toContain('in a sale or dissolution they are repaid their principal plus interest accrued to 2026-01-01 ahead of all stock.');
    // The warning in the same view says the same (not "no interest is counted without an exit date").
    expect(t).toContain('repays its principal plus interest accrued to 2026-01-01 ahead of all stock');
    expect(t).not.toContain('no interest is counted without an exit date');
    // The debt is not preferred stock: its take reads Debt, and the total that includes it says debt.
    expect(t).toContain('The convertible notes are debt here: their principal plus interest accrued to 2026-01-01 is repaid first.');
    expect(t).toContain('Note debt total $540K');
    expect(t).toContain('Debt is repaid first, then preferences by seniority');
    // The accrued figures are in the summary text too (a host with no view still reads them).
    expect(t).toContain('Angel note: interest accrued to 2026-01-01 is $40K over 365 days, so the debt repaid ahead of all stock is $540K.');
    expect(html).toContain("data-s='exit' data-k='date' value='2026-01-01'");
    // Exit payouts: the note takes $540,000 and the founders $9.46M of a $10M sale (and of a dissolution).
    expect(t).toContain('Angel note 0% Debt $540K');
    expect(t).toContain('Founders 100% Common $9.46M');
    // The assistant's text agrees.
    expect(summarize('captable', debt, '2026-12-19', 'w.json', 'no', { exitDate: '2026-01-01' })).toContain('repays its principal plus interest accrued to 2026-01-01 ahead of all stock');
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
    expect(t).toContain('The convertible notes are debt here: their principal is repaid first, without interest (set an exit date to include interest accrued to it). Ignores option strike prices, taxes, other debt and deal costs.');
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

describe('cap table view: anti-dilution and MFN (2026-12-22)', () => {
  // Base case of code/test/captable.antidilution.test.ts: note 500,000 at a 5,500,000 cap over 11,000,000
  // shares (0.50, 1,000,000 shares); Seed 12M pre / 3M (1.00); Series A 3M pre / 1M (0.20, below 0.50).
  const anti = (type: string) => ({
    holders: [{ id: 'f', name: 'Founders', kind: 'founder', shares: 9_000_000 }],
    optionsGranted: 1_000_000,
    optionPoolAvailable: 1_000_000,
    safes: [],
    notes: [{ id: 'n', investor: 'Angel note', principal: 500_000, cap: 5_500_000, antiDilution: type }],
    round: { name: 'Seed', investor: 'Seed fund', preMoney: 12_000_000, investment: 3_000_000 },
    laterRounds: [{ name: 'Series A', investor: 'A fund', preMoney: 3_000_000, investment: 1_000_000 }],
  });

  it('shows the full-ratchet conversion price, shares and the dilution with vs without, and the text says the same', () => {
    const ws = wsOf(anti('full-ratchet'));
    const html = render(ws);
    const t = text(html);
    expect(t).toContain('Anti-dilution');
    expect(t).toContain('Series A: Angel note Full ratchet USD 0.1786 USD 0.5000 → USD 0.1786 1,000,000 → 2,800,000 +1,800,000 12.5% vs 5%');
    expect(t).toContain('Series A USD 0.1786 vs USD 0.2000 22,400,000 vs 20,000,000 40.2% vs 45% 62.5% vs 70%');
    expect(t).toContain('Broad-based weighted average: CP');
    expect(t).toContain('Narrow-based weighted average');
    const summary = summarize('captable', ws, '2026-12-22', 'w.json');
    expect(summary).toContain("Series A is priced below Angel note's conversion price (USD 0.5000 a share): Full ratchet lowers it to USD 0.1786");
    expect(summary).toContain("the note's shares go from 1,000,000 to 2,800,000 (+1,800,000)");
    expect(summary).toContain('Founders 40.2% against 45% without; existing holders 62.5% against 70%.');
    // The dilution path table carries the adjusted shares too.
    expect(pathTableOf(html).get('Angel note note')).toEqual(['–', '6.7%', '12.5%']);
  });

  it('a later round above the conversion price shows no anti-dilution table', () => {
    const ws = wsOf({ ...anti('full-ratchet'), laterRounds: [{ name: 'Series A', investor: 'A fund', preMoney: 30_000_000, investment: 5_000_000 }] });
    const html = render(ws);
    expect(html).not.toContain('<h2>Anti-dilution</h2>');
    expect(text(html)).not.toContain('Full ratchet lowers it');
  });

  it('edits anti-dilution and MFN on each note', () => {
    const html = render(wsOf(anti('narrow-based')));
    expect(html).toContain("data-s='notes' data-i='0' data-k='antiDilution'");
    expect(html).toContain("<option value='narrow-based' selected>Narrow-based weighted average</option>");
    expect(html).toContain("data-s='notes' data-i='0' data-k='mfn'");
    expect(html).toContain("<option value='0' selected>No</option>");
    expect(text(html)).toContain('Valuation cap 6.7% Narrow-based weighted average');
  });

  it('marks an MFN note in the notes table and says when MFN changes nothing', () => {
    const base = {
      holders: [{ id: 'f', name: 'Founders', kind: 'founder', shares: 9_000_000 }],
      optionsGranted: 0,
      optionPoolAvailable: 0,
      safes: [],
      round: { name: 'Seed', preMoney: 12_000_000, investment: 3_000_000 },
    };
    const applied = render(
      wsOf({
        ...base,
        notes: [
          { id: 'a', investor: 'Early angel', principal: 500_000, cap: 10_000_000, issueDate: '2025-01-01', mfn: true },
          { id: 'b', investor: 'Later angel', principal: 500_000, cap: 4_500_000, issueDate: '2025-06-01' },
        ],
      }),
    );
    expect(text(applied)).toContain("Early angel MFN $500K");
    expect(text(applied)).toContain("MFN applies Later angel's terms (cap $4.5M)");
    const nothing = render(wsOf({ ...base, notes: [{ id: 's', investor: 'Solo', principal: 500_000, cap: 4_500_000, mfn: true }] }));
    expect(text(nothing)).toContain('Solo MFN, no change $500K');
    expect(text(nothing)).toContain('Solo: the note has an MFN clause, but no later note is in the list, so MFN changes nothing.');
  });
});

describe('cap table view: annual compounding on notes (round 21)', () => {
  const base = {
    holders: [{ id: 'f', name: 'Founders', kind: 'founder', shares: 9_000_000 }],
    optionsGranted: 0,
    optionPoolAvailable: 0,
    safes: [],
    round: { name: 'Seed', preMoney: 10_000_000, investment: 2_000_000, closeDate: '2027-01-01' },
  };
  const note = { id: 'n', investor: 'Angel note', principal: 500_000, interestRatePct: 8, issueDate: '2025-01-01' };

  it('shows annual compounding in the table, the editor and the assistant text', () => {
    const html = render(wsOf({ ...base, notes: [{ ...note, compounding: 'annual' }] }));
    const t = text(html);
    expect(t).toContain('Angel note annual compounding $500K $83.2K 730 days $583K 557,387');
    expect(t).toContain('Angel note: interest compounds annually: $83.2K against $80K simple over 730 days, so it converts on $583K instead of $580K.');
    expect(html).toContain("data-s='notes' data-i='0' data-k='compounding'");
    expect(html).toContain("<option value='annual' selected>Annual</option>");
    expect(summarize('captable', wsOf({ ...base, notes: [{ ...note, compounding: 'annual' }] }), '2026-12-19', 'w.json')).toContain('compounds annually');
    // Simple notes keep the old table and editor.
    const simple = render(wsOf({ ...base, notes: [note] }));
    expect(text(simple)).toContain('Angel note $500K $80K 730 days $580K');
    expect(text(simple)).not.toContain('annual compounding');
    expect(simple).toContain("<option value='simple' selected>Simple</option>");
  });
});
