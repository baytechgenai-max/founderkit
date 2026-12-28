#!/usr/bin/env node
/**
 * Headless-Chrome interaction checks for the built view (frontend/dist/app.html).
 *
 * Runs the demo build (no MCP host needed) and checks the behaviour unit tests cannot see:
 *   - click-swallow: commit a field by clicking a tab / another field in one motion
 *   - Tab flow: type and Tab through the runway assumptions without losing focus
 *   - live region: one persistent node; repeated and view-change messages are announced
 *   - keyboard: overview cards reachable and operable; Enter-to-add on the investor form
 *   - layouts: every registered profile renders; one-pager shows every brief
 *   - responsive: no horizontal page overflow at 320/390/768 px, light and dark (+ screenshots)
 *   - long text: 80-character names with no spaces never widen the page; the empty cap table keeps its
 *     editor open and focused after its first shareholder
 *   - axe-core (optional): pass --axe /path/to/axe.min.js
 *
 * Usage (Node 20 needs the WebSocket flag; Node 22+ does not):
 *   node --experimental-websocket frontend/scripts/browser-check.mjs [--port 9513] [--axe path] [--shots dir] [--only a,b]
 *
 * Prints one JSON report on stdout and exits non-zero if a check fails.
 * Uses a throwaway --user-data-dir and installs nothing.
 */
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const flag = (name, fallback) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : fallback;
};
const PORT = Number(flag('--port', '9513'));
const AXE = flag('--axe', process.env.AXE_PATH);
const SHOTS = flag('--shots', path.join(os.tmpdir(), 'fk-ui-shots'));
const ONLY = flag('--only', '')
  .split(',')
  .filter(Boolean);
const APP = pathToFileURL(path.resolve(here, '..', 'dist', 'app.html')).href;
const CHROME = flag('--chrome', '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
/**
 * Waits are on events, not on the clock (2026-12-19, logs/2026-12-19-r4-flaky.md): after an action the
 * checks wait for the view's queued work (`flush`) or for the state they expect (`until`). A state that
 * never comes fails at this ceiling, which is for hangs, not a speed limit (the machine may be loaded far
 * past its core count). The only fixed pause left is a pointer press held for a human-length 120 ms, which
 * is the input being simulated, not a wait for the view.
 */
const WAIT_CEILING_MS = 30_000;

// ---------------------------------------------------------------------------
// Minimal CDP client (flattened sessions over the browser socket)
// ---------------------------------------------------------------------------

class Cdp {
  constructor(url) {
    this.ws = new WebSocket(url);
    this.id = 0;
    this.pending = new Map();
    this.listeners = [];
    this.ws.onmessage = (ev) => {
      const msg = JSON.parse(ev.data);
      if (msg.id && this.pending.has(msg.id)) {
        const { resolve, reject } = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        if (msg.error) reject(new Error(`${msg.error.message} ${msg.error.data ?? ''}`));
        else resolve(msg.result);
      } else if (msg.method) {
        for (const l of this.listeners) l(msg);
      }
    };
    this.ready = new Promise((resolve, reject) => {
      this.ws.onopen = resolve;
      this.ws.onerror = reject;
    });
  }
  send(method, params = {}, sessionId) {
    const id = ++this.id;
    this.ws.send(JSON.stringify({ id, method, params, sessionId }));
    return new Promise((resolve, reject) => this.pending.set(id, { resolve, reject }));
  }
  close() {
    this.ws.close();
  }
}

async function launch() {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'fk-ui-chrome-'));
  const proc = spawn(
    CHROME,
    [
      '--headless=new',
      `--remote-debugging-port=${PORT}`,
      `--user-data-dir=${dir}`,
      '--no-first-run',
      '--no-default-browser-check',
      '--disable-gpu',
      '--use-mock-keychain',
      '--password-store=basic',
      '--allow-file-access-from-files',
      'about:blank',
    ],
    { stdio: ['ignore', 'ignore', 'pipe'] },
  );
  const exited = new Promise((resolve) => proc.on('exit', resolve));
  // Chrome prints its DevTools address on stderr once CDP is listening.
  const wsUrl = await new Promise((resolve, reject) => {
    let err = '';
    proc.stderr.on('data', (chunk) => {
      err = (err + chunk.toString('utf8')).slice(-8000);
      const m = /DevTools listening on (ws:\/\/\S+)/.exec(err);
      if (m) resolve(m[1]);
    });
    proc.on('exit', (code, signal) => reject(new Error(`Chrome exited (${signal ?? code}) before opening CDP on port ${PORT}`)));
  });
  const cdp = new Cdp(wsUrl);
  await cdp.ready;
  return {
    cdp,
    async stop() {
      cdp.close();
      proc.kill('SIGTERM');
      await exited;
      try {
        rmSync(dir, { recursive: true, force: true });
      } catch {
        // best effort
      }
    },
  };
}

