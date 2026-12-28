#!/usr/bin/env node
/**
 * The real save path, end to end: the built view (frontend/dist/app.html) in headless
 * Chrome, inside a minimal MCP Apps host (the SDK's AppBridge), talking to the real
 * FounderKit server over stdio. No HTTP server is started: the host page relays each
 * tools/call through a CDP binding to this process, which forwards it to the server's
 * stdin and hands the reply back.
 *
 * It checks what unit tests cannot: main.ts's call chain, compact replies merged into
 * the view, and the lost-update refusals shown under the field and in the status line.
 *
 * Usage (build first: npm run build):
 *   node --experimental-websocket backend/scripts/view-e2e.mjs [--port 9541] [--chrome path] [--source]
 *     --source  run backend/src/index.ts through tsx instead of backend/dist/index.js
 *
 * Prints one JSON report and exits non-zero if a check fails. Uses a throwaway
 * FOUNDERKIT_HOME and a throwaway Chrome --user-data-dir, both removed afterwards.
 */
import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'esbuild';

const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(here, '..', '..');
const args = process.argv.slice(2);
const flag = (name, fallback) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : fallback;
};
const PORT = Number(flag('--port', '9541'));
const CHROME = flag('--chrome', '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome');
const APP_HTML = path.join(repo, 'frontend', 'dist', 'app.html');
/**
 * No fixed sleeps and no short deadlines (2026-12-19): every wait is for an event (a reply, a line from
 * Chrome, a state the page reaches). A wait that never ends fails at this ceiling, which is for hangs,
 * not a speed limit: the machine running this may be loaded far past its core count.
 */
const WAIT_CEILING_MS = 60_000;

// ---------------------------------------------------------------------------
// The FounderKit server over stdio
// ---------------------------------------------------------------------------

const home = mkdtempSync(path.join(os.tmpdir(), 'fk-view-e2e-'));
const wsFile = path.join(home, 'workspace.json');
const serverArgs = args.includes('--source')
  ? ['--import', 'tsx', path.join(repo, 'backend', 'src', 'index.ts')]
  : [path.join(repo, 'backend', 'dist', 'index.js')];
