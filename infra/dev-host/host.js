/**
 * Minimal MCP Apps host for local development and self-testing.
 * Embeds the FounderKit view in an iframe via the SDK's AppBridge and proxies
 * the view's tool calls to the FounderKit HTTP server. Not a production host:
 * the iframe is same-origin and unsandboxed so the self-test can inspect it.
 */
import { AppBridge, PostMessageTransport } from '@modelcontextprotocol/ext-apps/app-bridge';

// Replaced at bundle time by serve.mjs.
const MCP_URL = __MCP_URL__;
const MODEL_TOOLS = ['founder_dashboard', 'runway_simulator', 'cap_table_modeler', 'saas_metrics_scorecard', 'fundraising_pipeline'];

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const logEl = document.getElementById('log');
const log = (line) => {
  logEl.textContent = `${line}\n${logEl.textContent}`.slice(0, 6000);
};

let rpcId = 1;
async function mcp(method, params) {
  const res = await fetch(MCP_URL, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      accept: 'application/json, text/event-stream',
      'mcp-protocol-version': '2025-06-18',
    },
    body: JSON.stringify({ jsonrpc: '2.0', id: rpcId++, method, params }),
  });
  const text = await res.text();
  const data = text.split('\n').find((l) => l.startsWith('data: '));
  const msg = JSON.parse(data ? data.slice(6) : text);
  if (msg.error) throw new Error(msg.error.message);
  return msg.result;
}

const iframe = document.getElementById('view');
const viewCalls = [];
/** Arguments of each view call, in the same order (the what-if step checks Keep's expectedRevision). */
const viewCallArgs = [];
let lastContext = null;
let lastMessage = null;

// The initial host context goes in the constructor: setHostContext() before connect() sends a
// notification with no transport and rejects with "Not connected" (an unhandled rejection).
const bridge = new AppBridge(
  null,
  { name: 'founderkit-dev-host', version: '0.1.0' },
  { openLinks: {}, serverTools: {}, logging: {}, updateModelContext: { text: {} }, message: { text: {} } },
  { hostContext: { theme: new URLSearchParams(location.search).get('theme') === 'dark' ? 'dark' : 'light' } },
);
bridge.oncalltool = async (params) => {
  viewCalls.push(params.name);
  viewCallArgs.push({ name: params.name, arguments: params.arguments ?? {} });
  log(`view -> tools/call ${params.name} ${JSON.stringify(params.arguments ?? {}).slice(0, 160)}`);
  return mcp('tools/call', params);
};
bridge.onupdatemodelcontext = async (params) => {
  lastContext = params;
  log(`view -> model context: ${JSON.stringify(params).slice(0, 300)}`);
  return {};
};
bridge.onmessage = async (params) => {
  lastMessage = params;
  log(`view -> chat message: ${JSON.stringify(params).slice(0, 300)}`);
  return {};
};
bridge.onsizechange = (params) => {
  if (params && params.height) iframe.style.height = `${Math.ceil(params.height)}px`;
};
const initialized = new Promise((resolve) => {
  bridge.oninitialized = () => {
    log('view initialized');
    resolve();
  };
});

async function runTool(name, args = {}) {
  log(`host -> tools/call ${name}`);
  const result = await mcp('tools/call', { name, arguments: args });
  await bridge.sendToolInput({ arguments: args });
  await bridge.sendToolResult(result);
  return result;
}

// For browser-check.mjs --host: lets a test act as the model (run a tool, send the result to the view).
window.fkHost = { runTool, mcp };

const bar = document.getElementById('bar');
for (const name of MODEL_TOOLS) {
  const b = document.createElement('button');
  b.textContent = name;
  b.onclick = () => runTool(name).catch((err) => log(`ERROR ${err.message}`));
  bar.appendChild(b);
}