async function openPage(cdp) {
  const { targetId } = await cdp.send('Target.createTarget', { url: 'about:blank' });
  const { sessionId } = await cdp.send('Target.attachToTarget', { targetId, flatten: true });
  const s = (method, params) => cdp.send(method, params, sessionId);
  await s('Page.enable');
  await s('Runtime.enable');
  await s('Accessibility.enable');
  const errors = [];
  cdp.listeners.push((msg) => {
    if (msg.sessionId !== sessionId) return;
    if (msg.method === 'Runtime.exceptionThrown') errors.push(msg.params.exceptionDetails?.exception?.description ?? 'exception');
  });
  const page = {
    errors,
    send: s,
    async eval(expression) {
      const r = await s('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
      if (r.exceptionDetails) throw new Error(`${r.exceptionDetails.exception?.description ?? r.exceptionDetails.text}\n in: ${expression.slice(0, 200)}`);
      return r.result.value;
    },
    async viewport(width, height = 900, dark = false) {
      await s('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: width < 600 });
      await s('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: dark ? 'dark' : 'light' }] });
    },
    async goto(query = '', hash = '') {
      // Force a real navigation even when only the hash changes.
      await s('Page.navigate', { url: 'about:blank' });
      await s('Page.navigate', { url: `${APP}${query}${hash}` });
      await page.until(`render of ${query}${hash}`, `document.readyState === 'complete' && location.href.startsWith(${JSON.stringify(APP)}) && !!document.querySelector('#app header, #app main, #app footer')`);
      await page.flush();
    },
    /** Waits in the page until `expression` is truthy and returns it; fails at WAIT_CEILING_MS. */
    async until(label, expression) {
      const end = performance.now() + WAIT_CEILING_MS;
      let last;
      while (performance.now() < end) {
        // The poll runs in the page; it is retried only if a navigation replaced the page under it.
        const r = await page
          .eval(`new Promise((resolve) => {
            const end = performance.now() + ${WAIT_CEILING_MS};
            const tick = () => { let v; try { v = (${expression}); } catch (e) { v = ''; }
              if (v) resolve({ v }); else if (performance.now() > end) resolve({ late: String(v) }); else setTimeout(tick, 10); };
            tick();
          })`)
          .catch((err) => ({ late: String(err?.message ?? err) }));
        if ('v' in r) return r.v;
        last = r.late;
      }
      throw new Error(`no ${label} within ${WAIT_CEILING_MS / 1000} s (last: ${last})`);
    },
    /**
     * Lets the view finish what the last input queued: its renders run on a zero-delay timer after the
     * event (main.ts), so a zero-delay timer queued now runs after them; then one painted frame.
     */
    async flush() {
      await page.eval(`new Promise((resolve) => setTimeout(() => requestAnimationFrame(() => resolve(true)), 0))`);
    },
    /** Waits for the live region to speak (announce() fills it on a timer after clearing it). */
    async announced() {
      await page.until('announcement', `document.getElementById('live')?.textContent`);
    },
    async center(selector) {
      const r = await page.eval(`(() => { const el = document.querySelector(${JSON.stringify(selector)}); if (!el) return null;
        el.scrollIntoView({ block: 'center' }); const b = el.getBoundingClientRect(); return { x: b.x + b.width / 2, y: b.y + b.height / 2 }; })()`);
      if (!r) throw new Error(`no element ${selector}`);
      return r;
    },
    /** A real pointer click with a human-length press, so blur/change land between down and up. */
    async click(selector, holdMs = 120) {
      const { x, y } = await page.center(selector);
      await s('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y });
      await s('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', clickCount: 1 });
      await sleep(holdMs); // the press itself (simulated input), not a wait for the view
      await s('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', clickCount: 1 });
      await page.flush();
    },
    async type(text) {
      await s('Input.insertText', { text });
    },
    async key(key, code = key, keyCode = 0, modifiers = 0) {
      await s('Input.dispatchKeyEvent', { type: 'rawKeyDown', key, code, windowsVirtualKeyCode: keyCode, modifiers });
      if (key === 'Enter') await s('Input.dispatchKeyEvent', { type: 'char', key, text: '\r', windowsVirtualKeyCode: 13 });
      await s('Input.dispatchKeyEvent', { type: 'keyUp', key, code, windowsVirtualKeyCode: keyCode, modifiers });
      await page.flush();
    },
    async selectAll(selector) {
      await page.eval(`(() => { const el = document.querySelector(${JSON.stringify(selector)}); el.focus(); el.select?.(); })()`);
    },
    async shot(name) {
      mkdirSync(SHOTS, { recursive: true });
      const { data } = await s('Page.captureScreenshot', { format: 'png', captureBeyondViewport: true });
      const file = path.join(SHOTS, `${name}.png`);
      writeFileSync(file, Buffer.from(data, 'base64'));
      return file;
    },
    /** Name, description and invalid state of one element, from Chrome's accessibility tree. */
    async ax(selector) {
      const { result } = await s('Runtime.evaluate', { expression: `document.querySelector(${JSON.stringify(selector)})` });
      if (!result.objectId) throw new Error(`no element ${selector}`);
      const { nodes } = await s('Accessibility.getPartialAXTree', { objectId: result.objectId, fetchRelatives: false });
      const node = nodes.find((n) => !n.ignored) ?? nodes[0];
      const prop = (name) => node?.properties?.find((p) => p.name === name)?.value?.value;
      return { name: node?.name?.value ?? '', description: node?.description?.value ?? '', invalid: [true, 'true'].includes(prop('invalid')) };
    },
  };
  return page;
}

// ---------------------------------------------------------------------------
// Checks
// ---------------------------------------------------------------------------

const results = [];
const check = (name, pass, detail) => results.push({ name, pass: !!pass, detail });

const activeView = `document.querySelector('[data-nav] .on')?.dataset.view ?? null`;
const activeKey = `(() => { const a = document.activeElement; return a ? (a.dataset?.k ?? a.dataset?.view ?? a.id ?? a.tagName) : null; })()`;

/**
 * Records each time the live region's own content changes to a non-empty text (what a
 * screen reader would announce), and whether the node is still the original one.
 * Mutations elsewhere in the page are ignored.
 */
const liveProbe = `(() => {
  const node = document.getElementById('live');
  window.__liveNode = node;
  window.__live = [];
  if (!node) return;
  new MutationObserver(() => {
    const t = node.textContent ?? '';
    if (t) window.__live.push(t);
  }).observe(node, { subtree: true, childList: true, characterData: true });
})()`;
const liveRead = `({ said: window.__live, sameNode: window.__liveNode === document.getElementById('live') && !!window.__liveNode })`;

async function clickSwallow(page) {
  await page.viewport(1000);
  await page.goto('?ui=classic', '#runway');
  const cash = "input[data-s='runway'][data-k='cash']";
  await page.click(cash);
  await page.selectAll(cash);
  await page.type('2000000');
  await page.click("[data-nav] [data-view='metrics']");
  await page.flush();
  const view = await page.eval(activeView);
  check('click-swallow: committing a field by clicking a tab switches on the first click', view === 'metrics', { view });
  await page.click("[data-nav] [data-view='runway']");
  await page.flush();
  const kept = await page.eval(`document.querySelector(${JSON.stringify(cash)})?.value`);
  check('click-swallow: the committed value survives', kept === '2000000', { kept });

  await page.click(cash);
  await page.selectAll(cash);
  await page.type('2100000');
  await page.click("input[data-s='runway'][data-k='monthlyRevenue']");
  await page.flush();
  const focus = await page.eval(activeKey);
  check('click-swallow: clicking the next field after an edit focuses that field', focus === 'monthlyRevenue', { focus });

  // A button in the view (Add hire) must also act on the first click after an edit.
  await page.eval(`document.querySelector("details[data-keep='runway-plans-hiring']").open = true`);
  const before = await page.eval(`document.querySelectorAll("input[data-l='hires'][data-k='month']").length`);
  await page.click(cash);
  await page.selectAll(cash);
  await page.type('2200000');
  await page.click("button[data-act='add-row'][data-l='hires']");
  await page.flush();
  const after = await page.eval(`document.querySelectorAll("input[data-l='hires'][data-k='month']").length`);
  check('click-swallow: clicking Add hire after an edit adds a row on the first click', after === before + 1, { before, after });
}

async function tabFlow(page) {
  await page.viewport(1000);
  await page.goto('?ui=classic', '#runway');
  const keys = ['cash', 'monthlyRevenue', 'revenueGrowthPct', 'grossMarginPct', 'monthlyPayroll', 'monthlyOpex'];
  await page.click(`input[data-s='runway'][data-k='cash']`);
  const seen = [];
  for (let i = 0; i < keys.length - 1; i++) {
    await page.selectAll(`input[data-s='runway'][data-k='${keys[i]}']`);
    await page.type(String(10 + i));
    await page.key('Tab', 'Tab', 9);
    await page.flush();
    seen.push(await page.eval(activeKey));
  }
  check('tab flow: type then Tab moves through all six runway fields', JSON.stringify(seen) === JSON.stringify(keys.slice(1)), { seen });
  const values = await page.eval(`${JSON.stringify(keys.slice(0, -1))}.map((k) => document.querySelector("input[data-s='runway'][data-k='" + k + "']").value)`);
  check('tab flow: every typed value was kept', JSON.stringify(values) === JSON.stringify(['10', '11', '12', '13', '14']), { values });
}

async function liveRegion(page) {
  await page.viewport(1000);
  await page.goto('?ui=classic', '#runway');
  await page.eval(liveProbe);
  const cash = "input[data-s='runway'][data-k='cash']";
  // Two edits in a row produce the same status text; both must be announced.
  for (const v of ['1000000', '1100000']) {
    await page.click(cash);
    await page.selectAll(cash);
    await page.type(v);
    await page.key('Tab', 'Tab', 9);
    // Let this status be spoken before the next edit replaces it.
    await page.announced();
  }
  await page.click("[data-nav] [data-view='metrics']");
  await page.announced();
  const r = await page.eval(liveRead);
  const repeats = r.said.filter((t) => /not saved|Saved/i.test(t)).length;
  check('live region: the node persists across re-renders', r.sameNode, r);
  check('live region: a repeated status is announced each time', repeats >= 2, { repeats, said: r.said });
  check('live region: switching view is announced', r.said.some((t) => /Metrics/i.test(t)), { said: r.said });
  check('live region: clicking a field does not announce a view change', !r.said.some((t) => /Runway view/.test(t)), { said: r.said });

  // Clearing a number must not silently commit 0; it should say why.
  await page.goto('?ui=classic', '#runway');
  await page.eval(liveProbe);
  await page.click(cash);
  await page.selectAll(cash);
  await page.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 'Backspace', code: 'Backspace', windowsVirtualKeyCode: 8 });
  await page.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Backspace', code: 'Backspace', windowsVirtualKeyCode: 8 });
  await page.key('Tab', 'Tab', 9);
  await page.announced();
  const after = await page.eval(`({ value: document.querySelector(${JSON.stringify(cash)}).value, live: ${liveRead} })`);
  check('empty number: clearing a field keeps the old value and explains', after.value !== '' && after.value !== '0' && after.live.said.length > 0, after);
}

async function keyboard(page) {
  await page.viewport(1000);
  await page.goto('?ui=classic');
  // Tab from the top until an overview card has focus.
  await page.eval(`document.activeElement?.blur()`);
  let found = null;
  for (let i = 0; i < 20 && !found; i++) {
    await page.key('Tab', 'Tab', 9);
    found = await page.eval(`document.activeElement?.classList.contains('card') ? document.activeElement.dataset.view : null`);
  }
  check('keyboard: Tab reaches an overview card', !!found, { found });
  if (found) {
    await page.key('Enter', 'Enter', 13);
    await page.flush();
    check('keyboard: Enter on a card opens its view', (await page.eval(activeView)) === found, { view: await page.eval(activeView) });
  }
  // Arrow keys with a modifier must not switch tabs.
  await page.goto('?ui=classic', '#runway');
  await page.eval(`document.querySelector("[data-nav] [data-view='runway']").focus()`);
  await page.key('ArrowRight', 'ArrowRight', 39, 4 /* meta */);
  check('keyboard: Cmd+Arrow on the tab row is left to the host', (await page.eval(activeView)) === 'runway', {});
  await page.key('ArrowRight', 'ArrowRight', 39);
  check('keyboard: Arrow on the tab row moves to the next tab', (await page.eval(activeView)) === 'captable', {});

  // Enter in the add-investor form adds the investor.
  await page.goto('?ui=classic', '#pipeline');
  const before = await page.eval(`document.querySelectorAll('.inv').length`);
  await page.click('#nv-name');
  await page.type('Keyboard Capital');
  await page.key('Enter', 'Enter', 13);
  await page.flush();
  const after = await page.eval(`document.querySelectorAll('.inv').length`);
  check('keyboard: Enter in the investor name adds the investor', after === before + 1, { before, after });
}

