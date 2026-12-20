#!/usr/bin/env node
/**
 * The README's first screenshot (docs/screenshots/investor-update.png): the built web demo after the
 * simulated assistant's investor update questions (it asks what became of last month's goals and ask, the founder
 * answers), the chat beside the view, as a visitor sees it.
 *
 * Usage (build first: npm run build && npm run demo:build):
 *   PLAYWRIGHT_CORE=<path to a playwright-core folder> node infra/web-demo/readme-shot.mjs [--out file]
 *
 * Serves infra/web-demo/dist on 127.0.0.1 (port 0), runs the installed Chrome headless with a throwaway
 * profile, a 1280 x 1500 window and a device scale factor of 1. Installs nothing.
 */
import { createReadStream, existsSync } from 'node:fs';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const i = args.indexOf('--out');
const OUT = path.resolve(i >= 0 ? args[i + 1] : path.join(here, '..', '..', 'docs', 'screenshots', 'investor-update.png'));
const DIR = path.join(here, 'dist');
if (!existsSync(path.join(DIR, 'index.html'))) throw new Error('infra/web-demo/dist is missing: run npm run build && npm run demo:build first');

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
const server = await new Promise((resolve) => {
  const s = createServer((req, res) => {
    const rel = decodeURIComponent(new URL(req.url ?? '/', 'http://x').pathname).replace(/^\/+/, '') || 'index.html';
    const file = path.join(DIR, rel);
    if (!file.startsWith(DIR) || !existsSync(file)) return res.writeHead(404).end('not found');
    res.writeHead(200, { 'content-type': TYPES[path.extname(file)] ?? 'application/octet-stream' });
    createReadStream(file).pipe(res);
  });
  s.listen(0, '127.0.0.1', () => resolve(s));
});
const { chromium } = await loadPlaywright();
const browser = await chromium.launch({ channel: 'chrome', headless: true });
try {
  const page = await (await browser.newContext({ viewport: { width: 1280, height: 1500 }, deviceScaleFactor: 1, colorScheme: 'light' })).newPage();
  await page.goto(`http://127.0.0.1:${server.address().port}/`);
  await page.waitForSelector('body[data-ready="1"]', { timeout: 60000 });
  // The assistant opens the draft and asks what became of November's goals and ask; the founder answers.
  await page.locator('#prompts button', { hasText: "Draft this month's investor update" }).click();
  await page.locator('#chat .msg.assistant').first().waitFor({ timeout: 30000 });
  await page.locator('#prompts button', { hasText: 'SSO shipped.' }).click();
  await page.locator('#chat .msg.assistant').nth(1).waitFor({ timeout: 30000 });
  await page.frameLocator('#view').locator('#upd-text', { hasText: /Goals from our / }).waitFor({ timeout: 30000 });
  // Both documents painted (the view is in its own frame).
  for (const f of [page.mainFrame(), page.frames().find((x) => x !== page.mainFrame())]) {
    await f?.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => r()))));
  }
  await page.evaluate(() => document.activeElement?.blur());
  await page.screenshot({ path: OUT });
  console.log(JSON.stringify({ written: path.relative(process.cwd(), OUT) }));
} finally {
  await browser.close();
  server.close();
}
