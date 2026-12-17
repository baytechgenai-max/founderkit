#!/usr/bin/env node
/**
 * Records the README demo clip from the built web demo (npm run demo:build), scripted, in headless Chrome.
 *
 *   npm run build && npm run demo:build
 *   PLAYWRIGHT_CORE=/path/to/node_modules/playwright-core node infra/web-demo/record-clip.mjs [dist] [/tmp/founderkit-clip]
 *   sh infra/web-demo/cut-clip.sh /tmp/founderkit-clip/session.webm docs/screenshots <start> <end>   (printed at the end)
 *
 * It serves the folder on 127.0.0.1 (not file://) and opens it in the installed Chrome (channel
 * "chrome", headless, throwaway profile) at 1280x720 with Playwright's recordVideo. Nothing on the
 * real screen is captured. The script: the runway view, the payroll cut from $118K to $82K a month
 * (runway, breakeven and the curve follow), then the cap table's exit waterfall at a $20M exit
 * (the investors' preferences take over the payouts). The sample company is fictional.
 * Writes <out>/session.webm and <out>/marks.json (seconds into the recording where the clip starts and ends).
 * playwright-core is not a dependency of this repo: it is loaded from node_modules or $PLAYWRIGHT_CORE.
 */
import { createReadStream, existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const DIR = path.resolve(process.argv[2] ?? path.join(here, 'dist'));
const OUT = path.resolve(process.argv[3] ?? '/tmp/founderkit-clip');
if (!existsSync(path.join(DIR, 'index.html'))) {
  console.error(`No web demo in ${DIR}. Run: npm run build && npm run demo:build`);
  process.exit(1);
}
mkdirSync(OUT, { recursive: true });

async function loadPlaywright() {
  try {
    return (await import('playwright-core')).default;
  } catch {
    const where = process.env.PLAYWRIGHT_CORE;
    if (!where) throw new Error('playwright-core not found: set PLAYWRIGHT_CORE to its folder');
    return createRequire(path.join(path.resolve(where), 'package.json'))(path.resolve(where));
  }
}
const TYPES = { '.svg': 'image/svg+xml', '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8' };
const server = createServer((req, res) => {
  const rel = decodeURIComponent(new URL(req.url ?? '/', 'http://x').pathname).replace(/^\/+/, '') || 'index.html';
  const file = path.join(DIR, rel);
  if (!file.startsWith(DIR) || !existsSync(file)) return res.writeHead(404).end('not found');
  res.writeHead(200, { 'content-type': TYPES[path.extname(file)] ?? 'application/octet-stream' });
  createReadStream(file).pipe(res);
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));

const { chromium } = await loadPlaywright();
const browser = await chromium.launch({ channel: 'chrome', headless: true });
const context = await browser.newContext({
  viewport: { width: 1280, height: 720 },
  recordVideo: { dir: OUT, size: { width: 1280, height: 720 } },
  colorScheme: 'light',
});
const page = await context.newPage();
page.setDefaultTimeout(30_000);
const t0 = Date.now();
const now = () => (Date.now() - t0) / 1000;
const view = page.frameLocator('#view');
const scrollTo = async (top) => {
  await page.evaluate((y) => window.scrollTo({ top: y, behavior: 'smooth' }), top);
  await page.waitForTimeout(800);
};
/** Types a new value into a number field and commits it (Enter fires `change`, as a person would). */
const enter = async (sel, value) => {
  const field = view.locator(sel);
  await field.click();
  await field.press('ControlOrMeta+a');
  await field.pressSequentially(value, { delay: 70 });
  await field.press('Enter');
};

await page.goto(`http://127.0.0.1:${server.address().port}/`);
await page.waitForSelector('body[data-ready="1"]', { timeout: 60_000 });
await view.locator('#app header h1').waitFor();
await page.waitForTimeout(500);
const viewTop = await page.evaluate(() => document.getElementById('view').getBoundingClientRect().top + window.scrollY);
const start = now();

// Runway: cut the payroll and watch runway, breakeven and the cash curve follow.
await page.waitForTimeout(700);
await view.locator("[data-nav] [data-view='runway']").click();
await page.waitForTimeout(900);
// The tiles stay in view while the payroll field is typed in (the sample banner above them goes on the first edit).
await scrollTo(viewTop + 60);
await enter("input[data-s='runway'][data-k='monthlyPayroll']", '82000');
await view.locator('[data-status]').filter({ hasText: /Saved/ }).waitFor();
await page.waitForTimeout(2200);

// Cap table: the exit waterfall, then a smaller exit where the preferences decide the payouts.
await scrollTo(0);
await view.locator("[data-nav] [data-view='captable']").click();
await page.waitForTimeout(1000);
const exitTop = await view.locator("input[data-s='exit'][data-k='value']").evaluate((e) => e.getBoundingClientRect().top);
await scrollTo(viewTop + exitTop - 70);
await page.waitForTimeout(500);
await enter("input[data-s='exit'][data-k='value']", '20000000');
await view.locator('table:has(caption:text("Exit payouts")) tr', { hasText: 'Lead investor' }).filter({ hasText: /\$6M/ }).waitFor();
await page.waitForTimeout(2400);
const end = now();

writeFileSync(path.join(OUT, 'marks.json'), JSON.stringify({ start: +start.toFixed(2), end: +end.toFixed(2) }) + '\n');
const video = page.video();
await page.close();
await video.saveAs(path.join(OUT, 'session.webm'));
await video.delete();
await Promise.race([context.close().then(() => browser.close()), new Promise((r) => setTimeout(r, 15_000))]);
server.close();
console.log(`saved ${path.join(OUT, 'session.webm')}; clip ${start.toFixed(1)} s to ${end.toFixed(1)} s`);
console.log(`next: sh infra/web-demo/cut-clip.sh ${path.join(OUT, 'session.webm')} docs/screenshots ${start.toFixed(2)} ${end.toFixed(2)}`);
process.exit(0);