async function layouts(page) {
  await page.viewport(1000);
  await page.goto('?ui=classic');
  const profiles = await page.eval(`[...document.querySelectorAll("[data-act='ui-profile'] option, button[data-act='ui-profile']")].map((o) => o.value || o.textContent)`);
  check('layouts: the layout switch lists the registered profiles', profiles.length >= 1, { profiles });
  for (const id of ['classic', 'briefing', 'one-pager']) {
    await page.goto(`?ui=${id}`, '#runway');
    const ui = await page.eval(`document.body.dataset.ui`);
    check(`layouts: ?ui=${id} renders that profile`, ui === id, { ui });
  }
  await page.goto('?ui=one-pager');
  const sections = await page.eval(`document.querySelectorAll('.op-section').length`);
  check('layouts: one-pager shows a section per briefed view', sections >= 4, { sections });
  // Explicit switch persists and is not overridden by the URL afterwards.
  await page.goto('?ui=one-pager');
  await page.eval(`(() => { const s = document.querySelector("select[data-act='ui-profile']"); s.value = 'briefing'; s.dispatchEvent(new Event('change', { bubbles: true })); })()`);
  await page.flush();
  const switched = await page.eval(`({ ui: document.body.dataset.ui, search: location.search })`);
  check('layouts: choosing a layout applies it and drops ?ui from the URL', switched.ui === 'briefing' && !/ui=/.test(switched.search), switched);
}

/**
 * Every layout, view and panel the audits visit: `[ui, hash, extra query, name]`. The update view, the
 * cap-table panels (term sheet draft, cap table audit, investor returns, founder split), a what-if banner and the
 * empty workspace were added in round 39: they carry their own headings, tables and editors.
 */
const AUDIT_ROUTES = [
  ['classic', '#overview', '', 'overview'],
  ['classic', '#runway', '', 'runway'],
  ['classic', '#captable', '', 'captable'],
  ['classic', '#metrics', '', 'metrics'],
  ['classic', '#pipeline', '', 'pipeline'],
  ['classic', '#update', '', 'update'],
  ['classic', '#captable', '&termsheet', 'captable-termsheet'],
  ['classic', '#captable', '&audit', 'captable-audit'],
  ['classic', '#captable', '&investorreturns', 'captable-investorreturns'],
  ['classic', '#captable', '&foundersplit', 'captable-foundersplit'],
  ['classic', '#captable', '&grantplan', 'captable-grantplan'],
  ['classic', '#runway', '&whatif', 'runway-whatif'],
  ['classic', '#overview', '&empty', 'overview-empty'],
  ['classic', '#pipeline', '&empty', 'pipeline-empty'],
  ['briefing', '#runway', '', 'briefing-runway'],
  ['briefing', '#metrics', '', 'briefing-metrics'],
  ['briefing', '#update', '', 'briefing-update'],
  ['one-pager', '', '', 'one-pager'],
];

async function responsive(page) {
  const out = [];
  for (const dark of [false, true]) {
    for (const width of [320, 390, 768]) {
      await page.viewport(width, 800, dark);
      for (const [ui, hash, extra, name] of AUDIT_ROUTES) {
        await page.goto(`?ui=${ui}${extra}`, hash);
        // Open every disclosure so editors are measured too.
        await page.eval(`document.querySelectorAll('details').forEach((d) => (d.open = true))`);
        await page.flush();
        const o = await page.eval(`({ sw: document.documentElement.scrollWidth, w: window.innerWidth })`);
        const shot = `${name}-${width}-${dark ? 'dark' : 'light'}`;
        const overflow = o.sw > o.w + 1;
        out.push({ name: shot, ...o, overflow });
        if (width !== 768 || ui === 'one-pager') await page.shot(shot);
      }
    }
  }
  const bad = out.filter((x) => x.overflow);
  check('responsive: no horizontal page overflow at 320/390/768, light and dark', bad.length === 0, { bad, shots: SHOTS });
}

/**
 * 80 characters is the longest name the server schemas accept for a company, holder, SAFE or investor. With no
 * spaces those names used to widen the page (a flex or grid item's minimum is its longest word). The real
 * empty-state flow adds a shareholder and an investor through the view; the company name and the cap-table
 * panels have no text field of their own, so their longest text is planted in the rendered element.
 */
async function longText(page) {
  const LONG = 'W'.repeat(80);
  const overflowOf = () => page.eval(`({ sw: document.documentElement.scrollWidth, w: window.innerWidth })`);
  const bad = [];

  await page.viewport(320, 800, false);
  // The empty cap table opens its editor; adding the first shareholder keeps it open and focuses the new row.
  await page.goto('?ui=classic&empty', '#captable');
  const before = await page.eval(`!!document.querySelector("details[data-keep='cap-editors']")?.open`);
  await page.click("[data-act='add-row'][data-l='holders']");
  await page.flush();
  const after = await page.eval(`(() => { const d = document.querySelector("details[data-keep='cap-editors']"); const a = document.activeElement; return { open: !!d?.open, focus: a?.dataset?.k ?? null, list: a?.dataset?.l ?? null, rows: document.querySelectorAll('.row.holder').length }; })()`);
  check('long text: the empty cap table opens its editor, and adding the first shareholder keeps it open with focus on the name', before && after.open && after.focus === 'name' && after.list === 'holders' && after.rows === 1, { before, after });

  // Rename that holder to 80 unbroken characters and give it shares (through the view's own change events).
  for (const [k, value] of [['name', LONG], ['shares', '1000']]) {
    await page.eval(`(() => { const el = document.querySelector("[data-l='holders'][data-i='0'][data-k='${k}']"); el.value = ${JSON.stringify(value)}; el.dispatchEvent(new Event('change', { bubbles: true })); })()`);
    await page.flush();
  }
  for (const [view] of [['captable'], ['overview']]) {
    await page.click(`[data-nav] [data-view='${view}']`);
    await page.flush();
    const o = await overflowOf();
    if (o.sw > o.w + 1) bad.push({ at: `holder name on ${view}`, ...o });
  }
  // The pipeline's add-investor form: an 80-character name and firm with no spaces.
  await page.click("[data-nav] [data-view='pipeline']");
  await page.flush();
  for (const [id, value] of [['nv-name', LONG], ['nv-firm', LONG]]) {
    await page.eval(`(() => { const el = document.getElementById('${id}'); el.value = ${JSON.stringify(value)}; el.dispatchEvent(new Event('input', { bubbles: true })); })()`);
  }
  await page.click("[data-act='add']");
  await page.flush();
  const inv = await page.eval(`document.querySelectorAll('.inv').length`);
  for (const [view] of [['pipeline'], ['overview']]) {
    if (view === 'overview') {
      await page.click("[data-nav] [data-view='overview']");
      await page.flush();
    }
    for (const dark of [false, true]) {
      for (const width of [320, 390]) {
        await page.viewport(width, 800, dark);
        const o = await overflowOf();
        if (o.sw > o.w + 1) bad.push({ at: `investor name on ${view} ${width} ${dark ? 'dark' : 'light'}`, ...o });
      }
    }
  }
  check('long text: 80-character investor, holder and firm names do not widen the page at 320 or 390 px, light or dark', inv === 1 && bad.length === 0, { inv, bad });

  // Company name (80 chars): classic, briefing (headline too) and one-pager headers at 320 px.
  for (const [ui, hash] of [['classic', '#overview'], ['briefing', '#runway'], ['one-pager', '']]) {
    for (const dark of [false, true]) {
      await page.viewport(320, 800, dark);
      await page.goto(`?ui=${ui}`, hash);
      await page.eval(`(() => { document.querySelector('header h1').textContent = ${JSON.stringify(LONG)}; document.querySelectorAll('.brief-head b').forEach((b) => (b.textContent = ${JSON.stringify(LONG)})); })()`);
      const o = await overflowOf();
      if (o.sw > o.w + 1) bad.push({ at: `company name on ${ui} ${dark ? 'dark' : 'light'}`, ...o });
    }
  }
  // The cap-table panels: a long holder name in the investor returns summary and a long key term in the draft.
  for (const [query, selector, at] of [
    ['?ui=classic&investorreturns', '.ir-summary b', 'investor returns summary'],
    ['?ui=classic&termsheet', '.ts-terms li b', 'term sheet key term'],
    ['?ui=classic&audit', '.audit-findings li .audit-msg', 'audit finding'],
    ['?ui=classic&foundersplit', '#founder-split .fs-table th[scope="row"]', 'founder split cofounder'],
    ['?ui=classic&foundersplit', '#founder-split .fs-weights li b', 'founder split factor weight'],
    ['?ui=classic&grantplan', '#grant-planner .gp-table th[scope="row"]', 'grant planner planned hire'],
  ]) {
    await page.viewport(320, 800, false);
    await page.goto(query, '#captable');
    const found = await page.eval(`(() => { const el = document.querySelector(${JSON.stringify(selector)}); if (el) el.textContent = ${JSON.stringify(LONG)}; return !!el; })()`);
    const o = await overflowOf();
    if (!found || o.sw > o.w + 1) bad.push({ at, found, ...o });
  }
  check('long text: 80-character company names and panel text do not widen the page at 320 px', bad.length === 0, { bad });

  // Real empty states also fit at 320 px (the audit routes above cover the static ones; this is the dynamic one
  // after the first holder and investor were added).
  await page.viewport(390, 800, true);
  await page.goto('?ui=classic&empty', '#update');
  const o = await overflowOf();
  check('long text: the empty investor update fits a 390 px phone in dark mode', o.sw <= o.w + 1, o);
}