const server = spawn(process.execPath, serverArgs, { cwd: repo, env: { ...process.env, FOUNDERKIT_HOME: home } });
let serverBuf = '';
let serverId = 1;
const serverPending = new Map();
server.stdout.on('data', (chunk) => {
  serverBuf += chunk.toString('utf8');
  let nl;
  while ((nl = serverBuf.indexOf('\n')) >= 0) {
    const line = serverBuf.slice(0, nl);
    serverBuf = serverBuf.slice(nl + 1);
    if (!line.trim()) continue;
    const msg = JSON.parse(line);
    if (typeof msg.id === 'number' && serverPending.has(msg.id)) {
      serverPending.get(msg.id)({ msg, bytes: Buffer.byteLength(line) });
      serverPending.delete(msg.id);
    }
  }
});
let serverExited = null;
let serverStderr = '';
server.stderr.on('data', (chunk) => void (serverStderr = (serverStderr + chunk.toString('utf8')).slice(-4000)));
server.on('exit', (code, signal) => {
  serverExited = new Error(`the server exited (${signal ?? code}). stderr: ${serverStderr.trim().slice(-1000)}`);
  for (const [id, settle] of serverPending) {
    serverPending.delete(id);
    settle({ msg: { error: { message: serverExited.message } }, bytes: 0 });
  }
});
/** A request to the server; it fails at once if the server exits (no reply deadline, see WAIT_CEILING_MS). */
function serverRpc(method, params) {
  return new Promise((resolve, reject) => {
    if (serverExited) return reject(serverExited);
    const id = serverId++;
    serverPending.set(id, resolve);
    server.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`);
  });
}
/** A tool call made "elsewhere": another chat, straight to the server, the view is not told. */
async function elsewhere(name, toolArgs) {
  const { msg } = await serverRpc('tools/call', { name, arguments: toolArgs });
  if (msg.error || msg.result?.isError) throw new Error(`${name} failed: ${JSON.stringify(msg.error ?? msg.result)}`);
  return msg.result;
}
const onDisk = () => JSON.parse(readFileSync(wsFile, 'utf8'));

// ---------------------------------------------------------------------------
// Chrome over CDP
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
        if (msg.error) reject(new Error(msg.error.message));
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
}

const chromeDir = mkdtempSync(path.join(os.tmpdir(), 'fk-view-e2e-chrome-'));
const chrome = spawn(
  CHROME,
  ['--headless=new', `--remote-debugging-port=${PORT}`, `--user-data-dir=${chromeDir}`, '--no-first-run', '--no-default-browser-check', '--disable-gpu', 'about:blank'],
  { stdio: ['ignore', 'ignore', 'pipe'] },
);
/** Chrome prints its DevTools address on stderr once CDP is listening. */
const chromeCdp = new Promise((resolve, reject) => {
  let err = '';
  chrome.stderr.on('data', (chunk) => {
    err = (err + chunk.toString('utf8')).slice(-8000);
    const m = /DevTools listening on (ws:\/\/\S+)/.exec(err);
    if (m) resolve(m[1]);
  });
  chrome.on('exit', (code, signal) => reject(new Error(`Chrome exited (${signal ?? code}) before opening CDP on port ${PORT}`)));
});
chromeCdp.catch(() => undefined); // awaited in main(); a failure there is reported, not an unhandled rejection
const chromeExited = new Promise((resolve) => chrome.on('exit', resolve));

// ---------------------------------------------------------------------------
// The host page: AppBridge + an iframe with the view, tool calls relayed to Node
// ---------------------------------------------------------------------------

const hostEntry = `
import { AppBridge, PostMessageTransport } from '@modelcontextprotocol/ext-apps/app-bridge';
const pending = new Map();
let next = 1;
window.__fkReply = (id, result, error) => {
  const p = pending.get(id);
  pending.delete(id);
  if (error) p.reject(new Error(error)); else p.resolve(result);
};
const relay = (name, args) => new Promise((resolve, reject) => {
  const id = next++;
  pending.set(id, { resolve, reject });
  window.fkRelay(JSON.stringify({ id, name, args }));
});
const iframe = document.getElementById('view');
const bridge = new AppBridge(null, { name: 'fk-view-e2e', version: '0' },
  { serverTools: {}, logging: {}, updateModelContext: { text: {} }, message: { text: {} }, openLinks: {} },
  // The initial context goes in the constructor: setHostContext() before connect() sends a
  // notification on no transport and rejects with "Not connected" (an uncaught page error).
  { hostContext: { theme: 'light' } });
window.fkCalls = [];
/** Round 49: hold the reply to the view's fk_get_state for this many ms (a slow host), then mark it delivered. */
window.fkHoldGetState = 0;
window.__getStateDelivered = false;
bridge.oncalltool = async (params) => {
  window.fkCalls.push({ name: params.name, args: params.arguments ?? {} });
  const result = await relay(params.name, params.arguments ?? {});
  if (params.name === 'fk_get_state') {
    if (window.fkHoldGetState > 0) await new Promise((r) => setTimeout(r, window.fkHoldGetState));
    window.__getStateDelivered = true;
  }
  return result;
};
bridge.onupdatemodelcontext = async () => ({});
bridge.onmessage = async () => ({});
window.fkInitialized = new Promise((resolve) => { bridge.oninitialized = resolve; });
/** The model calls a tool: the host runs it and sends the result to the view; the last result stays for the checks. */
window.fkModelTool = async (name, args = {}) => {
  const result = await relay(name, args);
  window.fkLast = { name, args, result };
  await bridge.sendToolInput({ arguments: args });
  await bridge.sendToolResult(result);
  return true;
};
await bridge.connect(new PostMessageTransport(iframe.contentWindow, iframe.contentWindow));
iframe.srcdoc = window.__APP_HTML__;
`;

async function hostPage() {
  const bundle = await build({
    stdin: { contents: hostEntry, resolveDir: repo, loader: 'js' },
    bundle: true,
    format: 'esm',
    platform: 'browser',
    target: 'es2022',
    write: false,
    logLevel: 'warning',
  });
  // The view goes in as a string (srcdoc keeps it same-origin, so the checks can read its DOM).
  const appHtml = JSON.stringify(readFileSync(APP_HTML, 'utf8')).replace(/</g, '\\u003c');
  const file = path.join(chromeDir, 'host.html');
  writeFileSync(
    file,
    `<!doctype html><meta charset='utf-8'><title>fk view e2e</title>
<iframe id='view' style='width:960px;height:900px'></iframe>
<script>window.__APP_HTML__ = ${appHtml};</script>
<script type='module'>${bundle.outputFiles[0].text.replace(/<\/script/gi, '<\\/script')}</script>`,
  );
  return pathToFileURL(file).href;
}

// ---------------------------------------------------------------------------
// Checks
// ---------------------------------------------------------------------------

const results = [];
const replySizes = [];
function check(name, ok, detail) {
  results.push({ name, ok: Boolean(ok), ...(detail === undefined ? {} : { detail }) });
}

async function main() {
  await serverRpc('initialize', {
    protocolVersion: '2025-06-18',
    capabilities: { extensions: { 'io.modelcontextprotocol/ui': { mimeTypes: ['text/html;profile=mcp-app'] } } },
    clientInfo: { name: 'fk-view-e2e', version: '0' },
  });
  server.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' })}\n`);
  await elsewhere('reset_workspace', { mode: 'empty' });
  await elsewhere('runway_simulator', { cash: 1_000_000, monthlyPayroll: 60_000, monthlyOpex: 10_000, monthlyRevenue: 20_000 });
  await elsewhere('saas_metrics_scorecard', { mrr: 20_000 });
  await elsewhere('upsert_investor', { name: 'Ada Partner', firm: 'Ada Capital', stage: 'contacted' });

  const cdp = new Cdp(await chromeCdp);
  await cdp.ready;
  const { targetId } = await cdp.send('Target.createTarget', { url: 'about:blank' });
  const { sessionId } = await cdp.send('Target.attachToTarget', { targetId, flatten: true });
  const s = (method, params) => cdp.send(method, params, sessionId);
  const errors = [];
  cdp.listeners.push(async (msg) => {
    if (msg.sessionId !== sessionId) return;
    if (msg.method === 'Runtime.exceptionThrown') errors.push(msg.params.exceptionDetails?.exception?.description ?? 'exception');
    if (msg.method === 'Runtime.bindingCalled' && msg.params.name === 'fkRelay') {
      const { id, name, args: toolArgs } = JSON.parse(msg.params.payload);
      try {
        const { msg: reply, bytes } = await serverRpc('tools/call', { name, arguments: toolArgs });
        replySizes.push({ tool: name, bytes, delta: Boolean(reply.result?.structuredContent?.delta), isError: Boolean(reply.result?.isError) });
        const payload = reply.error ? `null, ${JSON.stringify(reply.error.message)}` : JSON.stringify(reply.result);
        await s('Runtime.evaluate', { expression: `window.__fkReply(${id}, ${payload})` });
      } catch (err) {
        await s('Runtime.evaluate', { expression: `window.__fkReply(${id}, null, ${JSON.stringify(String(err))})` });
      }
    }
  });
  await s('Runtime.enable');
  await s('Page.enable');
  await s('Runtime.addBinding', { name: 'fkRelay' });
  await s('Page.navigate', { url: await hostPage() });

  const evaluate = async (expression) => {
    const r = await s('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    if (r.exceptionDetails) throw new Error(`${r.exceptionDetails.exception?.description ?? r.exceptionDetails.text}\n in: ${expression.slice(0, 160)}`);
    return r.result.value;
  };
  const inView = (body) => evaluate(`(() => { const d = document.getElementById('view').contentDocument; ${body} })()`);
  /** Waits in the page until `body` (run with `d` = the view's document) returns something truthy. */
  const waitFor = async (label, body) => {
    const r = await evaluate(`new Promise((resolve) => {
      const end = performance.now() + ${WAIT_CEILING_MS};
      const test = () => { try { return (() => { const d = document.getElementById('view').contentDocument; ${body} })(); } catch (e) { return ''; } };
      const tick = () => {
        const v = test();
        if (v) resolve({ v });
        else if (performance.now() > end) resolve({ late: String(v) });
        else setTimeout(tick, 20);
      };
      tick();
    })`);
    if (!('v' in r)) throw new Error(`no ${label} within ${WAIT_CEILING_MS / 1000} s (last: ${JSON.stringify(r.late)})`);
    return r.v;
  };
  const status = () => inView(`return d.querySelector('[data-status]')?.textContent ?? ''`);
  const fieldValue = (sel) => inView(`return d.querySelector(${JSON.stringify(sel)})?.value ?? null`);
  const change = (sel, value) =>
    inView(`const el = d.querySelector(${JSON.stringify(sel)}); if (!el) throw new Error('missing ${sel.replace(/'/g, '')}');
      el.value = ${JSON.stringify(String(value))}; el.dispatchEvent(new Event('change', { bubbles: true })); return true;`);
  const click = (sel) => inView(`const el = d.querySelector(${JSON.stringify(sel)}); if (!el) throw new Error('missing'); el.click(); return true;`);
  const calls = () => evaluate('window.fkCalls');
  const settled = () => waitFor('status settled', `const t = d.querySelector('[data-status]')?.textContent ?? ''; return t && t !== 'Saving...' ? t : ''`);
  const CASH = "input[data-s='runway'][data-k='cash']";
  const OPEX = "input[data-s='runway'][data-k='monthlyOpex']";
  const PAYROLL = "input[data-s='runway'][data-k='monthlyPayroll']";
  const fieldMsg = (sel) => inView(`const el = d.querySelector(${JSON.stringify(sel)}); const id = el?.getAttribute('aria-describedby');
    return id ? (d.getElementById(id.split(' ').pop())?.textContent ?? '') : ''`);

  // The host page's module script defines fkModelTool; wait for it in the page.
  await evaluate(`new Promise((resolve) => { const t = () => (typeof window.fkModelTool === 'function' ? resolve(true) : setTimeout(t, 20)); t(); })`);
  await evaluate('window.fkInitialized');
  // Round 49: the startup fallback race. The view asks fk_get_state 1.5 s after it connects if no result has come in
  // yet (for hosts that re-mount a view without replaying the tool result). A host slow to deliver the first result
  // makes that fallback fire; held here so its reply lands AFTER the model's runway_simulator result, it must not
  // replace the state (it would switch back to the overview and lose the view the result opened).
  await evaluate('window.fkHoldGetState = 2500; true');
  await evaluate('new Promise((r) => setTimeout(() => r(true), 1600))');
  await evaluate("window.fkModelTool('runway_simulator', {})");
  await waitFor('runway view', `return d.querySelector(${JSON.stringify(CASH)}) ? true : false`);
  await evaluate('new Promise((resolve) => { const t = () => (window.__getStateDelivered ? resolve(true) : setTimeout(t, 20)); t(); })');
  const afterRace = await inView(`return { view: d.querySelector('[data-nav] .on')?.dataset.view ?? null, cash: d.querySelector(${JSON.stringify(CASH)})?.value ?? null }`);
  check('a late startup fk_get_state reply (slow host) does not replace the tool result or the view it opened', afterRace.view === 'runway' && afterRace.cash === '1000000', afterRace);
  check('view renders the model tool result', Number(await fieldValue(CASH)) === 1_000_000, await fieldValue(CASH));

  // 1. A normal save: compact reply with the section's revision.
  await change(CASH, 900_000);
  await waitFor('save sent', `return true`);
  await settled();
  let c = (await calls()).at(-1);
  check('a field save asks for a compact reply and sends the runway revision', c.name === 'fk_save_section' && c.args.delta === true && typeof c.args.expectedRevision === 'string', c.args);
  check('the save landed and the view shows it', onDisk().runway.cash === 900_000 && Number(await fieldValue(CASH)) === 900_000 && (await status()) === 'Saved', await status());

  // 2. Two edits of one section in quick succession: queued, so they do not refuse each other.
  await change(CASH, 850_000);
  await change(PAYROLL, 61_000);
  // Both changes were sent in their change handlers (the status went to "Saving..." at once). The first
  // reply is superseded by the queued second one, which sets the status: wait for that one's "Saved".
  await waitFor('both saves replied', `return d.querySelector('[data-status]')?.textContent === 'Saved' ? true : ''`);
  check('rapid edits of one section both save (no self-conflict)', onDisk().runway.cash === 850_000 && onDisk().runway.monthlyPayroll === 61_000 && (await status()) === 'Saved', {
    disk: { cash: onDisk().runway.cash, payroll: onDisk().runway.monthlyPayroll },
    status: await status(),
  });

  // 3. Lost update: another chat saves a new cash figure; the view's cash edit, made on the old one, is refused, then the saved numbers load.
  await elsewhere('runway_simulator', { cash: 860_000 });
  await change(CASH, 1);
  const refusedText = await waitFor('conflict status', `const t = d.querySelector('[data-status]')?.textContent ?? ''; return /changed somewhere else|saved numbers/.test(t) ? t : ''`);
  await waitFor('reload after conflict', `return d.querySelector(${JSON.stringify(CASH)})?.value === '860000' ? true : ''`);
  const afterRefusal = { disk: onDisk().runway, cash: await fieldValue(CASH), status: await status(), inline: await fieldMsg(CASH) };
  check('a stale edit is refused, not saved over the other chat', afterRefusal.disk.cash === 860_000, afterRefusal.disk);
  check('the refusal names the field under it and the saved numbers are loaded', /Not saved: The cash in bank was changed somewhere else/.test(afterRefusal.inline) && afterRefusal.cash === '860000', { ...afterRefusal, disk: undefined, firstStatus: refusedText });
  // 3b. Field-level merge: another chat changes opex; the view's cash edit lands and the view shows both.
  await elsewhere('runway_simulator', { monthlyOpex: 22_222 });
  await change(CASH, 840_000);
  await settled();
  check(
    'a cash edit merges with an opex change made elsewhere, and the view shows both',
    onDisk().runway.cash === 840_000 && onDisk().runway.monthlyOpex === 22_222 && (await fieldValue(OPEX)) === '22222' && /Also showing changes made elsewhere/.test(await status()),
    { disk: onDisk().runway, status: await status() },
  );

  // 4. Another section changed elsewhere: the runway save lands, and the stale metrics are reloaded.
  await elsewhere('saas_metrics_scorecard', { mrr: 33_333 });
  await change(CASH, 830_000);
  const staleNote = await waitFor('stale note', `const t = d.querySelector('[data-status]')?.textContent ?? ''; return /changed elsewhere/.test(t) ? t : ''`);
  await click("[data-nav] [data-view='metrics']");
  await waitFor('metrics view', `return d.querySelector("input[data-s='metrics'][data-k='mrr']") ? true : ''`);
  check('a section changed elsewhere is reloaded after a save to another one', onDisk().runway.cash === 830_000 && (await fieldValue("input[data-s='metrics'][data-k='mrr']")) === '33333', { staleNote });

  // 5. Pipeline stage change: one investor comes back, not the whole pipeline.
  await click("[data-nav] [data-view='pipeline']");
  const invId = onDisk().pipeline.investors.find((i) => i.name === 'Ada Partner').id;
  await waitFor('pipeline view', `return d.querySelector("select[data-inv='${invId}']") ? true : ''`);
  await change(`select[data-inv='${invId}']`, 'meeting');
  await settled();
  c = (await calls()).at(-1);
  const stageReply = replySizes.at(-1);
  check('a stage change sends the pipeline revision and gets one investor back', c.name === 'fk_save_investor' && typeof c.args.expectedRevision === 'string' && stageReply.delta, { args: c.args, reply: stageReply });
  check('the stage change landed', onDisk().pipeline.investors.find((i) => i.id === invId).stage === 'meeting' && (await fieldValue(`select[data-inv='${invId}']`)) === 'meeting');

  // 6. What-if Keep after the runway was saved elsewhere: refused, the what-if stays on screen.
  await evaluate("window.fkModelTool('runway_simulator', { monthlyOpex: 1234, save: false })");
  await waitFor('what-if banner', `return d.querySelector("[data-act='whatif-keep']") ? true : ''`);
  await elsewhere('runway_simulator', { cash: 777_000 });
  await click("[data-act='whatif-keep']");
  const keepRefused = await waitFor('keep refused', `const t = d.querySelector('[data-status]')?.textContent ?? ''; return /Discard the what-if/.test(t) ? t : ''`);
  const bannerStill = await inView(`return Boolean(d.querySelector("[data-act='whatif-keep']"))`);
  check('Keep is refused when the runway was saved elsewhere after the what-if', onDisk().runway.cash === 777_000 && onDisk().runway.monthlyOpex !== 1234 && bannerStill, { keepRefused });
  await click("[data-act='whatif-discard']");
  await waitFor('discarded', `return d.querySelector("[data-act='whatif-keep']") ? '' : true`);
  check('Discard shows the saved numbers', (await fieldValue(CASH)) === '777000');

  // 7. What-if Keep with nothing in between: saved, scenario ends.
  await evaluate("window.fkModelTool('runway_simulator', { monthlyOpex: 4321, save: false })");
  await waitFor('what-if banner', `return d.querySelector("[data-act='whatif-keep']") ? true : ''`);
  await click("[data-act='whatif-keep']");
  await waitFor('kept', `return d.querySelector("[data-act='whatif-keep']") ? '' : true`);
  await settled();
  check('Keep saves the what-if when nothing changed in between', onDisk().runway.monthlyOpex === 4321 && onDisk().runway.cash === 777_000 && /Kept the what-if/.test(await status()), await status());

  // 8. Round 48: an equity_grant_planner result seeds the cap table's Grant planner, and "Add N planned
  // grants to my option grants" saves through fk_save_section (the real save path, not the demo shortcut).
  await elsewhere('cap_table_modeler', { holders: [{ name: 'Maya', kind: 'founder', shares: 9_000_000 }, { name: 'Jonas', kind: 'founder', shares: 1_000_000 }], optionPoolAvailable: 200_000, save: true });
  await evaluate("window.fkModelTool('equity_grant_planner', { grants: [{ name: 'Senior engineer', pct: 0.5 }, { name: 'Designer', shares: 120000, totalMonths: 24, cliffMonths: 6, grantDate: '2026-01-15' }] })");
  await waitFor('grant planner seeded', `const d0 = d.getElementById('grant-planner'); return d0 && d0.open && d0.querySelectorAll('.gprow').length === 2 ? true : ''`);
  const seeded = await inView(`const p = d.getElementById('grant-planner');
    return { open: !!p?.open, rows: p?.querySelectorAll('.gprow').length ?? 0, table: !!p?.querySelector('.gp-table'),
      effect: !!p?.querySelector('.gp-effect'), apply: p?.querySelector('#gp-apply')?.textContent ?? '',
      total: p?.querySelector('.gp-table tr.total')?.textContent.replace(/\s+/g, ' ').trim() ?? '',
      names: [...(p?.querySelectorAll('.gprow input[id$="-name"]') ?? [])].map((el) => el.value),
      pool: p?.querySelector('.gp-notes')?.textContent ?? '' };`);
  check('grant planner: the assistant\'s plan seeds the panel and opens it with its grants, table, pool and apply button', seeded.open && seeded.rows === 2 && seeded.table && seeded.effect && seeded.apply === 'Add 2 planned grants to my option grants' && seeded.names.join(' | ') === 'Senior engineer | Designer' && /Unissued option pool: [\d,]+ shares before/.test(seeded.pool), seeded);
  const seededPlan = await evaluate('JSON.parse(JSON.stringify(window.fkLast.result.structuredContent))');
  const totalShown = seededPlan.totalShares.toLocaleString('en-US').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  check('grant planner: the panel shows the same numbers as the tool', seededPlan.grants.length === 2 && (seeded.total.startsWith(`Total${totalShown}`) || seeded.total.startsWith(`Total ${totalShown}`)), { total: seeded.total, planTotal: seededPlan.totalShares });

  await click('#gp-apply');
  await waitFor('applied', `const t = d.querySelector('[data-status]')?.textContent ?? ''; return /Added 2 planned grants to your option grants\. Saved\./.test(t) ? t : ''`);
  await waitFor('rows cleared', `const p = d.getElementById('grant-planner'); return p && p.querySelectorAll('.gprow').length === 0 ? true : ''`);
  const cleared = await inView(`const p = d.getElementById('grant-planner'); return { rows: p?.querySelectorAll('.gprow').length ?? -1, open: !!p?.open, focus: document.activeElement?.id ?? '', status: d.querySelector('[data-status]')?.textContent ?? '' };`);
  const saved = onDisk();
  const appliedCall = (await calls()).filter((c) => c.name === 'fk_save_section').at(-1);
  check('grant planner: Add saves the two grants and lowers the unissued pool to the plan\'s after state through fk_save_section', appliedCall?.args?.section === 'capTable' && Array.isArray(appliedCall.args.data?.optionGrants) && appliedCall.args.data.optionGrants.length === 2 && appliedCall.args.data.optionPoolAvailable === seededPlan.pool.after && saved.capTable.optionGrants.length === 2 && saved.capTable.optionPoolAvailable === seededPlan.pool.after, { args: appliedCall?.args, savedGrants: saved.capTable.optionGrants, pool: saved.capTable.optionPoolAvailable, planPoolAfter: seededPlan.pool.after });
  check('grant planner: the saved grants carry the plan\'s strike, vesting and after-round setting', saved.capTable.optionGrants.every((g) => typeof g.id === 'string' && g.holder && g.shares > 0 && typeof g.strikePrice === 'number') && saved.capTable.optionGrants[1].totalMonths === 24 && saved.capTable.optionGrants[1].cliffMonths === 6 && saved.capTable.optionGrants[1].grantDate === '2026-01-15' && saved.capTable.optionGrants[0].afterRound !== true, saved.capTable.optionGrants);
  // Where focus goes after the save (Add a planned hire) is not asserted here: this harness clicks
  // programmatically inside a frame that does not hold document focus, and the view deliberately does not take
  // focus from the chat box then (`if (restoreTo && document.hasFocus())` in main.ts). The demo browser check,
  // where the view is the top document, covers it ("Add to my option grants … clears the applied row").
  check('grant planner: after the save the applied rows are gone, the panel stays open and says so', cleared.rows === 0 && cleared.open && cleared.status === 'Added 2 planned grants to your option grants. Saved.', cleared);

  // 9. Round 48: a workspace file exported by export_workspace imports back with save: true (the model flow).
  await elsewhere('set_company_profile', { name: 'Acme QA' });
  const exported = await evaluate("window.fkModelTool('export_workspace', {}).then(() => true)");
  const fileJson = await evaluate(`(() => { const r = window.fkLast.result; const f = (r.content ?? []).find((c) => c.type === 'resource'); return f?.resource?.text ?? ''; })()`);
  const beforeImport = onDisk();
  await elsewhere('reset_workspace', { mode: 'empty' });
  const emptied = onDisk();
  await evaluate(`window.fkModelTool('import_workspace', { json: ${JSON.stringify(fileJson)}, save: false }).then(() => true)`);
  const previewText = await evaluate(`(() => (window.fkLast.result.content ?? []).filter((c) => c.type === 'text').map((c) => c.text).join('\\n'))()`);
  const preview = await evaluate('window.fkLast.result.structuredContent.workspaceImport');
  await evaluate(`window.fkModelTool('import_workspace', { json: ${JSON.stringify(fileJson)}, save: true }).then(() => true)`);
  const restored = onDisk();
  check('workspace file: export_workspace attaches the workspace JSON (the file an install keeps)', exported === true && JSON.parse(fileJson).version === 1 && fileJson.endsWith('\n'), { bytes: fileJson.length });
  check('workspace file: a preview writes nothing and names the company and what the file holds', preview?.preview === true && emptied.capTable.holders.length === 0 && /Preview, nothing saved yet/.test(previewText) && preview.company === beforeImport.company.name, { preview, previewText: previewText.slice(0, 120), emptied: emptied.capTable.holders.length });
  const viewHeader = await inView(`return d.querySelector('#app header')?.textContent ?? ''`);
  check('workspace file: save: true restores every section the file carried, and the view shows the company again', restored.company.name === 'Acme QA' && restored.company.name === beforeImport.company.name && /Acme QA/.test(viewHeader) && JSON.stringify(restored.capTable.holders) === JSON.stringify(beforeImport.capTable.holders) && restored.capTable.optionGrants.length === 2 && JSON.stringify(restored.runway) === JSON.stringify(beforeImport.runway) && JSON.stringify(restored.pipeline.investors) === JSON.stringify(beforeImport.pipeline.investors), { company: restored.company.name, header: viewHeader.slice(0, 80), holders: restored.capTable.holders?.length, grants: restored.capTable.optionGrants?.length });

  // 10. Round 49: a workspace file cut off mid-file is refused with plain text (no stack); the saved workspace and
  // the numbers on screen stay as they were.
  const beforeBad = readFileSync(wsFile, 'utf8');
  const truncated = fileJson.slice(0, Math.floor(fileJson.length / 2));
  await evaluate(`window.fkModelTool('import_workspace', { json: ${JSON.stringify(truncated)}, save: true }).then(() => true)`);
  const badResult = await evaluate(`(() => { const r = window.fkLast.result; return { isError: !!r.isError, text: (r.content ?? []).filter((c) => c.type === 'text').map((c) => c.text).join('\\n') }; })()`);
  const badStatus = await status();
  const afterBad = readFileSync(wsFile, 'utf8');
  const viewAfterBad = await inView(`return d.querySelector('#app header')?.textContent ?? ''`);
  check(
    'workspace file: a cut-off file is refused with plain text and no stack, and changes neither the saved workspace nor the view',
    badResult.isError === true && /^Nothing was imported or changed\.\nThat is not valid JSON: /.test(badResult.text) && !/\n\s+at |Error:/.test(badResult.text) &&
      afterBad === beforeBad && /The last FounderKit call failed: Nothing was imported or changed\./.test(badStatus) && /That is not valid JSON:/.test(badStatus) &&
      !/\n\s+at |Error:/.test(badStatus) && /Acme QA/.test(viewAfterBad),
    { text: badResult.text.slice(0, 160), status: badStatus.slice(0, 240), header: viewAfterBad.slice(0, 60) },
  );

  // 11. Round 49: the Grant planner at 390 px inside the real host (the view in a ~390 px frame): the panel fits the
  // phone width, no two controls or blocks overlap, every control stays inside the viewport, and both tables scroll in
  // named focusable regions. (The iframe goes back to 960 px afterwards.)
  await evaluate("window.fkModelTool('equity_grant_planner', { grants: [{ name: 'Senior engineer', pct: 0.5 }, { name: 'Designer', shares: 120000, totalMonths: 24, cliffMonths: 6, grantDate: '2026-01-15' }] })");
  await waitFor('grant planner seeded again', `const d0 = d.getElementById('grant-planner'); return d0 && d0.open && d0.querySelectorAll('.gprow').length === 2 ? true : ''`);
  await evaluate(`document.getElementById('view').style.width = '390px'; new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => r(true))))`);
  const phone = await inView(`
    const panel = d.getElementById('grant-planner');
    const w = d.defaultView;
    const vis = (el) => { const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0 ? r : null; };
    const controls = [...panel.querySelectorAll('input, select, button')].map((el) => ({ el, id: el.id || el.tagName, r: vis(el) })).filter((c) => c.r);
    const blocks = [...panel.querySelectorAll('.grantrow, .gp-actions, .gp-tiles, .gp-list, .gp-notes')].map((el) => ({ el, id: el.id || el.className || el.tagName, r: vis(el) })).filter((c) => c.r);
    const hit = (a, b) => Math.min(a.right, b.right) - Math.max(a.left, b.left) > 0.5 && Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 0.5;
    // A parent and its child contain each other by design; only unrelated boxes must not intersect.
    const pair = (list) => { const out = []; for (let i = 0; i < list.length; i++) for (let j = i + 1; j < list.length; j++) { const a = list[i], b = list[j]; if (a.el.contains(b.el) || b.el.contains(a.el)) continue; if (hit(a.r, b.r)) out.push([a.id, b.id]); } return out; };
    const pr = panel.getBoundingClientRect();
    const regions = [...panel.querySelectorAll('[role=region]')].map((r) => ({ label: r.getAttribute('aria-label') ?? '', tab: r.getAttribute('tabindex') ?? '' }));
    return { iw: w.innerWidth, sw: d.documentElement.scrollWidth, controls: controls.length, blocks: blocks.length,
      controlOverlaps: pair(controls), blockOverlaps: pair(blocks),
      outside: controls.filter((c) => c.r.left < -1 || c.r.right > w.innerWidth + 1).map((c) => c.id),
      panel: { l: pr.left, r: pr.right }, regions };
  `);
  check(
    'grant planner at 390 px in the host: the panel fits, no controls or blocks overlap, every control is inside the viewport and both tables are named focusable regions',
    phone.iw >= 380 && phone.iw <= 390 && phone.sw <= phone.iw + 1 && phone.controls >= 20 && phone.blocks >= 6 && phone.controlOverlaps.length === 0 && phone.blockOverlaps.length === 0 &&
      phone.outside.length === 0 && phone.panel.l >= -1 && phone.panel.r <= phone.iw + 1 && phone.regions.length === 2 &&
      phone.regions.every((r) => r.tab === '0' && /scrollable/.test(r.label)),
    phone,
  );
  await evaluate(`document.getElementById('view').style.width = '960px'; new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => r(true))))`);

  check('no page errors', errors.length === 0, errors);
}

let fatal;
try {
  await main();
} catch (err) {
  fatal = String(err?.stack ?? err);
} finally {
  server.kill();
  chrome.kill('SIGTERM');
  await chromeExited;
  for (const dir of [home, chromeDir]) {
    try {
      rmSync(dir, { recursive: true, force: true });
    } catch {
      // best effort
    }
  }
}
const failed = results.filter((r) => !r.ok).length + (fatal ? 1 : 0);
console.log(JSON.stringify({ passed: results.filter((r) => r.ok).length, failed, ...(fatal ? { fatal } : {}), results, replySizes }, null, 1));
process.exit(failed ? 1 : 0);
