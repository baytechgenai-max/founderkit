#!/usr/bin/env node
/**
 * Re-shoots the README screenshots (docs/screenshots/*.png) from the built view, on the bundled
 * sample company, so they match the current build.
 *
 * Usage (build the view first: npm run build):
 *   PLAYWRIGHT_CORE=<path to a playwright-core folder> node frontend/scripts/readme-screenshots.mjs [--out dir]
 *
 * Uses the installed Google Chrome (channel 'chrome') in headless mode with a throwaway profile,
 * a 900 px wide window and a device scale factor of 1, full page (as tall as the view). Installs nothing.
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
} finally {
  await browser.close();
}
console.log(JSON.stringify({ written }, null, 1));