async function axe(page) {
  if (!AXE || !existsSync(AXE)) {
    check('axe: skipped (pass --axe /path/to/axe.min.js)', true, {});
    return;
  }
  const src = readFileSync(AXE, 'utf8');
  const summary = {};
  for (const dark of [false, true]) {
    await page.viewport(1000, 900, dark);
    for (const [ui, hash, extra, name] of AUDIT_ROUTES) {
      await page.goto(`?ui=${ui}${extra}`, hash);
      await page.eval(`document.querySelectorAll('details').forEach((d) => (d.open = true))`);
      await page.eval(src);
      const v = await page.eval(`axe.run(document, { runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa', 'best-practice'] } })
        .then((r) => r.violations.map((x) => ({ id: x.id, impact: x.impact, n: x.nodes.length, target: x.nodes[0]?.target?.join(' '), why: x.nodes[0]?.failureSummary?.split('\\n')[1]?.trim() })))`);
      summary[`${name}-${dark ? 'dark' : 'light'}`] = v;
    }
  }
  const serious = Object.entries(summary).flatMap(([k, vs]) => vs.filter((x) => x.impact === 'serious' || x.impact === 'critical').map((x) => `${k}: ${x.id} (${x.n})`));
  check('axe: no serious or critical violations', serious.length === 0, { serious, summary });
}

/**
 * A built-in audit for when axe-core is not available: WCAG text contrast on every visible
 * text node (4.5:1, or 3:1 for large text), 3:1 control boundaries, accessible names on
 * controls, duplicate ids, dangling aria references and heading order.
 */
const audit = `(() => {
  const parse = (c) => { const m = c.match(/[\\d.]+/g); return m ? m.map(Number) : [0, 0, 0, 0]; };
  const lum = ([r, g, b]) => [r, g, b].map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; })
    .reduce((s, v, i) => s + v * [0.2126, 0.7152, 0.0722][i], 0);
  const ratio = (a, b) => { const x = lum(a), y = lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };
  const bgOf = (el) => { for (let e = el; e; e = e.parentElement) { const c = parse(getComputedStyle(e).backgroundColor); if (c.length < 4 || c[3] > 0.5) return c.slice(0, 3); } return [255, 255, 255]; };
  const visible = (el) => { const r = el.getBoundingClientRect(); const cs = getComputedStyle(el); return r.width > 0 && r.height > 0 && cs.visibility !== 'hidden' && !el.closest('.sr-only,[aria-hidden=true]'); };
  const issues = [];
  const seen = new Set();
  const walker = document.createTreeWalker(document.getElementById('app'), NodeFilter.SHOW_TEXT);
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    const el = n.parentElement;
    if (!el || !n.textContent.trim() || seen.has(el) || !visible(el)) continue;
    seen.add(el);
    const cs = getComputedStyle(el);
    const size = parseFloat(cs.fontSize); const bold = Number(cs.fontWeight) >= 700;
    const need = size >= 24 || (bold && size >= 18.66) ? 3 : 4.5;
    const r = ratio(parse(cs.color).slice(0, 3), bgOf(el));
    if (r < need) issues.push({ rule: 'text-contrast', ratio: +r.toFixed(2), need, text: n.textContent.trim().slice(0, 40), cls: el.className });
  }
  for (const el of document.querySelectorAll('#app input:not([type=file]), #app select, #app textarea')) {
    if (!visible(el)) continue;
    const r = ratio(parse(getComputedStyle(el).borderTopColor).slice(0, 3), bgOf(el.parentElement));
    if (r < 3) issues.push({ rule: 'control-boundary', ratio: +r.toFixed(2), el: el.dataset.k ?? el.id });
  }
  for (const el of document.querySelectorAll('#app button, #app input, #app select, #app textarea, #app [role=link], #app [role=tab]')) {
    const name = (el.getAttribute('aria-label') || el.labels?.[0]?.textContent || el.textContent || el.getAttribute('title') || '').trim();
    if (!name) issues.push({ rule: 'control-name', el: el.outerHTML.slice(0, 80) });
  }
  const ids = [...document.querySelectorAll('[id]')].map((e) => e.id);
  for (const id of new Set(ids.filter((x, i) => ids.indexOf(x) !== i))) issues.push({ rule: 'duplicate-id', id });
  for (const el of document.querySelectorAll('[aria-labelledby],[aria-describedby],[aria-controls]')) {
    for (const attr of ['aria-labelledby', 'aria-describedby', 'aria-controls']) {
      for (const ref of (el.getAttribute(attr) ?? '').split(/\\s+/).filter(Boolean)) if (!document.getElementById(ref)) issues.push({ rule: 'dangling-ref', attr, ref });
    }
  }
  let last = 0;
  for (const h of document.querySelectorAll('#app h1, #app h2, #app h3, #app h4')) {
    if (!visible(h) && !h.closest('details')) continue;
    const level = Number(h.tagName[1]);
    if (last && level > last + 1) issues.push({ rule: 'heading-skip', from: last, to: level, text: h.textContent.trim().slice(0, 30) });
    last = level;
  }
  if (!document.querySelector('main')) issues.push({ rule: 'no-main-landmark' });
  return issues;
})()`;

async function a11y(page) {
  const summary = {};
  for (const dark of [false, true]) {
    await page.viewport(1000, 900, dark);
    for (const [ui, hash, extra, name] of AUDIT_ROUTES) {
      await page.goto(`?ui=${ui}${extra}`, hash);
      await page.eval(`document.querySelectorAll('details').forEach((d) => (d.open = true))`);
      await page.flush();
      const issues = await page.eval(audit);
      if (issues.length) summary[`${name}-${dark ? 'dark' : 'light'}`] = issues;
    }
  }
  check('a11y audit: contrast, control boundaries, names, ids, refs, headings, landmark', Object.keys(summary).length === 0, summary);

  // The audit must be able to fail: plant one defect of each kind and expect each to be found.
  await page.viewport(1000, 900, false);
  await page.goto('?ui=classic', '#runway');
  await page.eval(`document.getElementById('app').insertAdjacentHTML('beforeend',
    "<p style='color:#bbb'>faint text</p><button></button><input style='border:1px solid #eee'><span id='dup'></span><span id='dup'></span><div aria-labelledby='nope'></div><h4>skip</h4>")`);
  const planted = new Set((await page.eval(audit)).map((x) => x.rule));
  const want = ['text-contrast', 'control-name', 'control-boundary', 'duplicate-id', 'dangling-ref', 'heading-skip'];
  check('a11y audit self-test: every planted defect is detected', want.every((r) => planted.has(r)), { found: [...planted] });
}

/**
 * Inline field messages (ui/field-errors.ts), read back through Chrome's accessibility
 * tree: the message must be the field's accessible description, must not leak into its
 * name, and must go away once the value is fixed.
 */
