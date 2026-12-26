# 2026-12-26, round 39: HTTP transport from the packed tarball (`npm run check:pack`)

Branch `r39/founder-pack-http` (worktree `.claude/worktrees/founder-pack-http`) from `main` `f5e7890`.

## What was asked

Packaging check: STATUS.md "Next queue" item 6 — run `npm pack` on the backend package and prove the HTTP
transport works from the tarball in a temp directory: unpack, start `node package/dist/index.js --http` on a free
port, call `/health` and one MCP tool over HTTP, then stop it. Add a script under `infra/`, wire it into the
documented checks / CI if sensible, document in `docs/LAUNCH.md`. No npm publish (owner-only).

## What landed

### `infra/check-pack-http.mjs` (`npm run check:pack`, CI job `pack`)

No dependencies of its own (Node builtins only: `child_process`, `fs`, `net`, `os`, `path`; global `fetch`).
It fails with a one-line message and exit 1 on the first broken step:

1. **Build if needed**: if `backend/dist/index.js` or `backend/dist/app.html` is missing it runs `npm run build`
   at the repository root; either file still missing after that is an error.
2. **Pack**: `npm pack --pack-destination <temp>/pack --json` in `backend/` (the tarball `npm publish` would
   upload), parsed for filename, files, size and unpacked size. The tarball must hold **exactly** the five
   shipped files (`package.json`, `README.md`, `LICENSE`, `dist/index.js`, `dist/app.html`): a missing file, an
   unexpected file, or `src/`, `test/`, `scripts/`, `code/`, `frontend/`, `node_modules/` fails the check.
3. **Unpack** with `tar -xzf` into `<temp>/unpacked` (outside the repository), then check the packed manifest:
   name `founderkit-mcp`, version equals `backend/package.json`, bin `founderkit-mcp` -> `dist/index.js`, no
   `dependencies`/`optionalDependencies`/`peerDependencies`, no `node_modules` folder.
4. **Version**: `node package/dist/index.js --version` from an empty folder outside the repo prints the package
   version (`0.1.0`).
5. **Start the HTTP transport from the unpacked bundle**: a free port comes from listening on port 0 on
   `127.0.0.1` and closing; `node package/dist/index.js --http --port <free>` runs with an empty working folder, a
   scratch `HOME`/`XDG_CONFIG_HOME`/`APPDATA`, a scratch `FOUNDERKIT_HOME`, `NODE_PATH` and `NODE_OPTIONS`
   removed. It waits up to 30 s for `listening on http://127.0.0.1:<port>/mcp` on stderr (an early exit fails
   with the tail of stderr).
6. **Call it over HTTP** (2025-era stateless Streamable HTTP, raw `fetch`, no SDK):
   - `GET /health` -> 200, `application/json`, `{"ok":true,"version":"0.1.0"}`;
   - `initialize` (protocol 2025-06-18) -> `founderkit 0.1.0`;
   - `tools/list` -> 36 tools, the five view tools among them (the count is logged, not hard-coded, so adding a
     tool does not break this check);
   - `tools/call founder_dashboard {}` -> not `isError`, text names the sample company ("FounderKit: Lumen Labs
     (sample)"), `structuredContent.view` is `"overview"`.
7. **Stop**: SIGTERM; exit 0 (or death by SIGTERM) within 5 s, else SIGKILL and fail. The temp folder is removed
   unless `--keep` is passed.

### Wiring

- `package.json`: `"check:pack": "node infra/check-pack-http.mjs"` next to `check:git` and `check:dsh`.
- `.github/workflows/ci.yml`: new `pack` job (ubuntu-latest, Node 20 — the oldest supported version, `npm ci`,
  `npm run build`, `node infra/check-pack-http.mjs`, 15-minute timeout). It is not part of `verify`, so the
  macOS/Windows/Node 20+22 verify jobs are unchanged.
- `backend/test/ci-workflow.test.ts`: asserts the `pack` job (ubuntu, Node 20, `npm ci`, `npm run build`, the
  script) and the root `check:pack` script.
- `docs/LAUNCH.md`: how the check works under the package commands, and a publish-checklist item for the HTTP
  transport from the tarball.
- `README.md`: one line in the development checklist.
- `STATUS.md`: top bullet, dated section, Snapshot "Packaging" row, Next queue item 6 (HTTP leg done; online
  `npm publish --dry-run` and publish stay open/owner-only), "Verify it" command.

## Run

Cache copy `~/.cache/vibe-r13/r39-founder-pack-http` (worktree + `node_modules` copied from the repository),
Node 24.22.0, npm 11.19.1:

```
node v24.22.0, npm 11.19.1; packing founderkit-mcp@0.1.0
npm pack: founderkit-mcp-0.1.0.tgz, 5 files, 706.0 kB packed, 3.1 MB unpacked (LICENSE, README.md, dist/app.html, dist/index.js, package.json)
unpacked: 3.1 MB in 4 entries, no dependencies, no node_modules
.../unpacked/package/dist/index.js --version -> 0.1.0
node package/dist/index.js --http --port 52270: listening in 485 ms (cwd: <temp>/run, FOUNDERKIT_HOME: <temp>/workspace)
GET /health -> 200 {"ok":true,"version":"0.1.0"}
initialize -> founderkit 0.1.0 (protocol 2025-06-18)
tools/list -> 36 tools
tools/call founder_dashboard -> FounderKit: Lumen Labs (sample)
SIGTERM -> stopped (exit 0)

PACK HTTP OK: founderkit-mcp@0.1.0 tarball 5 files, 706.0 kB; /health and founder_dashboard answered over HTTP from the unpacked dist/index.js
```

The same script first ran against the older pre-round-38 build in the parent repo (33 tools, 685.6 kB, exit 0),
which is how the mechanics were checked before the queued build finished.

## Gates

- `backend/test/ci-workflow.test.ts`: 5 passed (4 existing + the new `pack` job guard).
- Typecheck clean in the cache copy (Node 24.22): `tsc -p code/tsconfig.json`, `tsc -p backend/tsconfig.json` and
  `tsc -p frontend/tsconfig.json` all exit 0 (`backend/tsconfig.json` includes the touched test).
- `node --check infra/check-pack-http.mjs`: clean.
- Worktree's own `npm run build` + `npm run verify` + `demo:build` were queued through
  `sh ~/.cache/vibe-r13/heavy.sh founder ...` for about 30 minutes; the shared machine's 1-minute load stayed at
  81-191 while other founder jobs held the slots (and the queue pauses jobs while load is over 80/120), so the
  queue did not open within the round's time box and the queued job was stopped. The `check:pack` run above used
  the current-source `dist` from the sibling `r39-founder-qa-docs` cache copy (its `backend/src`, `code/src`,
  `frontend/src` and `backend/package.json` are identical to this worktree's by `/usr/bin/diff -rq`; built 23:10
  on 2026-12-26) and this worktree's `backend/package.json`, `README.md`, `LICENSE` and root `package.json`.
- Not merged or pushed.

## Not done / left

- Online `npm publish --dry-run` and `npm publish` (needs the npm registry and the owner; unchanged from item 6).
- The stdio leg of the publish checklist (tarball `tools/list` over stdio) was not re-run here; it was checked in
  loop 4 and is not changed by this round.
- The `pack` CI job has not run on GitHub yet (commit not pushed).
