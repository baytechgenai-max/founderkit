#!/usr/bin/env node
// npm's `prepare` step. It builds the server only when npm prepares this repository as a git
// dependency, for
//
//   npx -y github:baytechgenai-max/founderkit#<commit> setup   (and `... serve`; bin/founderkit.mjs)
//
// pacote (npm 7 to 11) marks that install with `_PACOTE_NO_PREPARE_` in the environment;
// FOUNDERKIT_PREPARE=1 forces it. npm runs `prepare` after installing the repository's own
// dependencies in its temporary clone, then packs only the `files` of package.json (the bin and
// backend/dist/) and installs that, with no dependencies: the bundle carries them.
//
// npm also runs `prepare` after `npm install` / `npm ci` in a clone: there this does nothing and
// prints nothing, so a clone's install is what it was and `npm run build` stays the explicit step.
// npm runs `prepare` once more when it packs the prepared clone; the bundle is there by then, so
// nothing rebuilds.
//
// It also records the installed commit in backend/dist/install.json (`{ "resolved": ... }`), so that
// `setup` prints lines pinned to it (`npx -y github:o/r#<short hash> serve`) rather than npx's
// temporary folder. pacote puts the URL it prepares, with the full commit, last in
// `_PACOTE_NO_PREPARE_`; a GitHub install arrives as a tarball without `.git`.
// (Adapted from TripCanvas's scripts/app-check-prepare.mjs, the same owner's project.)
import { execFileSync } from 'node:child_process';
import { existsSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

const root = resolve(import.meta.dirname, '..');
const asGitDependency = process.env._PACOTE_NO_PREPARE_ !== undefined || process.env.FOUNDERKIT_PREPARE === '1';
const bundle = join(root, 'backend', 'dist', 'index.js');
if (asGitDependency && !existsSync(bundle)) {
  const started = Date.now();
  console.error('founderkit: building the server for this install (once)...');
  // The npm that runs this script, so a git install needs nothing but Node and git.
  const npm = process.env.npm_execpath;
  const [cmd, pre] = npm && /\.[cm]?js$/.test(npm) ? [process.execPath, [npm]] : [process.platform === 'win32' ? 'npm.cmd' : 'npm', []];
  execFileSync(cmd, [...pre, 'run', 'build'], { cwd: root, stdio: ['ignore', 'inherit', 'inherit'], shell: cmd.endsWith('.cmd') });
  console.error(`founderkit: built in ${((Date.now() - started) / 1000).toFixed(1)} s.`);
  // Only the last entry is this install; the ones before it are the installs that led here.
  const resolved = (process.env._PACOTE_NO_PREPARE_ ?? '').split('\n').pop()?.trim();
  if (resolved && /#[0-9a-f]{40}$/i.test(resolved)) {
    // Never keep a password or token from an https URL (`git@` of an ssh URL is a user name).
    const clean = resolved.replace(/^(https?:\/\/|git\+https?:\/\/)[^@/]*@/i, '$1');
    writeFileSync(join(root, 'backend', 'dist', 'install.json'), `${JSON.stringify({ resolved: clean })}\n`);
  }
}
