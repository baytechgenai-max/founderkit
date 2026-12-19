#!/usr/bin/env node
/**
 * Re-shoots the README screenshots (docs/screenshots/*.png) from the built view, on the bundled
 * sample company, so they match the current build.
 *
 * Usage (build the view first: npm run build):
 *   PLAYWRIGHT_CORE=<path to a playwright-core folder> node frontend/scripts/readme-screenshots.mjs [--out dir]
 *
 * Uses the installed Google Chrome (channel 'chrome') in headless mode with a throwaway profile,
 * a 900 px wide window and a device scale factor of 1, full page (as tall as the view); term-sheets.png is the
 * comparison section only, with two offers typed into the view. Installs nothing.
 */
import { existsSync, mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(here, '..', '..');
const args = process.argv.slice(2);
const flag = (name, fallback) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : fallback;
};
const OUT = path.resolve(flag('--out', path.join(repo, 'docs', 'screenshots')));
const APP = path.join(repo, 'frontend', 'dist', 'app.html');

/** [file name, URL hash (the tab), theme] */
const SHOTS = [
  ['overview', 'overview', 'light'],
  ['runway', 'runway', 'light'],
  ['runway-dark', 'runway', 'dark'],
  ['captable', 'captable', 'light'],
  ['captable-dark', 'captable', 'dark'],
  ['metrics', 'metrics', 'light'],
  ['pipeline', 'pipeline', 'light'],
];

async function loadPlaywright() {
  try {
    return (await import('playwright-core')).default;
  } catch {
    const where = process.env.PLAYWRIGHT_CORE;
    if (!where) throw new Error('playwright-core not found: set PLAYWRIGHT_CORE to its folder');
    return createRequire(path.join(path.resolve(where), 'package.json'))(path.resolve(where));
  }
}

if (!existsSync(APP)) throw new Error('frontend/dist/app.html is missing: run npm run build first');
mkdirSync(OUT, { recursive: true });
const { chromium } = await loadPlaywright();
const browser = await chromium.launch({ channel: 'chrome', headless: true });
const written = [];
try {
  for (const [name, view, theme] of SHOTS) {
    const context = await browser.newContext({ viewport: { width: 900, height: 200 }, deviceScaleFactor: 1, colorScheme: theme });
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(String(e)));
    const url = `${pathToFileURL(APP).href}?theme=${theme}#${view}`;
    await page.goto(url);
    await page.waitForSelector('#app header h1');
    await page.evaluate(() => document.fonts.ready);
    const file = path.join(OUT, `${name}.png`);
    await page.screenshot({ path: file, fullPage: true });
    if (errors.length) throw new Error(`${name}: page errors: ${errors.join('; ')}`);
    const height = await page.evaluate(() => document.documentElement.scrollHeight);
    written.push({ file: path.relative(repo, file), height });
    await context.close();
  }
  // The term sheet comparison (README "Compare term sheets"): two offers typed into the view's editor on the sample
  // company, the section clipped from its heading to the cost-of-each-term table.
  {
    const context = await browser.newContext({ viewport: { width: 900, height: 900 }, deviceScaleFactor: 1, colorScheme: 'light' });
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(String(e)));
    await page.goto(`${pathToFileURL(APP).href}?demo&theme=light#captable`);
    await page.waitForSelector('#app header h1');
    for (const n of [1, 2]) {
      await page.locator("[data-act='add-offer']").click();
      await page.locator('.offerrow').nth(n - 1).waitFor();
    }
    const set = async (i, k, v) => {
      const el = page.locator(`[data-s='offer'][data-i='${i}'][data-k='${k}']`);
      await el.fill(String(v));
      await el.press('Tab');
      await page.locator(`[data-s='offer'][data-i='${i}'][data-k='${k}']`).waitFor();
    };
    await set(0, 'name', 'Lead A');
    await set(0, 'preMoney', 30000000);
    await set(0, 'targetPoolPct', 15);
    await set(0, 'liquidation.multiple', 2);
    await page.locator("[data-s='offer'][data-i='0'][data-k='liquidation.participating']").selectOption('1');
    await page.locator("[data-s='offer'][data-i='0'][data-k='liquidation.participationCap']").waitFor();
    await set(1, 'name', 'Lead B');
    await page.locator("li:has-text('Lead A would need')").waitFor();
    await page.evaluate(() => document.fonts.ready);
    await page.evaluate(() => window.scrollTo(0, 0));
    const top = await page.locator('#compare-term-sheets').boundingBox();
    const end = await page.locator("h2:text-is('Term sheets')").boundingBox();
    const file = path.join(OUT, 'term-sheets.png');
    await page.screenshot({ path: file, fullPage: true, clip: { x: 0, y: top.y - 12, width: 900, height: end.y - top.y + 4 } });
    if (errors.length) throw new Error(`term-sheets: page errors: ${errors.join('; ')}`);
    written.push({ file: path.relative(repo, file), height: Math.round(end.y - top.y + 4) });
    await context.close();
  }
} finally {
  await browser.close();
}
console.log(JSON.stringify({ written }, null, 1));