async function fieldErrors(page) {
  await page.viewport(1000);
  await page.goto('?ui=classic', '#runway');
  await page.eval(liveProbe);
  const cash = "input[data-s='runway'][data-k='cash']";
  const before = await page.ax(cash);
  await page.click(cash);
  await page.selectAll(cash);
  await page.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 'Backspace', code: 'Backspace', windowsVirtualKeyCode: 8 });
  await page.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Backspace', code: 'Backspace', windowsVirtualKeyCode: 8 });
  await page.key('Tab', 'Tab', 9);
  await page.announced();
  const bad = await page.ax(cash);
  const shown = await page.eval(`(() => { const el = document.querySelector(${JSON.stringify(cash)}); const ref = document.getElementById(el.getAttribute('aria-describedby') ?? ''); const r = ref?.getBoundingClientRect();
    return { text: ref?.textContent ?? null, visible: !!r && r.width > 0 && r.height > 0, focused: document.activeElement === el, said: window.__live }; })()`);
  check('field errors: a refused number shows visible text under the field', /Enter a number/.test(shown.text ?? '') && shown.visible, shown);
  check('field errors: the text is the field\'s description and it is marked invalid', /Enter a number/.test(bad.description) && bad.invalid, bad);
  check('field errors: the field keeps its name (no message text in it)', bad.name === before.name && !/Enter a number/.test(bad.name), { before: before.name, after: bad.name });
  check('field errors: the status announcement still happens, focus stays on the field', shown.focused && shown.said.some((t) => /enter a number/i.test(t)), shown);
  await page.selectAll(cash);
  await page.type('1500000');
  await page.key('Tab', 'Tab', 9);
  await page.flush();
  const fixed = await page.ax(cash);
  const left = await page.eval(`document.querySelectorAll('.field-msg').length`);
  check('field errors: a valid value clears the message, description and invalid state', !fixed.invalid && !fixed.description && left === 0, { fixed, left });

  // Clamped: the saved value is valid, so it is a note (described, not invalid).
  const margin = "input[data-s='runway'][data-k='grossMarginPct']";
  await page.click(margin);
  await page.selectAll(margin);
  await page.type('150');
  await page.key('Tab', 'Tab', 9);
  await page.flush();
  const clamped = { ...(await page.ax(margin)), value: await page.eval(`document.querySelector(${JSON.stringify(margin)}).value`) };
  check('field errors: a clamped value is explained under the field without marking it invalid', clamped.value === '100' && /Limited to 0 to 100/.test(clamped.description) && !clamped.invalid, clamped);

  // Row editors: the message goes under the whole row.
  await page.eval(`document.querySelector("details[data-keep='runway-plans-hiring']").open = true`);
  const month = "input[data-l='hires'][data-i='0'][data-k='month']";
  await page.click(month);
  await page.selectAll(month);
  await page.type('500');
  await page.key('Tab', 'Tab', 9);
  await page.flush();
  const row = { ...(await page.ax(month)), placed: await page.eval(`document.querySelector(${JSON.stringify(month)}).closest('.row').nextElementSibling?.className ?? null`) };
  check('field errors: a row field is explained under its row', /1 to 120/.test(row.description) && row.placed === 'field-msg note', row);

  // A layout switch re-renders everything; navigation clears messages.
  await page.click("[data-nav] [data-view='metrics']");
  await page.flush();
  await page.click("[data-nav] [data-view='runway']");
  await page.flush();
  check('field errors: switching view clears messages', (await page.eval(`document.querySelectorAll('.field-msg').length`)) === 0, {});

  // Add investor with no name: message under the name; typing clears it.
  await page.goto('?ui=classic', '#pipeline');
  await page.click('#nv-firm');
  await page.type('Some Fund');
  await page.key('Enter', 'Enter', 13);
  await page.flush();
  const inv = await page.ax('#nv-name');
  check('field errors: adding an investor with no name explains it under the name field', /investor's name/.test(inv.description) && inv.invalid && inv.name === 'Name (required)', inv);
  await page.click('#nv-name');
  await page.type('A');
  await page.flush();
  const typing = await page.ax('#nv-name');
  check('field errors: typing a name clears the message', !typing.invalid && !typing.description, typing);

  // The audit must still pass with messages on screen, in both themes.
  const issues = {};
  for (const dark of [false, true]) {
    await page.viewport(1000, 900, dark);
    await page.goto('?ui=classic', '#runway');
    for (const [sel, v] of [[cash, ''], [margin, '150']]) {
      await page.click(sel);
      await page.selectAll(sel);
      if (v) await page.type(v);
      else {
        await page.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 'Backspace', code: 'Backspace', windowsVirtualKeyCode: 8 });
        await page.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Backspace', code: 'Backspace', windowsVirtualKeyCode: 8 });
      }
      await page.key('Tab', 'Tab', 9);
      await page.flush();
    }
    const found = await page.eval(audit);
    if (found.length) issues[dark ? 'dark' : 'light'] = found;
    await page.shot(`field-errors-${dark ? 'dark' : 'light'}`);
  }
  check('field errors: a11y audit passes with an error and a note on screen (light and dark)', Object.keys(issues).length === 0, issues);
}

/** What-if Keep / Discard on the demo build (`?whatif` loads an unsaved runway scenario). */
async function whatIf(page) {
  await page.viewport(1000);
  const hires = `document.querySelectorAll("input[data-l='hires'][data-k='month']").length`;
  const bannerText = `[...document.querySelectorAll('.banner')].map((b) => b.textContent.trim()).join(' | ')`;
  await page.goto('?ui=classic&whatif');
  await page.eval(`document.querySelector("details[data-keep='runway-plans-hiring']").open = true`);
  const start = { banner: await page.eval(bannerText), hires: await page.eval(hires), view: await page.eval(activeView) };
  check('what-if: the scenario banner names the section and offers Keep and Discard', /What-if scenario on the runway/.test(start.banner) && !!(await page.eval(`document.querySelector("[data-act='whatif-keep']") && document.querySelector("[data-act='whatif-discard']")`)), start);
  // Edits stay blocked while the scenario is on screen.
  const cash = "input[data-s='runway'][data-k='cash']";
  const cashBefore = await page.eval(`document.querySelector(${JSON.stringify(cash)}).value`);
  await page.click(cash);
  await page.selectAll(cash);
  await page.type('1');
  await page.key('Tab', 'Tab', 9);
  await page.flush();
  check('what-if: field edits are still refused during the scenario', (await page.eval(`document.querySelector(${JSON.stringify(cash)}).value`)) === cashBefore, {});
  await page.click("[data-act='whatif-keep']");
  await page.flush();
  await page.eval(`document.querySelector("details[data-keep='runway-plans-hiring']").open = true`);
  const kept = { banner: await page.eval(bannerText), hires: await page.eval(hires), status: await page.eval(`document.querySelector('[data-status]')?.textContent ?? ''`) };
  check('what-if: Keep ends the scenario and keeps its numbers', !/What-if/.test(kept.banner) && kept.hires === start.hires && /Kept the what-if runway numbers/.test(kept.status), kept);

  await page.goto('?ui=classic&whatif');
  await page.click("[data-act='whatif-discard']");
  await page.flush();
  await page.eval(`document.querySelector("details[data-keep='runway-plans-hiring']")?.setAttribute('open', '')`);
  const discarded = { banner: await page.eval(bannerText), hires: await page.eval(hires), view: await page.eval(activeView) };
  check('what-if: Discard shows the saved numbers and stays on the same view', !/What-if/.test(discarded.banner) && discarded.hires === start.hires - 1 && discarded.view === 'runway', discarded);
}

/**
 * The 2026-12-12 and 2026-12-13 view changes, first run in a browser on 2026-12-15: cap table
 * Total rows, "No data" tiles and blank metric inputs, and clearing an entered input.
 */
