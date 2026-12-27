/** The OCF import preview shown before a cap table is replaced (`src/ui/ocf.ts`). */
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { exportOcf, importOcf } from '@founderkit/core';
import sample from '../../data/sample-workspace.json';
import { ocfBlocker, ocfExportHtml, ocfPreviewHtml } from '../src/ui/ocf';
import { esc } from '../src/ui/components';
import { viewRegistry } from '../src/ui/registry';
import type { State, UiContext, Workspace } from '../src/ui/types';
import '../src/ui/views';

const FIX = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'code', 'test', 'fixtures', 'ocf');
const load = (...p: string[]) => {
  const d = path.join(FIX, ...p);
  return readdirSync(d)
    .filter((f) => f.endsWith('.json'))
    .map((name) => ({ name, text: readFileSync(path.join(d, name), 'utf8') }));
};
const opts = { source: 'seed-to-a.ocf.zip', workspaceCurrency: 'USD', existingHolders: 3 };

describe('OCF import preview', () => {
  it('shows what comes in, what is left out and the assumptions, with Replace and Cancel', () => {
    const html = ocfPreviewHtml(importOcf(load('founderkit', 'seed-to-a')), opts);
    expect(html).toContain('Analytical Engines, Inc.');
    expect(html).toContain('Will import <strong>8</strong> shareholder rows (11,687,656 shares)');
    expect(html).toContain('<strong>380,000</strong> granted options');
    expect(html).toContain('<strong>1,025,000</strong>');
    expect(html).toContain('Series A Preferred');
    expect(html).toContain('(1,347,656 as converted)');
    // The convertible note is imported since 2026-12-19 (simple 6%, Actual/365); the warrant and the SAR are not.
    expect(html).toContain('<strong>2</strong> SAFEs ($600K) and <strong>1</strong> convertible note ($150K principal)');
    expect(html).toContain('Not imported</strong> (2, 55,000 shares)');
    // Round 27 adds a note on the three option grants imported with their strikes (two options at $0.10, one RSU at 0).
    expect(html).toContain('Read this way (8)');
    expect(html).toContain('Option grants: 3 imported with their holder and strike price');
    expect(html).toContain('Replaces your 3 shareholders, options, pool, SAFEs and notes');
    expect(html).toContain("data-act='import-ocf'");
    expect(html).toContain("data-act='ocf-cancel'");
  });

  it('offers no Replace button for a package that cannot be imported, and lists why', () => {
    const r = importOcf(load('spec-1.2.1', 'samples'));
    const html = ocfPreviewHtml(r, opts);
    expect(ocfBlocker(r, 'USD')).toMatch(/cannot be imported/);
    expect(html).not.toContain("data-act='import-ocf'");
    expect(html).toContain('stk_567890');
    expect(html).toContain("role='alert'");
  });

  it('offers no Replace button when the package is in another currency than the workspace', () => {
    const r = importOcf(load('founderkit', 'yc-example-2'));
    const html = ocfPreviewHtml(r, { ...opts, workspaceCurrency: 'EUR' });
    expect(html).toContain('The package is in USD and this workspace is in EUR');
    expect(html).not.toContain("data-act='import-ocf'");
  });

  it('does not tell a host with no assistant to ask one (QA round 46)', () => {
    const r = importOcf(load('founderkit', 'yc-example-2'));
    const html = ocfPreviewHtml(r, { ...opts, workspaceCurrency: 'EUR', canAsk: false });
    expect(html).toContain('Change the company currency to USD first, then choose the files again.');
    expect(html).not.toMatch(/ask the assistant/i);
    expect(ocfBlocker(r, 'EUR')).toContain('(ask the assistant)');
  });

  it('says when the pool is unknown (OCF-Tools Acme: grants name a plan the package lacks)', () => {
    expect(ocfPreviewHtml(importOcf(load('ocf-tools', 'acme_holdings_limited')), opts)).toContain('unknown (saved as 0)');
  });

  it('escapes names from the file', () => {
    const files = load('founderkit', 'yc-example-2').map((f) =>
      f.name === 'Stakeholders.ocf.json' ? { ...f, text: f.text.replace('Ada Founder', '<img src=x onerror=alert(1)>') } : f,
    );
    const r = importOcf(files);
    const html = ocfPreviewHtml({ ...r, excluded: [{ kind: 'warrant', text: r.capTable!.holders[0]!.name, shares: 1, amount: null }] }, opts);
    expect(html).not.toContain('<img');
    expect(html).toContain('&#60;img');
  });

  it('the cap table view has the OCF file picker and a place for the preview', () => {
    const ctx: UiContext = { config: { profile: 'classic', density: 'comfortable' }, exitValue: 100_000_000, demo: false };
    const state: State = { view: 'captable', today: '2026-12-17', month: '2026-12', workspace: sample as unknown as Workspace, draft: false };
    const html = viewRegistry.get('captable')!.render(state, ctx);
    expect(html).toContain("id='ocf-file'");
    expect(html).toContain("accept='.zip,.json,application/zip,application/json' multiple");
    expect(html).toContain("id='ocf-preview'");
  });
});

describe('OCF export in the cap table view (round 12)', () => {
  const ctx: UiContext = { config: { profile: 'classic', density: 'comfortable' }, exitValue: 100_000_000, demo: false };
  const state: State = { view: 'captable', today: '2026-12-21', month: '2026-12', workspace: sample as unknown as Workspace, draft: false };

  it('offers "Download OCF package" with the two optional company fields OCF asks for', () => {
    const html = viewRegistry.get('captable')!.render(state, ctx);
    expect(html).toContain("<button data-act='export-ocf' id='ocf-export'>Download OCF package</button>");
    expect(html).toContain("id='ocf-formed'");
    expect(html).toContain("id='ocf-country'");
    expect(html).toContain("<div id='ocf-export-notes'></div>");
  });

  it('after the download, lists what the package holds, what OCF does not carry and what was filled in', () => {
    const e = exportOcf(sample as unknown as Parameters<typeof exportOcf>[0], { asOf: '2026-12-21', generatedAt: '2026-12-21T00:00:00Z' });
    const html = ocfExportHtml(e, 'saved from this page');
    expect(html).toContain('lumen-labs-sample-2026-12-21.ocf.zip');
    expect(html).toContain('6 stakeholders, 1 stock class, 3 stock issuances, the options granted, 2 SAFEs, 0 convertible notes');
    expect(html).toContain('Not carried by OCF');
    expect(html).toContain('The modelled priced round (Series A');
    expect(html).toContain('Filled in');
    expect(html).toContain('formation date (written as the as-of date, 2026-12-21)');
    for (const line of [...e.notCarried, ...e.assumed]) expect(html).toContain(esc(line));
  });
});
