#!/usr/bin/env node
/**
 * Packaging check: pack the backend package the way it will be published, unpack the tarball in a
 * throwaway folder outside the repository, start the HTTP transport from the unpacked bundle and
 * call /health and one MCP tool over Streamable HTTP, then stop it. No npm publish, no network.
 *
 * What it proves from the tarball alone (`npm pack -w backend`, the same tarball `npm publish`
 * would upload, `files: ["dist"]` and no runtime dependencies):
 *   1. the tarball holds the five shipped files (dist/index.js, dist/app.html, package.json,
 *      README.md, LICENSE), and the packed package.json declares no dependencies;
 *   2. `node package/dist/index.js --version` prints the package version;
 *   3. `node package/dist/index.js --http --port <free port>` listens on 127.0.0.1 with no
 *      node_modules anywhere near it (the folder is in the OS temp directory, its cwd is an empty
 *      folder, and FOUNDERKIT_HOME points at a scratch workspace);
 *   4. GET /health answers 200 `{ ok: true, version }`, and MCP over HTTP (initialize, tools/list,
 *      tools/call founder_dashboard) answers with the sample company;
 *   5. SIGTERM stops it cleanly.
 *
 * Usage: node infra/check-pack-http.mjs [--keep]   (--keep leaves the temporary folder)
 * `npm run check:pack`. Build first (`npm run build`); if backend/dist is missing the script runs
 * the build itself. The Node that runs this script is the Node that runs the tarball.
 */
import { execFileSync, spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync } from 'node:fs';
import net from 'node:net';
import { tmpdir } from 'node:os';
import { delimiter, dirname, join, resolve } from 'node:path';

const root = resolve(import.meta.dirname, '..');
const keep = process.argv.includes('--keep');
const win = process.platform === 'win32';
const pkg = JSON.parse(readFileSync(join(root, 'backend', 'package.json'), 'utf8'));
const work = mkdtempSync(join(tmpdir(), 'founderkit-pack-http-'));
const npmEnv = {
  ...process.env,
  PATH: `${dirname(process.execPath)}${delimiter}${process.env.PATH ?? ''}`,
  npm_config_update_notifier: 'false',
  npm_config_fund: 'false',
  npm_config_audit: 'false',
};

/** The package's own shipped files (docs/LAUNCH.md: five files, no runtime dependencies). */
const REQUIRED = ['package.json', 'README.md', 'LICENSE', 'dist/index.js', 'dist/app.html'];

/** Bytes in a folder, following no links. */
function size(dir) {
  let total = 0;
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const file = join(dir, entry.name);
    if (entry.isDirectory()) total += size(file);
    else if (entry.isFile()) total += statSync(file).size;
  }
  return total;
}
const kb = (bytes) => `${(bytes / 1000).toFixed(1)} kB`;
const mb = (bytes) => `${(bytes / 1e6).toFixed(1)} MB`;

/** A free port on 127.0.0.1: listen on port 0, read the port, close. */
function freePort() {
  return new Promise((resolvePort, reject) => {
    const probe = net.createServer();
    probe.once('error', reject);
    probe.listen(0, '127.0.0.1', () => {
      const { port } = probe.address();
      probe.close(() => resolvePort(port));
    });
  });
}

/** One JSON-RPC call to /mcp (2025-era stateless Streamable HTTP), returning `result`. */
async function rpc(base, id, method, params) {
  const res = await fetch(`${base}/mcp`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      accept: 'application/json, text/event-stream',
      'mcp-protocol-version': '2025-06-18',
    },
    body: JSON.stringify({ jsonrpc: '2.0', id, method, params }),
    signal: AbortSignal.timeout(30_000),
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`${method}: HTTP ${res.status} ${text.slice(0, 300)}`);
  const frame = text.split('\n').find((line) => line.startsWith('data: '));
  const json = JSON.parse(frame ? frame.slice(6) : text);
  if (json.error) throw new Error(`${method}: ${JSON.stringify(json.error)}`);
  return json.result;
}