async function recentViews(page) {
  await page.viewport(1000);
  await page.goto('?ui=classic', '#captable');
  const totals = await page.eval(`[...document.querySelectorAll('table tr')].map((r) => [...r.children].map((c) => c.textContent.trim())).filter((r) => r[0] === 'Total')`);
  check('cap table: the ownership and exit tables end with a Total row at 100%', totals.length === 2 && totals.every((r) => r[1] === '100%'), { totals });

  await page.goto('?ui=classic&empty', '#metrics');
  const change = (k, v) => page.eval(`(() => { const el = document.querySelector("input[data-s='metrics'][data-k='${k}']"); el.value = ${JSON.stringify(v)}; el.dispatchEvent(new Event('change', { bubbles: true })); })()`);
  await change('mrr', '10000');
  await page.flush();
  const tiles = await page.eval(`[...document.querySelectorAll('.tile')].map((t) => t.textContent.trim().replace(/\\s+/g, ' '))`);
  const noData = tiles.filter((t) => /No data/.test(t));
  check('metrics: with only MRR entered, the other metrics read "No data" and name their inputs, no grade', noData.length === 11 && !tiles.some((t) => /\b(great|good|poor)\. /.test(t)) && noData.every((t) => /Needs /.test(t)), { tiles });
  await change('newMrr', '500');
  await page.flush();
  await change('newMrr', '');
  await page.flush();
  const cleared = await page.eval(`(() => { const el = document.querySelector("input[data-s='metrics'][data-k='newMrr']"); return { value: el.value, placeholder: el.placeholder, status: document.querySelector('[data-status]')?.textContent ?? '' }; })()`);
  check('metrics: emptying an entered input clears it back to "Not entered"', cleared.value === '' && cleared.placeholder === 'Not entered' && /New MRR cleared/.test(cleared.status), cleared);

  // Closing the cap table audit panel removes the Close button: focus returns to the cap table tab.
  await page.goto('?ui=classic&audit', '#captable');
  const auditBefore = await page.eval(`!!document.getElementById('cap-table-audit')`);
  await page.click('#audit-dismiss');
  await page.flush();
  const auditAfter = await page.eval(`({ panel: !!document.getElementById('cap-table-audit'), focus: document.activeElement?.dataset?.view ?? null, status: document.querySelector('[data-status]')?.textContent ?? '' })`);
  check('cap table audit: Close hides the panel and returns focus to the cap table tab', auditBefore && !auditAfter.panel && auditAfter.focus === 'captable' && /Closed the cap table audit/.test(auditAfter.status), { auditBefore, auditAfter });
}

/**
 * Whole share counts react to state, not only to a typed edit (optimize call 9; 2026-12-26):
 * a typed fraction in a shareholder's Shares field is rounded and explained; a workspace that
 * arrives with fractions (`?fractional`) is rounded on arrival with its notes in the status.
 */
async function shareRounding(page) {
  await page.viewport(1000);
  const shares = "input[data-l='holders'][data-i='0'][data-k='shares']";
  await page.goto('?ui=classic', '#captable');
  await page.eval(`document.querySelector("details[data-keep='cap-editors']").open = true`);
  await page.flush();
  const before = await page.eval(`document.querySelector(${JSON.stringify(shares)}).value`);
  await page.click(shares);
  await page.selectAll(shares);
  await page.type('4500000.5');
  await page.key('Tab', 'Tab', 9);
  await page.flush();
  const typed = await page.eval(`({ value: document.querySelector(${JSON.stringify(shares)}).value, note: document.querySelector(${JSON.stringify(shares)}).closest('.row')?.nextElementSibling?.textContent ?? '', status: document.querySelector('[data-status]')?.textContent ?? '' })`);
  check('share rounding: a typed fraction in a shareholder\'s shares is rounded and explained', typed.value === '4500001' && /Shares are whole numbers; saved 4500001\./.test(typed.note) && /4500001/.test(typed.status), { before, typed });

  await page.goto('?ui=classic&fractional');
  const arrived = await page.eval(`({ value: document.querySelector(${JSON.stringify(shares)})?.value ?? null, status: document.querySelector('[data-status]')?.textContent ?? '', note: document.querySelector(${JSON.stringify(shares)})?.closest('.row')?.nextElementSibling?.textContent ?? '', optionValue: document.querySelector("input[data-s='capTable'][data-k='optionsGranted']")?.value ?? null })`);
  check('share rounding: a state with fractional shares is rounded when it arrives', arrived.value === '4500001' && arrived.optionValue === '600000', arrived);
  check('share rounding: the state rounding is in the status line and under the field', arrived.status === "Share counts are whole numbers: Maya (CEO)'s shares 4500000.5 → 4500001; Options already granted 600000.4 → 600000." && /Shares are whole numbers; saved 4500001\./.test(arrived.note), arrived);
}

/**
 * `--host http://127.0.0.1:3491`: the real save path through infra/dev-host (an MCP Apps
 * host that proxies the view's tool calls to a running FounderKit HTTP server). Run the
 * server against a throwaway FOUNDERKIT_HOME: this suite edits and resets the workspace.
 */
async function hostSave(page) {
  const HOST = flag('--host');
  if (!HOST) return;
  await page.viewport(1000, 900, false);
  await page.send('Page.navigate', { url: HOST });
  const inView = (expr) => page.eval(`(() => { const f = document.querySelector('#view'); const d = f.contentDocument; const w = f.contentWindow; return (${expr}); })()`);
  const inViewExpr = (expr) => `(() => { const f = document.querySelector('#view'); const d = f?.contentDocument; const w = f?.contentWindow; return (${expr}); })()`;
  /** Waits until `expr` (with d / w = the view's document / window) is truthy. */
  const viewUntil = (label, expr) => page.until(label, inViewExpr(expr));
  const notSaving = `(d.querySelector('[data-status]')?.textContent ?? '') && d.querySelector('[data-status]').textContent !== 'Saving...'`;
  await viewUntil('the view', `!!d?.querySelector('#app header h1')`);
  await inView(`(() => { const node = d.getElementById('live'); w.__live = []; new w.MutationObserver(() => { if (node.textContent) w.__live.push(node.textContent); }).observe(node, { childList: true, subtree: true, characterData: true }); })()`);
  const change = (selector, value) => inView(`(() => { const el = d.querySelector(${JSON.stringify(selector)}); el.value = ${JSON.stringify(value)}; el.dispatchEvent(new Event('change', { bubbles: true })); })()`);
  const nav = (view) => inView(`d.querySelector("[data-nav] [data-view='${view}']").click()`);
  const statusText = () => inView(`d.querySelector('[data-status]')?.textContent ?? ''`);

  await nav('runway');
  await change("input[data-s='runway'][data-k='cash']", '1600000');
  await viewUntil('the first save announced', `w.__live.some((t) => t.startsWith('Saved'))`);
  await change("input[data-s='runway'][data-k='cash']", '1700000');
  await viewUntil('the second save announced', `w.__live.includes('Saved')`);
  const said = await inView(`w.__live`);
  // The first save on the sample adopts it (key_decisions/2026-12-11-sample-semantics.md, option C), so it is
  // announced with the adoption note; the second is a plain "Saved".
  check(
    'host: every save is announced, the first as adopting the sample, "Saving..." is not spoken',
    said.some((t) => t.startsWith('Saved. This is now your workspace')) && said.includes('Saved') && !said.includes('Saving...'),
    { said },
  );
  const bannerText = await inView(`d.querySelector('.banner')?.textContent ?? ''`);
  check('host: after a view edit, the sample is adopted and no sample banner is shown', !/Sample company|editing the sample/.test(bannerText), { bannerText });

  // Save, then switch tab before the response lands: the response must not pull the founder back.
  await inView(`(() => { const el = d.querySelector("input[data-s='runway'][data-k='cash']"); el.value = '1800000'; el.dispatchEvent(new Event('change', { bubbles: true })); d.querySelector("[data-nav] [data-view='metrics']").click(); })()`);
  // The save's reply has landed once the status is no longer "Saving...".
  await viewUntil('the save reply', notSaving);
  const view = await inView(`d.querySelector('[data-nav] .on')?.dataset.view`);
  check('host: a save response does not undo a tab switch made while it was in flight', view === 'metrics', { view });

  // Two quick edits: the screen ends on the latest value, not an older response.
  await nav('runway');
  await change("input[data-s='runway'][data-k='monthlyOpex']", '30000');
  await change("input[data-s='runway'][data-k='monthlyOpex']", '31000');
  await viewUntil('both replies', notSaving);
  const opex = await inView(`d.querySelector("input[data-s='runway'][data-k='monthlyOpex']").value`);
  check('host: rapid edits settle on the latest value', opex === '31000', { opex });

  await change("input[data-s='runway'][data-k='grossMarginPct']", '150');
  await viewUntil('the clamped save', notSaving);
  const clamp = { value: await inView(`d.querySelector("input[data-s='runway'][data-k='grossMarginPct']").value`), status: await statusText() };
  check('host: an out-of-range value is clamped to the server bound and explained', clamp.value === '100' && /limited to 0 to 100/.test(clamp.status), clamp);

  // The first edit adopted the sample, and "Start empty" is only offered on the sample banner, so the
  // model reloads the sample first (the dev host exposes its tool runner as window.fkHost).
  await page.eval(`window.fkHost.runTool('reset_workspace', { mode: 'sample' }).then(() => true)`);
  await viewUntil('the sample banner', `d.querySelector("button[data-act='fresh']")`);
  await nav('overview');
  await viewUntil('the overview', `d.querySelector("button[data-act='fresh']")`);
  await inView(`d.querySelector("button[data-act='fresh']").click()`);
  await viewUntil('the confirm prompt', `/again to confirm/.test(d.querySelector('[data-status]')?.textContent ?? '')`);
  const first = { banner: await inView(`d.querySelector('.banner')?.textContent ?? ''`), status: await statusText() };
  check('host: Start empty asks for a second click before wiping', /sample/i.test(first.banner) && /again to confirm/.test(first.status), first);
  await inView(`d.querySelector("button[data-act='fresh']").click()`);
  await viewUntil('the empty workspace', `/Nothing entered yet/.test(d.querySelector('.banner')?.textContent ?? '')`);
  const second = { banner: await inView(`d.querySelector('.banner')?.textContent ?? ''`), status: await statusText(), h1: await inView(`d.querySelector('h1')?.textContent`) };
  // The empty banner offers to load the sample back ("...or load the sample company"), so only the sample banner is ruled out.
  check('host: the second click starts an empty workspace', !/^Sample company/.test(second.banner) && /Nothing entered yet/.test(second.banner) && /empty workspace/i.test(second.status), second);
}

