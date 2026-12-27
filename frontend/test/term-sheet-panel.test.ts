/**
 * The draft term sheet panel in the cap table view (round 37): the view shows what `term_sheet_draft` returned
 * (structuredContent: company, round, ownership, terms, warnings, markdown) — the round numbers, the ownership
 * table before and after, the key terms with their plain-English notes, the warnings, and the full Markdown in a
 * copyable block whose Copy Markdown button copies exactly structuredContent.markdown. The draft itself comes from
 * `buildTermSheetDraft` in @founderkit/core (code/test/term-sheet.test.ts), the same function the tool runs.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { buildTermSheetDraft, type TermSheetDraft, type TermSheetRoundInput } from '@founderkit/core';
import sample from '../../data/sample-workspace.json';
import { actionRegistry, runAction, type ActionApi } from '../src/ui/actions';
import {
  TERM_SHEET_COPY_ACTION,
  TERM_SHEET_DOWNLOAD_ACTION,
  TERM_SHEET_MARKDOWN_ID,
  termSheetAfterResult,
  termSheetFileName,
  termSheetFromPayload,
  termSheetPanel,
  type TermSheetDraftView,
} from '../src/ui/term-sheet';
import { viewRegistry } from '../src/ui/registry';
import type { State, UiContext, Workspace } from '../src/ui/types';
import '../src/ui/views';
import captable from '../src/ui/views/captable';

const WS = sample as unknown as Workspace;
const ctx: UiContext = { config: { profile: 'classic', density: 'comfortable' }, exitValue: 100_000_000, demo: false };
const state = (view: State['view'] = 'captable'): State => ({ view, today: '2026-12-24', month: '2026-12', workspace: WS, draft: false });

const ARGS: TermSheetRoundInput = {
  preMoney: 24_000_000,
  investment: 6_000_000,
  poolTopUp: { percentOfPost: 10 },
  investor: 'Lead investor',
  roundName: 'Series A',
  liquidation: { multiple: 1, participating: false },
  antiDilution: 'broad-based',
  boardSeats: { total: 3, investor: 1 },
  proRataPct: 100,
};

/** What the server's `term_sheet_draft` result carries in structuredContent (payload() adds view, workspace, ...). */
function payloadOf(d: TermSheetDraft, ws: Workspace = WS): Record<string, unknown> {
  return {
    view: 'captable',
    today: '2026-12-24',
    month: '2026-12',
    workspace: ws,
    company: d.company,
    round: d.round,
    ownership: d.ownership,
    terms: d.terms,
    warnings: d.warnings,
    markdown: d.markdown,
  };
}

const decode = (s: string): string => s.replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)));

/** The textarea's value as the HTML parser builds it: entities decoded and one leading newline stripped. */
function markdownOf(html: string): string {
  const m = new RegExp(`<textarea id='${TERM_SHEET_MARKDOWN_ID}'[^>]*>([\\s\\S]*?)</textarea>`).exec(html);
  if (!m) throw new Error('the panel has no Markdown textarea');
  return decode(m[1]!.replace(/^\n/, ''));
}

function copyApi(markdown: string, opts: { execOk?: boolean } = {}) {
  const calls: string[] = [];
  const statuses: Array<[string, string | undefined]> = [];
  const box = {
    value: markdown,
    focus: () => void calls.push('focus'),
    select: () => void calls.push('select'),
  };
  const doc = {
    getElementById: (id: string) => (id === TERM_SHEET_MARKDOWN_ID ? box : null),
    execCommand: (cmd: string) => {
      calls.push(`exec:${cmd}`);
      return opts.execOk !== false;
    },
  };
  const api: ActionApi = {
    state: state(),
    ctx,
    el: { ownerDocument: doc } as unknown as HTMLElement,
    trigger: 'click',
    save: () => undefined,
    callTool: async () => true,
    reload: async () => true,
    render: () => undefined,
    navigate: () => undefined,
    setStatus: (text, tone) => void statuses.push([text, tone]),
    focusAfterRender: () => undefined,
    fieldError: () => undefined,
    ask: () => undefined,
  };
  return { api, calls, statuses, box };
}

afterEach(() => vi.unstubAllGlobals());

