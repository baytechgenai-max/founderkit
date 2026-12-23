#!/usr/bin/env node
/**
 * Builds the static web demo (infra/web-demo/dist/ by default) for Cloudflare Pages or any
 * static host. No server, no secrets: the real FounderKit server and store run in the
 * visitor's browser (see host.js), and the numbers are kept in their own localStorage.
 *
 * Usage (build the view first: npm run build):
 *   node infra/web-demo/build.mjs [outDir]
 *
 * The output is scanned before it is written (scanForLeaks): a local path, a personal
 * address or anything that looks like a key fails the build.
 */
import { build } from 'esbuild';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(here, '..', '..');
const shim = (name) => path.join(here, 'shims', `${name}.js`);

/** Things that must never ship in a public static site. Each entry: [name, pattern]. */
export const LEAK_PATTERNS = [
  ['macOS home path', /\/Users\/[A-Za-z0-9._-]+/],
  ['Linux home path', /\/home\/[A-Za-z0-9._-]+\//],
  ['Windows user path', /[A-Za-z]:\\\\?Users\\\\?[A-Za-z0-9._-]+/],
  ['temp folder path', /\/(?:private\/)?(?:var\/folders|tmp)\/[A-Za-z0-9._-]+\//],
  ['file URL', /file:\/\/\/[A-Za-z]/],
  ['email address', /[A-Za-z0-9._%+-]+@(?:gmail|outlook|hotmail|yahoo|icloud|qq|163)\.com/i],
  ['Stripe key', /\b(?:sk|rk)_(?:live|test)_[A-Za-z0-9]{8,}/],
  ['OpenAI-style key', /\bsk-[A-Za-z0-9_-]{20,}/],
  ['Anthropic key', /\bsk-ant-[A-Za-z0-9_-]{10,}/],
  ['GitHub token', /\bgh[pousr]_[A-Za-z0-9]{20,}/],
  ['AWS access key', /\bAKIA[0-9A-Z]{16}\b/],
  ['Cloudflare API token name', /CLOUDFLARE_API_TOKEN\s*[:=]\s*['"][^'"]+/],
  ['private key block', /-----BEGIN [A-Z ]*PRIVATE KEY-----/],
];

/** Returns one finding per leak: { file, name, sample }. */
export function scanForLeaks(files) {
  const found = [];
  for (const [file, text] of Object.entries(files)) {
    for (const [name, re] of LEAK_PATTERNS) {
      const m = text.match(re);
      if (m) found.push({ file, name, sample: m[0].slice(0, 40) });
    }
  }
  return found;
}

/** The host page script, bundled for the browser with Node's built-ins replaced by ./shims. */
export async function bundleHost() {
  const out = await build({
    entryPoints: [path.join(here, 'host.js')],
    bundle: true,
    format: 'esm',
    platform: 'browser',
    target: 'es2022',
    minify: true,
    legalComments: 'none',
    write: false,
    absWorkingDir: repo,
    alias: { 'node:fs': shim('fs'), 'node:os': shim('os'), 'node:path': shim('path'), 'node:crypto': shim('crypto') },
    inject: [shim('process')],
    logLevel: 'warning',
  });
  return out.outputFiles[0].text;
}

/** Buttons that drive the view or the page's state: a click on one before the view is ready is held (PAGE's first script). */
export const HELD = "[data-open], #own-save, #own-export, #own-ocf, #own-csv, #own-delete, #prompts button, #reset, #mode-sample, #mode-own";

/** The page shell. Exported so a test can check what the demo says about hosts. */
export const PAGE = `<!doctype html>
<html lang='en'>
<head>
<meta charset='utf-8'>
<meta name='viewport' content='width=device-width, initial-scale=1'>
<title>FounderKit demo: investor updates, runway, cap table and fundraising in your AI chat</title>
<meta name='description' content='Write your monthly investor update in your browser, for your own company or a fictional sample: every number and the change since your last update from your own figures, then copy the email. Runway, cap table with SAFE conversion and Open Cap Table Format import, term sheets, SaaS metrics and a fundraising pipeline. No install, no account; your data stays in your browser.'>
<meta name='color-scheme' content='light dark'>
<link rel='stylesheet' href='demo.css'>
<link rel='icon' href='favicon.svg' type='image/svg+xml'>
<script>
// Until host.js has loaded the view (body[data-ready]), a click on a button that drives it would do nothing or be
// undone by the first dashboard. It is held here, said on screen, and host.js does it once the view is ready.
document.addEventListener('click', function (e) {
  if (document.body.dataset.ready) return;
  var b = e.target instanceof Element ? e.target.closest('${HELD}') : null;
  if (!b) return;
  e.preventDefault();
  e.stopImmediatePropagation();
  if (window.fkHeld && window.fkHeld !== b) window.fkHeld.removeAttribute('aria-busy');
  window.fkHeld = b;
  b.setAttribute('aria-busy', 'true');
  document.getElementById('held').textContent = 'Loading the view. What you chose opens as soon as it is ready.';
}, true);
</script>
</head>
<body>
<header class='top'>
  <h1>FounderKit <span>live demo</span></h1>
  <p class='lede'>Write your monthly investor update: FounderKit supplies every number and what changed since the update you last sent, and says what investors will ask about. Plus runway, cap table, term sheet comparison, SaaS metrics and a fundraising pipeline. Made to open inside your AI chat; here it runs in this page, with no install and no account.</p>
  <div class='modes' role='group' aria-label='Whose numbers'>
    <button type='button' id='mode-sample' aria-pressed='true'>Sample company <span>fictional, with a simulated assistant</span></button>
    <button type='button' id='mode-own' aria-pressed='false'>Use my own company <span>start blank or import; you type, no assistant</span></button>
  </div>
</header>
<aside class='notice' id='sample-note' aria-label='About this demo'>
  <p><strong>This is a demo; real use runs locally in your AI chat.</strong> FounderKit is an MCP App: in an MCP Apps host (such as Claude or VS Code) the assistant opens this view and reads the same numbers. It has been tested in our own AppBridge host, and a robot has run it in two open-source MCP Apps hosts (MCP Inspector and Open WebUI); it has not yet run inside Claude, ChatGPT or VS Code themselves. Here, this page plays the host and the assistant is simulated.</p>
  <p><strong>Sample data:</strong> Lumen Labs and everyone in it are fictional. Your edits are stored only in this browser (localStorage) and nothing is sent anywhere. <button type='button' id='reset'>Reset the demo</button> <a class='jump' href='#try'>Try asking the simulated assistant</a></p>
  <p>For your own numbers, choose <strong>Use my own company</strong> above: start blank or import a cap table, then write the update yourself.</p>
  <p id='shared' hidden></p>
</aside>
<aside class='own-note' id='own-note' aria-label='Your company: where it is stored' hidden>
  <p><strong>Your company. It is stored only in this browser, on this device</strong> (localStorage): nothing is sent anywhere, there is no account, and no one else can see it. Clearing this site's data in your browser deletes it, so export a copy after each update. The export is the same file a FounderKit install keeps at <code>~/.founderkit/workspace.json</code>.</p>
  <p class='own-actions'><button type='button' id='own-export'>Export workspace (.json)</button> <button type='button' id='own-ocf'>Download the cap table as OCF (.ocf.zip)</button> <button type='button' id='own-csv'>Download the cap table as CSV</button> <label class='file-button'><input type='file' id='own-import' accept='.json,application/json'>Import a workspace (.json)</label> <button type='button' id='own-delete'>Delete my company from this browser</button></p>
  <p id='own-status' role='status' aria-live='polite'></p>
</aside>
<main class='grid'>
  <section class='stage' aria-label='FounderKit view, as your chat would show it'>
    <iframe id='view' title='FounderKit view' sandbox='allow-scripts allow-forms allow-downloads' allow='clipboard-write'></iframe>
  </section>
  <section class='side' id='try' aria-label='Simulated chat'>
    <h2>Try asking</h2>
    <p class='muted'>Each question runs the tool call an assistant would make, on the real FounderKit server running in this page.</p>
    <div id='prompts' class='prompts'></div>
    <div id='chat' class='chat' aria-live='polite'></div>
    <h2>What the assistant knows</h2>
    <p class='muted'>The view keeps the assistant up to date. After you edit a number, the latest note it sent appears here.</p>
    <pre id='model-context' class='ctx'>Nothing yet. Edit a number in the view.</pre>
  </section>
  <section class='side' id='own' aria-label='Your company, step by step' hidden>
    <h2>Your company, step by step</h2>
    <p class='muted'>No assistant here: you type the numbers and the words, and the same FounderKit engine an assistant would call works out everything else.</p>
    <ol class='steps'>
      <li><b>Name it.</b>
        <span class='own-profile'><label>Company name <input id='own-name' maxlength='80' autocomplete='organization'></label>
        <label>Currency <input id='own-currency' maxlength='5' size='5' list='own-currencies' autocomplete='off'></label>
        <datalist id='own-currencies'><option value='USD'><option value='EUR'><option value='GBP'><option value='CAD'><option value='AUD'><option value='SGD'><option value='INR'><option value='JPY'><option value='CHF'></datalist>
        <button type='button' id='own-save'>Save</button></span></li>
      <li><b>Enter your numbers.</b> Each field saves when you leave it.
        <span class='open-list'><button type='button' data-open='runway_simulator'>Cash, revenue and monthly costs (Runway)</button>
        <button type='button' data-open='saas_metrics_scorecard'>MRR, churn and growth (Metrics)</button>
        <button type='button' data-open='cap_table_modeler'>Cap table: type it, or import a CSV or an Open Cap Table Format export</button>
        <button type='button' data-open='fundraising_pipeline'>Investors you are talking to (Pipeline)</button></span>
        <b>Or import them</b> from QuickBooks Online, Xero or a spreadsheet: export the Profit and Loss and the Balance Sheet to CSV, one column per month, then choose the files under Runway, <i>Import from your accounting tool</i>. You see every change before it is saved.
        <span class='open-list'><button type='button' data-open='runway_simulator' data-import>Import from QuickBooks, Xero or a CSV</button></span>
        <b>Bill through Stripe, Paddle, Lemon Squeezy, Polar, Recurly or RevenueCat?</b> Export your subscriptions to CSV and choose it under Runway, <i>Import from your billing system</i>: MRR, its movements and customers for the Metrics, month by month.
        <span class='open-list'><button type='button' data-open='saas_metrics_scorecard' data-import='stripe'>Import from Stripe</button>
        <button type='button' data-open='saas_metrics_scorecard' data-import='paddle'>Import from Paddle</button>
        <button type='button' data-open='saas_metrics_scorecard' data-import='lemonsqueezy'>Import from Lemon Squeezy</button>
        <button type='button' data-open='saas_metrics_scorecard' data-import='polar'>Import from Polar</button>
        <button type='button' data-open='saas_metrics_scorecard' data-import='recurly'>Import from Recurly</button>
        <button type='button' data-open='saas_metrics_scorecard' data-import='revenuecat'>Import from RevenueCat</button></span></li>
      <li><b>Write this month's investor update.</b> Every number, and the change since your last update, comes from step 2; you write the highlights, lowlights, goals and asks, and what became of last month's.
        <span class='open-list'><button type='button' data-open='investor_update'>Open the investor update</button></span>
        Then <b>Copy the update</b> into your email, and <b>Record as sent</b>: next month's update shows what changed since and asks about these goals.</li>
      <li><b>Keep a copy.</b> Export the workspace (above the view) after each update; import it here or on another computer. Moving to Carta, Pulley or a lawyer's system? <b>Download the cap table as OCF</b>, the open standard they import (also under the cap table in the view); it lists what the format cannot hold.</li>
    </ol>
  </section>
  <button type='button' id='to-reply' class='to-reply' hidden>The assistant replied: read it</button>
  <p id='held' class='held' role='status'></p>
</main>
<footer class='foot'>
  <p>MIT licensed: <a href='https://github.com/baytechgenai-max/founderkit' rel='noopener'>FounderKit on GitHub</a>. Local-first: in real use the workspace is one JSON file on your machine. No account, no cloud, no telemetry.</p>
</footer>
<script type='module' src='host.js'></script>
</body>
</html>
`;

const FAVICON = `<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 64 64'><rect width='64' height='64' rx='14' fill='#2457d6'/><path d='M18 46V18h26v7H26v6h15v7H26v8z' fill='#fff'/></svg>
`;

const CSS = `:root { --bg: #f4f5f7; --fg: #16181d; --muted: #5b616e; --card: #fff; --line: #d5d8de; --accent: #2457d6; --note: #fff6dd; --note-line: #e6c65c; --own: #e7f6ec; --own-line: #4fa86a; }
@media (prefers-color-scheme: dark) { :root { --bg: #111317; --fg: #e8eaee; --muted: #a2a8b4; --card: #1b1e24; --line: #2e333c; --accent: #8fb0ff; --note: #2a2414; --note-line: #7a6420; --own: #13261a; --own-line: #3f7f52; } }
* { box-sizing: border-box; }
body { margin: 0; background: var(--bg); color: var(--fg); font: 15px/1.5 system-ui, -apple-system, Segoe UI, Roboto, sans-serif; }
.top { max-width: 1280px; margin: 0 auto; padding: 20px 16px 4px; }
.top h1 { margin: 0; font-size: 24px; }
.top h1 span { font-weight: 500; color: var(--muted); font-size: 16px; margin-left: 6px; }
.lede { margin: 4px 0 0; color: var(--muted); }
.notice, .own-note { max-width: 1280px; margin: 12px auto; padding: 10px 14px; background: var(--note); border: 1px solid var(--note-line); border-radius: 10px; }
.notice, .own-note { margin-left: max(16px, calc((100% - 1280px) / 2)); margin-right: max(16px, calc((100% - 1280px) / 2)); }
.own-note { background: var(--own); border-color: var(--own-line); }
.notice p, .own-note p { margin: 4px 0; }
.own-note code { font-size: 13px; overflow-wrap: anywhere; }
[hidden] { display: none !important; }
.notice button, .prompts button, .own-note button, .file-button, .side button, .modes button { font: inherit; cursor: pointer; border-radius: 8px; border: 1px solid var(--line); background: var(--card); color: var(--fg); padding: 4px 10px; }
.notice button:focus-visible, .prompts button:focus-visible, .own-note button:focus-visible, .side button:focus-visible, .modes button:focus-visible, .file-button:focus-within { outline: 2px solid var(--accent); outline-offset: 2px; }
.own-actions { display: flex; flex-wrap: wrap; gap: 6px; }
.file-button { position: relative; display: inline-block; }
.file-button input { position: absolute; width: 1px; height: 1px; opacity: 0; overflow: hidden; }
#own-delete.confirm { border-color: #c0392b; color: #c0392b; font-weight: 600; }
@media (prefers-color-scheme: dark) { #own-delete.confirm { border-color: #ff8a80; color: #ff8a80; } }
#own-status:empty { display: none; }
/* Phones (and any touch screen): every control on the page is a 44 px touch target. */
@media (max-width: 640px), (pointer: coarse) {
  .notice button, .prompts button, .own-note button, .file-button, .side button, .modes button, .steps input, .to-reply { min-height: 44px; min-width: 44px; }
  .file-button { display: inline-flex; align-items: center; }
}
.modes { display: flex; flex-wrap: wrap; gap: 8px; margin: 10px 0 0; }
.modes button { text-align: left; padding: 6px 12px; line-height: 1.3; }
.modes button span { display: block; font-size: 12px; color: var(--muted); }
.modes button[aria-pressed='true'] { border: 2px solid var(--accent); padding: 5px 11px; font-weight: 600; }
.modes button[aria-pressed='true'] span { font-weight: 400; }
.steps { margin: 6px 0 0; padding-left: 20px; display: flex; flex-direction: column; gap: 10px; font-size: 14px; }
.steps li > span { display: flex; flex-wrap: wrap; gap: 6px; margin: 6px 0; align-items: end; }
.steps .open-list { flex-direction: column; align-items: stretch; }
.steps .open-list button { text-align: left; }
.steps label { display: flex; flex-direction: column; font-size: 13px; color: var(--muted); }
.steps input { font: inherit; color: var(--fg); background: var(--bg); border: 1px solid var(--line); border-radius: 6px; padding: 4px 6px; max-width: 100%; }
#own-name { width: 14em; }
#own-currency { width: 5.5em; }
#mode-own[aria-pressed='false'] { border-color: var(--accent); }
/* On a phone the steps come first: each step's button then brings the view into sight. */
@media (max-width: 960px) { body[data-mode='own'] #own { order: -1; } }
.grid { max-width: 1280px; margin: 0 auto; padding: 0 16px 16px; display: grid; grid-template-columns: minmax(0, 1fr) 360px; gap: 16px; align-items: start; }
@media (max-width: 960px) { .grid { grid-template-columns: minmax(0, 1fr); } }
.jump { color: var(--accent); white-space: nowrap; }
@media (min-width: 961px) { .jump { display: none; } }
#view { width: 100%; height: 640px; border: 1px solid var(--line); border-radius: 12px; background: var(--card); display: block; }
.side { background: var(--card); border: 1px solid var(--line); border-radius: 12px; padding: 12px 14px; }
.side h2 { font-size: 15px; margin: 6px 0 2px; }
.muted { color: var(--muted); font-size: 13px; margin: 2px 0 8px; }
.prompts { display: flex; flex-direction: column; gap: 6px; }
.prompts button { text-align: left; }
.prompts button:hover { border-color: var(--accent); }
.chat { margin: 10px 0; max-height: 360px; overflow: auto; display: flex; flex-direction: column; gap: 6px; }
.chat:empty { display: none; }
.msg { border-radius: 10px; padding: 6px 10px; font-size: 13px; }
.msg p { margin: 0; }
.msg.user { background: var(--accent); color: var(--card); align-self: flex-end; max-width: 90%; }
.msg.assistant { border: 1px solid var(--line); }
.msg pre, .ctx { white-space: pre-wrap; word-break: break-word; font: 12px/1.45 ui-monospace, SFMono-Regular, Menlo, monospace; margin: 6px 0 0; }
.ctx { background: var(--bg); border-radius: 8px; padding: 8px; max-height: 220px; overflow: auto; }
/* Sits at the top of the screen, above the view (the page scrolls the view to just below it), so it never covers the view's rows; it goes away by itself. */
.to-reply { position: fixed; left: 50%; top: 8px; transform: translateX(-50%); max-width: calc(100% - 32px); white-space: nowrap; z-index: 5; font: inherit; font-size: 14px; cursor: pointer; border: 0; border-radius: 999px; padding: 8px 16px; background: var(--accent); color: var(--card); box-shadow: 0 2px 10px rgba(0, 0, 0, 0.25); }
.to-reply:focus-visible { outline: 2px solid var(--fg); outline-offset: 2px; }
/* A click held until the view has loaded (index.html's first script): said at the top of the screen, and on the button. */
.held { position: fixed; left: 50%; top: 8px; transform: translateX(-50%); max-width: calc(100% - 32px); z-index: 6; margin: 0; font-size: 14px; border-radius: 10px; padding: 8px 14px; background: var(--fg); color: var(--bg); box-shadow: 0 2px 10px rgba(0, 0, 0, 0.25); }
.held:empty { display: none; }
[aria-busy='true'] { cursor: progress; border-color: var(--accent) !important; }
[aria-busy='true']::after { content: ' (opening...)'; color: var(--muted); font-weight: 400; }
.foot { max-width: 1280px; margin: 0 auto; padding: 0 16px 24px; color: var(--muted); font-size: 13px; }
`;

// Cloudflare Pages response headers. Nothing on this site talks to the network: the view and
// the host script make no requests (connect-src 'none'). Only this site may frame its pages
// (index.html frames app.html); other sites may not (frame-ancestors, X-Frame-Options).
export const HEADERS = `/*
  Content-Security-Policy: default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self'; connect-src 'none'; frame-src 'self'; object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'self'
  X-Frame-Options: SAMEORIGIN
  X-Content-Type-Options: nosniff
  Referrer-Policy: no-referrer
  Permissions-Policy: camera=(), microphone=(), geolocation=()
`;

/** Builds the demo into outDir and returns { files, leaks }. Throws on a leak. */
export async function buildWebDemo(outDir = path.join(here, 'dist')) {
  const appHtml = await readFile(path.join(repo, 'frontend', 'dist', 'app.html'), 'utf8').catch(() => {
    throw new Error('frontend/dist/app.html is missing: run npm run build first.');
  });
  const files = { 'index.html': PAGE, 'demo.css': CSS, 'favicon.svg': FAVICON, 'host.js': await bundleHost(), 'app.html': appHtml, _headers: HEADERS };
  const leaks = scanForLeaks(files);
  if (leaks.length) throw new Error(`Refusing to write the demo, it would leak: ${JSON.stringify(leaks)}`);
  await rm(outDir, { recursive: true, force: true });
  await mkdir(outDir, { recursive: true });
  for (const [name, text] of Object.entries(files)) await writeFile(path.join(outDir, name), text);
  return { outDir, files: Object.keys(files), bytes: Object.fromEntries(Object.entries(files).map(([k, v]) => [k, Buffer.byteLength(v)])) };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const result = await buildWebDemo(process.argv[2] ? path.resolve(process.argv[2]) : undefined);
  console.log(JSON.stringify({ ...result, outDir: path.relative(repo, result.outDir) }, null, 1));
}
