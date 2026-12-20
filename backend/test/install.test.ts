// The no-clone install (`npx -y github:baytechgenai-max/founderkit#<commit> setup | serve`): the
// root package's bin (bin/founderkit.mjs), what a git install packs (`files`), and the `prepare`
// step (infra/prepare.mjs), which builds only for a git install and does nothing in a clone.
// infra/git-install-check.mjs runs the real install from git; this checks the pieces offline.
import { spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const pkg = JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8')) as {
  bin: Record<string, string>;
  files: string[];
  scripts: Record<string, string>;
};

/** The environment without npm's git-install marker and the forcing variable. */
function cleanEnv(): NodeJS.ProcessEnv {
  const env = { ...process.env };
  delete env._PACOTE_NO_PREPARE_;
  delete env.FOUNDERKIT_PREPARE;
  return env;
}

describe('the root package, as a git install sees it', () => {
  it('has one bin, founderkit, and packs only the bin and the built server', () => {
    expect(pkg.bin).toEqual({ founderkit: 'bin/founderkit.mjs' });
    expect(readFileSync(path.join(root, pkg.bin.founderkit), 'utf8').startsWith('#!/usr/bin/env node\n')).toBe(true);
    expect(pkg.files).toEqual(['bin/founderkit.mjs', 'backend/dist/']);
    expect(pkg.scripts.prepare).toBe('node infra/prepare.mjs');
    // A clone starts the server exactly as before.
    expect(pkg.scripts.start).toBe('node backend/dist/index.js');
    expect(pkg.scripts.build).toBe('npm run build -w frontend && npm run build -w backend');
  });

  it('checks out with LF on every platform, so a Windows clone keeps the bin\'s #! line runnable on macOS and Linux', (ctx) => {
    // core.autocrlf=true (Git for Windows' default, and GitHub's windows runners) would otherwise
    // turn the first line into `#!/usr/bin/env node\r`, which `env` cannot run.
    const files = ['bin/founderkit.mjs', 'infra/prepare.mjs', 'package.json', 'backend/src/setup.ts'];
    const attrs = spawnSync('git', ['-C', root, 'check-attr', 'text', 'eol', '--', ...files], { encoding: 'utf8' });
    if (attrs.status !== 0) return ctx.skip(); // not a git checkout (a packed copy): nothing checked out
    for (const file of files) {
      expect(attrs.stdout).toContain(`${file}: text: auto`);
      expect(attrs.stdout).toContain(`${file}: eol: lf`);
    }
  });

  it('prepare does nothing in a clone (no npm git-install marker): no build, no output, no install.json', () => {
    const install = path.join(root, 'backend', 'dist', 'install.json');
    const hadInstall = existsSync(install);
    const r = spawnSync(process.execPath, [path.join(root, 'infra', 'prepare.mjs')], { cwd: root, env: cleanEnv(), encoding: 'utf8', timeout: 60_000 });
    expect(r.status).toBe(0);
    expect(r.stdout).toBe('');
    expect(r.stderr).toBe('');
    expect(existsSync(install)).toBe(hadInstall);
  });
});

describe('bin/founderkit.mjs', () => {
  // A copy of the bin beside a stand-in bundle that prints the arguments it was started with.
  function fakeInstall(withBundle: boolean): string {
    const dir = realpathSync(mkdtempSync(path.join(os.tmpdir(), 'founderkit-bin-')));
    mkdirSync(path.join(dir, 'bin'));
    copyFileSync(path.join(root, 'bin', 'founderkit.mjs'), path.join(dir, 'bin', 'founderkit.mjs'));
    if (withBundle) {
      mkdirSync(path.join(dir, 'backend', 'dist'), { recursive: true });
      writeFileSync(path.join(dir, 'backend', 'dist', 'index.js'), 'console.log(JSON.stringify({ script: process.argv[1], args: process.argv.slice(2) }));\n');
    }
    return dir;
  }
  const run = (dir: string, ...args: string[]) =>
    spawnSync(process.execPath, [path.join(dir, 'bin', 'founderkit.mjs'), ...args], { cwd: dir, env: cleanEnv(), encoding: 'utf8', timeout: 60_000 });

  it('`serve` starts the bundle without the word serve; `setup` passes setup on; flags are kept', () => {
    const dir = fakeInstall(true);
    try {
      const bundle = path.join(dir, 'backend', 'dist', 'index.js');
      const serve = run(dir, 'serve', '--http', '--port', '4000');
      expect(serve.status, serve.stderr).toBe(0);
      expect(JSON.parse(serve.stdout)).toEqual({ script: bundle, args: ['--http', '--port', '4000'] });
      expect(JSON.parse(run(dir, 'serve').stdout)).toEqual({ script: bundle, args: [] });
      const setup = run(dir, 'setup', '--write', 'vscode', '--yes');
      expect(JSON.parse(setup.stdout)).toEqual({ script: bundle, args: ['setup', '--write', 'vscode', '--yes'] });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('prints its usage with no command, refuses an unknown one, and says when the server is not built', () => {
    const dir = fakeInstall(false);
    try {
      const usage = run(dir);
      expect(usage.status).toBe(0);
      expect(usage.stdout).toMatch(/founderkit setup .*\n.*founderkit serve \[--http\]/);
      const unknown = run(dir, 'deploy');
      expect(unknown.status).toBe(2);
      expect(unknown.stderr).toMatch(/unknown command "deploy"/);
      const missing = run(dir, 'serve');
      expect(missing.status).toBe(2);
      expect(missing.stderr).toMatch(/FounderKit is not built here .*run npm install and npm run build first/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
