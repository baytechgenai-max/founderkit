#!/usr/bin/env node
// FounderKit installed the way a founder runs it, without a clone: `npx` installs this checkout's
// HEAD from git, pinned to a short hash, with an empty npm cache in a temporary folder and a
// temporary HOME and FOUNDERKIT_HOME, run from a folder outside the repository. On GitHub the same
// thing is
//
//   npx -y github:baytechgenai-max/founderkit#<short hash> setup
//
// Here it is `npx -y git+file://<this checkout>#<short hash> setup`. Then it starts the server line
// that `setup` printed (pinned to that hash, not to `#main`) and asks it for tools/list over stdio,
// as a chat app would. It prints the time of each step and the size of the install.
//
// What npm does: it clones the commit, runs `npm install` in the clone (the whole workspace, dev
// dependencies included), runs `prepare` (infra/prepare.mjs: builds the view and the server bundle
// and writes backend/dist/install.json), packs only the `files` of package.json (the bin and
// backend/dist/) and installs that, with no dependencies. Needs git and network access to the npm
// registry. Uncommitted changes are not in HEAD, so they are not tested here.
//
// Usage: node infra/git-install-check.mjs [--keep]   (--keep leaves the temporary folder)
// The Node that runs this script is the one tested (its npm and npx come first on PATH).
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readdirSync, rmSync, statSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { delimiter, dirname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const root = resolve(import.meta.dirname, '..');
const keep = process.argv.includes('--keep');
const short = execFileSync('git', ['rev-parse', '--short=7', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim();
const spec = `git+${pathToFileURL(root).href}#${short}`;
const work = mkdtempSync(join(tmpdir(), 'founderkit-git-check-'));
const home = join(work, 'home');
const stranger = join(work, 'stranger');
mkdirSync(home);
mkdirSync(stranger);
const win = process.platform === 'win32';
// The npm and npx of the Node running this script, whatever else is on PATH. A temporary HOME, so
// `setup` prints paths inside it, and a temporary workspace, so the server never opens a real one.
const env = {
  ...process.env,
  PATH: `${dirname(process.execPath)}${delimiter}${process.env.PATH ?? ''}`,
  HOME: home,
  USERPROFILE: home,
  APPDATA: join(home, 'AppData', 'Roaming'),
  XDG_CONFIG_HOME: join(home, '.config'),
  FOUNDERKIT_HOME: join(work, 'workspace'),
  npm_config_cache: join(work, 'npm-cache'),
  npm_config_update_notifier: 'false',
  npm_config_fund: 'false',
  npm_config_audit: 'false',
};
for (const name of ['CLAUDE_CONFIG_DIR', 'CODEX_HOME', 'GEMINI_CLI_HOME']) delete env[name];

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
/** Every file under `dir`, as paths relative to it with forward slashes. No `find` command: Windows has no such tool. */
function filesUnder(dir, prefix = '') {
  const out = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
    if (entry.isDirectory()) out.push(...filesUnder(join(dir, entry.name), rel));
    else if (entry.isFile()) out.push(rel);
  }
  return out;
}
const mb = (bytes) => `${(bytes / 1e6).toFixed(1)} MB`;

/** Splits a printed shell line into its words: plain words, POSIX '...' and Windows cmd/PowerShell "..." quoted ones. */
function shellWords(line) {
  const words = [];
  const re = /'((?:[^']|'\\'')*)'|"((?:[^"\\]|\\.)*)"|(\S+)/g;
  for (const match of line.matchAll(re)) {
    if (match[1] !== undefined) words.push(match[1].replace(/'\\''/g, "'"));
    else if (match[2] !== undefined) words.push(match[2].replace(/\\(.)/g, '$1'));
    else words.push(match[3]);
  }
  return words;
}

let code = 0;
try {
  const npmVersion = execFileSync(win ? 'npm.cmd' : 'npm', ['--version'], { env, encoding: 'utf8', shell: win }).trim();
  console.log(`node ${process.version}, npm ${npmVersion}, empty npm cache, commit ${short}`);

  // 1. `setup` from git: install, build in prepare, print the config.
  const t0 = Date.now();
  const setup = spawnSync(win ? 'npx.cmd' : 'npx', ['-y', spec, 'setup'], { cwd: stranger, env, encoding: 'utf8', timeout: 900_000, shell: win });
  const setupSeconds = (Date.now() - t0) / 1000;
  if (setup.status !== 0) {
    console.error(`${setup.stdout ?? ''}\n${setup.stderr ?? ''}`);
    throw new Error(`npx -y ${spec} setup exited ${setup.status}${setup.error ? ` (${setup.error.message})` : ''} after ${setupSeconds.toFixed(1)} s`);
  }
  const printed = setup.stdout;
  if (!/Claude Desktop and VS Code are MCP Apps hosts/.test(printed)) throw new Error(`setup did not print the config:\n${printed}`);
  console.log(`npx -y ${spec} setup: OK in ${setupSeconds.toFixed(1)} s (cold: clone, install, build, pack)`);

  // 2. The printed line is pinned to this commit, through npx.
  if (!printed.includes(`pinned to commit ${short}`)) throw new Error(`setup is not pinned to ${short}:\n${printed}`);
  const codexLine = /^ {4}codex mcp add founderkit -- (.+)$/m.exec(printed)?.[1];
  if (!codexLine) throw new Error(`no codex line in:\n${printed}`);
  const [command, ...args] = shellWords(codexLine);
  // On Windows npx is a .cmd script, so setup prints `cmd /c npx -y <spec> serve` (setup.ts serverWords).
  const wantCommand = win ? 'cmd' : undefined;
  const wantArgs = win ? ['/c', 'npx', '-y', spec, 'serve'] : ['-y', spec, 'serve'];
  if ((wantCommand && command !== wantCommand) || JSON.stringify(args) !== JSON.stringify(wantArgs)) {
    throw new Error(`the printed server line is not "npx -y ${spec} serve": ${codexLine}`);
  }
  console.log(`printed server line: ${[command, ...args].join(' ')}`);
  const desktop = /"founderkit": (\{ "command".*\})$/m.exec(printed)?.[1];
  if (!desktop) throw new Error('no Claude Desktop entry printed');
  const desktopEntry = JSON.parse(desktop);
  if (!win && !(desktopEntry.env?.PATH ?? '').startsWith(dirname(process.execPath))) throw new Error(`the Claude Desktop entry has no PATH with this Node first: ${desktop}`);

  // 3. Start that line as a chat app would and list the tools.
  const npxRoot = join(env.npm_config_cache, '_npx');
  const installs = readdirSync(npxRoot);
  if (installs.length !== 1) throw new Error(`expected one npx install, found ${installs.length}`);
  const installed = join(npxRoot, installs[0], 'node_modules', 'founderkit');
  const sdk = createRequire(join(root, 'backend', 'package.json'));
  const { Client } = sdk('@modelcontextprotocol/client');
  const { StdioClientTransport } = sdk('@modelcontextprotocol/client/stdio');
  const t1 = Date.now();
  const client = new Client({ name: 'founderkit-git-check', version: '1.0.0' });
  await client.connect(new StdioClientTransport({ command, args, cwd: stranger, env, stderr: 'pipe' }));
  let tools;
  try {
    tools = (await client.listTools()).tools.map((t) => t.name);
  } finally {
    await client.close();
  }
  const startSeconds = (Date.now() - t1) / 1000;
  if (!tools.includes('founder_dashboard')) throw new Error(`tools/list has no founder_dashboard: ${tools.join(', ')}`);
  console.log(`${[command, ...args].join(' ')}: tools/list OK in ${startSeconds.toFixed(1)} s (${tools.length} tools; warm: the same npx install)`);
  if (readdirSync(npxRoot).length !== 1) throw new Error('the server line installed FounderKit a second time');

  const installedFiles = filesUnder(installed).sort();
  console.log(`installed package: ${mb(size(installed))} in ${installedFiles.length} files (${installedFiles.join(', ')})`);
  console.log(`npx folder: ${mb(size(join(npxRoot, installs[0])))}; npm cache after the run: ${mb(size(env.npm_config_cache) - size(npxRoot))} (the clone's build dependencies)`);
  console.log(`\nGIT INSTALL OK: setup ${setupSeconds.toFixed(1)} s cold, server start ${startSeconds.toFixed(1)} s warm, ${tools.length} tools`);
} catch (e) {
  code = 1;
  console.error(e.message ?? e);
} finally {
  if (keep) console.log(`kept: ${work}`);
  else rmSync(work, { recursive: true, force: true, maxRetries: 5 });
}
process.exit(code);
