#!/usr/bin/env node
/**
 * Checks that the view's tree-shaking option (`vite.config.ts`: the MCP SDK's client and
 * core modules marked side-effect free) leaves the App <-> host protocol working.
 *
 * It bundles `App` and `AppBridge` from @modelcontextprotocol/ext-apps twice, without and
 * with the option, connects them over an in-memory transport in Node, and runs the same
 * exchange on both: initialize, host context, a tool-result notification, a tool call, a
 * failing tool call and an unsupported request. Both bundles must give identical results.
 * No server, browser or network. Rerun after upgrading @modelcontextprotocol/*.
 *
 *   node frontend/scripts/sdk-treeshake-smoke.mjs
 */
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'vite';

// Keep in step with vite.config.ts.
const SDK_WITHOUT_SIDE_EFFECTS = /node_modules\/@modelcontextprotocol\/(client|core)\//;

const frontend = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const work = mkdtempSync(path.join(tmpdir(), 'fk-treeshake-'));

// The ext-apps App sizes itself to the document; give it just enough of one.
const box = { scrollHeight: 100, scrollWidth: 100, style: {}, getBoundingClientRect: () => ({ width: 100, height: 100 }) };
Object.assign(globalThis, {
  window: globalThis,
  document: { documentElement: box, body: box },
  requestAnimationFrame: (f) => setTimeout(f, 0),
  ResizeObserver: class { observe() {} disconnect() {} },
  getComputedStyle: () => ({}),
});

async function bundle(shake) {
  const entry = path.join(work, 'entry.mjs');
  // Resolved from here, so the entry in the temp directory finds the installed packages.
  const at = (spec) => JSON.stringify(fileURLToPath(import.meta.resolve(spec)));
  writeFileSync(
    entry,
    `export { App } from ${at('@modelcontextprotocol/ext-apps')};\nexport { AppBridge } from ${at('@modelcontextprotocol/ext-apps/app-bridge')};\n`,
  );
  const outDir = path.join(work, shake ? 'shake' : 'plain');
  await build({
    configFile: false,
    logLevel: 'warn',
    root: frontend,
    build: {
      outDir,
      emptyOutDir: true,
      target: 'es2022',
      lib: { entry, formats: ['es'], fileName: () => 'bundle.mjs' },
      rollupOptions: shake ? { treeshake: { moduleSideEffects: (id) => !SDK_WITHOUT_SIDE_EFFECTS.test(id) } } : {},
    },
  });
  return path.join(outDir, 'bundle.mjs');
}

/** Two transports wired back to back; delivery is async, like postMessage. */
function pair() {
  const side = () => ({ onmessage: undefined, onclose: undefined, onerror: undefined, async start() {}, async close() { this.onclose?.(); } });
  const a = side();
  const b = side();
  a.send = async (m) => queueMicrotask(() => b.onmessage?.(structuredClone(m)));
  b.send = async (m) => queueMicrotask(() => a.onmessage?.(structuredClone(m)));
  return [a, b];
}

const settle = () => new Promise((r) => setTimeout(r, 20));

async function exchange(file) {
  const { App, AppBridge } = await import(pathToFileURL(file).href);
  const [viewSide, hostSide] = pair();
  const bridge = new AppBridge(null, { name: 'host', version: '1' }, { serverTools: {} });
  const calls = [];
  bridge.oncalltool = async (params) => {
    calls.push(params.name);
    if (params.name === 'boom') throw new Error('boom failed');
    return { content: [{ type: 'text', text: `ok ${params.name}` }], structuredContent: { echo: params.arguments } };
  };
  let initialized = false;
  bridge.oninitialized = () => {
    initialized = true;
  };
  await bridge.connect(hostSide);
  const app = new App({ name: 'founderkit', version: '0' });
  let toolResult;
  app.ontoolresult = (r) => {
    toolResult = r.structuredContent;
  };
  await app.connect(viewSide);
  await settle();
  bridge.setHostContext({ theme: 'dark' });
  await bridge.sendToolResult({ content: [{ type: 'text', text: 'hi' }], structuredContent: { a: 1 } });
  const call = (await app.callServerTool({ name: 'fk_get_state', arguments: { x: 1 } })).structuredContent;
  const failure = await app.callServerTool({ name: 'boom', arguments: {} }).then(
    (r) => `resolved ${JSON.stringify(r)}`,
    (e) => `rejected ${e?.message ?? e}`,
  );
  const unsupported = await app.updateModelContext({ content: [{ type: 'text', text: 'ctx' }] }).then(
    () => 'resolved',
    (e) => `rejected ${e?.message ?? e}`,
  );
  await settle();
  return { initialized, theme: app.getHostContext()?.theme, toolResult, call, failure, unsupported, calls };
}

let ok = false;
try {
  const plain = await exchange(await bundle(false));
  const shaken = await exchange(await bundle(true));
  console.log('plain: ', JSON.stringify(plain));
  console.log('shaken:', JSON.stringify(shaken));
  const expected =
    plain.initialized && plain.theme === 'dark' && plain.toolResult?.a === 1 && plain.call?.echo?.x === 1 && /boom failed/.test(plain.failure);
  ok = Boolean(expected) && JSON.stringify(plain) === JSON.stringify(shaken);
  console.log(ok ? 'ok: identical exchange with and without the tree-shaking option' : 'FAIL: the exchanges differ or are incomplete');
} finally {
  rmSync(work, { recursive: true, force: true });
}
process.exit(ok ? 0 : 1);
