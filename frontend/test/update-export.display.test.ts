/**
 * "Download investor update (HTML / Markdown)" in the view (round 34): the investor update view offers both buttons
 * and the notes after a download say what the file holds. The file itself is `exportInvestorUpdate` in
 * @founderkit/core, the same function the server's export_investor_update tool runs; its numbers are tested in
 * code/test/update-export.test.ts and backend/test/update-export.test.ts.
 */
import { describe, expect, it } from 'vitest';
import { exportInvestorUpdate, sampleSentUpdate, type UpdateNarrative } from '@founderkit/core';
import sample from '../../data/sample-workspace.json';
import { updateExportBlock, updateExportNotes } from '../src/ui/update-export';
import { viewRegistry } from '../src/ui/registry';
import type { State, UiContext, Workspace } from '../src/ui/types';
import '../src/ui/views';

const ctx: UiContext = { config: { profile: 'classic', density: 'comfortable' }, exitValue: 100_000_000, demo: false };
const raw = sample as any;
const sent = sampleSentUpdate(raw.company, raw.pipeline.roundName, raw.lastUpdate, new Date(2026, 11, 23));
const draft: UpdateNarrative = {
  highlights: ['Closed Globex for $120K ARR', 'Hired an account executive'],
  lowlights: ['A pilot slipped to Q1'],
  goals: ['Ship SSO'],
  asks: ['Intros to heads of finance'],
  signoff: 'Maya',
};
const WS: Workspace = { ...(sample as unknown as Workspace), updates: { draft, sent: [sent] } };
const state = (view: State['view'], ws: Workspace = WS): State => ({
  view,
  today: '2026-12-23',
  month: '2026-12',
  workspace: ws,
  draft: false,
});

const EMPTY: Workspace = {
  isSample: false,
  company: { name: 'My company', currency: 'USD' },
  runway: { cash: 0, monthlyRevenue: 0, revenueGrowthPct: 0, grossMarginPct: 80, monthlyPayroll: 0, monthlyOpex: 0, hires: [], raises: [], oneOffs: [], horizonMonths: 36 },
  capTable: { holders: [], optionsGranted: 0, optionPoolAvailable: 0, safes: [], round: null },
  metrics: { mrr: 0 },
  pipeline: { target: null, investors: [] },
};

describe('investor update export in the view (round 34)', () => {
  it('the investor update view offers HTML and Markdown downloads with a place for the notes', () => {
    const html = viewRegistry.get('update')!.render(state('update'), ctx);
    expect(html).toContain("<button type='button' data-act='export-update-html' id='update-export-html'>Download investor update (HTML)</button>");
    expect(html).toContain("<button type='button' data-act='export-update-md' id='update-export-md'>Download investor update (Markdown)</button>");
    expect(html).toContain("<div id='update-export-notes'></div>");
    expect(html).toContain("aria-label='Export the investor update'");
    // The buttons are on the update view, not the overview view (which keeps its company summary download).
    expect(viewRegistry.get('overview')!.render(state('overview'), ctx)).not.toContain("data-act='export-update-html'");
    expect(viewRegistry.get('overview')!.render(state('overview'), ctx)).toContain("data-act='export-summary'");
    // An empty workspace still offers them.
    expect(viewRegistry.get('update')!.render(state('update', EMPTY), ctx)).toContain("data-act='export-update-html'");
  });

  it('updateExportBlock is the same block the update view renders', () => {
    const block = updateExportBlock();
    expect(block).toContain('Save the update as a file');
    expect(block).toContain('inline styles, no scripts, no external requests');
    expect(viewRegistry.get('update')!.render(state('update'), ctx)).toContain(block);
  });

  it('after the download, the notes name the file, how it was saved and what it holds', () => {
    const e = exportInvestorUpdate(WS, { month: '2026-12', asOf: '2026-12-23' });
    const html = updateExportNotes(e, 'saved from this page');
    expect(html).toContain('lumen-labs-sample-investor-update-2026-12.html');
    expect(html).toContain('saved from this page');
    expect(html).toContain('One self-contained HTML file for December 2026, as of 2026-12-23: 8 key numbers with the change since November 2026, 2 highlights, 1 lowlight, 1 goal and 1 ask.');
    expect(html).toContain('No scripts and no external requests; open it in any browser, or print it to PDF.');
    const handed = updateExportNotes(e, 'handed to the host to save');
    expect(handed).toContain('handed to the host to save');
    const md = updateExportNotes(exportInvestorUpdate(WS, { month: '2026-12', asOf: '2026-12-23', format: 'markdown' }), 'saved from this page');
    expect(md).toContain('lumen-labs-sample-investor-update-2026-12.md');
    expect(md).toContain('One Markdown file for December 2026, as of 2026-12-23');
    expect(md).toContain('Plain text, no scripts and no external requests; open it in any Markdown editor or paste it into an email.');
  });

  it('the file built from the view state matches the tool output for the same date', () => {
    const s = state('update');
    const e = exportInvestorUpdate(s.workspace, { month: s.month, asOf: s.today });
    expect(e.fileName).toBe('lumen-labs-sample-investor-update-2026-12.html');
    expect(e.content).toContain('<h1>Lumen Labs (sample)</h1>');
    expect(e.content).toContain('Generated by FounderKit on 2026-12-23');
    expect(e.content).toContain('<tr><th scope="row">Cash in bank</th><td>$1.45M</td><td>$1.58M</td><td class="bad">-$130K, -8.2%</td></tr>');
    expect(e.content).toContain('<li>Closed Globex for $120K ARR</li>');
    const md = exportInvestorUpdate(s.workspace, { month: s.month, asOf: s.today, format: 'markdown' });
    expect(md.fileName).toBe('lumen-labs-sample-investor-update-2026-12.md');
    expect(md.content).toContain('| Cash in bank | $1.45M | $1.58M | -$130K, -8.2% |');
    expect(md.content).toContain('- Closed Globex for $120K ARR');
  });

  it('the notes escape text from the export', () => {
    const e = exportInvestorUpdate(
      { ...EMPTY, company: { name: '<b>X</b>', currency: 'USD' } },
      { month: '2026-12', asOf: '2026-12-23' },
    );
    const html = updateExportNotes(e, '<script>');
    expect(html).not.toContain('<script>');
    expect(html).toContain('&#60;script&#62;');
    expect(html).toContain('b-x-b-investor-update-2026-12.html');
    expect(html).not.toMatch(/NaN|undefined|Infinity/);
  });
});