/**
 * The Grant planner panel on the cap table view (`?grantplan` loads a sample plan on the sample cap table;
 * the demo build keeps the plan in the page and saves nothing).
 */
async function grantPlanner(page) {
  await page.viewport(390);
  await page.goto('?ui=classic&grantplan', '#captable');
  const start = await page.eval(`(() => { const d = document.getElementById('grant-planner'); return {
    open: !!d?.open, rows: d?.querySelectorAll('.gprow').length ?? 0, table: !!d?.querySelector('.gp-table'),
    effect: !!d?.querySelector('.gp-effect'), apply: d?.querySelector('#gp-apply')?.textContent ?? '',
    total: d?.querySelector('.gp-table tr.total')?.textContent.replace(/\\s+/g, ' ').trim() ?? '' }; })()`);
  check('grant planner: a seeded plan opens with its rows, grants table, dilution and add button', start.open && start.rows === 2 && start.table && start.effect && start.apply === 'Add 2 planned grants to my option grants' && /186,620/.test(start.total), start);
  const fit = await page.eval(`({ sw: document.documentElement.scrollWidth, w: window.innerWidth })`);
  check('grant planner: fits a 390 px phone (the tables scroll inside their own region)', fit.sw <= fit.w + 1, fit);
  // 390 px layout: no two controls (or two blocks) overlap, every control stays inside the viewport, the panel fits,
  // and both tables scroll inside named focusable regions.
  const phone = await page.eval(`(() => {
    const panel = document.getElementById('grant-planner');
    const vis = (el) => { const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0 ? r : null; };
    const controls = [...panel.querySelectorAll('input, select, button')].map((el) => ({ el, id: el.id || el.tagName, r: vis(el) })).filter((c) => c.r);
    const blocks = [...panel.querySelectorAll('.grantrow, .gp-actions, .gp-tiles, .gp-list, .gp-notes')].map((el) => ({ el, id: el.id || el.className || el.tagName, r: vis(el) })).filter((c) => c.r);
    const hit = (a, b) => Math.min(a.right, b.right) - Math.max(a.left, b.left) > 0.5 && Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 0.5;
    // A parent and its child contain each other by design; only unrelated boxes must not intersect.
    const pair = (list) => { const out = []; for (let i = 0; i < list.length; i++) for (let j = i + 1; j < list.length; j++) { const a = list[i], b = list[j]; if (a.el.contains(b.el) || b.el.contains(a.el)) continue; if (hit(a.r, b.r)) out.push([a.id, b.id]); } return out; };
    const pr = panel.getBoundingClientRect();
    const regions = [...panel.querySelectorAll('[role=region]')].map((r) => ({ label: r.getAttribute('aria-label') ?? '', tab: r.getAttribute('tabindex') ?? '' }));
    return { iw: innerWidth, sw: document.documentElement.scrollWidth, controls: controls.length, blocks: blocks.length,
      controlOverlaps: pair(controls), blockOverlaps: pair(blocks),
      outside: controls.filter((c) => c.r.left < -1 || c.r.right > innerWidth + 1).map((c) => c.id),
      panel: { l: pr.left, r: pr.right }, regions };
  })()`);
  check(
    'grant planner: at 390 px the panel fits, no two controls or blocks overlap, every control stays inside the viewport and both tables are named focusable regions',
    phone.sw <= phone.iw + 1 && phone.controls >= 20 && phone.blocks >= 6 && phone.controlOverlaps.length === 0 && phone.blockOverlaps.length === 0 &&
      phone.outside.length === 0 && phone.panel.l >= -1 && phone.panel.r <= phone.iw + 1 && phone.regions.length === 2 &&
      phone.regions.every((r) => r.tab === '0' && /scrollable/.test(r.label)),
    phone,
  );

  // A typed edit commits on Tab: the plan, the tiles and the status (announced) update, and Tab keeps moving.
  await page.click('#gp-r2-amount');
  await page.selectAll('#gp-r2-amount');
  await page.type('250000');
  await page.key('Tab', 'Tab', 9);
  await page.flush();
  const edited = await page.eval(`({ amount: document.getElementById('gp-r2-amount')?.value ?? null, total: document.querySelector('#grant-planner .gp-table tr.total')?.textContent.replace(/\\s+/g, ' ').trim() ?? '', status: document.querySelector('[data-status]')?.textContent ?? '', focus: document.activeElement?.id ?? '' })`);
  check('grant planner: editing a planned hire updates the plan on Tab, keeps focus on the next field and announces the summary', edited.amount === '250000' && /286,620/.test(edited.total) && /Plan: 2 planned grants, 286,620 shares/.test(edited.status) && edited.focus === 'gp-r2-strike', edited);

  // Clear the first row's name (a change event on the focused field, as a user clearing it): the row is skipped with a message.
  await page.eval(`(() => { const el = document.getElementById('gp-r1-name'); el.focus(); el.value = ''; el.dispatchEvent(new Event('change', { bubbles: true })); })()`);
  await page.flush();
  const unnamed = await page.eval(`({ msg: document.getElementById('gp-r1-msg')?.textContent ?? '', total: document.querySelector('#grant-planner .gp-table tr.total')?.textContent.replace(/\\s+/g, ' ').trim() ?? '', status: document.querySelector('[data-status]')?.textContent ?? '', name: document.getElementById('gp-r1-name')?.value ?? null })`);
  check('grant planner: a row without a name is skipped with a message and the plan counts only the ready row', unnamed.name === '' && /Add a name for this planned hire/.test(unnamed.msg) && /250,000/.test(unnamed.total) && /1 planned hire not counted yet/.test(unnamed.status), unnamed);

  // Add a planned hire (focus lands in its name field), then remove it (focus lands on the panel).
  await page.click('#gp-add');
  const added = await page.eval(`({ rows: document.querySelectorAll('#grant-planner .gprow').length, focus: document.activeElement?.id ?? '', status: document.querySelector('[data-status]')?.textContent ?? '' })`);
  check('grant planner: Add a planned hire adds a row and focuses its name field', added.rows === 3 && added.focus === 'gp-r3-name' && /Added a planned hire/.test(added.status), added);
  await page.click('#gp-r3-remove');
  const removed = await page.eval(`({ rows: document.querySelectorAll('#grant-planner .gprow').length, focus: document.activeElement?.id ?? '', status: document.querySelector('[data-status]')?.textContent ?? '' })`);
  check('grant planner: removing a planned hire removes its row and keeps focus in the panel', removed.rows === 2 && removed.focus === 'gp-r2-remove' && /Removed the planned hire/.test(removed.status), removed);

  // Add the ready grant to the demo cap table: saved locally only, the rows clear and the panel stays open.
  await page.click('#gp-apply');
  await page.flush();
  const applied = await page.eval(`({ rows: document.querySelectorAll('#grant-planner .gprow').length, open: !!document.getElementById('grant-planner')?.open, empty: document.querySelector('#grant-planner .gp-empty')?.textContent ?? '', status: document.querySelector('[data-status]')?.textContent ?? '', focus: document.activeElement?.id ?? '' })`);
  check('grant planner: Add to my option grants in the demo applies locally, clears the applied row (the unfinished one stays) and says it is not saved', applied.rows === 1 && applied.open && /1 planned hire not counted yet/.test(applied.empty) && /Added 1 planned grant to your option grants\. \(demo, not saved\)/.test(applied.status) && applied.focus === 'gp-add', applied);

  // The disclosure itself: a named summary, closed by a click and reopened from the keyboard.
  await page.goto('?ui=classic&grantplan', '#captable');
  const summary = await page.eval(`(() => { const d = document.getElementById('grant-planner'); const s = d?.querySelector('summary'); return { open: !!d?.open, name: (s?.textContent ?? '').trim(), tabbable: s?.tabIndex ?? -1 }; })()`);
  await page.click('#grant-planner > summary');
  const closed = await page.eval(`document.getElementById('grant-planner')?.open ?? null`);
  await page.eval(`document.getElementById('grant-planner')?.querySelector('summary').focus()`);
  await page.key('Enter', 'Enter', 13);
  await page.flush();
  const reopened = await page.eval(`({ open: document.getElementById('grant-planner')?.open ?? null, focus: document.activeElement?.tagName ?? '' })`);
  check('grant planner: the disclosure has a name and toggles by keyboard', /Grant planner: plan option grants for planned hires/.test(summary.name) && summary.tabbable === 0 && closed === false && reopened.open === true && reopened.focus === 'SUMMARY', { summary, closed, reopened });

  // Tab order: from the first row's name field every control in the row is reachable, then its remove button and the
  // next row. A date input holds several tab stops of its own (month, day, year), so repeated ids are collapsed.
  await page.eval(`document.getElementById('gp-r1-name').focus()`);
  const seen = [];
  for (let i = 0; i < 20; i++) {
    const id = await page.eval(`document.activeElement?.id ?? ''`);
    if (seen[seen.length - 1] !== id) seen.push(id);
    if (id === 'gp-r2-name') break;
    await page.key('Tab', 'Tab', 9);
  }
  const rowOrder = ['gp-r1-name', 'gp-r1-mode', 'gp-r1-amount', 'gp-r1-strike', 'gp-r1-months', 'gp-r1-cliff', 'gp-r1-date', 'gp-r1-after', 'gp-r1-remove', 'gp-r2-name'];
  check('grant planner: Tab walks every control of a planned hire in order, then its remove button and the next row', rowOrder.every((id, i) => seen[i] === id), { seen, rowOrder });

  // A bad value: the row is marked, its message is linked with aria-describedby and announced; the plan drops it.
  // Row 1 is the percent grant; switch it to shares first so a 0 is a shares error.
  await page.eval(`(() => { const el = document.getElementById('gp-r1-mode'); el.value = 'shares'; el.dispatchEvent(new Event('change', { bubbles: true })); })()`);
  await page.flush();
  await page.eval(`(() => { const el = document.getElementById('gp-r1-amount'); el.value = '0'; el.dispatchEvent(new Event('change', { bubbles: true })); })()`);
  await page.flush();
  const badRow = await page.eval(`({ msg: document.getElementById('gp-r1-msg')?.textContent ?? '', linked: (document.querySelector('#gp-r1-name')?.closest('.gprow')?.getAttribute('aria-describedby') ?? ''), status: document.querySelector('[data-status]')?.textContent ?? '', total: document.querySelector('#grant-planner .gp-table tr.total')?.textContent.replace(/\\s+/g, ' ').trim() ?? '' })`);
  check('grant planner: a zero-share row says what is wrong, is linked by aria-describedby and is left out of the plan', /Shares must be a whole number from 1/.test(badRow.msg) && badRow.linked === 'gp-r1-msg' && /1 planned hire not counted yet/.test(badRow.status) && /150,000/.test(badRow.total), badRow);

  // A bad default (cliff longer than the vesting period): the whole plan is refused as a role=alert banner, then fixed.
  // 60 is a whole number of months (within the 0-600 range) but longer than the 48-month default vesting.
  await page.eval(`(() => { const el = document.getElementById('gp-cliff'); el.value = '60'; el.dispatchEvent(new Event('change', { bubbles: true })); })()`);
  await page.flush();
  const badDefault = await page.eval(`(() => { const b = document.querySelector('#grant-planner .gp-banner'); return { role: b?.getAttribute('role') ?? '', text: b?.textContent ?? '', plan: !!document.querySelector('#grant-planner .gp-table') }; })()`);
  await page.eval(`(() => { const el = document.getElementById('gp-cliff'); el.value = '12'; el.dispatchEvent(new Event('change', { bubbles: true })); })()`);
  await page.flush();
  const fixedDefault = await page.eval(`({ banner: !!document.querySelector('#grant-planner .gp-banner'), plan: !!document.querySelector('#grant-planner .gp-table'), cliff: document.getElementById('gp-cliff')?.value ?? '' })`);
  check('grant planner: a bad default is an alert banner that names the problem, and the plan comes back when it is fixed', badDefault.role === 'alert' && /Cliff \(months\) \(60\) cannot be longer than Vesting \(months\) \(48\)/.test(badDefault.text) && !badDefault.plan && !fixedDefault.banner && fixedDefault.plan && fixedDefault.cliff === '12', { badDefault, fixedDefault });

  // Desktop: the panel and its tables stay inside the page, and the sideways-scrolling regions are focusable and named.
  await page.viewport(1280, 900, false);
  await page.goto('?ui=classic&grantplan', '#captable');
  const desktop = await page.eval(`(() => {
    const regions = [...document.querySelectorAll('#grant-planner [role=region]')].map((r) => ({ label: r.getAttribute('aria-label') ?? '', tab: r.getAttribute('tabindex') ?? '', sw: r.scrollWidth, w: r.clientWidth }));
    return { sw: document.documentElement.scrollWidth, w: window.innerWidth, rows: document.querySelectorAll('#grant-planner .gprow').length, tiles: document.querySelectorAll('#grant-planner .gp-tile, #grant-planner .tile').length, regions };
  })()`);
  const regionsOk = desktop.regions.length === 2 && desktop.regions.every((r) => r.tab === '0' && /scrollable/.test(r.label));
  check('grant planner: at 1280 px the panel fits, its tables scroll inside two named focusable regions and the plan keeps its rows and tiles', desktop.sw <= desktop.w + 1 && desktop.rows === 2 && desktop.tiles === 4 && regionsOk, desktop);
  await page.viewport(390, 800, false);

  // Keyboard only (no pointer): Enter on Add adds a row and focuses its name field; Enter on that row's remove button
  // removes it and moves focus to the next remove button — the native button behaviour a keyboard user relies on.
  await page.goto('?ui=classic&grantplan', '#captable');
  await page.eval(`document.getElementById('gp-add').focus()`);
  await page.key('Enter', 'Enter', 13);
  const kAdded = await page.eval(`({ rows: document.querySelectorAll('#grant-planner .gprow').length, focus: document.activeElement?.id ?? '', status: document.querySelector('[data-status]')?.textContent ?? '' })`);
  await page.eval(`document.getElementById('gp-r3-remove').focus()`);
  await page.key('Enter', 'Enter', 13);
  const kRemoved = await page.eval(`({ rows: document.querySelectorAll('#grant-planner .gprow').length, focus: document.activeElement?.id ?? '', status: document.querySelector('[data-status]')?.textContent ?? '' })`);
  check(
    'grant planner: from the keyboard, Enter on Add adds a row and focuses its name field, and Enter on its remove button removes it',
    kAdded.rows === 3 && kAdded.focus === 'gp-r3-name' && /Added a planned hire/.test(kAdded.status) &&
      kRemoved.rows === 2 && kRemoved.focus === 'gp-r2-remove' && /Removed the planned hire/.test(kRemoved.status),
    { kAdded, kRemoved },
  );
}

const suites = { clickSwallow, tabFlow, liveRegion, keyboard, layouts, responsive, longText, a11y, axe, fieldErrors, whatIf, recentViews, shareRounding, hostSave, grantPlanner };

const browser = await launch();
try {
  const page = await openPage(browser.cdp);
  for (const [name, fn] of Object.entries(suites)) {
    if (ONLY.length && !ONLY.includes(name)) continue;
    try {
      await fn(page);
    } catch (err) {
      check(`${name}: threw`, false, { error: String(err?.message ?? err) });
    }
  }
  check('no uncaught page errors', page.errors.length === 0, { errors: page.errors.slice(0, 5) });
} finally {
  await browser.stop();
}

const failed = results.filter((r) => !r.pass);
console.log(JSON.stringify({ app: APP, passed: results.length - failed.length, failed: failed.length, results }, null, 2));
process.exit(failed.length ? 1 : 0);
