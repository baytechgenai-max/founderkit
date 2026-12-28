#!/usr/bin/env node
/**
 * Checks the built web demo in headless Chrome (playwright-core, channel 'chrome'):
 * it loads, the demo note is on screen, the real server answers inside the page, an edit
 * saves and survives a reload (localStorage), a canned question runs a what-if, the page
 * makes no request to another origin, and nothing throws. "Use my own company" starts blank, takes typed
 * numbers and a hand-written update, keeps them across a reload, exports and imports the workspace file, and
 * fits 390 and 1280 px in light and dark. Screenshots go to --shots.
 *
 * Usage:
 *   node infra/web-demo/check.mjs [--url https://...] [--dir infra/web-demo/dist] [--shots dir]
 * Without --url it serves --dir on 127.0.0.1 itself. playwright-core is not a dependency of
 * this repo: it is loaded from node_modules or from $PLAYWRIGHT_CORE (a path to the package).
 */
import { createReadStream, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { inflateRawSync } from 'node:zlib';

const here = path.dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const flag = (name, fallback) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : fallback;
};
const DIR = path.resolve(flag('--dir', path.join(here, 'dist')));
const SHOTS = path.resolve(flag('--shots', path.join(os.tmpdir(), 'fk-web-demo-shots')));

async function loadPlaywright() {
  try {
    return (await import('playwright-core')).default;
  } catch {
    const where = process.env.PLAYWRIGHT_CORE;
    if (!where) throw new Error('playwright-core not found: npm i -D playwright-core, or set PLAYWRIGHT_CORE to its folder');
    return createRequire(path.join(path.resolve(where), 'package.json'))(path.resolve(where));
  }
}

const TYPES = { '.svg': 'image/svg+xml', '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8' };
function serve(dir) {
  return new Promise((resolve) => {
    const server = createServer((req, res) => {
      const rel = decodeURIComponent(new URL(req.url ?? '/', 'http://x').pathname).replace(/^\/+/, '') || 'index.html';
      const file = path.join(dir, rel);
      if (!file.startsWith(dir) || !existsSync(file)) return res.writeHead(404).end('not found');
      res.writeHead(200, { 'content-type': TYPES[path.extname(file)] ?? 'application/octet-stream' });
      createReadStream(file).pipe(res);
    });
    server.listen(0, '127.0.0.1', () => resolve(server));
  });
}

/** The files of a zip (stored or deflated), as text by name: enough to read an .ocf.zip the demo saved. */
function readZip(buf) {
  const u16 = (o) => buf.readUInt16LE(o);
  const u32 = (o) => buf.readUInt32LE(o);
  let eocd = buf.length - 22;
  while (eocd >= 0 && u32(eocd) !== 0x06054b50) eocd -= 1;
  if (eocd < 0) throw new Error('not a zip');
  const out = {};
  let p = u32(eocd + 16);
  for (let n = 0; n < u16(eocd + 10); n += 1) {
    const method = u16(p + 10);
    const size = u32(p + 20);
    const nameLen = u16(p + 28);
    const local = u32(p + 42);
    const name = buf.subarray(p + 46, p + 46 + nameLen).toString('utf8');
    p += 46 + nameLen + u16(p + 30) + u16(p + 32);
    const start = local + 30 + u16(local + 26) + u16(local + 28);
    const data = buf.subarray(start, start + size);
    out[name] = (method === 8 ? inflateRawSync(data) : data).toString('utf8');
  }
  return out;
}

const results = [];
const check = (name, pass, detail) => results.push({ name, pass: !!pass, ...(pass ? {} : { detail }) });

// --- Waiting on events, not on the clock -------------------------------------------------
// No fixed sleeps here: each step waits for the event it depends on (a status line, a stored value,
// a frame painted). The timeouts below are ceilings for those events on a loaded machine, not
// performance budgets. A wait that does not end with its event is reported in the check's detail
// (`soft`), so a failure names the step that stalled instead of a later, unrelated symptom.

/** Resolves after `frame` has run two animation frames: the layout and paint it had queued are done. Gives up after 4 s: headless Chrome sometimes stops running animation frames in the view's iframe (its own process), seen 2026-12-22 at 1280 px. */
const afterPaint = (frame) =>
  Promise.race([
    frame.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())))),
    new Promise((resolve) => setTimeout(resolve, 4000)),
  ]);
