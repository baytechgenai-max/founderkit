/**
 * The printable one-page company summary (`code/src/summary-html.ts`, round 31): one self-contained HTML file
 * (inline CSS, no scripts, no external requests) with the company name, ownership table (holder, shares, %
 * fully diluted), option pool, latest round, runway, the key metrics that are filled in, and the date in the
 * footer. Numbers are the same computed values as the views and text summaries; text is HTML-escaped; empty
 * sections are handled in words.
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  computeCapTable,
  computeMetrics,
  computeRoundPath,
  describeSummaryExport,
  exportSummaryHtml,
  fmtMoney,
  fmtNum,
  fmtSharePrice,
  fmtStakePct,
  simulateRunway,
  runwayWithOptionCash,
  type CapTableInput,
  type MetricsInput,
  type RunwayInput,
  type SummaryWorkspace,
} from '../src/index';

const here = path.dirname(fileURLToPath(import.meta.url));
const SAMPLE = JSON.parse(readFileSync(path.join(here, '..', '..', 'data', 'sample-workspace.json'), 'utf8')) as SummaryWorkspace;
const AS_OF = '2026-12-23';

const wsOf = (over: Partial<SummaryWorkspace> = {}): SummaryWorkspace => ({
  company: { name: 'Acme Robotics', currency: 'USD', stage: 'Seed' },
  runway: { cash: 1_000_000, monthlyPayroll: 50_000, horizonMonths: 36 },
  capTable: { holders: [{ name: 'Ada', kind: 'founder', shares: 8_000_000 }], optionPoolAvailable: 1_000_000 },
  metrics: { mrr: 0 },
  pipeline: { target: null, investors: [] },
  ...over,
});

const text = (html: string): string =>
  html
    .replace(/<style>[\s\S]*?<\/style>/g, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&#60;/g, '<')
    .replace(/&#62;/g, '>')
    .replace(/&#34;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&#38;/g, '&')
    .replace(/\s+/g, ' ');

describe('company summary HTML: the sample company', () => {
  const e = exportSummaryHtml(SAMPLE, { asOf: AS_OF });
  const html = e.html;

  it('names the file and the date and counts what it holds', () => {
    expect(e.fileName).toBe('lumen-labs-sample-summary-2026-12-23.html');
    expect(e.asOf).toBe(AS_OF);
    expect(e.roundName).toBe('Series A');
    expect(e.counts).toEqual({ ownershipRows: 8, hasRound: true, runwayStatus: 'default-dead', metrics: 15 });
    expect(e.bytes).toBe(new TextEncoder().encode(html).length);
    expect(e.bytes).toBeGreaterThanOrEqual(html.length); // em dash and middle dot are multi-byte
    expect(html).toContain('<title>Lumen Labs (sample) — Company summary</title>');
    expect(html).toContain('<h1>Lumen Labs (sample)</h1>');
    expect(html).toContain('Company summary · Seed');
  });

  it('shows the ownership table with holder, shares and fully diluted % after the round', () => {
    expect(html).toContain('<th scope="row">Maya (CEO) <span class="muted">founder</span></th><td>4,500,000</td><td>30.7%</td>');
    expect(html).toContain('<th scope="row">Jonas (CTO) <span class="muted">founder</span></th><td>3,500,000</td><td>23.9%</td>');
    expect(html).toContain('<th scope="row">Lead investor (Series A) <span class="muted">new-investor</span></th><td>2,929,617</td><td>20%</td>');
    expect(html).toContain('<th scope="row">Option pool (unissued) <span class="muted">pool</span></th><td>1,464,808</td><td>10%</td>');
    expect(html).toContain('<th scope="row">Harbor Capital <span class="muted">safe</span></th><td>887,805</td><td>6.1%</td>');
    expect(html).toContain('<th scope="row">Cedar Angels <span class="muted">safe</span></th><td>665,854</td><td>4.5%</td>');
    expect(html).toContain('<th scope="row">Options granted <span class="muted">options</span></th><td>600,000</td><td>4.1%</td>');
    expect(html).toContain('<th scope="row">Advisors <span class="muted">advisor</span></th><td>100,000</td><td>0.7%</td>');
    expect(html).toContain('<tr class="total"><th scope="row">Total</th><td>14,648,084</td><td>100%</td></tr>');
    // Every row is the same computed row as the cap table view and text summary: pctAfter of computeCapTable.
    const r = computeCapTable({ ...SAMPLE.capTable, currency: 'USD', asOf: AS_OF });
    for (const row of r.rows.filter((x) => x.sharesAfter > 0)) {
      expect(text(html)).toContain(`${row.name} ${row.kind === 'pro-rata' ? 'pro rata' : row.kind} ${fmtNum(row.sharesAfter)} ${fmtStakePct(row.pctAfter)}`);
    }
  });

  it('shows the option pool: granted, unissued and total, in shares and fully diluted %', () => {
    expect(html).toContain('<dt>Options granted (unexercised)</dt><dd>600,000 shares (4.1%)</dd>');
    expect(html).toContain('<dt>Option pool (unissued)</dt><dd>1,464,808 shares (10%)</dd>');
    expect(html).toContain('<dt>Total option pool</dt><dd>2,064,808 shares (14.1%)</dd>');
  });

  it('shows the latest round: amount, pre-money, post-money and price per share', () => {
    const r = computeCapTable({ ...SAMPLE.capTable, currency: 'USD', asOf: AS_OF });
    expect(html).toContain('<dt>Round</dt><dd><strong>Series A</strong></dd>');
    expect(html).toContain(`<dt>Amount</dt><dd>${fmtMoney(6_000_000, 'USD')}</dd>`);
    expect(html).toContain(`<dt>Pre-money</dt><dd>${fmtMoney(r.preMoney!, 'USD')}</dd>`);
    expect(html).toContain(`<dt>Post-money</dt><dd>${fmtMoney(r.postMoney!, 'USD')}</dd>`);
    expect(html).toContain(`<dt>Price per share</dt><dd>${fmtSharePrice(r.pricePerShare!, 'USD')}</dd>`);
    // Hand-checked: $6M at $24M pre / $30M post; $30M / 14,648,084 fully diluted shares = $2.0480 a share.
    expect(html).toContain('<dt>Amount</dt><dd>$6M</dd>');
    expect(html).toContain('<dt>Pre-money</dt><dd>$24M</dd>');
    expect(html).toContain('<dt>Post-money</dt><dd>$30M</dd>');
    expect(html).toContain('<dt>Price per share</dt><dd>USD 2.0480</dd>');
  });

  it('shows runway: months, cash-out date, default dead, cash and net burn', () => {
    const run = simulateRunway({ ...runwayWithOptionCash(SAMPLE.runway, { ...SAMPLE.capTable, asOf: AS_OF }), startMonth: '2026-12', currency: 'USD' });
    expect(run.runwayMonths).toBe(13.31);
    expect(run.cashOutLabel).toBe('2028-01');
    expect(html).toContain('<dt>Runway</dt><dd><strong>13.3 months</strong></dd>');
    expect(html).toContain('<dt>Cash-out</dt><dd>January 2028 (2028-01)</dd>');
    expect(html).toContain('<dt>Status</dt><dd>default dead</dd>');
    expect(html).toContain('<dt>Cash in bank</dt><dd>$1.45M</dd>');
    expect(html).toContain('<dt>Net burn</dt><dd>$111K/month</dd>');
    expect(html).toContain('<dt>Breakeven</dt><dd>August 2028 (2028-08)</dd>');
  });

  it('shows every key metric that is filled in, with the same values and grades as the metrics view', () => {
    expect(html).toContain('<span>MRR</span><b>$42K</b>');
    expect(html).toContain('<span>MoM MRR growth</span><b>11.7% <em class="grade g-good">good</em></b>');
    expect(html).toContain('<span>Customers</span><b>84</b>');
    expect(html).toContain('<span>Burn multiple</span><b>2.08x <em class="grade g-ok">ok</em></b>');
    expect(html).toContain('<span>Series A</span><b>$1M committed of $6M (17%)</b>');
    expect(html).toContain('<span>ARR</span><b>$504K</b>');
    expect(html).toContain('<span>LTV : CAC</span><b>2.36x <em class="grade g-ok">ok</em></b>');
    expect(html).toContain('<span>CAC payback</span><b>8.4 mo <em class="grade g-good">good</em></b>');
    expect(html).toContain('<span>Quick ratio</span><b>3.32x <em class="grade g-good">good</em></b>');
    expect(html).toContain('<span>Monthly revenue churn</span><b>5.1% <em class="grade g-poor">poor</em></b>');
    expect(html).toContain('<span>Net revenue retention (annualized)</span><b>77.3% <em class="grade g-poor">poor</em></b>');
    expect(html).toContain('<span>Magic number</span><b>1.70x <em class="grade g-great">great</em></b>');
    expect(html).toContain('<span>CAC</span><b>$3,444</b>');
    expect(html).toContain('<span>ARPA</span><b>$500</b>');
    expect(html).toContain('<span>LTV</span><b>$8,114</b>');
    // No "No data" placeholder is shown; every filled-in metric from computeMetrics is listed.
    const m = computeMetrics({ ...SAMPLE.metrics, currency: 'USD' });
    expect(text(html)).not.toContain('No data');
    // The same values as computeMetrics: every filled-in metric appears.
    for (const x of m.metrics) {
      if (x.value === null) continue;
      if (x.key === 'growth' || x.key === 'burnMultiple') continue;
      expect(text(html)).toContain(x.label);
    }
  });

  it('ends with a footer with the date', () => {
    expect(html).toMatch(/<footer><span>Generated by FounderKit on 2026-12-23<\/span><span>Planning model, not legal or tax advice\.<\/span><\/footer>/);
    expect(html).toContain('<p class="asof">As of 2026-12-23</p>');
  });

  it('describeSummaryExport says what the file holds', () => {
    const d = describeSummaryExport(e);
    expect(d).toContain('Company summary lumen-labs-sample-summary-2026-12-23.html, as of 2026-12-23');
    expect(d).toContain('one self-contained HTML file (inline CSS, no scripts, no external requests)');
    expect(d).toContain('8 ownership rows after Series A with the option pool, the Series A round, default dead, and 15 key metrics');
  });
});

describe('company summary HTML: escaping and self-contained', () => {
  it('escapes a holder name with <script> and a company name with an img tag; no raw markup from data', () => {
    const ws = wsOf({
      company: { name: '<img src=x onerror=alert(1)> & "Co"', currency: 'USD', stage: "<b>'stage'</b>" },
      capTable: {
        holders: [
          { name: '<script>alert(1)</script>', kind: 'founder', shares: 600_000 },
          { name: "O'Brien <i>x</i>", kind: 'investor', shares: 400_000 },
        ],
        round: { name: 'Seed <svg onload=alert(2)>', investor: '<u>Lead</u>', preMoney: 4_000_000, investment: 1_000_000 },
      },
    });
    const e = exportSummaryHtml(ws, { asOf: AS_OF });
    const html = e.html;
    expect(html).not.toMatch(/<script/i);
    expect(html).not.toMatch(/<img/i);
    expect(html).not.toMatch(/<svg/i);
    expect(html).not.toMatch(/<i>/i);
    expect(html).not.toMatch(/<u>/i);
    expect(html).not.toMatch(/<b>/i);
    expect(html).toContain('<h1>&#60;img src=x onerror=alert(1)&#62; &#38; &#34;Co&#34;</h1>');
    expect(html).toContain('&#60;script&#62;alert(1)&#60;/script&#62;');
    expect(html).toContain('O&#39;Brien &#60;i&#62;x&#60;/i&#62;');
    expect(html).toContain('Seed &#60;svg onload=alert(2)&#62;');
    expect(html).toContain('&#60;u&#62;Lead&#60;/u&#62; (Seed &#60;svg onload=alert(2)&#62;)');
    expect(html).toContain('&#60;b&#62;&#39;stage&#39;&#60;/b&#62;');
    // The <title> is escaped too.
    expect(html).toContain('<title>&#60;img src=x onerror=alert(1)&#62; &#38; &#34;Co&#34; — Company summary</title>');
  });

  it('has inline CSS only: no scripts, no links, no external URLs or requests', () => {
    const html = exportSummaryHtml(SAMPLE, { asOf: AS_OF }).html;
    expect(html).not.toMatch(/<script/i);
    expect(html).not.toMatch(/<link/i);
    expect(html).not.toMatch(/<iframe/i);
    expect(html).not.toMatch(/<object/i);
    expect(html).not.toMatch(/<embed/i);
    expect(html).not.toMatch(/<img/i);
    expect(html).not.toMatch(/\bsrc\s*=/i);
    expect(html).not.toMatch(/\bhref\s*=/i);
    expect(html).not.toMatch(/url\s*\(/i);
    expect(html).not.toMatch(/@import/i);
    expect(html).not.toMatch(/https?:\/\//i);
    expect(html).not.toMatch(/javascript:/i);
    expect(html).not.toMatch(/\son[a-z]+\s*=/i); // no event handler attributes
    // Exactly one inline <style>, with print-friendly A4 rules and page-break rules.
    expect(html.match(/<style>/g)).toHaveLength(1);
    expect(html.match(/<\/style>/g)).toHaveLength(1);
    expect(html).toContain('@page { size: A4; margin: 12mm; }');
    expect(html).toContain('@media print');
    expect(html).toContain('break-inside: avoid');
    expect(html).toContain('page-break-inside: avoid');
    expect(html).toContain('page-break-after: avoid');
    expect(html).toContain('display: table-header-group');
    expect(html).toContain('<!doctype html>');
    expect(html).toContain('<meta charset="utf-8">');
    expect(html.endsWith('</html>\n')).toBe(true);
  });
});

describe('company summary HTML: empty and partial workspaces', () => {
  it('handles an empty workspace: every section says so, no numbers are invented', () => {
    const ws: SummaryWorkspace = {
      company: { name: 'Blank Co', currency: 'USD' },
      runway: { cash: 0 },
      capTable: { holders: [] },
      metrics: { mrr: 0 },
      pipeline: { target: null, investors: [] },
    };
    const e = exportSummaryHtml(ws, { asOf: AS_OF });
    expect(e.counts).toEqual({ ownershipRows: 0, hasRound: false, runwayStatus: 'not-started', metrics: 0 });
    expect(e.roundName).toBeNull();
    expect(e.html).toContain('No shareholders or cap table entries yet.');
    expect(e.html).toContain('No option pool or option grants recorded.');
    expect(e.html).toContain('No priced round modelled.');
    expect(e.html).toContain('Not entered yet. Add cash in the bank and monthly costs to see runway.');
    expect(e.html).toContain('No metrics entered yet.');
    expect(e.html).toContain('Generated by FounderKit on 2026-12-23');
    expect(text(e.html)).not.toMatch(/NaN|undefined|Infinity|\[object/);
    expect(describeSummaryExport(e)).toContain('runway not entered yet, and 0 key metrics');
  });

  it('handles no runway numbers but a cap table and metrics: runway says not entered, the rest shows', () => {
    const ws = wsOf({
      runway: { cash: 0 },
      capTable: { holders: [{ name: 'Ada', kind: 'founder', shares: 9_000_000 }], optionPoolAvailable: 1_000_000 },
      metrics: { mrr: 10_000 },
    });
    const e = exportSummaryHtml(ws, { asOf: AS_OF });
    expect(e.counts.runwayStatus).toBe('not-started');
    expect(e.html).toContain('Not entered yet. Add cash in the bank and monthly costs to see runway.');
    // Ownership today: Ada 90%, pool 10%; no round.
    expect(e.html).toContain('<th scope="row">Ada <span class="muted">founder</span></th><td>9,000,000</td><td>90%</td>');
    expect(e.html).toContain('<th scope="row">Option pool (unissued) <span class="muted">pool</span></th><td>1,000,000</td><td>10%</td>');
    expect(e.html).toContain('Fully diluted ownership today');
    expect(e.html).toContain('<dt>Option pool (unissued)</dt><dd>1,000,000 shares (10%)</dd>');
    expect(e.html).toContain('<span>MRR</span><b>$10K</b>');
    expect(e.html).toContain('<span>ARR</span><b>$120K</b>');
    // No flow inputs: growth and burn multiple are not filled in, so they are not listed.
    expect(text(e.html)).not.toContain('MoM MRR growth');
    expect(text(e.html)).not.toContain('Burn multiple');
  });

  it('caps nonsense metrics at over 1,000 instead of printing 16-digit ratios', () => {
    // Growth 9,999,900%, burn multiple 8.33e7x, quick ratio 99,999x, LTV:CAC 2e6x, magic number 1.2e7x.
    const ws = wsOf({
      metrics: { mrr: 1000, newMrr: 999.99, churnedMrr: 0.01, customers: 1, newCustomers: 1, salesMarketingSpend: 1e-3, netBurn: 1e12, grossMarginPct: 100 },
    });
    const e = exportSummaryHtml(ws, { asOf: AS_OF });
    const t = text(e.html);
    expect(t).toContain('MoM MRR growth over 1,000%');
    expect(t).toContain('Burn multiple over 1,000x');
    for (const label of ['LTV : CAC', 'Quick ratio', 'Magic number']) expect(t, label).toContain(`${label} over 1,000x`);
    // The computed values stay exact for the grades (growth and LTV:CAC great; burn multiple poor).
    expect(e.html).toContain('grade g-great');
    expect(t).not.toMatch(/\d{7,}|\d[eE][+-]?\d|NaN|Infinity/);
  });

  it('says "no recurring burn yet" when cash is entered without recurring revenue or costs', () => {
    const e = exportSummaryHtml(wsOf({ runway: { cash: 500_000, horizonMonths: 36 } }), { asOf: AS_OF });
    expect(e.counts.runwayStatus).toBe('no-burn');
    expect(e.html).toContain('<dt>Cash in bank</dt><dd>$500K</dd>');
    expect(e.html).toContain('<dt>Status</dt><dd>no recurring burn yet</dd>');
    expect(e.html).toContain('No recurring revenue or costs entered, so runway cannot be projected.');
    expect(e.html).not.toContain('<dt>Cash-out</dt>');
  });

  it('shows default alive (no cash-out inside the horizon), profitable, and not at breakeven yet', () => {
    const alive = exportSummaryHtml(
      wsOf({ runway: { cash: 500_000, monthlyPayroll: 20_000, monthlyRevenue: 5_000, revenueGrowthPct: 20, grossMarginPct: 100, horizonMonths: 36 } }),
      { asOf: AS_OF },
    );
    expect(alive.counts.runwayStatus).toBe('default-alive');
    expect(alive.html).toContain('<dt>Runway</dt><dd><strong>36+ months</strong></dd>');
    expect(alive.html).toContain('<dt>Cash-out</dt><dd>Not within 36 months</dd>');
    expect(alive.html).toContain('<dt>Status</dt><dd>default alive</dd>');
    expect(alive.html).toContain('<dt>Breakeven</dt><dd>August 2027 (2027-08)</dd>');

    const profitable = exportSummaryHtml(
      wsOf({ runway: { cash: 500_000, monthlyPayroll: 10_000, monthlyRevenue: 100_000, grossMarginPct: 100, horizonMonths: 36 } }),
      { asOf: AS_OF },
    );
    expect(profitable.counts.runwayStatus).toBe('profitable');
    expect(profitable.html).toContain('<dt>Status</dt><dd>profitable</dd>');
    expect(profitable.html).toContain('<dt>Net burn</dt><dd>cash-flow positive by $90K/month</dd>');

    const beyond = exportSummaryHtml(wsOf({ runway: { cash: 500_000, monthlyPayroll: 10_000, horizonMonths: 36 } }), { asOf: AS_OF });
    expect(beyond.counts.runwayStatus).toBe('beyond-horizon');
    expect(beyond.html).toContain('<dt>Status</dt><dd>not at breakeven yet</dd>');
  });

  it('uses the as-of date and the runway start month it is given (default: the as-of month)', () => {
    const e = exportSummaryHtml(SAMPLE, { asOf: '2027-02-05' });
    expect(e.fileName).toBe('lumen-labs-sample-summary-2027-02-05.html');
    expect(e.html).toContain('Generated by FounderKit on 2027-02-05');
    expect(e.html).toContain('<dt>Cash-out</dt><dd>March 2028 (2028-03)</dd>');
    // An explicit start month moves the projection without changing the as-of date.
    const shifted = exportSummaryHtml(SAMPLE, { asOf: AS_OF, startMonth: '2027-01' });
    expect(shifted.html).toContain('<dt>Cash-out</dt><dd>February 2028 (2028-02)</dd>');
    expect(shifted.html).toContain('As of 2026-12-23');
  });
});

describe('company summary HTML: later rounds and option exercise cash', () => {
  it('reports the last modelled round and ownership after it when later rounds are set', () => {
    const capTable: CapTableInput = {
      holders: [{ name: 'Ada', kind: 'founder', shares: 6_000_000 }],
      round: { name: 'Seed', investor: 'Seed Fund', preMoney: 6_000_000, investment: 2_000_000 },
      laterRounds: [{ name: 'Series A', investor: 'A Fund', preMoney: 12_000_000, investment: 4_000_000 }],
    };
    const e = exportSummaryHtml(wsOf({ capTable, runway: { cash: 0 } }), { asOf: AS_OF });
    const path = computeRoundPath({ ...capTable, currency: 'USD', asOf: AS_OF });
    expect(e.roundName).toBe('Series A');
    expect(e.counts.hasRound).toBe(true);
    expect(e.counts.ownershipRows).toBe(path.final.rows.filter((r) => r.sharesAfter > 0).length);
    expect(e.html).toContain('Fully diluted ownership after Series A');
    expect(e.html).toContain('<dt>Round</dt><dd><strong>Series A</strong></dd>');
    expect(e.html).toContain('<dt>Amount</dt><dd>$4M</dd>');
    expect(e.html).toContain('<dt>Pre-money</dt><dd>$12M</dd>');
    expect(e.html).toContain('<dt>Post-money</dt><dd>$16M</dd>');
    expect(e.html).toContain('<dt>Price per share</dt><dd>USD 1.5000</dd>');
    // Ada 6M / 10.667M = 56.25% -> 56.3%; A Fund 2.667M = 25%; Seed Fund 2M = 18.75% -> 18.8%.
    expect(e.html).toContain('<td>6,000,000</td><td>56.3%</td>');
    expect(e.html).toContain('<td>2,666,667</td><td>25%</td>');
    expect(e.html).toContain('<td>2,000,000</td><td>18.8%</td>');
    expect(e.html).toContain('<tr class="total"><th scope="row">Total</th><td>10,666,667</td><td>100%</td></tr>');
  });

  it('carries option exercise cash into the runway cash in the bank (as the runway view does)', () => {
    const ws = wsOf({
      runway: { cash: 100_000, monthlyPayroll: 20_000, horizonMonths: 36 },
      capTable: {
        holders: [{ name: 'Ada', kind: 'founder', shares: 9_000_000 }],
        optionGrants: [{ holder: 'Bo', shares: 100_000, strikePrice: 1, exercised: 100_000 }],
      },
    });
    const e = exportSummaryHtml(ws, { asOf: AS_OF });
    const run = simulateRunway({ ...runwayWithOptionCash(ws.runway, { ...ws.capTable, asOf: AS_OF }), startMonth: '2026-12', currency: 'USD' });
    expect(run.input.cash).toBe(200_000);
    expect(e.html).toContain('<dt>Cash in bank</dt><dd>$200K</dd>');
    expect(e.html).toContain('<dt>Options exercised</dt><dd>100,000 shares (common stock)</dd>');
    expect(e.html).toContain('<th scope="row">Bo <span class="muted">employee</span></th><td>100,000</td><td>1.1%</td>');
  });

  it('shows a cap table error in words instead of failing, when the cap table cannot be priced', () => {
    const e = exportSummaryHtml(
      wsOf({ capTable: { holders: [{ name: 'Ada', kind: 'founder', shares: 0 }] } }),
      { asOf: AS_OF },
    );
    expect(e.counts.ownershipRows).toBe(0);
    expect(e.counts.hasRound).toBe(false);
    expect(e.html).toContain('The cap table cannot be computed: The cap table needs at least one holder with shares.');
    expect(e.html).toContain('No option pool or option grants recorded.');
    expect(e.html).toContain('No priced round modelled.');
    expect(e.html).toContain('Generated by FounderKit on 2026-12-23');
  });

  it('a metrics-only workspace with no runway or cap table numbers still fills the metrics section', () => {
    const metrics: MetricsInput = { mrr: 20_000, newMrr: 2_000, churnedMrr: 1_000, customers: 40, netBurn: 30_000 };
    const e = exportSummaryHtml(
      { company: { name: 'Metrics Co', currency: 'USD' }, runway: { cash: 0 }, capTable: { holders: [] }, metrics, pipeline: { roundName: 'Seed', target: 2_000_000, investors: [{ id: 'a', name: 'A', stage: 'committed', checkSize: 500_000 }] } },
      { asOf: AS_OF },
    );
    expect(e.counts.metrics).toBeGreaterThan(0);
    expect(e.html).toContain('<span>MRR</span><b>$20K</b>');
    expect(e.html).toContain('<span>Customers</span><b>40</b>');
    expect(e.html).toContain('<span>Seed</span><b>$500K committed of $2M (25%)</b>');
    expect(e.html).toContain('Not entered yet. Add cash in the bank and monthly costs to see runway.');
    expect(e.html).toContain('No shareholders or cap table entries yet.');
  });
});
