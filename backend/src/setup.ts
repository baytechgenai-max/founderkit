/**
 * `founderkit setup`: the exact config each chat app needs to start this FounderKit, with this
 * machine's paths filled in, so nobody hand-edits JSON. It prints and changes nothing.
 * `setup --write <host>` / `setup --remove <host>` make the change in that host's config file,
 * after showing it as a diff and asking (setup-write.ts).
 *
 * The server line is the one that runs now: from a clone, `node <clone>/backend/dist/index.js`;
 * from npx's install cache (`npx -y github:baytechgenai-max/founderkit#main setup`), whose folder
 * npm may clean at any time, `npx -y github:baytechgenai-max/founderkit#<short commit> serve`,
 * pinned to the commit that is running. The commit comes from `backend/dist/install.json`, which
 * the git install's `prepare` writes (infra/prepare.mjs), else from npm's own record of
 * the install, else the line follows `#main`. npm 10 (Node 20's) cannot fetch `github:o/r#<full
 * 40-character hash>`, so the hash is cut to 7 characters.
 *
 * Adapted from TripCanvas's `setup` (backend/src/setup.ts in github.com/baytechgenai-max/tripcanvas,
 * the same owner's project).
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export const SERVER_NAME = 'founderkit';
/** Where FounderKit comes from when the install does not say: the public repository. */
export const DEFAULT_SOURCE = 'github:baytechgenai-max/founderkit';
export const SHORT_COMMIT = 7;

export const HOSTS = ['claude-desktop', 'vscode', 'claude-code', 'codex', 'cursor', 'gemini', 'opencode', 'copilot', 'cline', 'roo', 'kilo', 'zed', 'continue', 'goose', 'qwen', 'kimi', 'crush'] as const;
export type Host = (typeof HOSTS)[number];
export const HOST_NAMES: Record<Host, string> = {
  'claude-desktop': 'Claude Desktop',
  vscode: 'VS Code',
  'claude-code': 'Claude Code',
  codex: 'Codex',
  cursor: 'Cursor',
  gemini: 'Gemini CLI',
  opencode: 'OpenCode',
  copilot: 'GitHub Copilot CLI',
  cline: 'Cline',
  roo: 'Roo Code',
  kilo: 'Kilo Code',
  zed: 'Zed',
  continue: 'Continue',
  goose: 'Goose',
  qwen: 'Qwen Code',
  kimi: 'Kimi CLI',
  crush: 'Crush',
};
/** Hosts that render MCP Apps views: the dashboard views draw there. Elsewhere the tools answer in text. */
export const APPS_HOSTS: readonly Host[] = ['claude-desktop', 'vscode'];
/** Desktop apps that may start a server without the shell's PATH: they get absolute paths. */
const GUI_HOSTS: readonly Host[] = ['claude-desktop', 'vscode', 'cursor', 'cline', 'roo', 'kilo', 'zed', 'continue', 'goose'];

export interface NpxLaunch {
  /** What npx installs: `github:<owner>/<repo>#<short commit>`, or `...#main` when the commit is unknown. */
  spec: string;
  /** The short commit the spec is pinned to, or null when it follows `main`. */
  commit: string | null;
  /** npx as a terminal app starts it: `npx` when the PATH's node is this one, else the npx beside this Node. */
  npx: string;
  /** npx for desktop apps: the one beside the absolute Node. */
  npxAbsolute: string;
}

export interface SetupInput {
  /** The built server, absolute (`<clone>/backend/dist/index.js`). */
  script: string;
  /** How a terminal app should start Node: `node` when the PATH's node is this one, else an absolute path. */
  node: string;
  /** An absolute path to this Node, for desktop apps. */
  nodeAbsolute: string;
  /** The folder for project-level files (VS Code, Cursor), absolute. */
  project: string;
  platform: NodeJS.Platform;
  /** Set when running from npx's install cache: the lines start FounderKit through npx. */
  npx?: NpxLaunch;
}

export interface StdioEntry {
  /** `stdio` (Claude Code, VS Code) or `local` (GitHub Copilot CLI's own word; it accepts both). */
  type?: 'stdio' | 'local';
  command: string;
  args: string[];
  env?: Record<string, string>;
  /** GitHub Copilot CLI: the tools it may use; `["*"]` is all of them. */
  tools?: string[];
}

/** OpenCode's entry (its 1.x form, which 2.x also reads; setup-write.ts): one command array, switched on. */
export interface OpenCodeEntry {
  type: 'local';
  command: string[];
  enabled: true;
  environment?: Record<string, string>;
}