/** The view's frame in a host page (the web demo puts the built app.html in an iframe). */
// (Cloudflare Pages serves it as /app, without .html, so --url runs match both.)
const viewFrame = (p) => p.frames().find((f) => f !== p.mainFrame() && /\/app(\.html)?([?#]|$)/.test(f.url()));

/**
 * Settles the view's size before a click into it. The view runs in a sandboxed iframe, which Chrome puts
 * in its own process; the browser routes a click into that process by the compositor's hit-test data,
 * which is only updated with the next painted frame. After each render that changes its height the view
 * tells the host (ui/notifications/size-changed, measured on the next animation frame) and the host resizes
 * the iframe. A click sent in the frame after that resize (and the scroll that brings the target into view)
 * landed on the <iframe> element in the host page, never reached the view, and Playwright still reported
 * the click as done: it checks the hit target only inside the target's own frame. That made the
 * read-only-link check flaky under load (2026-12-19, logs/2026-12-19-r4-flaky.md). So: wait until the host
 * shows the height the view measures now, scroll the target into view, and let both documents paint.
 */
async function settle(p, target) {
  const frame = viewFrame(p);
  if (frame) {
    // The same measure as the MCP Apps App's size-changed notification, after it has had its frame to send.
    const measure = () =>
      frame.evaluate(
        () =>
          new Promise((resolve) =>
            requestAnimationFrame(() =>
              requestAnimationFrame(() => {
                const el = document.documentElement;
                const was = el.style.height;
                el.style.height = 'max-content';
                const h = Math.ceil(el.getBoundingClientRect().height);
                el.style.height = was;
                resolve(h);
              }),
            ),
          ),
      );
    // Animation frames in the view's iframe can stop coming for a while (headless Chrome, 2026-12-22, 1280 px):
    // its script still answers and its layout is done, so measure directly after a few seconds. The view's own
    // size-changed message is sent on an animation frame too, so while frames are stalled the host keeps the old
    // height: don't wait for it to match then.
    const measured = await Promise.race([
      measure().then((h) => ({ h, stalled: false }), () => ({ h: 0, stalled: true })),
      new Promise((resolve) =>
        setTimeout(
          () =>
            frame
              .evaluate(() => Math.ceil(document.documentElement.getBoundingClientRect().height))
              .then((h) => resolve({ h, stalled: true }), () => resolve({ h: 0, stalled: true })),
          4000,
        ),
      ),
    ]);
    // host.js: iframe height = max(420, the reported height).
    if (!measured.stalled && measured.h > 0) {
      await p.waitForFunction((h) => document.getElementById('view')?.style.height === `${Math.max(420, h)}px`, measured.h, { timeout: 30000 });
    }
  }
  if (target) {
    await target.scrollIntoViewIfNeeded({ timeout: 30000 });
    // Away from the window's edges: on 2026-12-20 headless Chrome lost every click on a target in the bottom
    // ~70 px of the 900 px window (in the view's iframe, which the host page hit-tests as itself), on this branch
    // and on a1fd73d alike; centred, the same click arrives. logs/2026-12-20-term-sheets.md.
    const box = await target.boundingBox();
    const vh = p.viewportSize()?.height ?? 900;
    if (box && (box.y < 100 || box.y + box.height > vh - 100)) await p.evaluate((dy) => window.scrollBy(0, dy), Math.round(box.y + box.height / 2 - vh / 2));
  }
  await afterPaint(p.mainFrame());
  if (frame) await afterPaint(frame);
}
/** A click on an element inside the view, once the host page has settled around it (see settle). */
async function tap(p, target, options) {
  await target.waitFor({ timeout: 30000 });
  for (let attempt = 1; ; attempt++) {
    await settle(p, target);
    // Listen inside the view for the click itself: Playwright reports a click done even when Chrome routed it
    // to the <iframe> in the host page (stale hit-test data, see settle). On 2026-12-20, at load ~100, that
    // still happened after settle for clicks near the bottom of the window, on this branch and on a1fd73d
    // alike. A click that did not arrive is sent again (at most 3 times); one that arrived is never repeated.
    const arrived = target.evaluate(
      (el) => new Promise((resolve) => {
        const t = setTimeout(() => resolve(false), 3000);
        el.addEventListener('click', () => { clearTimeout(t); resolve(true); }, { once: true, capture: true });
      }),
    );
    await target.click(options);
    if ((await arrived) || attempt >= 3) return;
  }
}
/** Waits for an event; returns null, or a line saying which wait ran out (for a check's detail). */
const soft = (label, promise) => promise.then(() => null, (err) => `${label}: ${String(err?.message ?? err).split('\n')[0]}`);

const { chromium } = await loadPlaywright();
let server = null;
let url = flag('--url');
if (!url) {
  server = await serve(DIR);
  url = `http://127.0.0.1:${server.address().port}/`;
}
const origin = new URL(url).origin;
const browser = await chromium.launch({ channel: 'chrome', headless: true });
try {
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, permissions: ['clipboard-read', 'clipboard-write'] });
  const page = await context.newPage();
  const errors = [];
  const foreign = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => m.type() === 'error' && errors.push(`console: ${m.text()}`));
  page.on('request', (r) => {
    const u = r.url();
    if (!u.startsWith(origin) && !u.startsWith('data:') && !u.startsWith('about:')) foreign.push(u);
  });
  const view = () => page.frameLocator('#view');
  const ready = async () => {
    await page.waitForSelector('body[data-ready="1"]', { timeout: 60000 });
    await view().locator('#app header h1').waitFor({ timeout: 30000 });
  };

  const res = await page.goto(url);
  check('the page loads (200)', res && res.status() === 200, res?.status());
  await ready();
  check('the title names FounderKit', /FounderKit/.test(await page.title()), await page.title());
  const note = await page.locator('.notice').innerText();
  check('the demo note is on screen', /This is a demo; real use runs locally in your AI chat/.test(note) && /fictional/.test(note) && /only in this browser/.test(note) && /a robot has run it in two open-source MCP Apps hosts \(MCP Inspector and Open WebUI\); it has not yet run inside Claude, ChatGPT or VS Code themselves/.test(note), note);
  const h1 = await view().locator('#app header h1').innerText();
  check('the view shows the fictional sample company', /Lumen Labs/.test(h1), h1);
  mkdirSync(SHOTS, { recursive: true });
  await page.screenshot({ path: path.join(SHOTS, 'overview-1280.png'), fullPage: true });

  // An edit goes through the real server and store, into localStorage.
  await tap(page, view().locator("[data-nav] [data-view='runway']"));
  const cash = view().locator("input[data-s='runway'][data-k='cash']");
  await cash.fill('2500000');
  await cash.press('Tab');
  await view().locator('[data-status]').filter({ hasText: /Saved/ }).waitFor({ timeout: 20000 });
  const stored = await page.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith('founderkit-demo:')));
  check('an edit is saved into this browser only (localStorage)', stored.length === 1, stored);
  // The view sends its note to the model 800 ms after the last change (main.ts).
  const ctxWait = await soft('waiting for the model context', page.waitForFunction(() => !/Nothing yet/.test(document.getElementById('model-context').textContent), null, { timeout: 20000 }));
  const ctx = await page.locator('#model-context').innerText();
  check('the assistant panel shows what the view told the model', /runway/i.test(ctx) && !/Nothing yet/.test(ctx), { ctx, ctxWait });

  await page.reload();
  await ready();
  await tap(page, view().locator("[data-nav] [data-view='runway']"));
  const after = await view().locator("input[data-s='runway'][data-k='cash']").inputValue();
  check('the edit survives a reload', after === '2500000', after);

  // "Try asking": the host adds the assistant's bubble once the tool result has been handed to the view.
  const ask = async (p, label) => {
    const replies = p.locator('#chat .msg.assistant');
    const before = await replies.count();
    await p.locator('#prompts button', { hasText: label }).click();
    await replies.nth(before).waitFor({ timeout: 30000 });
    return replies.nth(before).innerText();
  };

  // A canned question runs a what-if through a model tool.
  const reply = await ask(page, 'hire two engineers');
  await view().locator('.banner', { hasText: /What-if/ }).waitFor({ timeout: 20000 });
  check('a canned question runs the tool and shows the what-if', /runway_simulator/.test(reply), reply);
  await page.screenshot({ path: path.join(SHOTS, 'whatif-1280.png'), fullPage: true });

  await ask(page, 'Model a $6M Series A');
  const capH = await view().locator('h2', { hasText: /Ownership/ }).first().innerText();
  check('the cap table what-if shows the Series A', /Series A/i.test(capH), capH);

  // Later rounds: a Series B what-if shows the dilution path and splits the sale after the B.
  await ask(page, 'Series B');
  const pathHead = view().locator('table:has(caption:text("Fully diluted ownership after each round")) tr').first();
  const pathWait = await soft('waiting for the Series B column', pathHead.filter({ hasText: /After Series B/ }).waitFor({ timeout: 20000 }));
  const pathText = await pathHead.innerText().catch(() => '');
  const exitH = await view().locator('h2', { hasText: /Exit waterfall/ }).first().innerText().catch(() => '');
  check('a later-round what-if shows the dilution path and the exit after it', /Today/.test(pathText) && /After Series A/.test(pathText) && /After Series B/.test(pathText) && /after Series B/i.test(exitH), { pathText, exitH, pathWait });
  await page.screenshot({ path: path.join(SHOTS, 'later-rounds-1280.png'), fullPage: true });

  // Term sheets: the higher headline valuation (2x participating) against a clean lower one, side by side.
  const sheetsReply = await ask(page, 'two term sheets');
  const side = view().locator('table:has(caption:text("Term sheets side by side"))');
  const sideWait = await soft('waiting for the side-by-side table', side.waitFor({ timeout: 20000 }));
  const sideText = await side.innerText().catch(() => '');
  const compareText = await view().locator('#compare-term-sheets + p + .fields + ul.insights').innerText().catch(() => '');
  const chartLabel = await view().locator('svg.offers-chart').getAttribute('aria-label').catch(() => '');
  check(
    'a term sheet what-if compares the offers: effective pre-money, the crossover, the counter-offer and the chart',
    /compare_term_sheets/.test(sheetsReply) && /Lead A\s+Lead B/.test(sideText) && /\$25\.6M\s+\$21\.8M/.test(sideText) && /Lead B pays the founders the most/.test(compareText) && /Lead A would need a \$396M pre-money \(now \$30M\)/.test(compareText) && /at most 0\.31x \(now 2x\)/.test(compareText) && /crossovers at \$461M/.test(chartLabel ?? ''),
    { sideText: sideText.slice(0, 300), compareText: compareText.slice(0, 400), chartLabel, sideWait },
  );
  await view().locator('#compare-term-sheets').scrollIntoViewIfNeeded().catch(() => undefined);
  await page.screenshot({ path: path.join(SHOTS, 'term-sheets-1280.png'), fullPage: true });

  // Draft term sheet (round 37): the cap table view shows the draft panel — round numbers, ownership before and
  // after, key terms with their plain-English notes, warnings, and the Markdown in a copyable block whose
  // Copy Markdown button copies the exact Markdown the tool returned.
  const draftReply = await ask(page, 'Draft a term sheet');
  const tsPanel = view().locator('#term-sheet-draft');
  const tsWait = await soft('waiting for the draft term sheet panel', tsPanel.waitFor({ timeout: 20000 }));
  const tsText = await tsPanel.innerText().catch(() => '');
  const tsMd = await view().locator('#ts-markdown').inputValue().catch(() => '');
  await tap(page, view().locator('#ts-copy'));
  const tsCopyWait = await soft('waiting for the copy status', view().locator('[data-status]').filter({ hasText: /Copied the term sheet Markdown/ }).waitFor({ timeout: 10000 }));
  const tsStatus = await view().locator('[data-status]').innerText().catch(() => '');
  const tsClip = await page.evaluate(() => navigator.clipboard.readText()).catch((e) => `unreadable: ${e?.message ?? e}`);
  check(
    'a term sheet draft shows in the cap table view: round numbers, ownership, key terms, warnings, and Copy Markdown copies the exact Markdown',
    /term_sheet_draft/.test(draftReply) &&
      /Draft term sheet: Lumen Labs \(sample\)/i.test(tsText) &&
      /\$6M/.test(tsText) && /\$24M/.test(tsText) && /USD 2\.0480/.test(tsText) && /\$30M/.test(tsText) &&
      /Maya \(CEO\)/.test(tsText) && /30\.7%/.test(tsText) && /Lead investor \(Series A\)/.test(tsText) &&
      /Liquidation preference — 1x non-participating/.test(tsText) && /takes the greater of 1x its money back/.test(tsText) &&
      /Anti-dilution — Broad-based weighted average/.test(tsText) && /None from the cap table model/.test(tsText) &&
      /# Term Sheet — Lumen Labs \(sample\)/.test(tsMd) && /## Key terms/.test(tsMd) && /It is not legal advice/.test(tsMd) &&
      /Copied the term sheet Markdown/.test(tsStatus) && tsClip === tsMd,
    { tsWait, tsCopyWait, tsText: tsText.slice(0, 500), tsStatus, mdLen: tsMd.length, clipLen: typeof tsClip === 'string' ? tsClip.length : -1, clipMatch: tsClip === tsMd },
  );
  await page.screenshot({ path: path.join(SHOTS, 'term-sheet-draft-1280.png'), fullPage: true });

  // Cap table audit (round 38): the audit panel at the top of the cap table view replaces the draft panel, shows
  // the counts and the findings grouped by severity with their holder/field, and Close dismisses it.
  const auditReply = await ask(page, 'Audit my cap table');
  const auditPanel = view().locator('#cap-table-audit');
  const auditWait = await soft('waiting for the cap table audit panel', auditPanel.waitFor({ timeout: 20000 }));
  const auditText = await auditPanel.innerText().catch(() => '');
  const auditCounts = await view().locator('#cap-table-audit .audit-counts').innerText().catch(() => '');
  const draftCleared = (await view().locator('#term-sheet-draft').count()) === 0;
  await tap(page, view().locator('#audit-dismiss'));
  const auditClosed = await view().locator('#cap-table-audit').waitFor({ state: 'detached', timeout: 10000 }).then(() => true, () => false);
  check(
    'a cap table audit shows in the cap table view: counts, findings by severity with holder and field, and Close dismisses it',
    /cap_table_audit/.test(auditReply) &&
      /cap table audit/i.test(auditText) &&
      /Errors\s+0\s+none/.test(auditCounts) && /Warnings\s+0\s+none/.test(auditCounts) && /Info\s+3\s+worth a look/.test(auditCounts) &&
      /INFO \(3\)/i.test(auditText) && /Cedar Angels: the post-money SAFE cap/.test(auditText) && /Holder: Cedar Angels/.test(auditText) && /Field: cap/.test(auditText) &&
      /cap_below_premoney/.test(auditText) && /cap_and_discount_both_set/.test(auditText) && /Harbor Capital/.test(auditText) &&
      draftCleared && auditClosed,
    { auditReply: auditReply.slice(0, 200), auditWait, auditText: auditText.slice(0, 500), auditCounts, draftCleared, auditClosed },
  );
  await page.screenshot({ path: path.join(SHOTS, 'cap-table-audit-1280.png'), fullPage: true });
  // Investor returns (round 38): the cap table view shows what each investor makes at three exit prices — money
  // in, proceeds and multiple at each price, the best and worst exit and the totals — and a new result replaces
  // the draft term sheet panel above it.
  const irReply = await ask(page, 'If we sell for $5M');
  const irPanel = view().locator('#investor-returns');
  const irWait = await soft('waiting for the investor returns panel', irPanel.waitFor({ timeout: 20000 }));
  const irText = (await irPanel.innerText().catch(() => '')).replace(/\s+/g, ' ');
  const tsCleared = (await view().locator('#term-sheet-draft').count()) === 0;
  check(
    'investor_returns shows a proceeds-by-investor panel in the cap table view: invested, proceeds and multiple at each exit, best and worst exit, totals',
    /investor_returns/.test(irReply) &&
      /Investor returns at exit/i.test(irText) &&
      /Exit \$5M/.test(irText) && /Exit \$10M/.test(irText) && /Exit \$25M/.test(irText) &&
      /Cedar Angels SAFE \$500K \$333K 0\.67x \$500K 1x \$1\.23M 2\.47x 2\.47x at \$25M 0\.67x at \$5M/.test(irText) &&
      /Harbor Capital SAFE \$1M \$667K 0\.67x \$1M 1x \$1\.65M 1\.65x 1\.65x at \$25M 0\.67x at \$5M/.test(irText) &&
      /Lead investor \(Series A\) new investor \$6M \$4M 0\.67x \$6M 1x \$6M 1x 1x at \$10M 0\.67x at \$5M/.test(irText) &&
      /Investors total \$7\.5M \$5M 0\.67x \$7\.5M 1x \$8\.88M 1\.18x/.test(irText) &&
      /Founders and common – \$0 \$2\.5M \$16\.1M/.test(irText) &&
      /All holders \$7\.5M \$5M \$10M \$25M/.test(irText) &&
      /Best exit 2\.47x \(Cedar Angels at \$25M\)/.test(irText) && /Worst exit 0\.67x \(3 investors at \$5M\)/.test(irText) &&
      tsCleared,
    { irWait, tsCleared, irText: irText.slice(0, 500) },
  );
  await page.screenshot({ path: path.join(SHOTS, 'investor-returns-1280.png'), fullPage: true });

  // Founder split (round 40): cofounder_split shows a Founder split panel at the top of the cap table view — each
  // cofounder's share with two decimals, the factor weights, the vesting terms and the monthly schedule — and Copy
  // Markdown copies the exact Markdown the tool returned; the investor returns panel above it is cleared.
  const fsReply = await ask(page, 'Split founder equity');
  const fsPanel = view().locator('#founder-split');
  const fsWait = await soft('waiting for the founder split panel', fsPanel.waitFor({ timeout: 20000 }));
  const fsText = (await fsPanel.innerText().catch(() => '')).replace(/\s+/g, ' ');
  const fsMd = await view().locator('#fs-markdown').inputValue().catch(() => '');
  const irCleared = (await view().locator('#investor-returns').count()) === 0;
  await tap(page, view().locator('#fs-copy'));
  const fsCopyWait = await soft('waiting for the copy status', view().locator('[data-status]').filter({ hasText: /Copied the founder split Markdown/ }).waitFor({ timeout: 10000 }));
  const fsStatus = await view().locator('[data-status]').innerText().catch(() => '');
  const fsClip = await page.evaluate(() => navigator.clipboard.readText()).catch((e) => `unreadable: ${e?.message ?? e}`);
  check(
    'cofounder_split shows a founder split panel in the cap table view: each share with two decimals, factor weights, vesting terms and schedule, and Copy Markdown copies the exact Markdown',
    /cofounder_split/.test(fsReply) &&
      /Founder split/i.test(fsText) &&
      /Ana CEO 9 10 8 910 42\.72%/.test(fsText) &&
      /Ben CTO 7 8 6 710 33\.33%/.test(fsText) &&
      /Cy Design 5 6 4 510 23\.95%/.test(fsText) &&
      /Total 2,130 100\.00%/.test(fsText) &&
      /Role weight 40 · 40% of the total weight/.test(fsText) &&
      /Commitment weight 35 · 35% of the total weight/.test(fsText) &&
      /Idea weight 25 · 25% of the total weight/.test(fsText) &&
      /48 months in total with a 12-month cliff, starting 2026-01-01; cliff date 2027-01-01; fully vested 2030-01-01/.test(fsText) &&
      /12 2027-01-01 10\.68% 8\.3325% 5\.9875% 25%/.test(fsText) &&
      /48 2030-01-01 42\.72% 33\.33% 23\.95% 100%/.test(fsText) &&
      /# Cofounder equity split/.test(fsMd) && /\| Ana \| CEO \| 9 \| 10 \| 8 \| 910 \| 42\.72% \|/.test(fsMd) &&
      /Copied the founder split Markdown/.test(fsStatus) && fsClip === fsMd && irCleared,
    { fsWait, fsCopyWait, irCleared, fsText: fsText.slice(0, 500), fsStatus, mdLen: fsMd.length, clipLen: typeof fsClip === 'string' ? fsClip.length : -1, clipMatch: fsClip === fsMd },
  );
  await page.screenshot({ path: path.join(SHOTS, 'founder-split-1280.png'), fullPage: true });

  // Reset clears the visitor's copy and brings the sample back. Reset reloads the page; until the new
  // document has loaded, the old one still says data-ready="1", so mark the old one first.
  await page.evaluate(() => {
    window.fkCheckOldDocument = true;
  });
  await page.locator('#reset').click();
  await page.waitForFunction(() => !window.fkCheckOldDocument && document.body?.dataset.ready === '1', null, { timeout: 60000 });
  await ready();
  const afterReset = await page.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith('founderkit-demo:')).length);
  await tap(page, view().locator("[data-nav] [data-view='runway']"));
  const cashReset = await view().locator("input[data-s='runway'][data-k='cash']").inputValue();
  check('Reset brings back the sample numbers', cashReset === '1450000', { cashReset, afterReset });

  // The investor update (round 6): the assistant opens the draft and asks what became of the goals and the ask
  // in the sample's November update (round 6b), quoting them; the founder answers, and the answers, the month's
  // words and next month's goals go into the update. Every number comes from the workspace, compared with the
  // sample's update of last month (default alive then, a cash-out in month 14 now).
  const storedUpdates = () => page.evaluate(() => Object.values(localStorage).map((v) => (v.match(/"text":\s*"Subject:/g) || []).length).reduce((a, b) => a + b, 0));
  // The out-of-order trap (stranger QA, round 6e): "Record it" tapped before the founder's answer once stored an
  // empty December update, and every later draft compared December with itself and lost November's goals.
  // Now the assistant says nothing is written yet, the view's own button refuses with what to fill in, and
  // nothing is stored; the next draft still asks about last month.
  await ask(page, "Draft this month's investor update");
  const trapReply = await ask(page, 'I sent the update. Record it.');
  await tap(page, view().locator("[data-act='upd:record']"));
  const trapStatus = await view()
    .locator('[data-status]')
    .filter({ hasText: /Nothing to record yet/ })
    .innerText({ timeout: 20000 })
    .catch(() => '');
  const trapArmed = await view().locator("[data-act='upd:record']", { hasText: /Click again/ }).count();
  const trapStored = await storedUpdates();
  check(
    '"Record it" before the founder\'s answer records nothing: the assistant says nothing is written yet, the view names what to fill in',
    /nothing written yet/.test(trapReply) && !/Called investor_update/.test(trapReply) && /highlights, lowlights, goals for next month or asks/.test(trapStatus) && trapArmed === 0 && trapStored === 1,
    { trapReply: trapReply.slice(0, 300), trapStatus, trapArmed, trapStored },
  );
  const openReply = await ask(page, "Draft this month's investor update");
  const followWait = await soft('waiting for the follow-up table', view().locator('h2', { hasText: /^Since your .* update$/ }).waitFor({ timeout: 20000 }));
  const followIntro = await view().locator('h2', { hasText: /^Since your / }).locator('xpath=following-sibling::p[1]').innerText().catch(() => '');
  check(
    'the assistant opens the update by asking what became of last month\'s goals and ask, quoting them',
    /Last month you said: hire our first account executive by January; ship SSO\. Did they happen\? You asked for intros to heads of finance at mid-market logistics companies: did any come in\?/.test(openReply) &&
      /Still open: 3\./.test(followIntro),
    { openReply: openReply.slice(0, 400), followIntro, followWait },
  );
  // With the simulated assistant the update keeps its "Ask the assistant" button (hidden in own-company mode).
  const sampleAskButtons = await view().locator("[data-act='upd:ask']").count();
  check('the sample (simulated assistant) keeps "Ask the assistant to write the words"', sampleAskButtons === 1, sampleAskButtons);
  const updReply = await ask(page, 'SSO shipped.');
  // The founder's long answer reads from its start: the chat box shows the question at its top, not its tail.
  const chatTop = await page.evaluate(() => {
    const box = document.getElementById('chat');
    const q = [...box.querySelectorAll('.msg.user')].pop();
    return Math.round(q.getBoundingClientRect().top - box.getBoundingClientRect().top);
  });
  check('a long question and its reply read from their start in the chat box', chatTop >= 0 && chatTop <= 12, chatTop);
  const updText = view().locator('#upd-text');
  const updWait = await soft('waiting for the follow-ups in the text', view().locator('#upd-text', { hasText: /Goals from our / }).waitFor({ timeout: 20000 }));
  const draftText = await updText.inputValue().catch(() => '');
  const flagText = await view().locator('ul.upd-flags').innerText().catch(() => '');
  const words = await view().locator('#upd-highlights').inputValue().catch(() => '');
  const goal1 = await view().locator('#upd-fu-goal-1-status').inputValue().catch(() => '');
  check(
    'the founder\'s answers fill the follow-ups, the words and next month\'s goals; every number comes from the workspace; the reply says what investors will notice',
    /investor_update/.test(updReply) && /Since last month: hire our first account executive by January: not done \(The offer goes out in January\); ship SSO: done; intros to heads of finance at mid-market logistics companies: answered \(Two intros came in, thank you\)\./.test(updReply) &&
      /Before you send it: Your .* update showed no cash-out on the plan; now cash runs out in/.test(updReply) &&
      /^Subject: Lumen Labs \(sample\) investor update, /.test(draftText) && /Key numbers \(change since our .* update\):/.test(draftText) &&
      /- Cash in bank: \$1\.45M \(-\$130K, -8\.2%\)/.test(draftText) && /- Runway: 13\.3 months, cash out in /.test(draftText) &&
      /- MRR: \$42K \(\+\$4,400, \+11\.7%\)/.test(draftText) &&
      /Goals from our .* update:\n- Hire our first account executive by January: not done\. The offer goes out in January\n- Ship SSO: done\n\nAsks from our .* update:\n- Intros to heads of finance at mid-market logistics companies: answered\. Two intros came in, thank you\n\nHighlights:\n- Signed Northwind Freight, our biggest customer yet/.test(draftText) &&
      /Goals for next month:\n- Hire our first account executive\n- Roll out Northwind Freight/.test(draftText) &&
      /\nMaya$/.test(draftText) && /showed no cash-out on the plan/.test(flagText) && !/no status yet/.test(flagText) && words === 'Signed Northwind Freight, our biggest customer yet' && goal1 === 'not-done',
    { updReply: updReply.slice(0, 500), draftText: draftText.slice(0, 900), flagText, words, goal1, updWait },
  );
  await view().locator('#upd-text').scrollIntoViewIfNeeded().catch(() => undefined);
  await page.screenshot({ path: path.join(SHOTS, 'investor-update-1280.png'), fullPage: true });
  // The founder corrects a follow-up in the view: the AE offer was accepted after all. The note is kept, the
  // text changes at once, and the draft is saved through the server (the bridge), not just on screen.
  await view().locator('#upd-fu-goal-1-status').selectOption('done');
  const fixWait = await soft('waiting for the corrected follow-up', view().locator('#upd-text', { hasText: /by January: done\. The offer goes out in January/ }).waitFor({ timeout: 20000 }));
  const fixSaved = await page
    .waitForFunction(() => Object.values(localStorage).some((v) => /"kind":\s*"goal",\s*"number":\s*1,\s*"status":\s*"done",\s*"note":\s*"The offer goes out in January"/.test(v)), null, { timeout: 20000 })
    .then(() => true, () => false);
  check('a follow-up changed in the view updates the text and is saved with its note', fixSaved && !fixWait, { fixSaved, fixWait });
  const memory = await ask(page, 'What did we tell investors last month');
  check('the assistant answers what was told to investors last month from the recorded update', /From your last recorded update, \d{4}-\d{2}-\d{2} \(.*\): cash \$1\.58M, MRR \$37\.6K, runway default alive/.test(memory) && /Today: runway 13\.3 months/.test(memory), memory.slice(0, 300));
  // Record as sent from the view (confirm twice): the next comparison is against it, and it is listed.
  await tap(page, view().locator("[data-act='upd:record']"));
  await view().locator("[data-act='upd:record']", { hasText: /Click again/ }).waitFor({ timeout: 20000 });
  await tap(page, view().locator("[data-act='upd:record']"));
  const recWait = await soft('waiting for "Recorded as sent"', view().locator('[data-status]').filter({ hasText: /Recorded as sent/ }).waitFor({ timeout: 20000 }));
  const sentRows = await view().locator("table:has(caption:text('Updates recorded as sent')) tr").count().catch(() => 0);
  const runwayNow = await view().locator('table.upd-table tr', { hasText: 'Runway' }).innerText().catch(() => '');
  const storedSent = await storedUpdates();
  const replaceNote = await view().locator('#app').innerText().then((t) => /already recorded \(\d{4}-\d{2}-\d{2}\); recording this one replaces it/.test(t)).catch(() => false);
  // December is never compared with itself: the draft after recording December is still compared with November.
  check(
    'Record as sent stores the update here; a new draft for the same month is compared with the month before, not with itself',
    sentRows === 3 && /no cash-out in the last update/.test(runwayNow) && !/same cash-out month/.test(runwayNow) && storedSent === 2 && replaceNote,
    { sentRows, runwayNow, storedSent, replaceNote, recWait },
  );
  // Drafting again after December is recorded starts from December's words: nothing already answered is asked again.
  const againReply = await ask(page, "Draft this month's investor update");
  const againWords = await view().locator('#upd-highlights').inputValue().catch(() => '');
  const againGoal1 = await view().locator('#upd-fu-goal-1-status').inputValue().catch(() => '');
  check(
    'drafting again after this month is recorded starts from the recorded words and statuses; the assistant does not ask last month\'s questions again',
    /is already recorded \(\d{4}-\d{2}-\d{2}\), so I opened the draft from it/.test(againReply) && !/Last month you said|Did they happen|did any come in/.test(againReply) &&
      againWords === 'Signed Northwind Freight, our biggest customer yet' && againGoal1 === 'done',
    { againReply: againReply.slice(0, 400), againWords, againGoal1 },
  );
  // Recording December again (the founder's words given once more) replaces the first one, and says so.
  await ask(page, 'SSO shipped.');
  await soft('waiting for the words again', view().locator('#upd-highlights', { hasText: /Northwind/ }).waitFor({ timeout: 20000 }));
  const again = await ask(page, 'I sent the update. Record it.');
  await soft('waiting for the replaced update', view().locator('[data-status]').filter({ hasText: /replacing|Recorded/ }).waitFor({ timeout: 20000 }));
  const sentRowsAgain = await view().locator("table:has(caption:text('Updates recorded as sent')) tr").count().catch(() => 0);
  const storedAgain = await storedUpdates();
  check(
    'a second update recorded for the same month replaces the first and says so',
    /Recorded the .* update as sent on \d{4}-\d{2}-\d{2}, replacing the .* update recorded on \d{4}-\d{2}-\d{2}\./.test(again) && sentRowsAgain === 3 && storedAgain === 2,
    { again: again.slice(0, 300), sentRowsAgain, storedAgain },
  );

  // The exit waterfall: at a $20M sale the Series A keeps its 1x preference; switching the round to
  // participating saves and shows it taking its preference plus a share.
  await tap(page, view().locator("[data-nav] [data-view='captable']"));
  const exitField = view().locator("input[data-s='exit'][data-k='value']");
  await exitField.fill('20000000');
  await exitField.press('Tab');
  const leadRow = view().locator('table:has(caption:text("Exit payouts")) tr', { hasText: 'Lead investor' });
  // Wait for the re-render after the edit; under load the old $100M row is still shown for a moment.
  const leadWait = await soft('waiting for the $20M exit', leadRow.filter({ hasText: /\$6M/ }).waitFor({ timeout: 20000 }));
  const leadBefore = await leadRow.innerText();
  check('the exit waterfall shows the Series A taking its preference in a small exit', /Preference\s+\$6M/.test(leadBefore), { leadBefore, leadWait });
  await view().locator("select[data-s='round'][data-k='liquidation.participating']").selectOption('1');
  // The status said "Saved" before (the reload), so wait for this save's own reply: not busy, and saved in this browser.
  await view().locator('[data-status]:not([data-tone="busy"])').filter({ hasText: /Saved/ }).waitFor({ timeout: 20000 });
  const partWait = await soft('waiting for the participating save', page.waitForFunction(() => Object.values(localStorage).some((v) => /"participating":\s*true/.test(v)), null, { timeout: 20000 }));
  const leadAfter = await leadRow.innerText();
  check('participating preferred saves and shows preference plus a share', /Preference \+ share/.test(leadAfter), { leadAfter, partWait });

  // Dissolution Event (round 23): the Event select switches the exit split to a wind-down and back to a sale.
  const modeSelect = view().locator("select[data-s='exit'][data-k='mode']");
  await modeSelect.selectOption('dissolution');
  const dissP = view().locator('p.muted', { hasText: /Dissolution Event: the company shuts down/ }).first();
  const dissWait = await soft('waiting for the dissolution note', dissP.waitFor({ timeout: 20000 }));
  const dissNote = await dissP.innerText().catch(() => '');
  const dissLabel = await view().locator("label.f:has(input[data-s='exit'][data-k='value']) span").innerText().catch(() => '');
  await modeSelect.selectOption('sale');
  // soft resolves to null when the wait succeeds, an error string otherwise.
  const backWait = await soft('waiting for the sale note', view().locator('p.muted', { hasText: /Dissolution Event: the company shuts down/ }).waitFor({ state: 'detached', timeout: 20000 }));
  check(
    'the Event select splits the exit as a Dissolution Event (a wind-down) and back to a sale',
    /Dissolution Event: the company shuts down and distributes what is left/.test(dissNote) && /Amount left to distribute/.test(dissLabel) && backWait === null,
    { dissNote: dissNote.slice(0, 120), dissLabel, backWait, dissWait },
  );
  // Option grants and exercise (round 25): add a grant in the editor (Sam, 200,000 options at $0.50, 100,000
  // exercised), see the Option grants table, Sam's common row and the Options take in the exit; then remove it
  // and put the sample's plain options granted total (600,000) back.
  const capEditors = view().locator("details[data-keep='cap-editors']");
  if (!(await capEditors.evaluate((d) => d.open))) await tap(page, capEditors.locator(':scope > summary'));
  const grantIdle = () => view().locator('[data-status]:not([data-tone="busy"])').waitFor({ timeout: 20000 });
  await tap(page, view().locator("[data-act='add-grant']"));
  await view().locator("input[data-s='grant'][data-i='0'][data-k='shares']").waitFor({ timeout: 20000 });
  await grantIdle();
  const setGrant = async (key, value) => {
    const input = view().locator(`input[data-s='grant'][data-i='0'][data-k='${key}']`);
    await input.fill(value);
    await input.press('Tab');
    await grantIdle();
  };
  await setGrant('holder', 'Sam (engineer)');
  await setGrant('shares', '200000');
  await setGrant('strikePrice', '0.5');
  await setGrant('exercised', '100000');
  const grantWait = await soft('waiting for the Option grants table', view().locator("table:has(caption:text('Option grants'))").waitFor({ timeout: 20000 }));
  const grantTable = await view().locator("table:has(caption:text('Option grants'))").innerText().catch(() => '');
  const grantOwn = await view().locator("table:has(caption:text('Ownership before and after')) tr", { hasText: 'Sam (engineer)' }).innerText().catch(() => '');
  const grantExit = await view().locator("table:has(caption:text('Exit payouts')) tr", { hasText: 'Sam (engineer) (options)' }).innerText().catch(() => '');
  const grantSaved = await page.evaluate(() => Object.values(localStorage).some((v) => /"optionGrants":\s*\[/.test(v) && /"exercised":\s*100000/.test(v) && /"strikePrice":\s*0\.5/.test(v)));
  check(
    'an option grant typed into the editor exercises into a common row, pays its strike to the company and is paid its spread in the exit',
    grantWait === null && /Sam \(engineer\).*200,000.*USD 0\.5000.*100,000.*100,000.*\$50K/.test(grantTable) && /Sam \(engineer\)/.test(grantOwn) && /Options/.test(grantExit) && grantSaved,
    { grantTable: grantTable.slice(0, 300), grantOwn, grantExit, grantSaved, grantWait },
  );
  // QA round 29: the After round select saves afterRound (its "true" value was parsed as a number and refused).
  const afterSelect = view().locator("select[data-s='grant'][data-i='0'][data-k='afterRound']");
  await afterSelect.selectOption('true');
  await grantIdle();
  const afterRow = await view().locator("table:has(caption:text('Option grants')) tr", { hasText: 'Sam (engineer)' }).innerText().catch(() => '');
  const afterSaved = await page.evaluate(() => Object.values(localStorage).some((v) => /"optionGrants":\s*\[/.test(v) && /"afterRound":\s*true/.test(v)));
  await afterSelect.selectOption('');
  await grantIdle();
  const afterCleared = await page.evaluate(() => Object.values(localStorage).some((v) => /"optionGrants":\s*\[/.test(v) && !/"afterRound":\s*true/.test(v)));
  check(
    'the After round select marks a grant as made after the round closes and clears it back',
    /employee, after the round/.test(afterRow) && afterSaved && afterCleared,
    { afterRow: afterRow.slice(0, 200), afterSaved, afterCleared },
  );
  // Option vesting (round 29): give the grant a 48-month period with a 12-month cliff from a future grant date
  // (2035-01-01): nothing is vested, so the exit pays Sam's option nothing; exercising 1,000 is refused in words.
  await setGrant('exercised', '0');
  await setGrant('totalMonths', '48');
  await setGrant('cliffMonths', '12');
  await setGrant('grantDate', '2035-01-01');
  const vestWait = await soft('waiting for the vesting columns', view().locator("table:has(caption:text('Option grants')) th:text('Unvested')").waitFor({ timeout: 20000 }));
  const vestTable = await view().locator("table:has(caption:text('Option grants'))").innerText().catch(() => '');
  const vestExit = await view().locator("table:has(caption:text('Exit payouts'))").innerText().catch(() => '');
  const vestNote = await view().locator("p.muted", { hasText: 'Vesting is measured on' }).innerText().catch(() => '');
  const vestSaved = await page.evaluate(() => Object.values(localStorage).some((v) => /"optionGrants":\s*\[/.test(v) && /"grantDate":\s*"2035-01-01"/.test(v) && /"totalMonths":\s*48/.test(v) && /"cliffMonths":\s*12/.test(v)));
  check(
    'an option grant with vesting shows vested and unvested, pays no spread on the unvested part and is saved with its schedule',
    vestWait === null && /Sam \(engineer\).*48 mo, 12 mo cliff, granted 2035-01-01.*200,000.*USD 0\.5000.*0.*200,000.*200,000.*\$0/.test(vestTable) && !/Sam \(engineer\) \(options\)/.test(vestExit) && /only the 0 vested unexercised options are paid a spread in the exit/.test(vestNote) && vestSaved,
    { vestTable: vestTable.slice(0, 300), vestExit: vestExit.slice(0, 200), vestNote: vestNote.slice(0, 160), vestSaved, vestWait },
  );
  await setGrant('exercised', '1000');
  const vestRefused = await view().locator('.banner', { hasText: 'cannot exercise 1,000 options' }).innerText().catch(() => '');
  check(
    'exercising more than the vested shares is refused with a clear message',
    /cannot exercise 1,000 options; only 0 are vested on \d{4}-\d{2}-\d{2} \(48-month vesting with a 12-month cliff, granted 2035-01-01\)\. Unvested options are not exercisable\./.test(vestRefused),
    { vestRefused: vestRefused.slice(0, 200) },
  );
  await setGrant('exercised', '0');
  await setGrant('totalMonths', '0');
  await grantIdle();
  await tap(page, view().locator("[data-act='del-grant'][data-i='0']"));
  await grantIdle();
  const grantedField = view().locator("input[data-k='optionsGranted']");
  await grantedField.waitFor({ timeout: 20000 });
  await grantedField.fill('600000');
  await grantedField.press('Tab');
  await grantIdle();
  const restored = await page.evaluate(() => Object.values(localStorage).some((v) => /"optionsGranted":\s*600000/.test(v) && !/"optionGrants":\s*\[/.test(v)));
  check('removing the grant and restoring the plain options granted total returns the sample cap table', restored, { restored });
  if (await capEditors.evaluate((d) => d.open)) await tap(page, capEditors.locator(':scope > summary'));

  await page.screenshot({ path: path.join(SHOTS, 'waterfall-1280.png'), fullPage: true });

  // Adding a later round in the view saves it and shows the path.
  await tap(page, view().locator("[data-act='add-later']"));
  const laterWait = await soft('waiting for "Added Series B"', view().locator('[data-status]').filter({ hasText: /Added Series B/ }).waitFor({ timeout: 20000 }));
  const addedHead = await view().locator('table:has(caption:text("Fully diluted ownership after each round")) tr').first().innerText().catch(() => '');
  const savedLater = await page.evaluate(() => Object.values(localStorage).some((v) => /"laterRounds"/.test(v)));
  check('adding a later round in the view saves it and shows the path', /After Series B/.test(addedHead) && savedLater, { addedHead, savedLater, laterWait });

  // A read-only link: made in the view, opened in a fresh browser, it shows the same numbers and saves nothing.
  // The click comes right after the round's table made the view taller: `tap` waits for the host to resize the
  // iframe first (this step was the flaky one, see settle()).
  await tap(page, view().locator("[data-act='share']"));
  let linkWait = null;
  const link = await view()
    .locator('#share-link')
    .inputValue({ timeout: 20000 })
    .catch((err) => {
      linkWait = `waiting for the share link: ${String(err?.message ?? err).split('\n')[0]}`;
      return '';
    });
  await page.screenshot({ path: path.join(SHOTS, 'share-box-1280.png'), fullPage: true });
  const fragment = link.slice(link.indexOf('#'));
  const reader = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const rp = await reader.newPage();
  rp.on('pageerror', (e) => errors.push(String(e)));
  rp.on('request', (r) => {
    if (!r.url().startsWith(origin) && !r.url().startsWith('data:') && !r.url().startsWith('about:')) foreign.push(r.url());
  });
  await rp.goto(url + fragment);
  await rp.waitForSelector('body[data-ready="1"]', { timeout: 60000 });
  const sharedNote = await rp.locator('#shared').innerText();
  await tap(rp, rp.frameLocator('#view').locator("[data-nav] [data-view='captable']"));
  const sharedHead = await rp.frameLocator('#view').locator('table:has(caption:text("Fully diluted ownership after each round")) tr').first().innerText().catch(() => '');
  const readerStore = await rp.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith('founderkit-demo:')).length);
  check(
    'a read-only link opens the same numbers in a fresh browser and saves nothing there',
    link.startsWith('https://founderkit-a48.pages.dev/#s=1.') && /Shared snapshot/.test(sharedNote) && /After Series B/.test(sharedHead) && readerStore === 0,
    { link: link.slice(0, 60), linkWait, sharedNote, sharedHead, readerStore },
  );
  await rp.screenshot({ path: path.join(SHOTS, 'shared-link-1280.png'), fullPage: true });
  await reader.close();

  // A first-time visitor's what-if explores the sample company (a real install's untouched sample starts a
  // what-if blank instead, so the demo marks the visitor's copy as theirs).
  const first = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const fp = await first.newPage();
  fp.on('pageerror', (e) => errors.push(String(e)));
  await fp.goto(url);
  await fp.waitForSelector('body[data-ready="1"]', { timeout: 60000 });
  await fp.frameLocator('#view').locator('#app header h1').waitFor({ timeout: 30000 });
  const firstReply = await ask(fp, 'Model a $6M Series A').catch(() => '');
  const firstWait = await soft('waiting for the what-if', fp.frameLocator('#view').locator('.banner', { hasText: /What-if/ }).waitFor({ timeout: 20000 }));
  const firstNames = await fp.frameLocator('#view').locator("input[data-l='holders'][data-k='name']").evaluateAll((els) => els.map((e) => e.value)).catch(() => []);
  check("a first visitor's what-if runs on the sample company", firstNames.includes('Maya (CEO)') && !/blank numbers/.test(firstReply), { firstNames, firstReply: firstReply.slice(0, 200), firstWait });
  await first.close();

  // Import a real cap table export: the OCF tutorial's published .ocf.zip (Open Cap Table Coalition).
  // The view previews it (what comes in, what is left out), and replaces the cap table on a click.
  await tap(page, view().locator("[data-nav] [data-view='captable']"));
  const editors = view().locator("details[data-keep='cap-editors']");
  if (!(await editors.evaluate((d) => d.open))) await tap(page, editors.locator(':scope > summary'));
  const ocfDetails = view().locator("details[data-keep='ocf']");
  const ocfOpenBefore = await ocfDetails.evaluate((d) => d.open);
  if (!ocfOpenBefore) await tap(page, ocfDetails.locator(':scope > summary'));
  const ocfOpen = await ocfDetails.evaluate((d) => d.open);
  const ocfZip = path.join(here, '..', '..', 'code', 'test', 'fixtures', 'ocf', 'spec-1.2.1', 'tutorials', 'options', 'issuance_aperture_science_inc.ocf.zip');
  await view().locator('#ocf-file').setInputFiles(ocfZip);
  const replace = view().locator("[data-act='import-ocf']");
  const ocfWait = await soft('waiting for the OCF preview', replace.waitFor({ timeout: 20000 }));
  const preview = await view().locator('#ocf-preview').innerText().catch(() => '');
  await view().locator('#ocf-preview').screenshot({ path: path.join(SHOTS, 'ocf-preview-1280.png') }).catch(() => {});
  check(
    'an OCF package (.ocf.zip) shows a preview with what is left out before anything is replaced',
    /Aperture Science/.test(preview) && /Will import 2 shareholder rows \(30,000 shares\), 75,000 granted options, an unissued pool of 7,900,000/.test(preview) && /Check by hand/.test(preview) && /resultant-security-id-1/.test(preview),
    { preview: preview.slice(0, 400), ocfWait, ocfOpenBefore, ocfOpen },
  );
  const replaceWait = await soft('clicking Replace cap table', ocfWait ? Promise.reject(new Error('no preview')) : tap(page, replace));
  const importWait = await soft('waiting for the import status', view().locator('[data-status]').filter({ hasText: /Imported the cap table from OCF/ }).waitFor({ timeout: 20000 }));
  const ocfStatus = await view().locator('[data-status]').innerText().catch(() => '');
  const ocfNames = await view().locator("input[data-l='holders'][data-k='name']").evaluateAll((els) => els.map((e) => e.value)).catch(() => []);
  const ocfSaved = await page.evaluate(() => Object.values(localStorage).some((v) => /Jim Jangles/.test(v) && /"optionPoolAvailable":\s*7900000/.test(v)));
  check(
    'Replace cap table saves the imported shareholders, options and pool',
    /Imported the cap table from OCF/.test(ocfStatus) && ocfNames.join('|') === 'Jim Jangles (Preferred Shares)|Jim Jangles (Common Stock)' && ocfSaved,
    { ocfStatus, ocfNames, ocfSaved, replaceWait, importWait },
  );
  await view().locator("details[data-keep='cap-editors']").screenshot({ path: path.join(SHOTS, 'ocf-imported-1280.png') }).catch(() => {});

  // A convertible note typed into the editor (2026-12-19): 500,000 at 8% from 2025-01-01, round closing
  // 2026-01-01 (365 days): 40,000 interest, so 540,000 converts. Saved in this browser, shown in the notes table.
  await tap(page, view().locator("[data-act='add-note']"));
  await view().locator("input[data-s='notes'][data-i='0'][data-k='investor']").waitFor({ timeout: 20000 });
  // Each field saves on Tab (the status goes busy at once, in the change handler); type the next one after that save's reply.
  const idle = () => view().locator('[data-status]:not([data-tone="busy"])').waitFor({ timeout: 20000 });
  const setNote = async (key, value) => {
    const input = view().locator(`input[data-s='notes'][data-i='0'][data-k='${key}']`);
    await input.fill(value);
    await input.press('Tab');
    await idle();
  };
  await idle();
  await setNote('investor', 'Angel note');
  await setNote('principal', '500000');
  await setNote('interestRatePct', '8');
  await setNote('issueDate', '2025-01-01');
  await setNote('cap', '5000000');
  const closeDate = view().locator("input[data-s='round'][data-k='closeDate']");
  await closeDate.fill('2026-01-01');
  await closeDate.press('Tab');
  const noteSaved = await page
    .waitForFunction(() => Object.values(localStorage).some((v) => [/"investor":\s*"Angel note"/, /"principal":\s*500000\b/, /"interestRatePct":\s*8\b/, /"issueDate":\s*"2025-01-01"/, /"closeDate":\s*"2026-01-01"/].every((re) => re.test(v))), null, { timeout: 20000 })
    .then(() => true)
    .catch(() => false);
  const noteTable = await view().locator("table:has(caption:text('Convertible note conversions'))").innerText().catch(() => '');
  const noteStored = await page.evaluate(() => Object.values(localStorage).map((v) => (/"notes":\s*\[[^\]]*\]/.exec(v) || [''])[0].replace(/\s+/g, ' ') + ' ' + (/"closeDate":\s*"[^"]*"/.exec(v) || [''])[0]).join(' | '));
  check(
    'a convertible note typed into the editor converts with interest to the round close date, and is saved here',
    noteSaved && /Angel note/.test(noteTable) && /\$40K/.test(noteTable) && /365 days/.test(noteTable) && /\$540K/.test(noteTable) && /Valuation cap/.test(noteTable),
    { noteSaved, noteTable, noteStored },
  );

  // Phone width: no horizontal page scroll. `settle` waits for the view to report its height at the new
  // width and for the host to apply it.
  await page.setViewportSize({ width: 390, height: 860 });
  await settle(page);
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  check('no horizontal scroll at 390 px', overflow <= 0, overflow);
  await page.screenshot({ path: path.join(SHOTS, 'phone-390.png'), fullPage: true });

  // At phone width the chat is below the view: after a question runs, the view is brought into sight and a
  // button leads to the reply (before, the changed view was ~900 px above the tapped button, the reply ~900 below).
  await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
  await ask(page, 'Grade my SaaS metrics');
  const toReply = page.locator('#to-reply');
  const phoneWait = await soft('waiting for the reply button', toReply.waitFor({ state: 'visible', timeout: 20000 }));
  const viewTop = await page.evaluate(() => Math.round(document.getElementById('view').getBoundingClientRect().top));
  await toReply.click();
  const replyBox = await page.evaluate(() => {
    const r = [...document.querySelectorAll('#chat .msg.assistant')].pop().getBoundingClientRect();
    return { top: Math.round(r.top), bottom: Math.round(r.bottom), vh: innerHeight };
  });
  const pillGone = await toReply.isHidden();
  check(
    'at 390 px a question brings the changed view into sight, and a button leads to the reply',
    !phoneWait && viewTop >= -2 && viewTop < 200 && replyBox.top >= 0 && replyBox.top < replyBox.vh && pillGone,
    { viewTop, replyBox, pillGone, phoneWait },
  );

  // The investor update at 390 px (stranger QA, round 6e): the reply button must not cover the view's rows
  // (it sat over the table 2.5 s after the tap), and it goes away by itself.
  await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
  await ask(page, "Draft this month's investor update");
  const updPillWait = await soft('waiting for the reply button', toReply.waitFor({ state: 'visible', timeout: 20000 }));
  await view().locator('table.upd-table').waitFor({ timeout: 20000 });
  await page.waitForTimeout(2500);
  const cover = await page.evaluate(() => {
    const pill = document.getElementById('to-reply');
    const p = pill.hidden ? null : pill.getBoundingClientRect();
    const v = document.getElementById('view').getBoundingClientRect();
    return { pill: p && { top: Math.round(p.top), bottom: Math.round(p.bottom), left: Math.round(p.left), right: Math.round(p.right) }, viewTop: Math.round(v.top) };
  });
  const pillAuto = await toReply.waitFor({ state: 'hidden', timeout: 8000 }).then(() => true, () => false);
  check(
    'at 390 px the reply button does not cover the view 2.5 s after the tap, and goes away by itself',
    !updPillWait && (cover.pill === null || cover.pill.bottom <= cover.viewTop) && cover.viewTop >= 0 && pillAuto,
    { cover, pillAuto, updPillWait },
  );
  // Every figure's three values (now, at the last update, the change) are on screen at 390 px, light and dark.
  const tableAt390 = async (frame) =>
    frame.evaluate(() => {
      const w = document.documentElement.clientWidth;
      const rows = [...document.querySelectorAll('table.upd-table tr:not(.upd-head)')];
      const lum = (c) => {
        const [r, g, b] = (c.match(/[\d.]+/g) || [0, 0, 0]).slice(0, 3).map(Number).map((x) => x / 255).map((x) => (x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4));
        return 0.2126 * r + 0.7152 * g + 0.0722 * b;
      };
      let bg = 'rgb(255,255,255)';
      for (let el = document.querySelector('table.upd-table'); el; el = el.parentElement) {
        const c = getComputedStyle(el).backgroundColor;
        if (c && !/rgba\(0, 0, 0, 0\)|transparent/.test(c)) { bg = c; break; }
      }
      const td = document.querySelector('table.upd-table td');
      const label = td ? getComputedStyle(td, '::before') : null;
      const ratio = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((m, n) => n - m); return (x + 0.05) / (y + 0.05); };
      const cells = rows.map((tr) => [...tr.querySelectorAll('td')].map((c) => { const r = c.getBoundingClientRect(); return { l: Math.round(r.left), r: Math.round(r.right), w: Math.round(r.width), t: c.innerText.trim() }; }));
      const off = cells.flat().filter((c) => c.l < 0 || c.r > w || c.w < 40);
      const scroller = document.querySelector('table.upd-table')?.closest('.scroll');
      return {
        width: w,
        rows: rows.length,
        threeEach: cells.every((c) => c.length === 3),
        off,
        scrolls: scroller ? scroller.scrollWidth - scroller.clientWidth : null,
        labels: label ? label.content : null,
        labelContrast: label ? Math.round(ratio(label.color, bg) * 10) / 10 : null,
        valueContrast: td ? Math.round(ratio(getComputedStyle(td).color, bg) * 10) / 10 : null,
        sample: cells[0]?.map((c) => c.t),
      };
    });
  const upd390 = {};
  for (const scheme of ['light', 'dark']) {
    const c390 = await browser.newContext({ viewport: { width: 390, height: 844 }, colorScheme: scheme });
    const cp = await c390.newPage();
    cp.on('pageerror', (e) => errors.push(String(e)));
    await cp.goto(new URL('app.html?demo', url).href);
    await cp.locator("[data-nav] [data-view='update']").click({ timeout: 30000 });
    await cp.locator('table.upd-table').waitFor({ timeout: 20000 });
    await afterPaint(cp.mainFrame());
    upd390[scheme] = await tableAt390(cp.mainFrame());
    await cp.screenshot({ path: path.join(SHOTS, `investor-update-390-${scheme}.png`), fullPage: true });
    await c390.close();
  }
  check(
    'at 390 px every investor-update figure shows now, the last update and the change on screen, named, in light and dark',
    ['light', 'dark'].every((k) => {
      const t = upd390[k];
      return t.rows >= 5 && t.threeEach && t.off.length === 0 && t.scrolls !== null && t.scrolls <= 0 && !!t.labels && !/^(none|normal)$/.test(t.labels) && t.labelContrast >= 4.5 && t.valueContrast >= 4.5;
    }),
    upd390,
  );

  // The view itself at phone width, as a chat host shows it (no demo page around it). Every table
  // scrolls inside its own box; nothing may push the page sideways. A visually hidden header label
  // (position: absolute) once escaped the scroll box and made the cap table 30 px too wide.
  const phone = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const vp = await phone.newPage();
  vp.on('pageerror', (e) => errors.push(String(e)));
  const openAll = async () => {
    await vp.evaluate(() => document.querySelectorAll('details').forEach((d) => (d.open = true)));
    await afterPaint(vp.mainFrame());
  };
  const viewWide = {};
  let noteRowOverflow = null;
  let offerRowOverflow = null;
  let offersShown = false;
  for (const tab of ['overview', 'runway', 'captable', 'metrics', 'pipeline', 'update']) {
    await vp.goto(new URL('app.html?demo', url).href);
    await vp.locator(`[data-nav] [data-view='${tab}']`).click({ timeout: 30000 });
    await vp.locator(`[data-nav] [data-view='${tab}'][aria-selected='true']`).waitFor({ timeout: 20000 });
    await openAll();
    if (tab === 'captable') {
      // With a convertible note in the editor: its eight fields wrap instead of widening the view.
      await vp.locator("[data-act='add-note']").click();
      await vp.locator('.noterow').first().waitFor({ timeout: 20000 });
      await openAll();
      noteRowOverflow = await vp.evaluate(() => {
        const row = document.querySelector('.noterow');
        return row ? row.scrollWidth - row.clientWidth : null;
      });
      // Two term sheets: the comparison (tables, chart) and the offer rows must fit too.
      for (const n of [1, 2]) {
        await vp.locator("[data-act='add-offer']").click();
        await vp.locator('.offerrow').nth(n - 1).waitFor({ timeout: 20000 });
      }
      offersShown = await vp.locator("table:has(caption:text('Term sheets side by side'))").waitFor({ timeout: 20000 }).then(() => true, () => false);
      await openAll();
      offerRowOverflow = await vp.evaluate(() => Math.max(...[...document.querySelectorAll('.offerrow')].map((row) => row.scrollWidth - row.clientWidth)));
    }
    viewWide[tab] = await vp.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  }
  const wideTabs = Object.entries(viewWide).filter(([, px]) => px > 0);
  check('the view alone fits 390 px on every tab (tables scroll inside their box)', wideTabs.length === 0, viewWide);
  check('a convertible note row wraps to fit 390 px', noteRowOverflow !== null && noteRowOverflow <= 0, noteRowOverflow);
  check('two term sheets added in the view show the comparison, and their rows wrap to fit 390 px', offersShown && offerRowOverflow !== null && offerRowOverflow <= 0, { offersShown, offerRowOverflow });
  // The draft term sheet panel at 390 px (round 37): the demo's ?termsheet path loads it; the view fits and the
  // Markdown block stays inside the panel.
  await vp.goto(new URL('app.html?demo&termsheet', url).href);
  const tsShown = await vp.locator('#term-sheet-draft').waitFor({ timeout: 20000 }).then(() => true, () => false);
  await openAll();
  const tsWide = await vp.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  const tsMdBox = await vp.evaluate(() => {
    const el = document.getElementById('ts-markdown');
    if (!el) return null;
    const r = el.getBoundingClientRect();
    return { left: Math.round(r.left), right: Math.round(r.right), vw: innerWidth };
  });
  check('the draft term sheet panel fits 390 px', tsShown && tsWide <= 0 && tsMdBox !== null && tsMdBox.left >= 0 && tsMdBox.right <= tsMdBox.vw, { tsShown, tsWide, tsMdBox });
  // The cap table audit panel at 390 px (round 38): the demo's ?audit path loads it; the view fits and every
  // finding stays inside the panel.
  await vp.goto(new URL('app.html?demo&audit', url).href);
  const auditShown = await vp.locator('#cap-table-audit').waitFor({ timeout: 20000 }).then(() => true, () => false);
  await openAll();
  const auditWide = await vp.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  const auditBox = await vp.evaluate(() => {
    const el = document.querySelector('#cap-table-audit .audit-findings li');
    if (!el) return null;
    const r = el.getBoundingClientRect();
    return { left: Math.round(r.left), right: Math.round(r.right), vw: innerWidth };
  });
  check('the cap table audit panel fits 390 px', auditShown && auditWide <= 0 && auditBox !== null && auditBox.left >= 0 && auditBox.right <= auditBox.vw, { auditShown, auditWide, auditBox });
  // The investor returns panel at 390 px (round 38): ?investorreturns loads it; the view fits and the table scrolls
  // sideways inside its own box, not the page.
  await vp.goto(new URL('app.html?demo&investorreturns', url).href);
  const irShown = await vp.locator('#investor-returns').waitFor({ timeout: 20000 }).then(() => true, () => false);
  await openAll();
  const irWide = await vp.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  const irBox = await vp.evaluate(() => {
    const panel = document.getElementById('investor-returns');
    const box = panel?.querySelector('.scroll');
    const table = panel?.querySelector('table.ir-table');
    if (!panel || !box || !table) return null;
    const r = box.getBoundingClientRect();
    return { left: Math.round(r.left), right: Math.round(r.right), vw: innerWidth, scrollable: box.scrollWidth > box.clientWidth, tableW: Math.round(table.getBoundingClientRect().width) };
  });
  check('the investor returns panel fits 390 px and its table scrolls inside its own box', irShown && irWide <= 0 && irBox !== null && irBox.left >= 0 && irBox.right <= irBox.vw && irBox.scrollable, { irShown, irWide, irBox });
  // The founder split panel at 390 px (round 40): ?foundersplit loads it; the view fits, the split table scrolls
  // sideways inside its own box and the Markdown block stays inside the panel.
  await vp.goto(new URL('app.html?demo&foundersplit', url).href);
  const fsShown390 = await vp.locator('#founder-split').waitFor({ timeout: 20000 }).then(() => true, () => false);
  await openAll();
  const fsWide = await vp.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  const fsBox390 = await vp.evaluate(() => {
    const panel = document.getElementById('founder-split');
    const box = panel?.querySelector('.scroll');
    const table = panel?.querySelector('table.fs-table');
    const md = document.getElementById('fs-markdown');
    if (!panel || !box || !table || !md) return null;
    const r = box.getBoundingClientRect();
    const m = md.getBoundingClientRect();
    return { left: Math.round(r.left), right: Math.round(r.right), vw: innerWidth, scrollable: box.scrollWidth > box.clientWidth, tableW: Math.round(table.getBoundingClientRect().width), mdLeft: Math.round(m.left), mdRight: Math.round(m.right) };
  });
  check('the founder split panel fits 390 px, its split table scrolls inside its own box and the Markdown stays inside the panel', fsShown390 && fsWide <= 0 && fsBox390 !== null && fsBox390.left >= 0 && fsBox390.right <= fsBox390.vw && fsBox390.scrollable && fsBox390.mdLeft >= 0 && fsBox390.mdRight <= fsBox390.vw, { fsShown390, fsWide, fsBox390 });
  await phone.close();

  // Dark mode.
  const dark = await browser.newContext({ viewport: { width: 1280, height: 900 }, colorScheme: 'dark' });
  const dp = await dark.newPage();
  dp.on('pageerror', (e) => errors.push(String(e)));
  await dp.goto(url);
  await dp.waitForSelector('body[data-ready="1"]', { timeout: 60000 });
  const theme = await dp.frameLocator('#view').locator('html').getAttribute('data-theme');
  check('dark mode reaches the view', theme === 'dark', theme);
  await dp.screenshot({ path: path.join(SHOTS, 'overview-dark-1280.png'), fullPage: true });

  // "Use my own company" (round 7c): no assistant, no install. A founder starts blank, types the numbers,
  // writes last month's update by hand, copies and records it; this month's update then shows the change since
  // and asks about last month's goals and asks. Everything persists across a reload, exports as the workspace
  // file and imports back, and the sample company is still there, untouched, with its simulated assistant.
  const ownCtx = await browser.newContext({ viewport: { width: 1280, height: 900 }, acceptDownloads: true, permissions: ['clipboard-read', 'clipboard-write'] });
  const op = await ownCtx.newPage();
  op.on('pageerror', (e) => errors.push(`own: ${String(e)}`));
  op.on('console', (m) => m.type() === 'error' && errors.push(`own console: ${m.text()}`));
  op.on('request', (r) => {
    const u = r.url();
    if (!u.startsWith(origin) && !u.startsWith('data:') && !u.startsWith('about:') && !u.startsWith('blob:')) foreign.push(u);
  });
  const ov = () => op.frameLocator('#view');
  const ownIdle = () => ov().locator('[data-status]:not([data-tone="busy"])').waitFor({ state: 'attached', timeout: 20000 });
  const opReady = async (mode) => {
    await op.waitForSelector(`body[data-ready="1"][data-mode="${mode}"]`, { timeout: 60000 });
    await ov().locator('#app header h1').waitFor({ timeout: 30000 });
  };
  /** Runs `act` (which navigates: a mode switch, import, delete or reload) and waits for the new document. */
  const opNavigate = async (act, mode) => {
    await op.evaluate(() => {
      window.fkCheckOldDocument = true;
    });
    await act();
    await op.waitForFunction(() => !window.fkCheckOldDocument && document.body?.dataset.ready === '1', null, { timeout: 60000 });
    await opReady(mode);
  };
  const h1Of = () => ov().locator('#app header h1').innerText();
  const ownKeys = () => op.evaluate(() => Object.keys(localStorage).sort());
  const typeIn = async (selector, value) => {
    const input = ov().locator(selector);
    await ownIdle();
    await input.fill(value);
    await input.press('Tab');
    await ownIdle();
  };
  const openOwn = async (tool, ready) => {
    await op.locator(`#own [data-open='${tool}']`).first().click();
    await ov().locator(ready).first().waitFor({ timeout: 20000 });
  };
  const sentRowsOwn = () => ov().locator("table:has(caption:text('Updates recorded as sent')) tr").count().catch(() => 0);

  await op.goto(url);
  await opReady('sample');
  const sampleModes = await op.evaluate(() => ({ own: document.getElementById('mode-own')?.innerText, ownNote: !document.getElementById('own-note').hidden, lede: document.querySelector('.lede')?.textContent }));
  check('the demo offers "Use my own company" next to the sample', /Use my own company/.test(sampleModes.own ?? '') && !sampleModes.ownNote && /no install and no account/.test(sampleModes.lede ?? ''), sampleModes);
  await opNavigate(() => op.locator('#mode-own').click(), 'own');
  const blank = {
    h1: await h1Of(),
    banner: await ov().locator('.banner').first().innerText().catch(() => ''),
    pressed: await op.locator('#mode-own').getAttribute('aria-pressed'),
    note: await op.locator('#own-note').innerText(),
    tryShown: await op.locator('#try').isVisible(),
    sampleNoteShown: await op.locator('#sample-note').isVisible(),
    stepsShown: await op.locator('#own').isVisible(),
    keys: await ownKeys(),
    adviceButtons: await ov().locator("[data-act='ask']").count(),
  };
  check(
    'Use my own company starts blank, says plainly the data stays in this browser, and hides the simulated assistant',
    /^My company/.test(blank.h1) && /Nothing entered yet/.test(blank.banner) && blank.pressed === 'true' && /stored only in this browser/.test(blank.note) && /nothing is sent anywhere/.test(blank.note) && /export a copy/i.test(blank.note) && !blank.tryShown && !blank.sampleNoteShown && blank.stepsShown && blank.keys.includes('founderkit-demo:my-company/workspace.json') && blank.keys.includes('founderkit-mode') && blank.adviceButtons === 0,
    blank,
  );

  // Name it, then the numbers, typed into the view.
  await op.locator('#own-name').fill('Acme Robotics');
  await op.locator('#own-save').click();
  const named = await soft('waiting for the company name', ov().locator('#app header h1', { hasText: /Acme Robotics/ }).waitFor({ timeout: 20000 }));
  await openOwn('runway_simulator', "input[data-s='runway'][data-k='cash']");
  // Round 8 (stranger QA): with no assistant the empty Runway says where to type, not "Tell the assistant".
  const emptyRunway = await ov().locator('.banner').first().innerText().catch(() => '');
  check('the empty Runway in own-company mode says to type the numbers below, with no assistant', /Type them under Assumptions below/.test(emptyRunway) && !/assistant/i.test(emptyRunway), emptyRunway);
  await typeIn("input[data-s='runway'][data-k='cash']", '900000');
  await typeIn("input[data-s='runway'][data-k='monthlyRevenue']", '20000');
  await typeIn("input[data-s='runway'][data-k='monthlyPayroll']", '60000');
  await typeIn("input[data-s='runway'][data-k='monthlyOpex']", '15000');
  const runwayRevenue = {
    label: await ov().locator("label:has(input[data-s='runway'][data-k='monthlyRevenue']) span").innerText(),
    note: await ov().locator('.rev-note').innerText(),
  };
  // Metrics: MRR is still empty, so the view offers Runway's revenue in one click (never copied by itself).
  await openOwn('saas_metrics_scorecard', "input[data-s='metrics'][data-k='mrr']");
  const mrrBefore = await ov().locator("input[data-s='metrics'][data-k='mrr']").inputValue();
  const useRevenue = ov().locator("[data-act='metrics:use-revenue']");
  const offer = await useRevenue.innerText().catch(() => '');
  await ownIdle();
  await tap(op, useRevenue);
  const copiedWait = await soft('waiting for MRR set from Runway', ov().locator('[data-status]').filter({ hasText: /MRR set to Runway's monthly revenue/ }).waitFor({ timeout: 20000 }));
  await ownIdle();
  const mrrAfter = await ov().locator("input[data-s='metrics'][data-k='mrr']").inputValue();
  const offerGone = await useRevenue.count();
  check(
    "Runway's revenue and Metrics' MRR say what each counts; an empty MRR is filled from Runway only by a click, which says so",
    /Monthly revenue \(all sources\)/.test(runwayRevenue.label) && /MRR on Metrics counts recurring subscriptions only/.test(runwayRevenue.note) && !/Use your MRR/.test(runwayRevenue.note) &&
      mrrBefore === '0' && /Use Runway's monthly revenue, \$20K/.test(offer) && !copiedWait && mrrAfter === '20000' && offerGone === 0,
    { runwayRevenue, mrrBefore, offer, copiedWait, mrrAfter, offerGone },
  );
  const numbersSaved = await op
    .waitForFunction(() => [/"name":\s*"Acme Robotics"/, /"cash":\s*900000\b/, /"monthlyPayroll":\s*60000\b/, /"monthlyOpex":\s*15000\b/, /"mrr":\s*20000\b/].every((re) => re.test(localStorage.getItem('founderkit-demo:my-company/workspace.json') ?? '')), null, { timeout: 20000 })
    .then(() => true, () => false);
  check('the founder names the company and types cash, revenue, costs and MRR; each is saved in this browser', !named && numbersSaved, { named, numbersSaved });

  // Last month's update, by hand: the words, the period, copy, record as sent (click twice).
  const lastMonth = (() => {
    const d = new Date();
    return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() - 1, 1)).toLocaleString('en-US', { month: 'long', year: 'numeric', timeZone: 'UTC' });
  })();
  await openOwn('investor_update', '#upd-highlights');
  // Round 8: no assistant here, so no "Ask the assistant" button (its note used to land off-screen); the view says to type.
  const ownWords = { asks: await ov().locator("[data-act='upd:ask']").count(), hint: await ov().locator('h2', { hasText: /^Your words$/ }).locator('xpath=following-sibling::p[1]').innerText().catch(() => '') };
  check('own-company mode has no "Ask the assistant" button in the update; it says to type the words, which go into the update', ownWords.asks === 0 && /^Type them here, one item per line: each one goes into the update below/.test(ownWords.hint) && !/assistant/i.test(ownWords.hint), ownWords);
  await typeIn('#upd-period', lastMonth);
  await typeIn('#upd-highlights', 'Signed our first two paying customers');
  await typeIn('#upd-lowlights', 'The pilot with a third customer slipped to January');
  await typeIn('#upd-goals', 'Hire a sales lead');
  await typeIn('#upd-asks', 'Intros to heads of operations at warehouses');
  const firstText = await ov().locator('#upd-text').inputValue();
  await tap(op, ov().locator("[data-act='upd:copy']"));
  await soft('waiting for the copy', ov().locator('[data-status]').filter({ hasText: /Copied|selected/ }).waitFor({ timeout: 10000 }));
  const copied = await ov().locator('[data-status]').innerText();
  const clipboard = await op.evaluate(() => navigator.clipboard.readText()).catch((e) => `unreadable: ${e?.message ?? e}`);
  await tap(op, ov().locator("[data-act='upd:record']"));
  await ov().locator("[data-act='upd:record']", { hasText: /Click again/ }).waitFor({ timeout: 20000 });
  await tap(op, ov().locator("[data-act='upd:record']"));
  const rec1 = await soft('waiting for "Recorded as sent"', ov().locator('[data-status]').filter({ hasText: /Recorded as sent/ }).waitFor({ timeout: 20000 }));
  check(
    'the founder writes last month\'s update by hand: every number from the workspace, the words, Copy, Record as sent',
    /Acme Robotics/.test(firstText) && /\$900K/.test(firstText) && /Signed our first two paying customers/.test(firstText) && /Hire a sales lead/.test(firstText) && /Copied the update/.test(copied) && /Acme Robotics/.test(clipboard) && !rec1 && (await sentRowsOwn()) === 2,
    { firstText: firstText.slice(0, 500), copied, clipboard: clipboard.slice(0, 120), rec1 },
  );

  // A reload keeps the company, the numbers and the recorded update.
  await opNavigate(() => op.reload(), 'own');
  await openOwn('investor_update', '#upd-highlights');
  const kept = { h1: await h1Of(), sent: await sentRowsOwn(), mode: await op.locator('#mode-own').getAttribute('aria-pressed'), name: await op.locator('#own-name').inputValue() };
  check('after a reload the own company, its numbers and the recorded update are still here', /Acme Robotics/.test(kept.h1) && kept.sent === 2 && kept.mode === 'true' && kept.name === 'Acme Robotics', kept);

  // This month: the cash went down and MRR up; the update shows the change since last month's and asks about its goal and ask.
  await openOwn('runway_simulator', "input[data-s='runway'][data-k='cash']");
  await typeIn("input[data-s='runway'][data-k='cash']", '820000');
  await openOwn('saas_metrics_scorecard', "input[data-s='metrics'][data-k='mrr']");
  await typeIn("input[data-s='metrics'][data-k='mrr']", '23000');
  await openOwn('investor_update', '#upd-highlights');
  const cashRow = await ov().locator('table.upd-table tr', { hasText: 'Cash' }).first().innerText().catch(() => '');
  const mrrRow = await ov().locator('table.upd-table tr', { hasText: 'MRR' }).first().innerText().catch(() => '');
  const followRows = await ov().locator('table.upd-follow').innerText().catch(() => '');
  await ownIdle();
  await ov().locator('#upd-fu-goal-1-status').selectOption('done');
  await ownIdle();
  await typeIn('#upd-fu-goal-1-note', 'Sam starts on the 4th');
  await ov().locator('#upd-fu-ask-1-status').selectOption('not-done');
  await ownIdle();
  await typeIn('#upd-highlights', 'MRR up 15%');
  await typeIn('#upd-goals', 'Close the January pilot');
  const secondText = await ov().locator('#upd-text').inputValue();
  await tap(op, ov().locator("[data-act='upd:record']"));
  await ov().locator("[data-act='upd:record']", { hasText: /Click again/ }).waitFor({ timeout: 20000 });
  await tap(op, ov().locator("[data-act='upd:record']"));
  const rec2 = await soft('waiting for the second "Recorded as sent"', ov().locator('[data-status]').filter({ hasText: /Recorded as sent/ }).waitFor({ timeout: 20000 }));
  const sent2 = await sentRowsOwn();
  check(
    "this month's update shows the change since last month's and what became of its goal and ask, and records",
    /\$820K/.test(cashRow) && /-\$80K/.test(cashRow) && /\$23K/.test(mrrRow) && /\+\$3,000|\+\$3K/.test(mrrRow) && /Hire a sales lead/.test(followRows) && /Intros to heads of operations/.test(followRows) &&
      new RegExp(`change since our ${lastMonth} update`).test(secondText) && /Hire a sales lead: done\. Sam starts on the 4th/.test(secondText) && /MRR up 15%/.test(secondText) && !rec2 && sent2 === 3,
    { cashRow, mrrRow, followRows: followRows.slice(0, 300), secondText: secondText.slice(0, 900), rec2, sent2 },
  );
  await op.screenshot({ path: path.join(SHOTS, 'own-update-1280.png'), fullPage: true });

  // Export the workspace file, delete the company from this browser, import the file back.
  const [download] = await Promise.all([op.waitForEvent('download', { timeout: 20000 }), op.locator('#own-export').click()]);
  const exportPath = path.join(SHOTS, 'own-export.json');
  await download.saveAs(exportPath);
  const exported = JSON.parse(readFileSync(exportPath, 'utf8'));
  check(
    'Export downloads the workspace file: the company, its numbers and both updates sent',
    /^founderkit-acme-robotics-\d{4}-\d{2}-\d{2}\.json$/.test(download.suggestedFilename()) && exported.company?.name === 'Acme Robotics' && exported.runway?.cash === 820000 && exported.metrics?.mrr === 23000 && exported.updates?.sent?.length === 2 && exported.isSample === false,
    { file: download.suggestedFilename(), name: exported.company?.name, sent: exported.updates?.sent?.length },
  );
  await op.locator('#own-delete').click();
  const confirmText = await op.locator('#own-delete').innerText();
  await opNavigate(() => op.locator('#own-delete').click(), 'own');
  const deleted = { h1: await h1Of(), status: await op.locator('#own-status').innerText(), stored: await op.evaluate(() => localStorage.getItem('founderkit-demo:my-company/workspace.json') ?? '') };
  check('Delete asks for a second click, then leaves a blank workspace', /Click again/.test(confirmText) && /^My company/.test(deleted.h1) && /Deleted your company/.test(deleted.status) && !/Acme/.test(deleted.stored), { confirmText, ...deleted, stored: deleted.stored.slice(0, 80) });
  // Round 8 (stranger QA): this month's update as the only one recorded. The view says it is already recorded
  // and must not also say "No update recorded yet".
  await openOwn('investor_update', '#upd-highlights');
  await typeIn('#upd-highlights', 'Opened the waitlist');
  await tap(op, ov().locator("[data-act='upd:record']"));
  await ov().locator("[data-act='upd:record']", { hasText: /Click again/ }).waitFor({ timeout: 20000 });
  await tap(op, ov().locator("[data-act='upd:record']"));
  const onlyWait = await soft('waiting for "Recorded as sent"', ov().locator('[data-status]').filter({ hasText: /Recorded as sent/ }).waitFor({ timeout: 20000 }));
  await ownIdle();
  const onlyThisMonth = await ov().locator('#app').innerText();
  check(
    'with only this month\'s update recorded, the view says it is recorded and never also "No update recorded yet"',
    !onlyWait && /update is already recorded \(\d{4}-\d{2}-\d{2}\)/.test(onlyThisMonth) && !/No update recorded yet/i.test(onlyThisMonth),
    { onlyWait, text: onlyThisMonth.slice(0, 600) },
  );
  // Import counts read as English: "1 update", "1 shareholder", "0 investors".
  const onePath = path.join(SHOTS, 'own-export-one.json');
  writeFileSync(onePath, JSON.stringify({ ...exported, capTable: { ...exported.capTable, holders: [{ id: 'h1', name: 'Founder', shares: 1000000, role: 'founder' }] }, pipeline: { ...exported.pipeline, investors: [] }, updates: { draft: null, sent: exported.updates.sent.slice(0, 1) } }));
  await opNavigate(() => op.locator('#own-import').setInputFiles(onePath), 'own');
  const oneStatus = await op.locator('#own-status').innerText();
  check('the import message counts in English: 1 shareholder, 0 investors, 1 update', /: 1 shareholder, 0 investors, 1 update recorded as sent\./.test(oneStatus), oneStatus);
  await opNavigate(() => op.locator('#own-import').setInputFiles(exportPath), 'own');
  await openOwn('investor_update', '#upd-highlights');
  const imported = { h1: await h1Of(), status: await op.locator('#own-status').innerText(), sent: await sentRowsOwn() };
  check('Import brings the exported workspace back: the company, and both updates recorded as sent', /Acme Robotics/.test(imported.h1) && /Imported Acme Robotics .*2 updates recorded as sent/.test(imported.status) && imported.sent === 3, imported);
  const badPath = path.join(SHOTS, 'not-a-workspace.json');
  writeFileSync(badPath, '[1, 2, 3]');
  await op.locator('#own-import').setInputFiles(badPath);
  const refused = await op.locator('#own-status').filter({ hasText: /not a FounderKit workspace/ }).innerText({ timeout: 10000 }).catch(() => '');
  check('a file that is not a workspace is refused and nothing is replaced', /nothing was imported/.test(refused) && /Acme Robotics/.test(await h1Of()), refused);

  // Round 49: a workspace file cut off mid-file is refused in plain words (no stack) and nothing is replaced; a file
  // saved with a UTF-8 BOM (Windows Notepad) imports, and a shareholder row with an empty name is left out by the
  // shared repair. The exported file then still imports back.
  const cutPath = path.join(SHOTS, 'own-export-cut.json');
  const exportText = readFileSync(exportPath, 'utf8');
  writeFileSync(cutPath, exportText.slice(0, Math.floor(exportText.length / 2)));
  await op.locator('#own-import').setInputFiles(cutPath);
  const cutRefused = await op.locator('#own-status').filter({ hasText: /is not a JSON file/ }).innerText({ timeout: 10000 }).catch(() => '');
  check(
    'a workspace file cut off mid-file is refused in plain words, with no stack, and nothing is replaced',
    /own-export-cut\.json is not a JSON file; nothing was imported\./.test(cutRefused) && !/\n\s+at |Error:/.test(cutRefused) && /Acme Robotics/.test(await h1Of()),
    cutRefused,
  );
  const bomPath = path.join(SHOTS, 'own-export-bom.json');
  const bomRaw = JSON.parse(exportText);
  bomRaw.company = { ...bomRaw.company, name: 'Bom Co' };
  bomRaw.capTable = { ...bomRaw.capTable, holders: [{ id: 'h1', name: 'Founder', kind: 'founder', shares: 1_000_000 }, { id: 'h2', name: '', kind: 'founder', shares: 50 }] };
  writeFileSync(bomPath, `\uFEFF${JSON.stringify(bomRaw, null, 2)}\n`);
  await opNavigate(() => op.locator('#own-import').setInputFiles(bomPath), 'own');
  const bomImported = { h1: await h1Of(), status: await op.locator('#own-status').innerText() };
  check(
    'a file saved with a UTF-8 BOM (Windows Notepad) imports, and a shareholder row with an empty name is left out',
    /Bom Co/.test(bomImported.h1) && /Imported Bom Co from own-export-bom\.json: 1 shareholder, \d+ investors?, .*It replaced what was here\./.test(bomImported.status),
    bomImported,
  );
  await opNavigate(() => op.locator('#own-import').setInputFiles(exportPath), 'own');
  const restoredAgain = { h1: await h1Of(), status: await op.locator('#own-status').innerText() };
  check('the exported workspace file imports back after the refusals', /Acme Robotics/.test(restoredAgain.h1) && /Imported Acme Robotics from own-export\.json/.test(restoredAgain.status), restoredAgain);

  // Round 12: the cap table as an Open Cap Table Format package, the standard Carta, Pulley and lawyers' systems
  // import. A cap table with a founder, a preferred seed investor, options, a pool and a SAFE; "Download the cap
  // table as OCF" saves the .ocf.zip from the page (the server in the page builds it, nothing leaves the browser),
  // and the view's own "Download OCF package" saves the same package and lists what OCF cannot carry.
  const capPath = path.join(SHOTS, 'own-with-cap-table.json');
  writeFileSync(capPath, JSON.stringify({
    ...exported,
    capTable: {
      holders: [
        { id: 'f1', name: 'Ada Founder', kind: 'founder', shares: 6000000 },
        { id: 'i1', name: 'Seed Fund', kind: 'investor', shares: 1000000, preferred: { invested: 1500000, series: 'Seed', multiple: 1 }, proRataPct: 100 },
      ],
      optionsGranted: 300000,
      optionPoolAvailable: 700000,
      safes: [{ id: 's1', investor: 'Angel', amount: 250000, cap: 10000000, kind: 'post-money' }],
      round: null,
    },
  }));
  await opNavigate(() => op.locator('#own-import').setInputFiles(capPath), 'own');
  // A download that never comes is reported in the checks below, not thrown: the steps after them still run.
  const downloadOf = (click) => Promise.all([op.waitForEvent('download', { timeout: 30000 }), click()]).then(([d]) => d, (err) => ({ missing: String(err).slice(0, 200), suggestedFilename: () => '' }));
  const zipOf = async (d, name) => {
    if (d.missing) return { error: d.missing };
    const where = path.join(SHOTS, name);
    await d.saveAs(where);
    try {
      return readZip(readFileSync(where));
    } catch (err) {
      return { error: String(err) };
    }
  };
  const ocfDownload = await downloadOf(() => op.locator('#own-ocf').click({ timeout: 10000 }));
  const pkg = await zipOf(ocfDownload, 'own-cap-table.ocf.zip');
  const json = (name) => {
    try {
      return JSON.parse(pkg[name] ?? 'null');
    } catch {
      return null;
    }
  };
  const manifest = json('Manifest.ocf.json');
  const md5ok = manifest ? ['stakeholders_files', 'stock_classes_files', 'stock_plans_files', 'transactions_files'].every((k) => manifest[k]?.length === 1 && createHash('md5').update(pkg[manifest[k][0].filepath.replace(/^\.\//, '')] ?? '', 'utf8').digest('hex') === manifest[k][0].md5) : false;
  const people = (json('Stakeholders.ocf.json')?.items ?? []).map((x) => x.name?.legal_name);
  const classes = (json('StockClasses.ocf.json')?.items ?? []).map((x) => `${x.name}:${x.class_type}`);
  const tx = json('Transactions.ocf.json')?.items ?? [];
  const ownOcfStatus = await op.locator('#own-status').innerText();
  const ownOcfView = await ov().locator('#ocf-export').waitFor({ timeout: 20000 }).then(() => 1, () => 0);
  check(
    'Download the cap table as OCF saves a .ocf.zip: manifest with MD5s, the stakeholders, the Seed class, the SAFE, and what OCF cannot carry (pro rata) in its notes',
    /^acme-robotics-\d{4}-\d{2}-\d{2}\.ocf\.zip$/.test(ocfDownload.suggestedFilename()) && manifest?.file_type === 'OCF_MANIFEST_FILE' && manifest?.ocf_version === '1.2.1' && manifest?.issuer?.legal_name === 'Acme Robotics' && md5ok &&
      ['Ada Founder', 'Seed Fund', 'Angel'].every((n) => people.includes(n)) && classes.includes('Common Stock:COMMON') && classes.includes('Seed:PREFERRED') &&
      tx.some((t) => t.convertible_type === 'SAFE' && t.investment_amount?.amount === '250000') && tx.some((t) => t.object_type === 'TX_EQUITY_COMPENSATION_ISSUANCE' && t.quantity === '300000') &&
      (manifest?.comments ?? []).some((c) => /Not carried: Pro rata rights \(Seed Fund 100%\)/.test(c)) && /Downloaded acme-robotics-.*\.ocf\.zip/.test(ownOcfStatus) && ownOcfView === 1,
    { file: ocfDownload.suggestedFilename(), files: Object.keys(pkg), md5ok, people, classes, tx: tx.length, status: ownOcfStatus, ownOcfView, error: pkg.error },
  );
  await ownIdle();
  const viewDownload = ownOcfView ? await downloadOf(() => tap(op, ov().locator('#ocf-export'))) : { missing: 'no Download OCF package button in the view', suggestedFilename: () => '' };
  const viewPkg = await zipOf(viewDownload, 'view-cap-table.ocf.zip');
  const viewNotes = ownOcfView ? await ov().locator('#ocf-export-notes .ocf-preview').innerText({ timeout: 20000 }).catch(() => '') : '';
  check(
    "the view's Download OCF package saves the same package from the browser and lists what OCF cannot carry and what it filled in",
    viewDownload.suggestedFilename() === ocfDownload.suggestedFilename() && Object.keys(viewPkg).join() === Object.keys(pkg).join() && viewPkg['Stakeholders.ocf.json'] === pkg['Stakeholders.ocf.json'] && viewPkg['StockClasses.ocf.json'] === pkg['StockClasses.ocf.json'] && viewPkg['Transactions.ocf.json'] === pkg['Transactions.ocf.json'] &&
      !viewPkg.error && /Not carried by OCF/.test(viewNotes) && /Pro rata rights \(Seed Fund 100%\)/.test(viewNotes) && /Filled in/.test(viewNotes) && /formation date/.test(viewNotes),
    { file: viewDownload.suggestedFilename(), files: Object.keys(viewPkg), notes: viewNotes.slice(0, 400), error: viewPkg.error },
  );
  await op.screenshot({ path: path.join(SHOTS, 'own-ocf-export-1280.png'), fullPage: true });

  // The sample is still there, with its simulated assistant; the own company survives the visit.
  await opNavigate(() => op.locator('#mode-sample').click(), 'sample');
  const backToSample = { h1: await h1Of(), tryShown: await op.locator('#try').isVisible(), keys: await ownKeys() };
  await opNavigate(() => op.locator('#reset').click(), 'sample');
  const ownAfterReset = await op.evaluate(() => /Acme Robotics/.test(localStorage.getItem('founderkit-demo:my-company/workspace.json') ?? ''));
  await opNavigate(() => op.locator('#mode-own').click(), 'own');
  const ownAgain = await h1Of();
  check(
    'switching to the sample shows Lumen Labs with the simulated assistant; resetting the sample keeps the own company',
    /Lumen Labs/.test(backToSample.h1) && backToSample.tryShown && backToSample.keys.includes('founderkit-demo:my-company/workspace.json') && ownAfterReset && /Acme Robotics/.test(ownAgain),
    { ...backToSample, ownAfterReset, ownAgain },
  );

  // Round 9: this month's numbers from the accounting tool instead of typing them. A QuickBooks Online Profit and
  // Loss and Balance Sheet (synthetic fixtures) are previewed, then saved; a year in one column is refused.
  const finDir = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'code', 'test', 'fixtures', 'financials');
  const finStep = await op.locator('#own li', { hasText: /Or import them/ }).innerText().catch(() => '');
  await op.locator('#own [data-open="runway_simulator"][data-import]').click();
  await ov().locator('#fin-file').waitFor({ state: 'attached', timeout: 20000 });
  await ownIdle();
  const finPanel = ov().locator("details[data-keep='financials']");
  if ((await finPanel.getAttribute('open')) === null) await ov().locator('summary', { hasText: /Import from your accounting tool/ }).click();
  // Reported in the check below, not thrown: the steps after it still run (and say what they found).
  const finPanelWait = await soft('waiting for the import panel to open', ov().locator("details[data-keep='financials'][open]").waitFor({ state: 'attached', timeout: 20000 }));
  await ov().locator('#fin-file').setInputFiles(['qbo-profit-and-loss-year-total.csv'].map((f) => path.join(finDir, f)));
  const finRefused = await ov().locator('.fin-preview').innerText({ timeout: 20000 }).catch(() => '');
  const finRefusedSave = await ov().locator("[data-act='import-financials']").count();
  await ov().locator('#fin-file').setInputFiles(['qbo-profit-and-loss-by-month.csv', 'qbo-balance-sheet-by-month.csv'].map((f) => path.join(finDir, f)));
  await ov().locator('.fin-preview', { hasText: /Using Dec 2026/ }).waitFor({ timeout: 20000 }).catch(() => {});
  const finPreviewText = await ov().locator('.fin-preview').innerText().catch(() => '');
  const finUnsaved = await op.evaluate(() => /"cash":\s*820000\b/.test(localStorage.getItem('founderkit-demo:my-company/workspace.json') ?? ''));
  await ownIdle();
  const finOpenAfter = await finPanel.getAttribute('open');
  if (finOpenAfter === null) await ov().locator('summary', { hasText: /Import from your accounting tool/ }).click();
  await tap(op, ov().locator("[data-act='import-financials']"));
  const finWait = await soft('waiting for the financials import', ov().locator('[data-status]').filter({ hasText: /Imported \d+ numbers for 2026-12/ }).waitFor({ timeout: 20000 }));
  await ownIdle();
  const finSaved = await op
    .waitForFunction(() => [/"cash":\s*662340\.75\b/, /"monthlyRevenue":\s*45000\b/, /"monthlyOpex":\s*67950\.5\b/, /"monthlyPayroll":\s*0\b/, /"grossMarginPct":\s*83\b/].every((re) => re.test(localStorage.getItem('founderkit-demo:my-company/workspace.json') ?? '')), null, { timeout: 20000 })
    .then(() => true, () => false);
  const finTile = await ov().locator('.tile', { hasText: /^\s*Runway/ }).first().innerText().catch(() => '');
  check(
    'own company: a QuickBooks Profit and Loss and Balance Sheet are previewed (before and after, what is left out), then saved; burn 30,600.50, runway 21.6 months; a year in one column is refused',
    /QuickBooks/.test(finStep) && /covers more than one month/.test(finRefused) && finRefusedSave === 0 &&
      /Cash in bank today\s+\$820K\s+\$662K/.test(finPreviewText) && /Gross margin[\s\S]*83%/.test(finPreviewText) && /Fully loaded monthly payroll[\s\S]*\$60K\s+\$0/.test(finPreviewText) &&
      /depreciation/.test(finPreviewText) && /other income 120\.00/.test(finPreviewText) && finOpenAfter !== null && finUnsaved && !finWait && finSaved && /21\.6 months/.test(finTile) && !finPanelWait,
    { finStep, finPanelWait, finOpenAfter, finRefused: finRefused.slice(0, 300), finRefusedSave, finPreviewText: finPreviewText.slice(0, 900), finUnsaved, finWait, finSaved, finTile },
  );

  // Round 10 (a stranger's QA): a gross margin from cost of sales showed as 90.06060606060606 in the field. It is
  // kept to two decimals; the other costs take the cents, so the burn is still the report's net loss (10,280.00).
  const marginPath = path.join(SHOTS, 'pl-margin-90.csv');
  writeFileSync(
    marginPath,
    ['Profit and Loss', 'Synthetic Co', '"December 1-31, 2026"', '', ',Total', 'Income', 'Subscription revenue,"33,000.00"', 'Total Income,"$33,000.00"', 'Cost of Goods Sold', 'Hosting,"3,280.00"', 'Total Cost of Goods Sold,"$3,280.00"', 'Gross Profit,"$29,720.00"', 'Expenses', 'Total Payroll Expenses,"$36,000.00"', 'Rent,"4,000.00"', 'Total Expenses,"$40,000.00"', 'Net Operating Income,"-$10,280.00"', 'Net Income,"-$10,280.00"', ''].join('\n'),
  );
  await ownIdle();
  if ((await finPanel.getAttribute('open')) === null) await ov().locator('summary', { hasText: /Import from your accounting tool/ }).click();
  await ov().locator('#fin-file').setInputFiles(marginPath);
  const marginPreview = await ov().locator('.fin-preview', { hasText: /Gross margin/ }).innerText({ timeout: 20000 }).catch(() => '');
  await ownIdle();
  if ((await finPanel.getAttribute('open')) === null) await ov().locator('summary', { hasText: /Import from your accounting tool/ }).click();
  await tap(op, ov().locator("[data-act='import-financials']"));
  const marginWait = await soft('waiting for the margin import', ov().locator('[data-status]').filter({ hasText: /Imported \d+ numbers for 2026-12/ }).waitFor({ timeout: 20000 }));
  await ownIdle();
  const marginField = await soft(
    'waiting for the gross margin field',
    viewFrame(op).waitForFunction(() => document.querySelector("input[data-s='runway'][data-k='grossMarginPct']")?.value === '90.06', null, { timeout: 20000 }),
  );
  const marginShown = await ov().locator("input[data-s='runway'][data-k='grossMarginPct']").inputValue().catch(() => '');
  const marginStored = await op.evaluate(() => {
    const r = JSON.parse(localStorage.getItem('founderkit-demo:my-company/workspace.json') ?? '{}').runway ?? {};
    return { grossMarginPct: r.grossMarginPct, monthlyOpex: r.monthlyOpex, monthlyPayroll: r.monthlyPayroll, monthlyRevenue: r.monthlyRevenue };
  });
  check(
    'an imported gross margin is stored and shown with two decimals (90.06, not 90.0606...); the other costs take the cents, so the burn is still the net loss',
    /Gross margin[\s\S]*90\.06%/.test(marginPreview) && !/90\.060/.test(marginPreview) && !marginWait && !marginField && marginShown === '90.06' &&
      marginStored.grossMarginPct === 90.06 && marginStored.monthlyOpex === 39999.8 && marginStored.monthlyRevenue === 33000 &&
      // Burn = other costs + payroll - revenue x margin = costs - revenue = 43,280 - 33,000.
      Math.round((marginStored.monthlyOpex + marginStored.monthlyPayroll - (marginStored.monthlyRevenue * marginStored.grossMarginPct) / 100) * 100) / 100 === 10280,
    { marginPreview: marginPreview.slice(0, 600), marginWait, marginField, marginShown, marginStored },
  );

  // Round 17 (menu in round 19): the SaaS metrics from a Stripe subscriptions export (synthetic fixture, worked by hand in
  // code/test/stripe.test.ts). Several currencies are refused with no save button; the subscriptions export is
  // previewed (MRR 610.00, 7 customers from June on), then saved into the metrics.
  const stripeDir = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'code', 'test', 'fixtures', 'stripe');
  const stripeStep = await op.locator('#own li', { hasText: /Bill through Stripe, Paddle, Lemon Squeezy, Polar, Recurly or RevenueCat/ }).innerText().catch(() => '');
  await ownIdle();
  await op.locator('#own [data-import="stripe"]').click();
  await ov().locator('#sub-file').waitFor({ state: 'attached', timeout: 20000 });
  await ownIdle();
  const stripePanel = ov().locator("details[data-keep='subscriptions']");
  if ((await stripePanel.getAttribute('open')) === null) await ov().locator('summary', { hasText: /Import from your billing system/ }).click();
  const stripePanelWait = await soft('waiting for the Stripe panel to open', ov().locator("details[data-keep='subscriptions'][open]").waitFor({ state: 'attached', timeout: 20000 }));
  await ov().locator('#sub-file').setInputFiles(path.join(stripeDir, 'multi-currency.csv'));
  const stripeRefused = await ov().locator('#sub-preview .fin-preview').innerText({ timeout: 20000 }).catch(() => '');
  const stripeRefusedSave = await ov().locator("[data-act='import-subscriptions']").count();
  await ov().locator('#sub-file').setInputFiles(path.join(stripeDir, 'subscriptions.csv'));
  await ov().locator('#sub-preview .fin-preview', { hasText: /MRR \$610\.00/ }).waitFor({ timeout: 20000 }).catch(() => {});
  const stripePreviewText = await ov().locator('#sub-preview .fin-preview').innerText().catch(() => '');
  await ownIdle();
  if ((await stripePanel.getAttribute('open')) === null) await ov().locator('summary', { hasText: /Import from your billing system/ }).click();
  await tap(op, ov().locator("[data-act='import-subscriptions']"));
  const stripeWait = await soft('waiting for the Stripe import', ov().locator('[data-status]').filter({ hasText: /Imported \d+ metrics? for \d{4}-\d{2}/ }).waitFor({ timeout: 20000 }));
  await ownIdle();
  const stripeSaved = await op
    .waitForFunction(() => {
      const m = JSON.parse(localStorage.getItem('founderkit-demo:my-company/workspace.json') ?? '{}').metrics ?? {};
      return m.mrr === 610 && m.customers === 7;
    }, null, { timeout: 20000 })
    .then(() => true, () => false);
  check(
    'own company: a Stripe subscriptions export is previewed (MRR roll-forward, before and after, what is left out), then saved into the metrics; several currencies are refused',
    /Stripe, Paddle, Lemon Squeezy, Polar, Recurly or RevenueCat/.test(stripeStep) && /USD \(2\), EUR \(1\)/.test(stripeRefused) && stripeRefusedSave === 0 && /MRR \$610\.00/.test(stripePreviewText) &&
      /Customers[\s\S]*7/.test(stripePreviewText) && /trialing/.test(stripePreviewText) && !stripePanelWait && !stripeWait && stripeSaved,
    { stripeStep: stripeStep.slice(0, 200), stripePanelWait, stripeRefused: stripeRefused.slice(0, 300), stripeRefusedSave, stripePreviewText: stripePreviewText.slice(0, 900), stripeWait, stripeSaved },
  );

  // Round 19: the same panel for Paddle, Lemon Squeezy, Polar and Recurly: each button opens it with that source
  // chosen; the synthetic reports (worked by hand in code/test/subscriptions.vendors.test.ts,
  // subscriptions.polar.test.ts and subscriptions.recurly.test.ts) are previewed and saved. Polar comes after Lemon
  // Squeezy so its save (717, 9) differs from the one before it. Recurly's export has no coupon column, so it needs
  // list prices chosen first.
  for (const [which, fixtureDir, shown, fixedMrr, fixedCustomers, note] of [
    ['paddle', 'paddle', /Paddle subscriptions/, 717, 9, /recurring discount/],
    ['lemonsqueezy', 'lemonsqueezy', /Lemon Squeezy subscriptions/, 570, 6, /updated_at/],
    ['polar', 'polar', /Polar subscriptions/, 717, 9, /discount in force today/],
    // Recurly's fixture ends in June 2026, and the demo picks the latest complete month at today's date: its MRR
    // and customers move month to month, so they are read from the preview line (below) rather than fixed.
    ['recurly', 'recurly', /Recurly subscriptions/, null, null, /before any coupon discount/],
    ['revenuecat', 'revenuecat', /RevenueCat subscriptions/, null, null, /price_in_purchased_currency/],
  ]) {
    const dir = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'code', 'test', 'fixtures', fixtureDir);
    await ownIdle();
    await op.locator(`#own [data-import="${which}"]`).click();
    await ov().locator('#sub-file').waitFor({ state: 'attached', timeout: 20000 });
    await ownIdle();
    const chosen = await ov().locator('#sub-source').inputValue().catch(() => '');
    const subPanel = ov().locator("details[data-keep='subscriptions']");
    if ((await subPanel.getAttribute('open')) === null) await ov().locator('summary', { hasText: /Import from your billing system/ }).click();
    if (which === 'recurly') await ov().locator('#sub-coupons').selectOption('list-price');
    await ov().locator('#sub-file').setInputFiles(path.join(dir, 'subscriptions.csv'));
    const preview0 = ov().locator('#sub-preview .fin-preview');
    if (fixedMrr === null) await preview0.filter({ hasText: shown }).waitFor({ timeout: 20000 }).catch(() => {});
    else await preview0.filter({ hasText: new RegExp(`MRR \\$${fixedMrr.toFixed(2).replace('.', '\\.')}`) }).waitFor({ timeout: 20000 }).catch(() => {});
    const text = await preview0.innerText().catch(() => '');
    let mrr = fixedMrr;
    let customers = fixedCustomers;
    if (mrr === null) {
      const got = /MRR \$([\d,]+\.\d\d)[^\n]*; (\d+) customers?/.exec(text);
      if (got) {
        mrr = Number(got[1].replace(/,/g, ''));
        customers = Number(got[2]);
      } else {
        mrr = NaN;
        customers = NaN;
      }
    }
    const mrrRe = new RegExp(`MRR \\$${Number.isFinite(mrr) ? mrr.toFixed(2).replace('.', '\\.') : '__never__'}`);
    const amountHidden = await ov().locator('#sub-amount').isHidden().catch(() => false);
    await ownIdle();
    if ((await subPanel.getAttribute('open')) === null) await ov().locator('summary', { hasText: /Import from your billing system/ }).click();
    await tap(op, ov().locator("[data-act='import-subscriptions']"));
    const waited = await soft(`waiting for the ${which} import`, ov().locator('[data-status]').filter({ hasText: /Imported \d+ metrics? for \d{4}-\d{2}/ }).waitFor({ timeout: 20000 }));
    await ownIdle();
    const saved = await op
      .waitForFunction(([m0, c0]) => {
        const m = JSON.parse(localStorage.getItem('founderkit-demo:my-company/workspace.json') ?? '{}').metrics ?? {};
        return m.mrr === m0 && m.customers === c0;
      }, [mrr, customers], { timeout: 20000 })
      .then(() => true, () => false);
    check(
      `own company: the ${which} button opens the import panel with that source chosen; its report is previewed (MRR, before and after, what is left out, the source's notes), then saved into the metrics`,
      chosen === which && shown.test(text) && mrrRe.test(text) && note.test(text) && /Not imported/.test(text) && amountHidden && !waited && saved,
      { which, chosen, text: text.slice(0, 900), amountHidden, waited, saved },
    );
  }

  // The own-company page at 390 and 1280 px, light and dark: no sideways scroll, the storage note readable.
  const ownLayouts = {};
  for (const [w, h] of [[390, 844], [1280, 900]]) {
    for (const scheme of ['light', 'dark']) {
      await op.setViewportSize({ width: w, height: h });
      await op.emulateMedia({ colorScheme: scheme });
      await opNavigate(() => op.reload(), 'own');
      await openOwn('investor_update', '#upd-highlights');
      await settle(op);
      ownLayouts[`${w}-${scheme}`] = await op.evaluate(() => {
        const lum = (c) => {
          const [r, g, b] = (c.match(/[\d.]+/g) || []).slice(0, 3).map((v) => {
            const x = Number(v) / 255;
            return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4;
          });
          return 0.2126 * r + 0.7152 * g + 0.0722 * b;
        };
        const ratio = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((m, n) => n - m); return (x + 0.05) / (y + 0.05); };
        const note = document.getElementById('own-note');
        const steps = document.getElementById('own');
        const boxes = [note, steps, document.getElementById('mode-own'), document.getElementById('own-export')].map((el) => el.getBoundingClientRect());
        return {
          overflow: document.documentElement.scrollWidth - window.innerWidth,
          inside: boxes.every((b) => b.left >= 0 && b.right <= window.innerWidth + 0.5 && b.width > 0),
          noteContrast: Math.round(ratio(getComputedStyle(note).color, getComputedStyle(note).backgroundColor) * 10) / 10,
          mutedContrast: Math.round(ratio(getComputedStyle(steps.querySelector('.muted')).color, getComputedStyle(steps).backgroundColor) * 10) / 10,
          viewTheme: null,
        };
      });
      ownLayouts[`${w}-${scheme}`].viewTheme = await ov().locator('html').getAttribute('data-theme');
      await op.screenshot({ path: path.join(SHOTS, `own-${w}-${scheme}.png`), fullPage: true });
    }
  }
  check(
    'the own-company page fits 390 and 1280 px in light and dark: no sideways scroll, the storage note and steps readable',
    Object.entries(ownLayouts).every(([k, l]) => l.overflow <= 0 && l.inside && l.noteContrast >= 4.5 && l.mutedContrast >= 4.5 && l.viewTheme === k.split('-')[1]),
    ownLayouts,
  );
  await ownCtx.close();

  // Round 10 (a stranger's QA): "Import from QuickBooks, Xero or a CSV" did nothing when clicked before the view
  // had loaded (about 0.45 s after load), and later opened the Runway tab with the import section closed, its
  // heading at y=1361 below a 900 px phone screen and the focus on the page. Now a click before the view is ready
  // is held (and said), then done; either way the section opens, in sight, with the focus on its file input.
  const importAt = async (width, clickAt, viewDelay, needFocus) => {
    const ic = await browser.newContext({ viewport: { width, height: 900 } });
    try {
      const ip = await ic.newPage();
      ip.on('pageerror', (e) => errors.push(`import at ${clickAt} ms: ${String(e)}`));
      // Holding the view's app.html back keeps the page between "buttons on screen" and "view ready" for a while, so
      // the early click lands in that window however fast this machine is (a phone on a slow network lives there).
      if (viewDelay) await ip.route(/\/app(\.html)?(\?|#|$)/, async (r) => {
        await new Promise((resolve) => setTimeout(resolve, viewDelay));
        await r.continue();
      });
      await ip.goto(new URL('?mode=own', url).href, { waitUntil: 'commit' });
      const button = ip.locator('#own [data-open="runway_simulator"][data-import]');
      // On screen once host.js has shown the own-company steps; the click goes in at `clickAt` ms or then, if later.
      await button.waitFor({ state: 'visible', timeout: 30000 });
      await ip.waitForFunction((t) => performance.now() >= t, clickAt, { timeout: 30000 });
      const at = await ip.evaluate(() => ({ ms: Math.round(performance.now()), ready: document.body.dataset.ready === '1' }));
      await button.click({ force: true, timeout: 10000 });
      const held = await ip.evaluate(() => ({ said: document.getElementById('held')?.textContent ?? '', busy: document.querySelector('[data-import]')?.getAttribute('aria-busy') ?? null }));
      await ip.waitForSelector('body[data-ready="1"]', { timeout: 60000 });
      // The view's frame has its src once the page is ready.
      const opened = await soft(
        'waiting for the import section to open with the focus on its file input',
        viewFrame(ip).waitForFunction(() => document.querySelector("details[data-keep='financials']")?.open === true && document.activeElement?.id === 'fin-file', null, { timeout: needFocus ? 30000 : 5000 }),
      );
      await settle(ip);
      const f = viewFrame(ip);
      const inView = f ? await f.evaluate(() => { const d = document.querySelector("details[data-keep='financials']"); const r = d?.querySelector('summary')?.getBoundingClientRect(); return { open: d?.open ?? null, focus: document.activeElement?.id ?? '', frameHasFocus: document.hasFocus(), top: r?.top ?? null, bottom: r?.bottom ?? null, title: document.title }; }) : null;
      const page = await ip.evaluate(() => ({ frameTop: document.getElementById('view').getBoundingClientRect().top, innerHeight, pageFocus: document.activeElement?.id ?? '', heldAfter: document.getElementById('held')?.textContent ?? '' }));
      const y = inView?.top == null ? null : Math.round(page.frameTop + inView.top);
      await ip.screenshot({ path: path.join(SHOTS, `import-click-${clickAt}ms-${width}.png`) });
      return { at, held, opened, ...inView, ...page, y, onScreen: y !== null && y >= 0 && page.frameTop + inView.bottom <= page.innerHeight };
    } finally {
      await ic.close();
    }
  };
  // The held click is done by the page later, outside the visitor's click: the page hands the focus to the view's
  // frame (pageFocus), and run alone this browser then focuses the file input too, but inside this long check the
  // frame (another process) did not receive it after a click done that way (logs/2026-12-20-r10-import-race.md).
  // So the focus is asserted for the direct click below, and only reported (focus, frameHasFocus) here.
  const early = await importAt(1280, 400, 2000, false);
  check(
    'own company, 1280 px: "Import from QuickBooks, Xero or a CSV" clicked at 0.4 s, before the view has loaded, is held (said on screen) and then opens the import section in sight',
    !early.at.ready && /Loading the view/.test(early.held.said) && early.held.busy === 'true' && early.open === true && early.pageFocus === 'view' && early.onScreen && early.heldAfter === '' && /^Runway/.test(early.title ?? ''),
    early,
  );
  const later = await importAt(390, 1400, 0, true);
  check(
    'own company, 390 px: the import button clicked at 1.4 s opens the import section, scrolls it onto the screen and focuses its file input',
    !later.opened && later.open === true && later.focus === 'fin-file' && later.pageFocus === 'view' && later.onScreen && /^Runway/.test(later.title ?? ''),
    later,
  );

  // A link opens own-company mode directly (the landing page links to ?mode=own); choosing the sample from there
  // drops the parameter, so the choice sticks.
  const linkCtx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const lp = await linkCtx.newPage();
  lp.on('pageerror', (e) => errors.push(`link: ${String(e)}`));
  await lp.goto(new URL('?mode=own', url).href);
  await lp.waitForSelector('body[data-ready="1"]', { timeout: 60000 });
  const viaLink = await lp.evaluate(() => ({ mode: document.body.dataset.mode, pressed: document.getElementById('mode-own')?.getAttribute('aria-pressed'), stored: localStorage.getItem('founderkit-mode') }));
  await lp.evaluate(() => {
    window.fkCheckOldDocument = true;
  });
  await lp.locator('#mode-sample').click();
  await lp.waitForFunction(() => !window.fkCheckOldDocument && document.body?.dataset.ready === '1', null, { timeout: 60000 });
  const afterChoice = await lp.evaluate(() => ({ mode: document.body.dataset.mode, search: location.search }));
  check('?mode=own opens "Use my own company" directly; choosing the sample from there sticks', viaLink.mode === 'own' && viaLink.pressed === 'true' && viaLink.stored === 'own' && afterChoice.mode === 'sample' && afterChoice.search === '', { viaLink, afterChoice });
  await linkCtx.close();

  // Phones, both modes: every control on the page and in the view is a 44 px touch target (a link inside a
  // sentence is exempt, WCAG 2.5.8; the file input is reached through its label), and every visible part of
  // the page sits in a landmark (axe "region": the demo notes were <aside role=note>, which is no landmark).
  const smallTargets = () => {
    const out = [];
    for (const el of document.querySelectorAll('a[href], button, input, select, textarea, summary, [role=button], [role=tab], [tabindex]:not([tabindex="-1"])')) {
      const r = el.getBoundingClientRect();
      const st = getComputedStyle(el);
      if (r.width === 0 || r.height === 0 || st.visibility === 'hidden' || el.closest('[hidden]')) continue;
      if (el.tagName === 'A' && st.display === 'inline') continue;
      if (el.tagName === 'INPUT' && /^(file|checkbox|radio)$/.test(el.type) && el.closest('label')) continue;
      if (r.width < 44 || r.height < 44) out.push(`${el.tagName.toLowerCase()}${el.id ? '#' + el.id : ''} "${(el.getAttribute('aria-label') || el.textContent || '').trim().slice(0, 24)}" ${Math.round(r.width)}x${Math.round(r.height)}`);
    }
    return out;
  };
  const outsideLandmarks = () =>
    [...document.body.children]
      .filter((el) => !/^(SCRIPT|TEMPLATE|NOSCRIPT)$/.test(el.tagName) && !el.hidden && el.getClientRects().length > 0)
      .filter((el) => {
        const role = el.getAttribute('role');
        if (role) return !/^(banner|main|contentinfo|complementary|navigation|region|search|form)$/.test(role);
        return !/^(HEADER|MAIN|FOOTER|ASIDE|NAV)$/.test(el.tagName);
      })
      .map((el) => `${el.tagName.toLowerCase()}#${el.id}${el.getAttribute('role') ? ` role=${el.getAttribute('role')}` : ''}`);
  const phoneTargets = {};
  for (const mode of ['sample', 'own']) {
    const pc = await browser.newContext({ viewport: { width: 390, height: 844 } });
    const pp = await pc.newPage();
    pp.on('pageerror', (e) => errors.push(`phone ${mode}: ${String(e)}`));
    await pp.goto(new URL(mode === 'own' ? '?mode=own' : './', url).href);
    await pp.waitForSelector('body[data-ready="1"]', { timeout: 60000 });
    await pp.frameLocator('#view').locator('#app header h1').waitFor({ timeout: 30000 });
    // On screen first: Chrome holds animation frames in an off-screen cross-origin frame, and settle waits on them.
    await pp.locator('#view').scrollIntoViewIfNeeded();
    await settle(pp);
    const vf = viewFrame(pp);
    phoneTargets[mode] = {
      small: [...(await pp.evaluate(smallTargets)), ...(vf ? (await vf.evaluate(smallTargets)).map((x) => `view: ${x}`) : ['view frame not found'])],
      outside: await pp.evaluate(outsideLandmarks),
    };
    await pc.close();
  }
  check(
    'at 390 px every control on the page and in the view is at least 44 px, sample and own company',
    phoneTargets.sample.small.length === 0 && phoneTargets.own.small.length === 0,
    { sample: phoneTargets.sample.small.slice(0, 12), own: phoneTargets.own.small.slice(0, 12) },
  );
  check(
    'every visible part of the page is inside a landmark, sample and own company',
    phoneTargets.sample.outside.length === 0 && phoneTargets.own.outside.length === 0,
    { sample: phoneTargets.sample.outside, own: phoneTargets.own.outside },
  );

  check('no request leaves the site', foreign.length === 0, foreign);
  check('no page errors', errors.length === 0, errors.slice(0, 5));
} finally {
  await browser.close();
  server?.close();
}

const failed = results.filter((r) => !r.pass);
console.log(JSON.stringify({ url, shots: SHOTS, passed: results.length - failed.length, failed: failed.length, results }, null, 1));
process.exit(failed.length ? 1 : 0);
