/**
 * The investor update as a file (`code/src/update-export.ts`, round 34): Markdown or one self-contained HTML file
 * (inline CSS, no scripts, no external requests, print-friendly) with the company name, the month, the key numbers
 * with the change since the last update, what became of last update's goals and asks, highlights, lowlights, goals
 * for next month, asks, the signoff and a footer with the date. Every number comes from `buildInvestorUpdate` (the
 * same builder as `investor_update`); all text is escaped; empty sections say so in words.
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  buildInvestorUpdate,
  describeInvestorUpdateExport,
  exportInvestorUpdate,
  followUpLine,
  sampleSentUpdate,
  type SentUpdate,
  type UpdateExportWorkspace,
  type UpdateNarrative,
} from '../src/index';

const here = path.dirname(fileURLToPath(import.meta.url));
const raw = JSON.parse(readFileSync(path.join(here, '..', '..', 'data', 'sample-workspace.json'), 'utf8'));
const sent: SentUpdate = sampleSentUpdate(raw.company, raw.pipeline.roundName, raw.lastUpdate, new Date(2026, 11, 24));
const draft: UpdateNarrative = {
  highlights: ['Closed Globex for $120K ARR', 'Hired an account executive'],
  lowlights: ['A pilot slipped to Q1'],
  goals: ['Ship SSO'],
  asks: ['Intros to heads of finance'],
  signoff: 'Maya',
};
const sampleWs = (over: Partial<UpdateExportWorkspace> = {}): UpdateExportWorkspace => ({
  ...raw,
  updates: { draft, sent: [sent] },
  ...over,
});
const AS_OF = '2026-12-24';
const MONTH = '2026-12';

const htmlText = (html: string): string =>
  html
    .replace(/<style>[\s\S]*?<\/style>/g, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&#60;/g, '<')
    .replace(/&#62;/g, '>')
    .replace(/&#34;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&#38;/g, '&')
    .replace(/\s+/g, ' ');

describe('investor update export: the sample company (HTML)', () => {
  const e = exportInvestorUpdate(sampleWs(), { month: MONTH, asOf: AS_OF });
  const html = e.content;

  it('names the file, the month and the date, and counts what it holds', () => {
    expect(e.fileName).toBe('lumen-labs-sample-investor-update-2026-12.html');
    expect(e.format).toBe('html');
    expect(e.mimeType).toBe('text/html');
    expect(e.asOf).toBe(AS_OF);
    expect(e.month).toBe(MONTH);
    expect(e.period).toBe('December 2026');
    expect(e.previousPeriod).toBe('November 2026');
    expect(e.counts).toEqual({ numbers: 8, highlights: 2, lowlights: 1, goals: 1, asks: 1, followUp: 0 });
    expect(e.bytes).toBe(new TextEncoder().encode(html).length);
    expect(html.startsWith('<!doctype html>')).toBe(true);
    expect(html).toContain('<title>Lumen Labs (sample) — Investor update, December 2026</title>');
    expect(html).toContain('<h1>Lumen Labs (sample)</h1>');
    expect(html).toContain('Investor update · December 2026');
    expect(html).toContain('As of 2026-12-24');
  });

  it('shows the key numbers with the change since the November 2026 update', () => {
    expect(html).toContain('Change since our November 2026 update.');
    expect(html).toContain('<tr><th scope="col">Figure</th><th scope="col">Now</th><th scope="col">November 2026</th><th scope="col">Change</th></tr>');
    expect(html).toContain('<tr><th scope="row">Cash in bank</th><td>$1.45M</td><td>$1.58M</td><td class="bad">-$130K, -8.2%</td></tr>');
    expect(html).toContain('<tr><th scope="row">Net burn</th><td>$111K/month</td><td>$97.2K/month</td><td class="bad">+$13.4K, +13.8%</td></tr>');
    expect(html).toContain(
      '<tr><th scope="row">Runway</th><td>13.3 months, cash out in January 2028</td><td>default alive, breakeven before the cash runs out</td><td class="bad">no cash-out in the last update</td></tr>',
    );
    expect(html).toContain('<tr><th scope="row">MRR</th><td>$42K</td><td>$37.6K</td><td class="good">+$4,400, +11.7%</td></tr>');
    expect(html).toContain('<tr><th scope="row">MoM MRR growth</th><td>11.7%</td><td>9.6%</td><td class="good">+2.1 points</td></tr>');
    expect(html).toContain('<tr><th scope="row">Customers</th><td>84</td><td>77</td><td class="good">+7</td></tr>');
    expect(html).toContain('<tr><th scope="row">Burn multiple</th><td>2.08x</td><td>2.42x</td><td class="good">-0.34x</td></tr>');
    expect(html).toContain('<tr><th scope="row">Series A</th><td>$1M committed of $6M (17%)</td><td>$250K committed of $6M (4%)</td><td class="good">+$750K committed</td></tr>');
  });

  it('shows the highlights, lowlights, goals, asks, signoff and footer', () => {
    expect(html).toContain('<h2>Highlights</h2><ul><li>Closed Globex for $120K ARR</li><li>Hired an account executive</li></ul>');
    expect(html).toContain('<h2>Lowlights</h2><ul><li>A pilot slipped to Q1</li></ul>');
    expect(html).toContain('<h2>Goals for next month</h2><ul><li>Ship SSO</li></ul>');
    expect(html).toContain('<h2>Asks</h2><ul><li>Intros to heads of finance</li></ul>');
    expect(html).toContain('Thank you,<br><strong>Maya</strong>');
    expect(html).toContain('<span>Generated by FounderKit on 2026-12-24</span>');
    expect(html).toContain('<span>Planning model, not legal or tax advice.</span>');
    // No follow-up statuses were given, so no follow-up sections.
    expect(html).not.toContain('Goals from our November 2026 update');
    expect(html).not.toContain('Asks from our November 2026 update');
  });

  it('is one self-contained, print-friendly page: no scripts, no links, no external requests', () => {
    expect((html.match(/<style>/g) ?? []).length).toBe(1);
    expect(html).toContain('@page { size: A4');
    expect(html).toContain('@media print');
    expect(html).toContain('break-inside: avoid');
    expect(html).not.toMatch(/<script|<link|<img|<iframe|\bsrc\s*=|\bhref\s*=|url\s*\(|@import|https?:\/\/|\son[a-z]+\s*=/i);
  });
});

describe('investor update export: the sample company (Markdown)', () => {
  const e = exportInvestorUpdate(sampleWs(), { month: MONTH, asOf: AS_OF, format: 'markdown' });
  const md = e.content;

  it('names the file and writes the same sections as Markdown', () => {
    expect(e.fileName).toBe('lumen-labs-sample-investor-update-2026-12.md');
    expect(e.format).toBe('markdown');
    expect(e.mimeType).toBe('text/markdown');
    expect(e.bytes).toBe(new TextEncoder().encode(md).length);
    expect(md).toContain('# Lumen Labs (sample) — Investor update, December 2026');
    expect(md).toContain('_As of 2026-12-24_');
    expect(md).toContain('## Key numbers');
    expect(md).toContain('Change since our November 2026 update.');
    expect(md).toContain('| Figure | Now | November 2026 | Change |');
    expect(md).toContain('|---|---|---|---|');
    expect(md).toContain('| Cash in bank | $1.45M | $1.58M | -$130K, -8.2% |');
    expect(md).toContain('| Net burn | $111K/month | $97.2K/month | +$13.4K, +13.8% |');
    expect(md).toContain('| Runway | 13.3 months, cash out in January 2028 | default alive, breakeven before the cash runs out | no cash-out in the last update |');
    expect(md).toContain('| MRR | $42K | $37.6K | +$4,400, +11.7% |');
    expect(md).toContain('| MoM MRR growth | 11.7% | 9.6% | +2.1 points |');
    expect(md).toContain('| Customers | 84 | 77 | +7 |');
    expect(md).toContain('| Burn multiple | 2.08x | 2.42x | -0.34x |');
    expect(md).toContain('| Series A | $1M committed of $6M (17%) | $250K committed of $6M (4%) | +$750K committed |');
    expect(md).toContain('## Highlights\n\n- Closed Globex for $120K ARR\n- Hired an account executive');
    expect(md).toContain('## Lowlights\n\n- A pilot slipped to Q1');
    expect(md).toContain('## Goals for next month\n\n- Ship SSO');
    expect(md).toContain('## Asks\n\n- Intros to heads of finance');
    expect(md).toContain('Thank you,\n**Maya**');
    expect(md).toContain('Generated by FounderKit on 2026-12-24. Planning model, not legal or tax advice.');
    expect(md).not.toMatch(/<script|<link|\bsrc\s*=|\bhref\s*=|https?:\/\//i);
  });

  it('holds the same numbers as the investor_update builder for the sample company', () => {
    const u = buildInvestorUpdate(sampleWs(), { month: MONTH, today: AS_OF, narrative: draft, sent: [sent] });
    const html = exportInvestorUpdate(sampleWs(), { month: MONTH, asOf: AS_OF }).content;
    const text = htmlText(html);
    for (const r of u.rows) {
      if (r.key === 'growth' && r.now === 'not entered') continue;
      if (r.key === 'customers' && r.now === 'not entered') continue;
      if (r.key === 'burnMultiple' && r.now === 'n/a') continue;
      for (const s of [r.label, r.now, r.before, r.change].filter((x): x is string => typeof x === 'string')) {
        expect(text).toContain(s);
        expect(md).toContain(s.replace(/\|/g, '\\|'));
      }
    }
    // The email text's own number lines agree with the file.
    expect(u.text).toContain('- Cash in bank: $1.45M (-$130K, -8.2%)');
    expect(u.text).toContain('- MRR: $42K (+$4,400, +11.7%)');
    expect(text).toContain('$1.45M');
    expect(text).toContain('-$130K, -8.2%');
    expect(md).toContain('| Cash in bank | $1.45M | $1.58M | -$130K, -8.2% |');
  });
});

describe('investor update export: escaping', () => {
  const nasty = sampleWs({
    company: { name: 'Acme <script>alert(1)</script> & "Co"', currency: 'USD' },
    updates: {
      draft: {
        period: 'Q4 <script>alert(5)</script>',
        highlights: ['Shipped <script>alert(2)</script> & <b>bold</b>', 'See https://example.com/x for details'],
        lowlights: ['Lost <img src=x onerror=alert(3)>'],
        goals: ['Fix <i>this</i>'],
        asks: ['Intro to <a href="https://evil.example">them</a>'],
        signoff: '<script>alert(4)</script>',
      },
      sent: [sent],
    },
  });
  const html = exportInvestorUpdate(nasty, { month: MONTH, asOf: AS_OF }).content;
  const md = exportInvestorUpdate(nasty, { month: MONTH, asOf: AS_OF, format: 'markdown' }).content;

  it('HTML escapes every name, highlight, ask and signoff (no raw markup or script)', () => {
    expect(html).not.toMatch(/<script/i);
    expect(html).not.toContain('<b>bold</b>');
    expect(html).not.toContain('<img');
    expect(html).not.toMatch(/<a\s/i);
    expect(html).not.toMatch(/<[a-z][^>]*\b(href|src)\s*=/i);
    expect(html).not.toMatch(/<a\s/i);
    expect(html).toContain('<h1>Acme &#60;script&#62;alert(1)&#60;/script&#62; &#38; &#34;Co&#34;</h1>');
    expect(html).toContain('<li>Shipped &#60;script&#62;alert(2)&#60;/script&#62; &#38; &#60;b&#62;bold&#60;/b&#62;</li>');
    expect(html).toContain('<li>Lost &#60;img src=x onerror=alert(3)&#62;</li>');
    expect(html).toContain('<li>Intro to &#60;a href=&#34;https://evil.example&#34;&#62;them&#60;/a&#62;</li>');
    expect(html).toContain('Investor update · Q4 &#60;script&#62;alert(5)&#60;/script&#62;');
    expect(html).toContain('<strong>&#60;script&#62;alert(4)&#60;/script&#62;</strong>');
  });

  it('Markdown escapes `& < >` so no raw tag or script reaches a Markdown renderer', () => {
    expect(md).not.toMatch(/<script/i);
    expect(md).not.toContain('<b>');
    expect(md).not.toContain('<img');
    expect(md).toContain('# Acme &lt;script&gt;alert(1)&lt;/script&gt; &amp; "Co" — Investor update, Q4 &lt;script&gt;alert(5)&lt;/script&gt;');
    expect(md).toContain('- Shipped &lt;script&gt;alert(2)&lt;/script&gt; &amp; &lt;b&gt;bold&lt;/b&gt;');
    expect(md).toContain('- Lost &lt;img src=x onerror=alert(3)&gt;');
    expect(md).toContain('- Intro to &lt;a href="https://evil.example"&gt;them&lt;/a&gt;');
    expect(md).toContain('**&lt;script&gt;alert(4)&lt;/script&gt;**');
    // A URL in the founder's words stays plain text: no link is made.
    expect(md).toContain('See https://example.com/x for details');
    expect(md).not.toMatch(/\]\(|<a\s/i);
  });
});

describe('investor update export: empty sections and empty workspace', () => {
  const empty: UpdateExportWorkspace = {
    company: { name: 'Acme', currency: 'USD' },
    runway: { cash: 0 },
    metrics: { mrr: 0 },
    pipeline: { target: null, investors: [] },
    updates: { draft: null, sent: [] },
  };

  it('says so in words when there is no earlier update and no words yet (HTML)', () => {
    const e = exportInvestorUpdate(empty, { month: MONTH, asOf: AS_OF });
    expect(e.previousPeriod).toBeNull();
    expect(e.counts).toEqual({ numbers: 4, highlights: 0, lowlights: 0, goals: 0, asks: 0, followUp: 0 });
    expect(e.content).toContain('No earlier update is recorded, so there is nothing to compare with yet.');
    expect(e.content).toContain('<tr><th scope="col">Figure</th><th scope="col">Now</th></tr>');
    expect(e.content).not.toContain('<th scope="col">Change</th>');
    expect((e.content.match(/<p class="muted">None added yet\.<\/p>/g) ?? []).length).toBe(4);
    expect(e.content).toContain('<tr><th scope="row">Cash in bank</th><td>$0</td></tr>');
    expect(e.content).toContain('<tr><th scope="row">Runway</th><td>not set up</td></tr>');
    expect(e.content).toContain('Thank you,<br><strong>Acme</strong>');
    expect(e.content).not.toMatch(/NaN|undefined|Infinity/);
  });

  it('says so in words when there is no earlier update and no words yet (Markdown)', () => {
    const e = exportInvestorUpdate(empty, { month: MONTH, asOf: AS_OF, format: 'markdown' });
    expect(e.content).toContain('No earlier update is recorded, so there is nothing to compare with yet.');
    expect(e.content).toContain('| Figure | Now |');
    expect(e.content).not.toContain('| Change |');
    expect((e.content.match(/^None added yet\.$/gm) ?? []).length).toBe(4);
    expect(e.content).not.toMatch(/NaN|undefined|Infinity/);
    expect(e.content).toContain('**Acme**');
  });

  it('falls back to "Our company" when the company has no name', () => {
    const e = exportInvestorUpdate({ ...empty, company: { name: '', currency: 'USD' } }, { month: MONTH, asOf: AS_OF });
    expect(e.fileName).toBe('our-company-investor-update-2026-12.html');
    expect(e.content).toContain('<h1>Our company</h1>');
  });
});

describe('investor update export: follow-ups, dates and the note', () => {
  it("shows what became of last update's goals and asks when statuses are given", () => {
    const ws = sampleWs({
      updates: {
        draft: {
          ...draft,
          followUp: [
            { kind: 'goal', number: 1, status: 'done', note: 'Sarah starts January 4' },
            { kind: 'goal', number: 2, status: 'not-done' },
            { kind: 'ask', number: 1, status: 'done' },
          ],
        },
        sent: [sent],
      },
    });
    const html = exportInvestorUpdate(ws, { month: MONTH, asOf: AS_OF });
    expect(html.counts.followUp).toBe(3);
    expect(html.content).toContain('<h2>Goals from our November 2026 update</h2><ul><li>Hire our first account executive by January: done. Sarah starts January 4</li><li>Ship SSO: not done</li></ul>');
    expect(html.content).toContain('<h2>Asks from our November 2026 update</h2><ul><li>Intros to heads of finance at mid-market logistics companies: answered</li></ul>');
    const md = exportInvestorUpdate(ws, { month: MONTH, asOf: AS_OF, format: 'markdown' });
    expect(md.content).toContain('## Goals from our November 2026 update\n\n- Hire our first account executive by January: done. Sarah starts January 4\n- Ship SSO: not done');
    expect(md.content).toContain('## Asks from our November 2026 update\n\n- Intros to heads of finance at mid-market logistics companies: answered');
    // The lines are the same followUpLine the email text uses.
    const u = buildInvestorUpdate(ws, { month: MONTH, today: AS_OF, narrative: ws.updates!.draft, sent: [sent] });
    for (const f of u.followUp.filter((x) => x.status !== null)) expect(html.content).toContain(followUpLine(f));
  });

  it('defaults the month to the month of asOf and lets month be given separately', () => {
    const byAsOf = exportInvestorUpdate(sampleWs(), { asOf: '2027-01-05' });
    expect(byAsOf.month).toBe('2027-01');
    expect(byAsOf.period).toBe('January 2027');
    expect(byAsOf.asOf).toBe('2027-01-05');
    expect(byAsOf.fileName).toBe('lumen-labs-sample-investor-update-2027-01.html');
    expect(byAsOf.previousPeriod).toBe('November 2026');
    const separate = exportInvestorUpdate(sampleWs(), { asOf: AS_OF, month: '2027-02' });
    expect(separate.month).toBe('2027-02');
    expect(separate.period).toBe('February 2027');
    expect(separate.fileName).toBe('lumen-labs-sample-investor-update-2027-02.html');
  });

  it('exposes the founder words and signoff on the built update itself', () => {
    const u = buildInvestorUpdate(sampleWs(), { month: MONTH, today: AS_OF, narrative: draft, sent: [sent] });
    expect(u.highlights).toEqual(draft.highlights);
    expect(u.lowlights).toEqual(draft.lowlights);
    expect(u.goals).toEqual(draft.goals);
    expect(u.asks).toEqual(draft.asks);
    expect(u.signoff).toBe('Maya');
    expect(buildInvestorUpdate(sampleWs({ updates: { draft: null, sent: [] } }), { month: MONTH }).signoff).toBe('Lumen Labs (sample)');
  });

  it('describes the file for the assistant note', () => {
    const html = exportInvestorUpdate(sampleWs(), { month: MONTH, asOf: AS_OF });
    expect(describeInvestorUpdateExport(html)).toBe(
      [
        'Investor update lumen-labs-sample-investor-update-2026-12.html, for December 2026 (as of 2026-12-24): one self-contained HTML file (inline CSS, no scripts, no external requests).',
        'It holds 8 key numbers with the change since the November 2026 update, 2 highlights, 1 lowlight, 1 goal and 1 ask.',
      ].join('\n'),
    );
    const md = exportInvestorUpdate(sampleWs(), { month: MONTH, asOf: AS_OF, format: 'markdown' });
    expect(describeInvestorUpdateExport(md)).toContain('one Markdown file (plain text, no scripts, no external requests)');
    const first = exportInvestorUpdate(
      { ...sampleWs(), updates: { draft: null, sent: [] } },
      { month: MONTH, asOf: AS_OF },
    );
    expect(describeInvestorUpdateExport(first)).toContain('8 key numbers (no earlier update to compare with), 0 highlights, 0 lowlights, 0 goals and 0 asks');
  });
});