/** Quotes one argument for the user's shell: POSIX single quotes, or cmd/PowerShell double quotes. */
export function shellQuote(arg: string, platform: NodeJS.Platform): string {
  // `#` is plain inside a word (`github:o/r#abc`); only a leading one starts a comment.
  if (/^[\w@%+=:,./\\-][\w@%+=:,./\\#-]*$/.test(arg)) return arg;
  if (platform === 'win32') return `"${arg.replace(/"/g, '\\"')}"`;
  return `'${arg.replace(/'/g, `'\\''`)}'`;
}

/**
 * True when `script` runs from npx's install cache, `<npm cache>/_npx/<hash>/node_modules/...`
 * (npm names that folder `_npx` on every platform since npm 7).
 */
export function inNpxCache(script: string): boolean {
  return script.split(/[\\/]+/).some((segment) => segment.toLowerCase() === '_npx');
}

/**
 * npm's `resolved` for a git install (`git+ssh://git@github.com/o/r.git#<40 hex>`) as the source to
 * give npx (`github:o/r`) and the full commit. Credentials in an https URL are dropped. Null when it
 * names no full commit.
 */
export function parseResolved(resolved: string): { source: string; commit: string } | null {
  const match = /^(.+)#([0-9a-f]{40})$/i.exec(resolved.trim());
  if (!match) return null;
  const url = match[1]!.replace(/^([a-z+]+:\/\/)[^@/]*@/i, (all, scheme: string) => (/^git\+ssh:|^ssh:/i.test(scheme) ? all : scheme));
  const hosted = /^(?:git\+)?(?:ssh:\/\/[^@/]+@|https?:\/\/|git:\/\/)(github\.com|gitlab\.com|bitbucket\.org)[/:]([\w.-]+)\/([\w.-]+?)(?:\.git)?\/?$/i.exec(url);
  const source = hosted ? `${hosted[1]!.split('.')[0]!.toLowerCase()}:${hosted[2]}/${hosted[3]}` : url;
  return { source, commit: match[2]!.toLowerCase() };
}

/**
 * The npx spec for the running install: from `install.json` beside the bundle, else from npm's
 * record of the install (`<npx folder>/node_modules/.package-lock.json`), else `#main`. `p` is the
 * platform's path module (tests pass `path.win32` to read a Windows npx cache on any machine).
 */
export function npxSpec(
  script: string,
  read: (file: string) => string = (file) => fs.readFileSync(file, 'utf8'),
  p: typeof path.posix = path,
): { spec: string; commit: string | null } {
  const attempt = (find: () => unknown): string | null => {
    try {
      const value = find();
      return typeof value === 'string' ? value : null;
    } catch {
      return null;
    }
  };
  const embedded = () => attempt(() => (JSON.parse(read(p.join(p.dirname(script), 'install.json'))) as { resolved?: unknown }).resolved);
  const recorded = () =>
    attempt(() => {
      // `<npx folder>/node_modules/founderkit/backend/dist/index.js`: npm keys the package by its path.
      const segments = p.resolve(p.dirname(script), '..', '..').split(/[\\/]+/);
      const at = segments.lastIndexOf('node_modules');
      if (at < 1) return null;
      const lock = JSON.parse(read([...segments.slice(0, at + 1), '.package-lock.json'].join(p.sep))) as { packages?: Record<string, { resolved?: unknown }> };
      return lock.packages?.[segments.slice(at).join('/')]?.resolved;
    });
  for (const resolved of [embedded(), recorded()]) {
    const parsed = resolved ? parseResolved(resolved) : null;
    if (parsed) {
      const commit = parsed.commit.slice(0, SHORT_COMMIT);
      return { spec: `${parsed.source}#${commit}`, commit };
    }
  }
  return { spec: `${DEFAULT_SOURCE}#main`, commit: null };
}

/**
 * The words that start the stdio server: `<node> <script>` from a clone, `npx -y <spec> serve` from
 * npx's cache. On Windows npx is a `.cmd` script, which apps cannot start without a shell, so it goes
 * through `cmd /c`. `gui`: absolute paths, for desktop apps that do not see the shell's PATH.
 */
export function serverWords(input: SetupInput, gui = false): string[] {
  if (!input.npx) return [gui ? input.nodeAbsolute : input.node, input.script];
  if (input.platform === 'win32') return ['cmd', '/c', 'npx', '-y', input.npx.spec, 'serve'];
  return [gui ? input.npx.npxAbsolute : input.npx.npx, '-y', input.npx.spec, 'serve'];
}

/** The entry a host gets in its config. OpenCode gets Cursor's, in its own shape; Kilo Code (an OpenCode fork) the same with the PATH npx needs. */
export function entryFor(host: 'opencode' | 'kilo', input: SetupInput): OpenCodeEntry;
export function entryFor(host: Exclude<Host, 'opencode' | 'kilo'>, input: SetupInput): StdioEntry;
export function entryFor(host: Host, input: SetupInput): StdioEntry | OpenCodeEntry;
export function entryFor(host: Host, input: SetupInput): StdioEntry | OpenCodeEntry {
  if (host === 'opencode' || host === 'kilo') {
    const base = entryFor(host === 'kilo' ? 'claude-desktop' : 'cursor', input);
    return { type: 'local', command: [base.command, ...base.args], enabled: true, ...(base.env ? { environment: base.env } : {}) };
  }
  const gui = GUI_HOSTS.includes(host);
  const [command, ...args] = serverWords(input, gui);
  if (host === 'copilot') return { type: 'local', command: command!, args, tools: ['*'] };
  // Crush, a terminal: its own `type`, and both expanded by its shell first, so `$`, backquotes and backslashes before them are escaped.
  if (host === 'crush') return { type: 'stdio', command: crushLiteral(command!), args: args.map(crushLiteral) };
  const entry: StdioEntry = { command: command!, args };
  // npx is a `#!/usr/bin/env node` script: Claude Desktop starts servers with a minimal PATH, where
  // `env` finds no Node from nvm, fnm or Volta, and npx needs git. Give it this Node's folder first.
  // Cline's extension host does the same (it hands a server its default environment plus the entry's `env`), and so do Roo Code's, Kilo Code's, Zed's,
  // Continue's and Goose's (Goose Desktop started from the Dock has no shell PATH either).
  if ((host === 'claude-desktop' || host === 'cline' || host === 'roo' || host === 'zed' || host === 'continue' || host === 'goose') && input.npx && input.platform !== 'win32') {
    const dirs = [path.posix.dirname(input.nodeAbsolute), '/usr/local/bin', '/usr/bin', '/bin'];
    entry.env = { PATH: [...new Set(dirs)].join(':') };
  }
  return host === 'vscode' || host === 'claude-code' || host === 'cline' || host === 'roo' ? { type: 'stdio', ...entry } : entry;
}

export interface TargetOptions {
  home: string;
  env: Record<string, string | undefined>;
  /** Cursor, OpenCode, Roo Code, Kilo Code, Zed and Continue: the user's file instead of the project's. */
  global?: boolean;
  /** Whether a file exists (OpenCode uses the first of its file names that does). */
  exists?: (file: string) => boolean;
  /** VS Code: `root` is the project's `.mcp.json` instead of `.vscode/mcp.json` (default `vscode`). */
  vscodeFile?: VscodeFile;
  /** Cline: which file (default: the shared one if it exists, else the first 3.x one that exists, else the shared one). Roo Code: which editor's storage (default: the first with a file, else VS Code's). */
  editor?: ClineEditor;
}

/** Where Cline 3.x kept `cline_mcp_settings.json`: that editor's user data folder. `shared` is the file Cline 4.x, its CLI and JetBrains share. */
export const CLINE_EDITORS = ['shared', 'code', 'insiders', 'vscodium', 'cursor', 'windsurf'] as const;
export type ClineEditor = (typeof CLINE_EDITORS)[number];
const CLINE_USER_DATA: Record<Exclude<ClineEditor, 'shared'>, string> = { code: 'Code', insiders: 'Code - Insiders', vscodium: 'VSCodium', cursor: 'Cursor', windsurf: 'Windsurf' };
/** Roo Code's global file lives in an editor's storage only: Cline's editors without `shared`. */
export type RooEditor = Exclude<ClineEditor, 'shared'>;

/** The file VS Code's entry goes in: its own `.vscode/mcp.json` (its docs: deprecated, removed February 2027) or the project's `.mcp.json`. */
export type VscodeFile = 'vscode' | 'root';

const isFile = (file: string): boolean => {
  try {
    return fs.statSync(file).isFile();
  } catch {
    return false;
  }
};

/** OpenCode's global config folder: `$OPENCODE_CONFIG_DIR`, else `$XDG_CONFIG_HOME/opencode`, else `~/.config/opencode` (setup-write.ts). */
export function openCodeConfigDir(p: typeof path.posix, home: string, env: Record<string, string | undefined>): string {
  return env.OPENCODE_CONFIG_DIR || p.join(env.XDG_CONFIG_HOME || p.join(home, '.config'), 'opencode');
}

/** The file `opencode mcp add` writes in a folder: the first of its names that exists, else `opencode.json`. */
export function openCodeFile(p: typeof path.posix, folder: string, exists: (file: string) => boolean = isFile): string {
  const candidates = [p.join(folder, 'opencode.json'), p.join(folder, 'opencode.jsonc'), p.join(folder, '.opencode', 'opencode.json'), p.join(folder, '.opencode', 'opencode.jsonc')];
  return candidates.find((file) => exists(file)) ?? candidates[0]!;
}

/** What is wrong with the folders Cline's environment variables name (a relative one means its own working folder, not ours), or null. */
export function clineEnvProblem(p: typeof path.posix, env: Record<string, string | undefined>): string | null {
  for (const name of ['CLINE_MCP_SETTINGS_PATH', 'CLINE_DATA_DIR', 'CLINE_DIR']) {
    const value = env[name]?.trim();
    if (value && !p.isAbsolute(value)) return `${name} is "${value}", a relative path: Cline would read it from its own working folder. Use an absolute path.`;
  }
  return null;
}

/** The folder that holds each VS Code family editor's own folder (`Code`, `Cursor`...). */
function vsCodeUserData(p: typeof path.posix, platform: NodeJS.Platform, home: string, env: Record<string, string | undefined>): string {
  return platform === 'win32'
    ? env.APPDATA || p.join(home, 'AppData', 'Roaming')
    : platform === 'darwin'
      ? p.join(home, 'Library', 'Application Support')
      : env.XDG_CONFIG_HOME && p.isAbsolute(env.XDG_CONFIG_HOME)
        ? env.XDG_CONFIG_HOME
        : p.join(home, '.config');
}

/** Roo Code's `mcp_settings.json` in each editor's global storage. */
export function rooFiles(p: typeof path.posix, platform: NodeJS.Platform, home: string, env: Record<string, string | undefined>): Record<RooEditor, string> {
  const userData = vsCodeUserData(p, platform, home, env);
  return Object.fromEntries(
    (Object.entries(CLINE_USER_DATA) as [RooEditor, string][]).map(([editor, folder]) => [editor, p.join(userData, folder, 'User', 'globalStorage', 'rooveterinaryinc.roo-cline', 'settings', 'mcp_settings.json')]),
  ) as Record<RooEditor, string>;
}

/** Which Roo Code global file: the editor named, else the first editor whose file exists, else VS Code's. */
export function rooSettings(p: typeof path.posix, platform: NodeJS.Platform, home: string, env: Record<string, string | undefined>, editor?: RooEditor, exists: (file: string) => boolean = isFile): { file: string; editor: RooEditor; auto: boolean } {
  const files = rooFiles(p, platform, home, env);
  if (editor) return { file: files[editor], editor, auto: false };
  for (const [name, file] of Object.entries(files)) if (exists(file)) return { file, editor: name as RooEditor, auto: true };
  return { file: files.code, editor: 'code', auto: true };
}

/** Kilo's global config folder: `$KILO_CONFIG_DIR`, else `$XDG_CONFIG_HOME/kilo`, else `~/.config/kilo`, on every platform. */
export function kiloConfigDir(p: typeof path.posix, home: string, env: Record<string, string | undefined>): string {
  return env.KILO_CONFIG_DIR || p.join(env.XDG_CONFIG_HOME || p.join(home, '.config'), 'kilo');
}

/** The file `kilo mcp add` writes: the first that exists of `kilo.jsonc`, `kilo.json`, `opencode.jsonc`, `opencode.json` in `.kilo/`, `.kilocode/` and the folder itself (the folder only, for the global one), else `kilo.json`. */
export function kiloFile(p: typeof path.posix, folder: string, global: boolean, exists: (file: string) => boolean = isFile): string {
  const names = ['kilo.jsonc', 'kilo.json', 'opencode.jsonc', 'opencode.json'];
  const candidates = global ? names.map((n) => p.join(folder, n)) : ['.kilo', '.kilocode', ''].flatMap((dir) => names.map((n) => p.join(folder, dir, n)));
  return candidates.find((file) => exists(file)) ?? p.join(folder, 'kilo.json');
}

/** Zed's config folder (crates/paths `config_dir()`): `~/.config/zed` on macOS, `$XDG_CONFIG_HOME/zed` on Linux (`$FLATPAK_XDG_CONFIG_HOME` first; a relative one is ignored, as the XDG rule says), `%APPDATA%\Zed` on Windows. */
export function zedConfigDir(p: typeof path.posix, platform: NodeJS.Platform, home: string, env: Record<string, string | undefined>): string {
  if (platform === 'win32') return p.join(env.APPDATA || p.join(home, 'AppData', 'Roaming'), 'Zed');
  if (platform === 'darwin') return p.join(home, '.config', 'zed');
  const absolute = (dir: string | undefined) => (dir && p.isAbsolute(dir) ? dir : undefined);
  return p.join(absolute(env.FLATPAK_XDG_CONFIG_HOME) ?? absolute(env.XDG_CONFIG_HOME) ?? p.join(home, '.config'), 'zed');
}

/** Where Zed keeps its user settings (and so its `context_servers`), as printed. */
export function zedShownFile(platform: NodeJS.Platform): string {
  return platform === 'win32' ? '%APPDATA%\\Zed\\settings.json' : '~/.config/zed/settings.json';
}

/**
 * Continue's global folder (core/util/paths.ts `CONTINUE_GLOBAL_DIR`): `$CONTINUE_GLOBAL_DIR` or `~/.continue`.
 * A relative `$CONTINUE_GLOBAL_DIR` is taken from the folder Continue was started in, which is not known here: see `continueEnvProblem`.
 */
export function continueConfigDir(p: typeof path.posix, home: string, env: Record<string, string | undefined>): string {
  return env.CONTINUE_GLOBAL_DIR && p.isAbsolute(env.CONTINUE_GLOBAL_DIR) ? env.CONTINUE_GLOBAL_DIR : p.join(home, '.continue');
}

/** A relative `$CONTINUE_GLOBAL_DIR` (Continue resolves it from the folder it starts in) names no one folder: the user file is refused then. */
export function continueEnvProblem(p: typeof path.posix, env: Record<string, string | undefined>): string | null {
  const given = env.CONTINUE_GLOBAL_DIR;
  if (given && !p.isAbsolute(given)) return `CONTINUE_GLOBAL_DIR is "${given}", a relative path: Continue reads it from the folder it was started in, which this cannot know.`;
  return null;
}

/** Where Continue keeps the block files of its global folder, as printed (the project's are in `.continue/mcpServers/` too). */
export function continueShownFile(platform: NodeJS.Platform): string {
  return platform === 'win32' ? `%USERPROFILE%\\.continue\\mcpServers\\${SERVER_NAME}.yaml` : `~/.continue/mcpServers/${SERVER_NAME}.yaml`;
}

/** A YAML double-quoted string (JSON's escapes are YAML's). */
const yamlString = (value: string) => JSON.stringify(value);

/**
 * FounderKit's own Continue block file: `name`, `version` and `schema` as Continue's docs say a block file needs
 * (docs/customize/deep-dives/mcp.mdx, "Quick Start"), and one `mcpServers` entry (a block holds exactly one,
 * `blockSchema` in packages/config-yaml). `connectionTimeout` (seconds) is the user's, kept when given.
 */
export function continueYaml(entry: { command: string; args: string[]; env?: Record<string, string> }, nl = '\n', connectionTimeout?: string): string {
  const lines = [
    'name: FounderKit',
    'version: 0.0.1',
    'schema: v1',
    'mcpServers:',
    `  - name: ${SERVER_NAME}`,
    ...(connectionTimeout !== undefined ? [`    connectionTimeout: ${connectionTimeout}`] : []),
    '    type: stdio',
    `    command: ${yamlString(entry.command)}`,
    '    args:',
    ...entry.args.map((arg) => `      - ${yamlString(arg)}`),
    ...(entry.env && Object.keys(entry.env).length > 0 ? ['    env:', ...Object.entries(entry.env).map(([key, value]) => `      ${key}: ${yamlString(value)}`)] : []),
  ];
  return lines.join(nl) + nl;
}

/**
 * Goose's config folder (`Paths::config_dir()`, crates/goose/src/config/paths.rs): `$GOOSE_PATH_ROOT/config` when that is
 * an absolute path, else etcetera's app strategy for ("Block", "Block", "goose"): `%APPDATA%\Block\goose\config` on
 * Windows, `$XDG_CONFIG_HOME/goose` or `~/.config/goose` elsewhere (macOS too).
 */
export function gooseConfigDir(p: typeof path.posix, platform: NodeJS.Platform, home: string, env: Record<string, string | undefined>): string {
  if (env.GOOSE_PATH_ROOT && p.isAbsolute(env.GOOSE_PATH_ROOT)) return p.join(env.GOOSE_PATH_ROOT, 'config');
  if (platform === 'win32') return p.join(env.APPDATA || p.join(home, 'AppData', 'Roaming'), 'Block', 'goose', 'config');
  return p.join(env.XDG_CONFIG_HOME && p.isAbsolute(env.XDG_CONFIG_HOME) ? env.XDG_CONFIG_HOME : p.join(home, '.config'), 'goose');
}

/**
 * Qwen Code's global folder (`Storage.getGlobalQwenDir`, packages/core/src/config/storage.ts in QwenLM/qwen-code
 * v0.30.9): `$QWEN_HOME` when set (it replaces `~/.qwen` itself; a leading `~` is the home folder, a relative path is
 * taken from the folder Qwen Code runs in, here the project), else `~/.qwen`.
 */
export function qwenGlobalDir(p: typeof path.posix, home: string, env: Record<string, string | undefined>, cwd: string): string {
  const value = env.QWEN_HOME;
  if (!value) return p.join(home, '.qwen');
  const expanded = value === '~' || value.startsWith('~/') || value.startsWith('~\\') ? p.join(home, ...value.slice(2).split(/[/\\]+/).filter(Boolean)) : value;
  return p.isAbsolute(expanded) ? expanded : p.resolve(cwd, expanded);
}

/**
 * Kimi CLI's share folder (`get_share_dir`, src/kimi_cli/share.py in MoonshotAI/kimi-cli tag 1.52.0): `$KIMI_SHARE_DIR`
 * taken as given (no `~`; a relative path is from the folder Kimi CLI runs in, here the project), else `~/.kimi`.
 */
export function kimiShareDir(p: typeof path.posix, home: string, env: Record<string, string | undefined>, cwd: string): string {
  const value = env.KIMI_SHARE_DIR;
  if (!value) return p.join(home, '.kimi');
  return p.isAbsolute(value) ? value : p.resolve(cwd, value);
}

/** Where Goose keeps its config (and so its `extensions:`), as printed. */
export function gooseShownFile(platform: NodeJS.Platform): string {
  return platform === 'win32' ? '%APPDATA%\\Block\\goose\\config\\config.yaml' : '~/.config/goose/config.yaml';
}

/** The `description` of FounderKit's Goose extension (Goose shows it in its Extensions screen). */
export const GOOSE_DESCRIPTION = 'Runway, cap table, SaaS metrics and fundraising pipeline for founders';

/**
 * Goose's `extensions:` entry for FounderKit, as YAML lines (no indent): the stdio form of its docs
 * (documentation/docs/guides/config-files.md), every string and list in JSON's quoting, which YAML reads
 * as it is. `timeout` is Goose's own default (300); `enabled` must be there, Goose has no default for it.
 */
export function gooseEntryLines(server: { command: string; args: string[]; env?: Record<string, string> }, name = SERVER_NAME): string[] {
  const q = (value: string) => JSON.stringify(value);
  return [
    `${name}:`,
    `  name: ${name}`,
    `  type: stdio`,
    `  enabled: true`,
    `  description: ${q(GOOSE_DESCRIPTION)}`,
    `  cmd: ${q(server.command)}`,
    `  args: [${server.args.map(q).join(', ')}]`,
    ...(server.env ? [`  envs: {${Object.entries(server.env).map(([k, v]) => `${q(k)}: ${q(v)}`).join(', ')}}`] : []),
    `  timeout: 300`,
  ];
}

/** Cline's settings files: the shared one (4.x, its CLI, JetBrains) and each editor's 3.x one. */
export function clineFiles(p: typeof path.posix, platform: NodeJS.Platform, home: string, env: Record<string, string | undefined>): { shared: string; editors: Record<Exclude<ClineEditor, 'shared'>, string> } {
  const name = 'cline_mcp_settings.json';
  const given = (key: string) => env[key]?.trim() || undefined;
  const shared = given('CLINE_MCP_SETTINGS_PATH') ?? p.join(given('CLINE_DATA_DIR') ?? p.join(given('CLINE_DIR') ?? p.join(home, '.cline'), 'data'), 'settings', name);
  const userData = vsCodeUserData(p, platform, home, env);
  const editors = Object.fromEntries(
    (Object.entries(CLINE_USER_DATA) as [Exclude<ClineEditor, 'shared'>, string][]).map(([editor, folder]) => [editor, p.join(userData, folder, 'User', 'globalStorage', 'saoudrizwan.claude-dev', 'settings', name)]),
  ) as Record<Exclude<ClineEditor, 'shared'>, string>;
  return { shared, editors };
}

/** Which Cline file, and whether `--editor` said so (`auto` false) or the files found did. */
export function clineSettings(p: typeof path.posix, platform: NodeJS.Platform, home: string, env: Record<string, string | undefined>, editor?: ClineEditor, exists: (file: string) => boolean = isFile): { file: string; editor: ClineEditor; auto: boolean } {
  const files = clineFiles(p, platform, home, env);
  if (editor) return { file: editor === 'shared' ? files.shared : files.editors[editor], editor, auto: false };
  if (exists(files.shared)) return { file: files.shared, editor: 'shared', auto: true };
  for (const [name, file] of Object.entries(files.editors)) if (exists(file)) return { file, editor: name as ClineEditor, auto: true };
  return { file: files.shared, editor: 'shared', auto: true };
}

/** Where Cline 3.x keeps its MCP settings (VS Code's storage), as printed. */
export function clineShownFile(platform: NodeJS.Platform): string {
  const tail = 'saoudrizwan.claude-dev/settings/cline_mcp_settings.json';
  if (platform === 'win32') return `%APPDATA%\\Code\\User\\globalStorage\\${tail.replace(/\//g, '\\')}`;
  if (platform === 'darwin') return `~/Library/Application Support/Code/User/globalStorage/${tail}`;
  return `~/.config/Code/User/globalStorage/${tail}`;
}

/**
 * The file each host reads its MCP servers from, on the platform the input is for (official docs
 * cited where each format is written, setup-write.ts).
 */
export function configFile(host: Host, input: Pick<SetupInput, 'platform' | 'project'>, options: TargetOptions): string {
  const p = input.platform === 'win32' ? path.win32 : path.posix;
  const { home, env } = options;
  switch (host) {
    case 'claude-desktop':
      if (input.platform === 'win32') return p.join(env.APPDATA || p.join(home, 'AppData', 'Roaming'), 'Claude', 'claude_desktop_config.json');
      if (input.platform === 'darwin') return p.join(home, 'Library', 'Application Support', 'Claude', 'claude_desktop_config.json');
      // Linux: Claude Desktop for Linux is an official beta ("available on macOS, Windows, and Linux
      // (beta)", https://support.claude.com/en/articles/10065433-install-claude-desktop); the file is
      // `~/.config/Claude/claude_desktop_config.json`
      // (https://modelcontextprotocol.io/docs/develop/connect-local-servers), and `$XDG_CONFIG_HOME`
      // replaces `~/.config` when it is set to an absolute path (the XDG rule; VS Code's discovery
      // table for Claude Desktop says the same:
      // https://code.visualstudio.com/docs/agents/reference/mcp-configuration).
      return p.join(env.XDG_CONFIG_HOME && p.isAbsolute(env.XDG_CONFIG_HOME) ? env.XDG_CONFIG_HOME : p.join(home, '.config'), 'Claude', 'claude_desktop_config.json');
    case 'vscode':
      return options.vscodeFile === 'root' ? p.join(input.project, '.mcp.json') : p.join(input.project, '.vscode', 'mcp.json');
    case 'claude-code':
      return p.join(env.CLAUDE_CONFIG_DIR || home, '.claude.json');
    case 'codex':
      return p.join(env.CODEX_HOME || p.join(home, '.codex'), 'config.toml');
    case 'cursor':
      return options.global ? p.join(home, '.cursor', 'mcp.json') : p.join(input.project, '.cursor', 'mcp.json');
    case 'gemini':
      return p.join(env.GEMINI_CLI_HOME || home, '.gemini', 'settings.json');
    case 'qwen':
      return p.join(qwenGlobalDir(p, home, env, input.project), 'settings.json');
    case 'kimi':
      return p.join(kimiShareDir(p, home, env, input.project), 'mcp.json');
    case 'crush':
      return p.join(crushConfigDir(p, home, env), 'crush.json');
    case 'opencode':
      return openCodeFile(p, options.global ? openCodeConfigDir(p, home, env) : input.project, options.exists);
    case 'copilot':
      return p.join(env.COPILOT_HOME || p.join(home, '.copilot'), 'mcp-config.json');
    case 'cline':
      return clineSettings(p, input.platform, home, env, options.editor, options.exists).file;
    case 'roo':
      return options.global ? rooSettings(p, input.platform, home, env, options.editor === 'shared' ? undefined : options.editor, options.exists).file : p.join(input.project, '.roo', 'mcp.json');
    case 'kilo':
      return kiloFile(p, options.global ? kiloConfigDir(p, home, env) : input.project, options.global === true, options.exists);
    case 'zed':
      return options.global ? p.join(zedConfigDir(p, input.platform, home, env), 'settings.json') : p.join(input.project, '.zed', 'settings.json');
    case 'continue':
      return p.join(options.global ? continueConfigDir(p, home, env) : p.join(input.project, '.continue'), 'mcpServers', `${SERVER_NAME}.yaml`);
    case 'goose':
      // One file for every project: --global is not taken.
      return p.join(gooseConfigDir(p, input.platform, home, env), 'config.yaml');
  }
}

/**
 * Crush's global config folder (`GlobalConfig`, internal/config/load.go, charmbracelet/crush tag v1.1.0):
 * `$CRUSH_GLOBAL_CONFIG`, else `crush` in `$XDG_CONFIG_HOME` or `~/.config`, on Windows too (internal/home
 * `Config()` has no Windows branch).
 */
export function crushConfigDir(p: typeof path.posix, home: string, env: Record<string, string | undefined>): string {
  return env.CRUSH_GLOBAL_CONFIG || p.join(env.XDG_CONFIG_HOME || p.join(home, '.config'), 'crush');
}

/**
 * A value for Crush's `command` / `args`, which Crush expands as a here-document word (`ResolveValue`,
 * mvdan.cc/sh v3.15.0 `expand.Document`): there a backslash escapes only `\`, `$` and a backquote, so
 * escaping those three gives the value back as written (Crush's crushrc loader escapes the same three,
 * internal/shellconfig/flags.go `templateEscaper`). A value with no `$`, no backquote and no backslash
 * before one of them comes back unchanged anyway, and is left so (a Windows path stays readable).
 */
export function crushLiteral(value: string): string {
  return /[$`]|\\[\\$`]/.test(value) ? value.replace(/[\\$`]/g, '\\$&') : value;
}

/** A word for a Bash script (a crushrc): bare when safe, else in single quotes. */
export function bashWord(arg: string): string {
  return /^[\w@%+=:,./-]+$/.test(arg) ? arg : `'${arg.replace(/'/g, `'\\''`)}'`;
}

/** The JSON a host keeps its servers in, one line per server so the paths read at a glance. */
export function jsonSnippet(key: string, entry: StdioEntry | OpenCodeEntry): string {
  const fields = Object.entries(entry).map(([k, v]) => `${JSON.stringify(k)}: ${Array.isArray(v) ? `[${v.map((a) => JSON.stringify(a)).join(', ')}]` : JSON.stringify(v)}`);
  return `{\n  ${JSON.stringify(key)}: {\n    ${JSON.stringify(SERVER_NAME)}: { ${fields.join(', ')} }\n  }\n}`;
}

/** The one line that says what an npx launch costs. */
export function npxNote(input: SetupInput): string[] {
  const launch = input.npx!;
  const from = launch.commit ? `pinned to commit ${launch.commit}, the one running now` : 'following the latest commit on main';
  const fetch = [input.platform === 'win32' ? 'npx' : launch.npx, '-y', launch.spec, 'serve', '--help'].map((a) => shellQuote(a, input.platform)).join(' ');
  return [
    `These start FounderKit through npx (${from}). The first start downloads and builds it (about`,
    `10 s, longer on a slow network), which an app may not wait for. Run this once first:`,
    `  ${fetch}`,
  ];
}

export function setupText(input: SetupInput, options: TargetOptions): string {
  const q = (arg: string) => shellQuote(arg, input.platform);
  const line = (host: Host) => serverWords(input, GUI_HOSTS.includes(host)).map(q).join(' ');
  const file = (host: Host) => configFile(host, input, options);
  const indent = (text: string) => text.split('\n').map((l) => `    ${l}`).join('\n');
  const rerun = input.npx ? [input.platform === 'win32' ? 'npx' : input.npx.npx, '-y', input.npx.spec] : [input.node, input.script];
  const [geminiCommand, ...geminiArgs] = serverWords(input);
  return [
    `Connect FounderKit to your chat app. Claude Desktop and VS Code are MCP Apps hosts: the dashboard`,
    `views draw there. In the others the same tools answer in text.`,
    ...(input.npx ? npxNote(input) : []),
    ``,
    `Let FounderKit write the config for you (it shows the change, asks first and keeps a backup;`,
    `--remove instead of --write undoes it). Hosts: ${HOSTS.join(', ')}.`,
    `  ${[...rerun, 'setup', '--write', 'claude-desktop'].map(q).join(' ')}`,
    ``,
    `Or add it by hand:`,
    ``,
    `Claude Desktop (MCP Apps host): merge this into ${file('claude-desktop')},`,
    `then quit Claude fully and reopen it.`,
    indent(jsonSnippet('mcpServers', entryFor('claude-desktop', input))),
    ``,
    `VS Code (MCP Apps host), for this folder: put this in ${file('vscode')} (merge it if the file`,
    `exists), press Start above the entry, then use the Chat view in Agent mode.`,
    indent(jsonSnippet('servers', entryFor('vscode', input))),
    `VS Code's docs mark .vscode/mcp.json deprecated (removed February 2027): add --vscode-file root to`,
    `--write vscode to write the project's .mcp.json instead (${configFile('vscode', input, { ...options, vscodeFile: 'root' })}).`,
    ``,
    `Claude Code, for every project:`,
    `    claude mcp add --scope user ${SERVER_NAME} -- ${line('claude-code')}`,
    ``,
    `Codex, for every project (written to ${file('codex')}):`,
    `    codex mcp add ${SERVER_NAME} -- ${line('codex')}`,
    ``,
    `Cursor, for this folder: put this in ${file('cursor')} (or ~/.cursor/mcp.json for every project)`,
    indent(jsonSnippet('mcpServers', entryFor('cursor', input))),
    ``,
    `Gemini CLI, for every project (written to ${file('gemini')}):`,
    `    gemini mcp add --scope user ${SERVER_NAME} ${[geminiCommand!, '--', ...geminiArgs].map(q).join(' ')}`,
    ``,
    // `qwen mcp add` takes Gemini CLI's form: its handler appends what follows `--` to the args (packages/cli/src/commands/mcp/add.ts, v0.30.9).
    `Qwen Code, for every project (written to ${file('qwen')}; $QWEN_HOME/settings.json when set):`,
    `    qwen mcp add --scope user ${SERVER_NAME} ${[geminiCommand!, '--', ...geminiArgs].map(q).join(' ')}`,
    `Or merge this into "mcpServers" there. Its Web Shell (qwen serve, also the Qwen Code desktop app) renders MCP Apps views, so the`,
    `dashboard views should draw there (not run yet); the qwen terminal answers in text. Qwen Code connects no MCP server in an untrusted folder.`,
    indent(jsonSnippet('mcpServers', entryFor('qwen', input))),
    ``,
    // `kimi mcp add --transport stdio <name> -- <command> [args...]` (src/kimi_cli/cli/mcp.py, MoonshotAI/kimi-cli tag 1.52.0): the name first, the command after `--`.
    `Kimi CLI, for every project (written to ${file('kimi')}; $KIMI_SHARE_DIR/mcp.json when set):`,
    `    kimi mcp add --transport stdio ${[SERVER_NAME, '--', geminiCommand!, ...geminiArgs].map(q).join(' ')}`,
    `Or merge this into "mcpServers" there (plain JSON: Kimi CLI reads no comments). No Kimi CLI front end (the terminal, kimi web,`,
    `an editor over ACP) draws MCP Apps views, so the dashboard views do not draw there: the tools answer in text.`,
    indent(jsonSnippet('mcpServers', entryFor('kimi', input))),
    ``,
    // A crushrc is Bash on every system (Crush's own interpreter, docs/configuration/06-commands.md):
    // single quotes keep a Windows path's backslashes. Its loader escapes `$` and the rest itself.
    `Crush, for every project: add this line to your crushrc (~/.config/crush/crushrc, $CRUSH_GLOBAL_CONFIG/crushrc`,
    `when set), or merge the entry into "mcp" in ${file('crush')}, the crush.json beside it (plain JSON;`,
    `--write crush does it). Crush starts the server in its workspace folder. Crush is a terminal and draws no`,
    `MCP Apps views, so the dashboard views do not draw there: the tools answer in text.`,
    `    ${['mcp', 'add', SERVER_NAME, '--command', geminiCommand!, ...geminiArgs.flatMap((a) => ['--args', a])].map(bashWord).join(' ')}`,
    indent(jsonSnippet('mcp', entryFor('crush', input))),
    ``,
    `OpenCode, for this folder: put this in ${file('opencode')} (or ~/.config/opencode/opencode.json for`,
    `every project). OpenCode's terminal does not draw the dashboard views: the tools answer in text.`,
    indent(jsonSnippet('mcp', entryFor('opencode', input))),
    ``,
    `GitHub Copilot CLI, for every project: merge this into "mcpServers" in ${file('copilot')} ($COPILOT_HOME/mcp-config.json when set)`,
    `Copilot CLI is a terminal: it does not draw the dashboard views, the tools answer in text there.`,
    indent(jsonSnippet('mcpServers', entryFor('copilot', input))),
    ``,
    `Cline, for every project: merge this into "mcpServers" in ${configFile('cline', input, { ...options, editor: 'shared' })} (the file Cline 4.x reads; Cline 3.x reads`,
    `${clineShownFile(input.platform)}: --write cline --editor code picks that one)`,
    `Cline's chat does not draw the dashboard views: the tools answer in text there.`,
    indent(jsonSnippet('mcpServers', entryFor('cline', input))),
    ``,
    `Roo Code, for this folder: merge this into "mcpServers" in ${file('roo')} (every project: mcp_settings.json in Roo's storage folder, --write roo --global)`,
    `Roo Code's chat does not draw the dashboard views: the tools answer in text there.`,
    indent(jsonSnippet('mcpServers', entryFor('roo', input))),
    ``,
    `Kilo Code, for this folder: merge this into "mcp" in ${file('kilo')} (or .kilo/kilo.jsonc; every project: ${(input.platform === 'win32' ? path.win32 : path.posix).join(kiloConfigDir(input.platform === 'win32' ? path.win32 : path.posix, options.home, options.env), 'kilo.json')}, --write kilo --global)`,
    `Kilo Code does not draw the dashboard views: the tools answer in text there.`,
    indent(jsonSnippet('mcp', entryFor('kilo', input))),
    ``,
    `Zed, for this folder: merge this into "context_servers" in ${file('zed')} (every project: ${zedShownFile(input.platform)}, --write zed --global)`,
    `Zed starts a project's server only in a trusted worktree. Zed does not draw the dashboard views: the tools answer in text there.`,
    indent(jsonSnippet('context_servers', entryFor('zed', input))),
    ``,
    `Continue, for this folder: save this as ${file('continue')} (every project: ${continueShownFile(input.platform)}, --write continue --global)`,
    `Continue's extension (VS Code, JetBrains) reads that folder in Agent mode; its chat renders MCP Apps views, so the dashboard views should draw there (not run yet).`,
    `Its cn command line reads ~/.continue/config.yaml instead: put the same mcpServers entry there.`,
    indent(continueYaml(entryFor('continue', input)).trimEnd()),
    ``,
    `Goose, for every project: add this under "extensions:" in ${gooseShownFile(input.platform)} (--write goose does it; run goose configure once first)`,
    `Goose Desktop renders MCP Apps views, so the dashboard views should draw there (not run yet); the Goose CLI is a terminal: the tools answer in text there.`,
    indent(gooseEntryLines(entryFor('goose', input)).join('\n')),
    ``,
    `Then ask: "Show my founder dashboard."`,
    ``,
  ].join('\n');
}

/**
 * The `node` a shell finds on PATH, when it is the Node running now (same real file): then terminal
 * apps can say `node`, and desktop apps get that PATH entry (`/opt/homebrew/bin/node`, which survives
 * an upgrade, rather than the versioned file it points to). Else null.
 */
export function nodeOnPath(env: Record<string, string | undefined>, execPath: string, platform: NodeJS.Platform): string | null {
  const real = (file: string) => {
    try {
      return fs.realpathSync(file);
    } catch {
      return null;
    }
  };
  const self = real(execPath);
  const name = platform === 'win32' ? 'node.exe' : 'node';
  for (const dir of (env.PATH ?? env.Path ?? '').split(platform === 'win32' ? ';' : ':')) {
    if (!dir) continue;
    const candidate = path.join(dir, name);
    const found = real(candidate);
    if (!found) continue;
    // The first node on PATH is the one a shell runs: it is ours or it is not.
    return found === self ? candidate : null;
  }
  return null;
}

/** The npx a shell would run beside `node` (npm installs them side by side), or plain `npx`. */
function npxBeside(node: string, platform: NodeJS.Platform): string {
  if (!path.isAbsolute(node)) return 'npx';
  const candidate = path.join(path.dirname(node), platform === 'win32' ? 'npx.cmd' : 'npx');
  return fs.existsSync(candidate) ? candidate : 'npx';
}

/** The input for this process: the running bundle, this Node, and the project folder. */
export function setupInput(script: string, project: string, env: Record<string, string | undefined> = process.env): SetupInput {
  const onPath = nodeOnPath(env, process.execPath, process.platform);
  const input: SetupInput = {
    script: path.resolve(script),
    node: onPath ? 'node' : process.execPath,
    nodeAbsolute: onPath ?? process.execPath,
    project: path.resolve(project),
    platform: process.platform,
  };
  if (inNpxCache(input.script)) {
    input.npx = { ...npxSpec(input.script), npx: onPath ? 'npx' : npxBeside(process.execPath, process.platform), npxAbsolute: npxBeside(input.nodeAbsolute, process.platform) };
  }
  return input;
}

/** The home folder the hosts use: USERPROFILE on Windows, HOME elsewhere. */
export function homeDir(env: Record<string, string | undefined>, platform: NodeJS.Platform): string {
  return (platform === 'win32' ? env.USERPROFILE : env.HOME) || os.homedir();
}

export const SETUP_USAGE = `Usage:
  founderkit setup [folder]                    print the config for every chat app
  founderkit setup --write <host> [folder]     add FounderKit to that app's config
  founderkit setup --remove <host> [folder]    take it out again

Hosts: ${HOSTS.join(', ')}.
  [folder] is the project for vscode (.vscode/mcp.json), cursor (.cursor/mcp.json) and
  opencode (opencode.json, or the opencode.jsonc it has); default: the current folder.
  copilot (GitHub Copilot CLI) writes ~/.copilot/mcp-config.json ($COPILOT_HOME when set).
  cline writes cline_mcp_settings.json: the file Cline 4.x reads (~/.cline/data/settings/, or
  $CLINE_MCP_SETTINGS_PATH, $CLINE_DATA_DIR, $CLINE_DIR) or, when only an older VS Code file
  exists, that one; --editor picks. Cline does not draw the dashboard views: its tools answer in text.
  roo (Roo Code) writes the project's .roo/mcp.json, or with --global mcp_settings.json in an
  editor's Roo storage (<VS Code user data>/User/globalStorage/rooveterinaryinc.roo-cline/settings/;
  --editor code|insiders|vscodium|cursor|windsurf picks, else the first that exists).
  kilo (Kilo Code) writes the project's kilo.json (or the .kilo/kilo.jsonc, kilo.jsonc... it has),
  or with --global ~/.config/kilo/kilo.json ($KILO_CONFIG_DIR, $XDG_CONFIG_HOME). Neither draws the
  dashboard views: their tools answer in text.
  zed writes the project's .zed/settings.json ("context_servers"), or with --global Zed's own
  settings.json (~/.config/zed on macOS and Linux, $XDG_CONFIG_HOME/zed when set; %APPDATA%\\Zed on
  Windows). Zed starts a project's server only in a trusted worktree and does not draw the dashboard views.
  continue writes FounderKit's own block file, the project's .continue/mcpServers/founderkit.yaml, or
  with --global ~/.continue/mcpServers/founderkit.yaml ($CONTINUE_GLOBAL_DIR when set); --remove deletes
  that file. Its chat renders MCP Apps views; its cn command line reads ~/.continue/config.yaml instead.
  goose adds the founderkit extension to Goose's config.yaml (~/.config/goose, $XDG_CONFIG_HOME/goose,
  %APPDATA%\\Block\\goose\\config on Windows, $GOOSE_PATH_ROOT/config), which must exist: run goose
  configure once first. Goose Desktop renders MCP Apps views; the Goose CLI answers in text.
  qwen (Qwen Code) writes "mcpServers" in ~/.qwen/settings.json ($QWEN_HOME/settings.json when set),
  one file for every project; comments are kept. Its Web Shell (qwen serve, the desktop app) renders
  MCP Apps views; the qwen terminal answers in text. It connects no MCP server in an untrusted folder.
  kimi (Kimi CLI) writes "mcpServers" in ~/.kimi/mcp.json ($KIMI_SHARE_DIR/mcp.json when set), one
  file for every project; plain JSON, no comments. No Kimi CLI front end draws MCP Apps views: its
  tools answer in text.
  crush (Crush) writes "mcp" in ~/.config/crush/crush.json ($CRUSH_GLOBAL_CONFIG/crush.json,
  $XDG_CONFIG_HOME/crush when set; Windows too), one file for every project; plain JSON. A crushrc
  beside it wins on the same key. Crush draws no MCP Apps views: its tools answer in text.

Flags:
  --yes, -y    write without asking (needed when not run in a terminal)
  --global     cursor: ~/.cursor/mcp.json instead of the project's file;
               opencode, the same way: ~/.config/opencode/opencode.json
               ($OPENCODE_CONFIG_DIR, or $XDG_CONFIG_HOME/opencode, when set);
               roo, mcp_settings.json in the editor's Roo storage; kilo, ~/.config/kilo/kilo.json;
               zed, Zed's own settings.json; continue, ~/.continue/mcpServers/
  --vscode-file root
               vscode: the project's .mcp.json instead of .vscode/mcp.json (VS Code's docs mark
               that one deprecated, removed February 2027); off by default
  --editor shared|code|insiders|vscodium|cursor|windsurf
               cline: which settings file (shared: the one Cline 4.x, its CLI and JetBrains read;
               the others: Cline 3.x's file in that editor's storage); default: the shared file
               if it exists, else the first older file that exists, else the shared one;
               roo (with --global): which editor's storage (shared is not an option there)`;

export interface SetupArgs {
  action: 'print' | 'write' | 'remove' | 'help';
  host?: Host;
  folder?: string;
  yes: boolean;
  global: boolean;
  /** `--vscode-file root`: the project's `.mcp.json` for vscode; left out by default. */
  vscodeFile?: VscodeFile;
  /** `--editor code`: Cline 3.x's file in that editor's storage (`shared`: the 4.x file); left out: found by looking. Roo Code with --global: that editor's storage. */
  editor?: ClineEditor;
}

/** Parses the words after `setup`. Throws an Error with the message to show (exit 2). */
export function parseSetupArgs(args: string[]): SetupArgs {
  const out: SetupArgs = { action: 'print', yes: false, global: false };
  for (let i = 0; i < args.length; i++) {
    const a = args[i]!;
    if (a === '--help' || a === '-h') return { ...out, action: 'help' };
    if (a === '--yes' || a === '-y') out.yes = true;
    else if (a === '--global') out.global = true;
    else if (a === '--vscode-file') {
      const value = args[++i];
      if (value !== 'root' && value !== 'vscode') throw new Error("--vscode-file needs root (the project's .mcp.json) or vscode (.vscode/mcp.json, the default).");
      out.vscodeFile = value;
    }
    else if (a === '--editor') {
      const value = args[++i];
      if (!(CLINE_EDITORS as readonly string[]).includes(value ?? '')) throw new Error("--editor needs shared (the file Cline 4.x, its CLI and JetBrains share), code, insiders, vscodium, cursor or windsurf (Cline 3.x's file in that editor, or Roo Code's).");
      out.editor = value as ClineEditor;
    }
    else if (a === '--write' || a === '--remove') {
      if (out.action !== 'print') throw new Error('give one of --write or --remove, once.');
      const host = args[++i];
      if (!host || host.startsWith('-')) throw new Error(`${a} needs a host: ${HOSTS.join(', ')}.`);
      if (!(HOSTS as readonly string[]).includes(host)) throw new Error(`unknown host "${host}". Hosts: ${HOSTS.join(', ')}.`);
      out.action = a === '--write' ? 'write' : 'remove';
      out.host = host as Host;
    } else if (a.startsWith('-')) throw new Error(`unknown flag ${a}.`);
    else if (out.folder === undefined) out.folder = a;
    else throw new Error(`one folder only (got "${out.folder}" and "${a}").`);
  }
  if (out.global && out.host !== 'cursor' && out.host !== 'opencode' && out.host !== 'roo' && out.host !== 'kilo' && out.host !== 'zed' && out.host !== 'continue') throw new Error('--global is for cursor, opencode, roo, kilo, zed and continue only (goose, qwen, kimi and crush have one config for every project).');
  if (out.vscodeFile && out.host !== 'vscode') throw new Error('--vscode-file is for --write / --remove vscode only.');
  if (out.editor && out.host !== 'cline' && out.host !== 'roo') throw new Error('--editor is for --write / --remove cline or roo only.');
  if (out.editor && out.host === 'roo') {
    if (out.editor === 'shared') throw new Error("--editor shared is Cline's own file; Roo Code's is in an editor's storage: code, insiders, vscodium, cursor or windsurf.");
    if (!out.global) throw new Error("--editor picks the editor of Roo Code's user file: use it with --global (the project's .roo/mcp.json has none).");
  }
  return out;
}