describe('draft term sheet panel (round 37)', () => {
  const draft = buildTermSheetDraft(WS, ARGS, { asOf: '2026-12-24' });
  const payload = payloadOf(draft);
  const parsed = termSheetFromPayload(payload);

  it('reads the term_sheet_draft structuredContent and ignores anything else', () => {
    expect(parsed).toEqual({
      company: draft.company,
      round: draft.round,
      ownership: draft.ownership,
      terms: draft.terms,
      warnings: draft.warnings,
      markdown: draft.markdown,
    });
    // The result's own view/workspace fields are not part of the draft.
    expect(parsed).not.toHaveProperty('workspace');
    expect(parsed).not.toHaveProperty('view');
  });

  it('renders the round numbers, the ownership table, the key terms with their notes, the warnings and the Markdown', () => {
    const html = captable.render(state(), { ...ctx, termSheet: parsed! });
    expect(html).toContain("id='term-sheet-draft'");
    expect(html).toContain('Draft term sheet: Lumen Labs (sample)');
    // Round numbers (the same figures as the Markdown's "The round" table).
    for (const s of ['Series A', 'Lead investor', '$6M', '$24M', 'USD 2.0480', '$30M', '2,929,617', '14,648,084', 'from 9,100,000 before', '1,064,808', '10% fully diluted, +1,064,808 top-up']) {
      expect(html, s).toContain(s);
    }
    // Ownership before and after: every holder, the before/after shares and percents, and the Total row.
    for (const s of ['Maya (CEO)', 'Jonas (CTO)', 'Advisors', 'Options granted', 'Cedar Angels', 'Harbor Capital', 'Option pool (unissued)', 'Lead investor (Series A)', '49.5%', '30.7%', '23.9%', '20%', 'Total']) {
      expect(html, s).toContain(s);
    }
    expect(html).toContain('>4,500,000</td><td>49.5%</td><td>4,500,000</td><td><b>30.7%</b></td>');
    expect(html).toContain(">Lead investor (Series A) <span class='muted'>new-investor</span></th><td>0</td><td>0%</td><td>2,929,617</td><td><b>20%</b></td>");
    // Key terms with their plain-English notes (the same notes as the Markdown's Key terms section).
    expect(html).toContain('<b>Liquidation preference — 1x non-participating</b><span>In a sale or wind-up the investor takes the greater of 1x its money back or its as-converted common share, so it does not double-dip.</span>');
    expect(html).toContain('<b>Option pool — 10% of post-money fully diluted (1,064,808 new shares)</b><span>New unallocated option shares are reserved for future hires before the round closes; existing holders bear the dilution and the new investor&#39;s ownership is unchanged.</span>');
    expect(html).toContain('<b>Anti-dilution — Broad-based weighted average</b><span>If a later round is priced below this round&#39;s price per share, the investor&#39;s conversion price is lowered on a broad-based weighted-average basis');
    expect(html).toContain('<b>Board seats — 3 directors (1 new investor, 2 founders, 0 independent)</b><span>The board hires and fires the CEO and approves major decisions; the new investors designate 1 of 3 seats.</span>');
    expect(html).toContain('<b>Pro rata rights — full pro rata (100% of its pro rata share in later rounds)</b><span>The investor may buy its full pro rata share of each later priced round to keep its ownership percentage.</span>');
    expect(html).toContain('<b>Pay-to-play — none</b><span>No pay-to-play provision: existing preferred holders keep their liquidation preference even if they do not participate in a down round.</span>');
    // Warnings section and the Markdown block.
    expect(html).toContain('<h3>Warnings</h3>');
    expect(html).toContain('None from the cap table model.');
    expect(html).toContain("<button type='button' data-act='ts:copy' id='ts-copy'>Copy Markdown</button>");
    expect(html).toContain(`<button type='button' data-act='${TERM_SHEET_DOWNLOAD_ACTION}' id='ts-download'>Download .md</button>`);
    expect(markdownOf(html)).toBe(draft.markdown);
    expect(draft.markdown.startsWith('# Term Sheet — Lumen Labs (sample)\n')).toBe(true);
  });

  it('shows the modeler warnings in the panel and keeps every existing cap table section below it', () => {
    const ws = {
      company: { name: 'Warn Co', currency: 'USD' },
      capTable: {
        holders: [{ name: 'Ann', kind: 'founder' as const, shares: 1_000_000 }],
        optionsGranted: 500,
        optionGrants: [{ holder: 'Ann', shares: 100, strikePrice: 1 }],
      },
    };
    const warn = buildTermSheetDraft(ws, { preMoney: 4_000_000, investment: 1_000_000 });
    expect(warn.warnings.some((w) => w.includes('optionsGranted'))).toBe(true);
    const parsedWarn = termSheetFromPayload(payloadOf(warn, { ...WS, company: ws.company, capTable: ws.capTable as unknown as Workspace['capTable'] }));
    const html = captable.render(state(), { ...ctx, termSheet: parsedWarn! });
    expect(html).toContain("<ul class='insights ts-warnings'>");
    expect(html).toContain(warn.warnings[0]!.replace(/&/g, '&#38;').replace(/</g, '&#60;').replace(/>/g, '&#62;'));
    expect(markdownOf(html)).toBe(warn.markdown);

    // Without a draft the panel is not drawn, and the existing sections are still there with it on screen.
    const plain = captable.render(state(), ctx);
    expect(plain).not.toContain("id='term-sheet-draft'");
    const withDraft = captable.render(state(), { ...ctx, termSheet: parsed! });
    for (const s of ['id=\'compare-term-sheets\'', 'Priced round', 'Ownership after Series A', 'Take the cap table with you', "data-act='export-ocf'", "data-act='export-csv'", 'Exit waterfall', 'Edit shareholders, option pool, SAFEs, notes, secondary sales and option grants']) {
      expect(withDraft, s).toContain(s);
      expect(plain, s).toContain(s);
    }
  });

  it('the Copy Markdown action copies structuredContent.markdown exactly with the clipboard API', async () => {
    expect(actionRegistry.get(TERM_SHEET_COPY_ACTION)).toBeDefined();
    const written: string[] = [];
    vi.stubGlobal('navigator', { clipboard: { writeText: vi.fn(async (t: string) => void written.push(t)) } });
    const { api, calls, statuses } = copyApi(draft.markdown);
    expect(runAction(TERM_SHEET_COPY_ACTION, api)).toBe(true);
    // 10 s, not vitest's 1 s default: the write resolves on a microtask, but a loaded machine can hold the event loop.
    await vi.waitFor(() => expect(written).toEqual([draft.markdown]), { timeout: 10_000 });
    expect(written[0]).toBe(payload.markdown);
    expect(calls).toEqual([]); // no select/execCommand when the clipboard API works
    expect(statuses).toContainEqual(['Copied the term sheet Markdown.', 'ok']);
  });

  it('falls back to select + execCommand when there is no clipboard API or it refuses', async () => {
    // No clipboard API at all.
    vi.stubGlobal('navigator', {});
    const plain = copyApi(draft.markdown);
    runAction(TERM_SHEET_COPY_ACTION, plain.api);
    expect(plain.calls).toEqual(['focus', 'select', 'exec:copy']);
    expect(plain.statuses).toContainEqual(['Copied the term sheet Markdown.', 'ok']);

    // execCommand refused: the text stays selected and the status says how to copy it.
    const refused = copyApi(draft.markdown, { execOk: false });
    runAction(TERM_SHEET_COPY_ACTION, refused.api);
    expect(refused.calls).toEqual(['focus', 'select', 'exec:copy']);
    expect(refused.statuses.at(-1)?.[0]).toMatch(/press Ctrl\+C \(Cmd\+C on a Mac\) to copy it/);
    expect(refused.statuses.at(-1)?.[1]).toBe('info');

    // Clipboard write rejected (sandboxed view): same fallback.
    vi.stubGlobal('navigator', { clipboard: { writeText: vi.fn(async () => { throw new Error('NotAllowedError'); }) } });
    const rejected = copyApi(draft.markdown);
    runAction(TERM_SHEET_COPY_ACTION, rejected.api);
    await vi.waitFor(() => expect(rejected.calls).toEqual(['focus', 'select', 'exec:copy']), { timeout: 10_000 });
    expect(rejected.statuses).toContainEqual(['Copied the term sheet Markdown.', 'ok']);
  });

  it('ignores a malformed payload, another tool result, and a text-only result', () => {
    const valid = payload;
    const bad: unknown[] = [
      null,
      undefined,
      'the Markdown as text',
      42,
      [],
      {},
      { ...valid, markdown: '' },
      { ...valid, markdown: 123 },
      { ...valid, markdown: null },
      { ...valid, company: 7 },
      { ...valid, round: null },
      { ...valid, round: { ...draft.round, postMoney: Number.NaN } },
      { ...valid, round: { ...draft.round, preMoney: '24000000' } },
      { ...valid, round: { ...draft.round, name: 1 } },
      { ...valid, ownership: 'none' },
      { ...valid, ownership: [{ ...draft.ownership[0]!, sharesAfter: 'x' }] },
      { ...valid, ownership: [{ ...draft.ownership[0]!, kind: 'mystery' }] },
      { ...valid, terms: null },
      { ...valid, terms: { ...draft.terms, antiDilution: { ...draft.terms.antiDilution, type: 'ratchet' } } },
      { ...valid, terms: { ...draft.terms, liquidation: { ...draft.terms.liquidation, participationCap: 'none' } } },
      { ...valid, terms: { ...draft.terms, boardSeats: { total: 3, investor: 1 } } },
      { ...valid, terms: { ...draft.terms, payToPlay: 'common' } },
      { ...valid, terms: { ...draft.terms, proRataPct: 'all' } },
      { ...valid, warnings: 'optionsGranted' },
      { ...valid, warnings: [1] },
    ];
    for (const p of bad) expect(termSheetFromPayload(p), JSON.stringify(p)?.slice(0, 120)).toBeNull();
    // A normal tool result (no draft fields) is not a draft.
    expect(termSheetFromPayload({ view: 'captable', workspace: WS })).toBeNull();
    // Extra unknown fields do not hurt a valid draft.
    expect(termSheetFromPayload({ ...valid, extra: true })).toEqual(parsed);
    // The panel draws nothing without a draft.
    expect(termSheetPanel(null)).toBe('');
    expect(termSheetPanel(undefined)).toBe('');
  });

  it('keeps the draft across the view\'s own saves and text-only results, clears it on another model result', () => {
    const current = parsed!;
    // A text-only result (no structuredContent: the host passes the Markdown text only) is ignored.
    expect(termSheetAfterResult(current, undefined)).toBe(current);
    expect(termSheetAfterResult(current, null)).toBe(current);
    // The view's own save replies (fromView) never change it, even if they carry other data.
    expect(termSheetAfterResult(current, { delta: {} }, true)).toBe(current);
    expect(termSheetAfterResult(null, payload, true)).toBeNull();
    // A new model result replaces the draft or clears it.
    expect(termSheetAfterResult(null, payload)).toEqual(parsed);
    expect(termSheetAfterResult(current, { view: 'captable', workspace: WS })).toBeNull();
    // A malformed draft result is ignored: no panel, no throw.
    expect(termSheetAfterResult(current, { ...payload, markdown: 3 })).toBeNull();
    expect(termSheetAfterResult(null, { ...payload, round: {} })).toBeNull();
  });

  it('escapes names and Markdown from the payload, and the textarea cannot be broken out of', () => {
    const ws = {
      company: { name: 'Acme <script>alert(1)</script> & *Co*', currency: 'USD' },
      capTable: { holders: [{ name: '<b>Ann</b> </textarea><img src=x onerror=alert(1)>', kind: 'founder' as const, shares: 1_000_000 }] },
    };
    const d = buildTermSheetDraft(ws, { preMoney: 4_000_000, investment: 1_000_000 });
    const p = termSheetFromPayload({
      company: d.company,
      round: d.round,
      ownership: d.ownership,
      terms: d.terms,
      warnings: ['<script>warn()</script>'],
      markdown: `${d.markdown}\n</textarea><script>alert(2)</script>`,
    });
    const html = termSheetPanel(p, 'USD');
    expect(html).not.toContain('<script>');
    expect(html).not.toContain('<img');
    expect(html).not.toContain('<b>Ann</b>');
    expect(html).toContain('&#60;script&#62;warn()&#60;/script&#62;');
    expect(markdownOf(html)).toBe(`${d.markdown}\n</textarea><script>alert(2)</script>`);
    // A Markdown that starts with a newline still comes through exactly (the parser strips only the one we add).
    const leading = termSheetPanel({ ...p!, markdown: '\n# Title\n' }, 'USD');
    expect(markdownOf(leading)).toBe('\n# Title\n');
  });

  it('names the .md file from the company name', () => {
    expect(termSheetFileName('Lumen Labs (sample)')).toBe('lumen-labs-sample-term-sheet-draft.md');
    expect(termSheetFileName('Acme *Labs* [Inc.]')).toBe('acme-labs-inc-term-sheet-draft.md');
    expect(termSheetFileName('Éclair & Co')).toBe('eclair-co-term-sheet-draft.md');
    expect(termSheetFileName('')).toBe('company-term-sheet-draft.md');
    expect(termSheetFileName('   ')).toBe('company-term-sheet-draft.md');
  });

  it('the draft panel is only on the cap table view, and every other view still renders', () => {
    const withDraft = { ...ctx, termSheet: parsed! };
    for (const v of viewRegistry.list()) {
      const html = v.render(state(v.id), withDraft);
      expect(html.length, v.id).toBeGreaterThan(0);
      if (v.id === 'captable') expect(html).toContain("id='term-sheet-draft'");
      else expect(html, v.id).not.toContain("id='term-sheet-draft'");
    }
  });
});
