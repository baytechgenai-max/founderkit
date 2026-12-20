/**
 * Browser stand-in for the parts of `node:fs` that backend/src/store.ts uses, so the real
 * Store (atomic writes, lock file, revisions, repair) runs unchanged in the web demo.
 *
 * Files live in memory. The workspace file itself (a name ending in `workspace.json`) is
 * also kept in the visitor's own localStorage, so their edits survive a reload and never
 * leave the browser. Lock and temp files stay in memory: a reload must not find a stale lock.
 */
const PREFIX = 'founderkit-demo:';
const files = new Map();

let memoryOnly = false;
const persisted = (p) => !memoryOnly && p.endsWith('workspace.json');

/** A shared snapshot is opened as a copy that saves nothing: the visitor's own demo workspace stays untouched. */
export function keepInMemoryOnly() {
  memoryOnly = true;
}
function storage() {
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null; // Storage blocked (private mode settings): the demo still works, unsaved on reload.
  }
}
function error(code, op, p) {
  const err = new Error(`${code}: ${op} '${p}'`);
  err.code = code;
  return err;
}
function get(p) {
  if (files.has(p)) return files.get(p);
  if (persisted(p)) {
    const v = storage()?.getItem(PREFIX + p);
    if (typeof v === 'string') {
      files.set(p, v);
      return v;
    }
  }
  return undefined;
}
function set(p, text) {
  files.set(p, text);
  if (persisted(p)) {
    try {
      storage()?.setItem(PREFIX + p, text);
    } catch {
      // Quota or blocked storage: keep the in-memory copy.
    }
  }
}
function del(p) {
  files.delete(p);
  if (persisted(p)) storage()?.removeItem(PREFIX + p);
}

/**
 * Forgets demo files, in memory and in localStorage: every one ("Reset the demo" before the
 * own-company mode existed), or only those under `dir` (the sample's reset must not delete the
 * visitor's own company, and the reverse).
 */
export function resetDemoFiles(dir) {
  const under = (p) => !dir || p.startsWith(`${dir}/`);
  for (const p of [...files.keys()]) if (under(p)) del(p);
  const s = storage();
  if (!s) return;
  for (let i = s.length - 1; i >= 0; i--) {
    const k = s.key(i);
    if (k && k.startsWith(PREFIX) && under(k.slice(PREFIX.length))) s.removeItem(k);
  }
}

export const promises = {
  async readFile(p) {
    const v = get(String(p));
    if (v === undefined) throw error('ENOENT', 'open', p);
    return v;
  },
  async writeFile(p, data, opts) {
    const key = String(p);
    if (opts && typeof opts === 'object' && opts.flag === 'wx' && get(key) !== undefined) throw error('EEXIST', 'open', p);
    set(key, String(data));
  },
  async rename(from, to) {
    const v = get(String(from));
    if (v === undefined) throw error('ENOENT', 'rename', from);
    del(String(from));
    set(String(to), v);
  },
  async link(from, to) {
    const v = get(String(from));
    if (v === undefined) throw error('ENOENT', 'link', from);
    if (get(String(to)) !== undefined) throw error('EEXIST', 'link', to);
    set(String(to), v);
  },
  async rm(p, opts) {
    if (get(String(p)) === undefined) {
      if (opts && opts.force) return;
      throw error('ENOENT', 'rm', p);
    }
    del(String(p));
  },
  async mkdir() {},
};

// Only reached on Linux (`lockMachine()`); the demo reports another platform.
export function readFileSync(p) {
  throw error('ENOENT', 'open', p);
}
export function readlinkSync(p) {
  throw error('ENOENT', 'readlink', p);
}
export default { promises, readFileSync, readlinkSync };