let child;
let code = 0;
try {
  // 1. Build if the bundle is not there yet (the check packs what `npm run build` produced).
  const dist = join(root, 'backend', 'dist');
  if (!existsSync(join(dist, 'index.js')) || !existsSync(join(dist, 'app.html'))) {
    console.log('backend/dist is missing; building (npm run build)...');
    execFileSync(win ? 'npm.cmd' : 'npm', ['run', 'build'], { cwd: root, env: npmEnv, stdio: ['ignore', 'inherit', 'inherit'], shell: win });
  }
  for (const file of ['index.js', 'app.html']) {
    if (!existsSync(join(dist, file))) throw new Error(`backend/dist/${file} is missing after the build`);
  }

  // 2. Pack the backend package into the throwaway folder.
  const packDir = join(work, 'pack');
  mkdirSync(packDir);
  const npmVersion = execFileSync(win ? 'npm.cmd' : 'npm', ['--version'], { env: npmEnv, encoding: 'utf8', shell: win }).trim();
  console.log(`node ${process.version}, npm ${npmVersion}; packing ${pkg.name}@${pkg.version}`);
  const packOut = execFileSync(win ? 'npm.cmd' : 'npm', ['pack', '--pack-destination', packDir, '--json'], {
    cwd: join(root, 'backend'),
    env: npmEnv,
    encoding: 'utf8',
    shell: win,
  });
  const packed = JSON.parse(packOut.slice(packOut.indexOf('[')))[0];
  const tgz = join(packDir, packed.filename);
  if (!existsSync(tgz)) throw new Error(`npm pack did not write ${packed.filename}`);
  const files = packed.files.map((f) => f.path).sort();
  const missing = REQUIRED.filter((f) => !files.includes(f));
  if (missing.length) throw new Error(`the tarball is missing ${missing.join(', ')} (it has ${files.join(', ')})`);
  const extra = files.filter((f) => !REQUIRED.includes(f));
  if (extra.length) throw new Error(`the tarball ships unexpected files: ${extra.join(', ')} (docs/LAUNCH.md says five files: ${REQUIRED.join(', ')})`);
  const leaked = files.filter((f) => /^(src|test|scripts|code|frontend|node_modules)\//.test(f));
  if (leaked.length) throw new Error(`the tarball ships files that should not be published: ${leaked.join(', ')}`);
  console.log(`npm pack: ${packed.filename}, ${files.length} files, ${kb(packed.size)} packed, ${mb(packed.unpackedSize)} unpacked (${files.join(', ')})`);

  // 3. Unpack outside the repository and check what the packed manifest promises.
  const unpacked = join(work, 'unpacked');
  mkdirSync(unpacked);
  execFileSync('tar', ['-xzf', tgz, '-C', unpacked], { stdio: 'ignore' });
  const pkgDir = join(unpacked, 'package');
  const packedPkg = JSON.parse(readFileSync(join(pkgDir, 'package.json'), 'utf8'));
  if (packedPkg.name !== pkg.name || packedPkg.version !== pkg.version) {
    throw new Error(`packed package.json is ${packedPkg.name}@${packedPkg.version}, expected ${pkg.name}@${pkg.version}`);
  }
  if (packedPkg.bin?.['founderkit-mcp'] !== 'dist/index.js') throw new Error(`packed bin is ${JSON.stringify(packedPkg.bin)}`);
  const declared = Object.keys({ ...packedPkg.dependencies, ...packedPkg.optionalDependencies, ...packedPkg.peerDependencies });
  if (declared.length) throw new Error(`packed package.json declares runtime dependencies (${declared.join(', ')}); the bundle is meant to inline them`);
  if (existsSync(join(pkgDir, 'node_modules'))) throw new Error('the unpacked tarball has a node_modules folder');
  const entry = join(pkgDir, 'dist', 'index.js');
  console.log(`unpacked: ${mb(size(pkgDir))} in ${readdirSync(pkgDir).length} entries, no dependencies, no node_modules`);

  // 4. The unpacked bin prints its version (run from an empty folder outside the repo).
  const runDir = join(work, 'run');
  const homeDir = join(work, 'home');
  const workspaceDir = join(work, 'workspace');
  for (const dir of [runDir, homeDir, workspaceDir]) mkdirSync(dir);
  const env = { ...process.env, PATH: `${dirname(process.execPath)}${delimiter}${process.env.PATH ?? ''}`, HOME: homeDir, USERPROFILE: homeDir, XDG_CONFIG_HOME: join(homeDir, '.config'), APPDATA: join(homeDir, 'AppData', 'Roaming'), FOUNDERKIT_HOME: workspaceDir };
  delete env.NODE_PATH;
  delete env.NODE_OPTIONS;
  for (const name of ['CLAUDE_CONFIG_DIR', 'CODEX_HOME', 'GEMINI_CLI_HOME']) delete env[name];
  const version = execFileSync(process.execPath, [entry, '--version'], { cwd: runDir, env, encoding: 'utf8' }).trim();
  if (version !== pkg.version) throw new Error(`${entry} --version printed "${version}", expected ${pkg.version}`);
  console.log(`${entry} --version -> ${version}`);

  // 5. Start the HTTP transport from the unpacked bundle on a free port.
  const port = await freePort();
  const base = `http://127.0.0.1:${port}`;
  const t0 = Date.now();
  child = spawn(process.execPath, [entry, '--http', '--port', String(port)], { cwd: runDir, env, stdio: ['ignore', 'pipe', 'pipe'] });
  let stderr = '';
  let stdout = '';
  child.stdout.on('data', (chunk) => { stdout = (stdout + chunk).slice(-4000); });
  const listening = new Promise((resolveListen, rejectListen) => {
    const timer = setTimeout(() => rejectListen(new Error(`the HTTP server printed no listening line in 30 s. stderr: ${stderr.trim()}`)), 30_000);
    child.stderr.on('data', (chunk) => {
      stderr = (stderr + chunk).slice(-4000);
      if (stderr.includes(`listening on http://127.0.0.1:${port}/mcp`)) { clearTimeout(timer); resolveListen(); }
    });
    child.once('exit', (exitCode, signal) => {
      clearTimeout(timer);
      rejectListen(new Error(`the HTTP server exited (${signal ?? exitCode}) before listening. stderr: ${stderr.trim()}${stdout.trim() ? ` stdout: ${stdout.trim()}` : ''}`));
    });
  });
  await listening;
  console.log(`node package/dist/index.js --http --port ${port}: listening in ${Date.now() - t0} ms (cwd: ${runDir}, FOUNDERKIT_HOME: ${workspaceDir})`);

  // 6. /health.
  const healthRes = await fetch(`${base}/health`, { signal: AbortSignal.timeout(10_000) });
  const healthText = await healthRes.text();
  if (healthRes.status !== 200) throw new Error(`/health answered ${healthRes.status}: ${healthText.slice(0, 200)}`);
  if (!/application\/json/i.test(healthRes.headers.get('content-type') ?? '')) throw new Error(`/health content-type is ${healthRes.headers.get('content-type')}`);
  let health;
  try { health = JSON.parse(healthText); } catch { throw new Error(`/health is not JSON: ${healthText.slice(0, 200)}`); }
  if (health.ok !== true || health.version !== pkg.version) throw new Error(`/health is ${healthText}, expected {"ok":true,"version":"${pkg.version}"}`);
  console.log(`GET /health -> 200 ${healthText}`);

  // 7. MCP over HTTP: initialize, tools/list, and one tool call.
  const init = await rpc(base, 1, 'initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'check-pack-http', version: '1.0.0' } });
  if (init.serverInfo?.name !== 'founderkit' || init.serverInfo?.version !== pkg.version) throw new Error(`initialize answered ${JSON.stringify(init.serverInfo)}`);
  if (init.protocolVersion !== '2025-06-18') throw new Error(`initialize negotiated protocol ${init.protocolVersion}`);
  console.log(`initialize -> ${init.serverInfo.name} ${init.serverInfo.version} (protocol ${init.protocolVersion})`);
  const list = await rpc(base, 2, 'tools/list', {});
  const names = list.tools.map((tool) => tool.name);
  for (const name of ['founder_dashboard', 'runway_simulator', 'cap_table_modeler', 'saas_metrics_scorecard', 'fundraising_pipeline']) {
    if (!names.includes(name)) throw new Error(`tools/list has no ${name} (it has ${names.join(', ')})`);
  }
  console.log(`tools/list -> ${names.length} tools`);
  const call = await rpc(base, 3, 'tools/call', { name: 'founder_dashboard', arguments: {} });
  const text = call.content?.find((part) => part.type === 'text')?.text ?? '';
  if (call.isError) throw new Error(`founder_dashboard returned an error: ${text.slice(0, 300)}`);
  if (!/sample/i.test(text)) throw new Error(`founder_dashboard did not answer from the sample company: ${text.slice(0, 300)}`);
  if (call.structuredContent?.view !== 'overview') throw new Error(`founder_dashboard structuredContent.view is ${JSON.stringify(call.structuredContent?.view)}`);
  console.log(`tools/call founder_dashboard -> ${text.split('\n')[0].slice(0, 120)}`);

  // 8. Stop it: SIGTERM should end the process cleanly.
  const exited = new Promise((resolveExit) => child.once('exit', (exitCode, signal) => resolveExit({ exitCode, signal })));
  child.kill('SIGTERM');
  const stop = await Promise.race([exited, new Promise((resolveLate) => setTimeout(() => resolveLate(null), 5000).unref())]);
  if (stop === null) {
    child.kill('SIGKILL');
    throw new Error('the HTTP server did not stop on SIGTERM within 5 s');
  }
  if (stop.exitCode !== 0 && stop.signal !== 'SIGTERM') throw new Error(`the HTTP server exited on SIGTERM with ${stop.signal ?? stop.exitCode}`);
  console.log(`SIGTERM -> stopped (${stop.signal ?? `exit ${stop.exitCode}`})`);
  child = undefined;

  console.log(`\nPACK HTTP OK: ${pkg.name}@${pkg.version} tarball ${files.length} files, ${kb(packed.size)}; /health and founder_dashboard answered over HTTP from the unpacked dist/index.js`);
} catch (error) {
  code = 1;
  console.error(error?.message ?? error);
} finally {
  if (child && child.exitCode === null) {
    try { child.kill('SIGKILL'); } catch {}
  }
  if (keep) console.log(`kept: ${work}`);
  else rmSync(work, { recursive: true, force: true, maxRetries: 5 });
}
process.exit(code);