async function selftest() {
  const out = {};
  const doc = () => iframe.contentDocument;
  const text = (sel) => {
    const el = doc().querySelector(sel);
    return el ? el.textContent.trim().replace(/\s+/g, ' ') : null;
  };
  // The visible status line is `[data-status]` (re-rendered); screen-reader announcements go
  // to the persistent `#live` region outside the rendered tree (2026-12-04 live-region fix).
  const status = () => text('[data-status]');
  const announced = () => text('#live');
  const change = (el, value) => {
    el.value = value;
    el.dispatchEvent(new Event('change', { bubbles: true }));
  };
  try {
    await Promise.race([initialized, sleep(8000).then(() => Promise.reject(new Error('view never sent ui initialized')))]);
    out.appInfo = bridge.getAppVersion();
    out.theme = doc().documentElement.dataset.theme ?? null;

    await runTool('runway_simulator');
    await sleep(300);
    out.afterToolResult = { title: text('h1'), activeTab: text('nav button.on'), runwayTile: text('.tile b') };

    change(doc().querySelector("input[data-s='runway'][data-k='cash']"), '3000000');
    await sleep(2500);
    out.afterCashEdit = {
      status: status(),
      runwayTile: text('.tile b'),
      cashInput: doc().querySelector("input[data-s='runway'][data-k='cash']").value,
      modelContext: lastContext,
    };

    const lastHire = (key) => {
      const all = Array.from(doc().querySelectorAll(`input[data-l='hires'][data-k='${key}']`));
      return all[all.length - 1];
    };
    doc().querySelector("button[data-act='add-row'][data-l='hires']").click();
    await sleep(1200);
    out.hireEditor = { rowsAfterAdd: doc().querySelectorAll("input[data-l='hires'][data-k='month']").length };
    change(lastHire('month'), '1');
    await sleep(900);
    change(lastHire('title'), 'Big hire');
    await sleep(900);
    change(lastHire('monthlyCost'), '200000');
    await sleep(1500);
    out.hireEditor.tileWithBigHire = text('.tile b');
    out.hireEditor.status = status();
    const hireDels = Array.from(doc().querySelectorAll("button[data-act='del-row'][data-l='hires']"));
    hireDels[hireDels.length - 1].click();
    await sleep(1500);
    out.hireEditor.rowsAfterDelete = doc().querySelectorAll("input[data-l='hires'][data-k='month']").length;
    out.hireEditor.tileAfterDelete = text('.tile b');

    doc().querySelector("nav button[data-view='pipeline']").click();
    await sleep(100);
    out.pipelineBefore = { committedTile: text('.tile b') };
    const select = doc().querySelector('select[data-inv]');
    out.movedInvestor = select.getAttribute('aria-label');
    change(select, 'committed');
    await sleep(1500);
    out.pipelineAfter = { committedTile: text('.tile b'), status: status(), activeTab: text('nav button.on') };

    const addInvestor = (name, firm, check) => {
      doc().querySelector('#nv-name').value = name;
      doc().querySelector('#nv-firm').value = firm;
      doc().querySelector('#nv-check').value = check;
      doc().querySelector("button[data-act='add']").click();
    };
    const callsBeforeAdd = viewCalls.length;
    addInvestor('New Angel', 'Test Capital', '250000');
    await sleep(1500);
    out.addedInvestor = {
      status: status(),
      cards: doc().querySelectorAll('.inv').length,
      hasCard: doc().querySelector('.inv b')?.textContent !== undefined && Array.from(doc().querySelectorAll('.inv b')).some((b) => b.textContent.trim() === 'New Angel'),
      calledServer: viewCalls.length > callsBeforeAdd,
    };
    const callsBeforeDup = viewCalls.length;
    addInvestor('new angel', 'Other Fund', '100000');
    await sleep(300);
    out.duplicateGuard = { status: status(), calledServer: viewCalls.length > callsBeforeDup };

    doc().querySelector("button[data-act='ask']").click();
    await sleep(300);
    out.askMessage = lastMessage;

    doc().querySelector("nav button[data-view='captable']").click();
    await sleep(100);
    out.capBefore = { founders: text('.tile b'), roundHint: !!text('.muted') };
    change(doc().querySelector("input[data-s='round'][data-k='preMoney']"), '30000000');
    change(doc().querySelector("input[data-s='round'][data-k='investment']"), '6000000');
    await sleep(2500);
    change(doc().querySelector("input[data-s='round'][data-k='name']"), 'Series B');
    await sleep(1200);
    change(doc().querySelector("input[data-s='round'][data-k='investor']"), 'Lead B');
    await sleep(1500);
    const headings = Array.from(doc().querySelectorAll('h2')).map((h) => h.textContent.trim());
    out.roundName = {
      status: status(),
      heading: headings.find((h) => h.startsWith('Ownership')),
      roundNameValue: doc().querySelector("input[data-s='round'][data-k='name']").value,
    };
    out.capAfter = {
      status: status(),
      founders: text('.tile b'),
      dilution: doc().querySelectorAll('.tile b')[1]?.textContent.trim(),
      rowCount: doc().querySelectorAll('table tr').length,
      safeHeadings: Array.from(doc().querySelectorAll('h2')).map((h) => h.textContent.trim()),
    };

    const openDetails = () => {
      const d = doc().querySelector('details.detail');
      if (d && !d.open) d.querySelector('summary').click();
    };
    openDetails();
    out.capEditors = { holderRows: doc().querySelectorAll("input[data-l='holders'][data-k='shares']").length };
    doc().querySelector("button[data-act='add-row'][data-l='holders']").click();
    await sleep(1200);
    openDetails();
    const shareInputs = Array.from(doc().querySelectorAll("input[data-l='holders'][data-k='shares']"));
    change(shareInputs[shareInputs.length - 1], '10000000');
    await sleep(1600);
    openDetails();
    out.capEditors.afterAddHolder = {
      founders: text('.tile b'),
      status: status(),
      rows: doc().querySelectorAll("input[data-l='holders'][data-k='shares']").length,
    };
    const holderDels = Array.from(doc().querySelectorAll("button[data-act='del-row'][data-l='holders']"));
    holderDels[holderDels.length - 1].click();
    await sleep(1400);
    openDetails();
    out.capEditors.afterDeleteHolder = {
      founders: text('.tile b'),
      rows: doc().querySelectorAll("input[data-l='holders'][data-k='shares']").length,
    };
    doc().querySelector("button[data-act='add-row'][data-l='safes']").click();
    await sleep(1200);
    openDetails();
    const safeAmounts = Array.from(doc().querySelectorAll("input[data-l='safes'][data-k='amount']"));
    const safeCaps = Array.from(doc().querySelectorAll("input[data-l='safes'][data-k='cap']"));
    change(safeAmounts[safeAmounts.length - 1], '1000000');
    await sleep(1000);
    openDetails();
    change(safeCaps[safeCaps.length - 1], '5000000');
    await sleep(1600);
    openDetails();
    out.capEditors.afterAddSafe = {
      founders: text('.tile b'),
      status: status(),
      safes: doc().querySelectorAll("input[data-l='safes'][data-k='amount']").length,
    };
    const safeDels = Array.from(doc().querySelectorAll("button[data-act='del-row'][data-l='safes']"));
    safeDels[safeDels.length - 1].click();
    await sleep(1400);

    // Impossible terms must show a readable banner and still leave the editor available to fix them.
    change(doc().querySelector("input[data-s='round'][data-k='preMoney']"), '1000000');
    await sleep(1600);
    out.capError = {
      banners: Array.from(doc().querySelectorAll('.banner')).map((b) => b.textContent.trim()),
      editorStillThere: !!doc().querySelector('details.detail'),
    };
    change(doc().querySelector("input[data-s='round'][data-k='preMoney']"), '24000000');
    await sleep(1600);
    out.capRecovered = {
      banners: Array.from(doc().querySelectorAll('.banner')).map((b) => b.textContent.trim()),
      founders: text('.tile b'),
    };

    doc().querySelector("nav button[data-view='metrics']").click();
    await sleep(100);
    change(doc().querySelector("input[data-s='metrics'][data-k='mrr']"), '50000');
    await sleep(1500);
    out.metricsAfter = { status: status(), arrTile: text('.tile b') };

    doc().querySelector("nav button[data-view='runway']").click();
    await sleep(100);
    out.monthlyDetail = text('details.detail summary');

    // What-if Keep / Discard (ui/whatif.ts) through the real view-only tools. The model's
    // runway_simulator with save=false sends a draft; Discard reloads the saved numbers,
    // Keep saves the changed section with fk_save_section.
    const opex = () => doc().querySelector("input[data-s='runway'][data-k='monthlyOpex']")?.value ?? null;
    const savedOpex = async () => (await mcp('tools/call', { name: 'fk_get_state', arguments: {} })).structuredContent.workspace.runway.monthlyOpex;
    const opexBefore = await savedOpex();
    await runTool('runway_simulator', { monthlyOpex: 77777, save: false });
    await sleep(400);
    out.whatIf = {
      banner: Array.from(doc().querySelectorAll('.banner')).map((b) => b.textContent.trim()).join(' | '),
      shownOpex: opex(),
      hasKeep: !!doc().querySelector("button[data-act='whatif-keep']"),
    };
    doc().querySelector("button[data-act='whatif-discard']")?.click();
    await sleep(1500);
    out.whatIf.afterDiscard = { opex: opex(), savedOpex: await savedOpex(), status: status(), draftBanner: !!doc().querySelector("button[data-act='whatif-keep']") };
    await runTool('runway_simulator', { monthlyOpex: 77777, save: false });
    await sleep(400);
    doc().querySelector("button[data-act='whatif-keep']")?.click();
    await sleep(1500);
    out.whatIf.afterKeep = { opex: opex(), savedOpex: await savedOpex(), status: status(), draftBanner: !!doc().querySelector("button[data-act='whatif-keep']") };
    const keepArgs = viewCallArgs.filter((c) => c.name === 'fk_save_section').at(-1)?.arguments ?? {};
    out.whatIf.keepSentRevision = typeof keepArgs.expectedRevision === 'string';
    // Keep after the runway was saved somewhere else (here: another window's view save, which,
    // unlike a model save, keeps the sample this self-test relies on later): refused, nothing
    // overwritten, the what-if stays on screen, and Discard shows the saved numbers.
    const savedRunway = async () => (await mcp('tools/call', { name: 'fk_get_state', arguments: {} })).structuredContent.workspace.runway;
    await runTool('runway_simulator', { monthlyOpex: 55555, save: false });
    await sleep(400);
    await mcp('tools/call', { name: 'fk_save_section', arguments: { section: 'runway', data: { cash: 1234567 } } });
    doc().querySelector("button[data-act='whatif-keep']")?.click();
    await sleep(1500);
    const afterConflict = await savedRunway();
    out.whatIf.keepConflict = {
      status: status(),
      draftBanner: !!doc().querySelector("button[data-act='whatif-keep']"),
      savedOpex: afterConflict.monthlyOpex,
      savedCash: afterConflict.cash,
    };
    doc().querySelector("button[data-act='whatif-discard']")?.click();
    await sleep(1500);
    out.whatIf.keepConflict.afterDiscard = { opex: opex(), draftBanner: !!doc().querySelector("button[data-act='whatif-keep']") };
    const conflict = out.whatIf.keepConflict;
    out.whatIf.pass =
      out.whatIf.hasKeep && out.whatIf.shownOpex === '77777' &&
      out.whatIf.afterDiscard.savedOpex === opexBefore && !out.whatIf.afterDiscard.draftBanner &&
      out.whatIf.afterKeep.savedOpex === 77777 && !out.whatIf.afterKeep.draftBanner &&
      out.whatIf.keepSentRevision &&
      /changed somewhere else/.test(conflict.status ?? '') && conflict.draftBanner &&
      conflict.savedOpex === 77777 && conflict.savedCash === 1234567 &&
      conflict.afterDiscard.opex === '77777' && !conflict.afterDiscard.draftBanner;
    // Destructive path: "Start empty" wipes the sample in this throwaway workspace. It takes two
    // clicks: the first only warns, the second resets (main.ts `pendingReset`). The first view
    // save above adopted the sample, and "Start empty" is only offered on the sample banner
    // (key_decisions/2026-12-11-sample-semantics.md), so the model reloads the sample first.
    await runTool('reset_workspace', { mode: 'sample' });
    await sleep(400);
    doc().querySelector("nav button[data-view='overview']").click();
    await sleep(100);
    const freshButton = () => doc().querySelector("button[data-act='fresh']");
    out.hasFreshButton = !!freshButton();
    out.afterFresh = {};
    if (freshButton()) {
      const callsBefore = viewCalls.length;
      freshButton().click();
      await sleep(300);
      out.freshConfirm = {
        status: status(),
        announced: announced(),
        resetCalled: viewCalls.slice(callsBefore).some((c) => JSON.stringify(c).includes('reset_workspace')),
        stillSample: !!freshButton(),
      };
      freshButton()?.click();
      await sleep(1500);
      out.afterFresh = { title: text('h1'), banner: text('.banner'), runwayCard: text('.cards .card b'), status: status() };
    }
    const sampleButton = doc().querySelector("button[data-act='sample']");
    out.afterFresh.hasSampleButton = !!sampleButton;
    if (sampleButton) {
      sampleButton.click();
      await sleep(1500);
      out.afterSample = { title: text('h1'), banner: text('.banner') };
    }

    out.viewCalls = viewCalls;
    out.iframeHeight = iframe.style.height;
    out.ok = true;
  } catch (err) {
    out.ok = false;
    out.error = String((err && err.stack) || err);
    out.viewCalls = viewCalls;
  }
  document.getElementById('result').textContent = `FKRESULT_START${JSON.stringify(out, null, 1)}FKRESULT_END`;
}

// Connect the bridge before the view loads so its ui/initialize request is not missed.
await bridge.connect(new PostMessageTransport(iframe.contentWindow, iframe.contentWindow));
iframe.src = '/app.html';

if (new URLSearchParams(location.search).has('selftest')) {
  void selftest();
} else {
  initialized.then(() => runTool('founder_dashboard')).catch((err) => log(`ERROR ${err.message}`));
}
