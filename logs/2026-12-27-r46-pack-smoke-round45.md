# 2026-12-27, round 46: pack smoke — offline install and packed-package claims of the four products

Branches (worktrees under `<repo>/.claude/worktrees/`), from each repo's `main`:

| Product | Repo main | Branch |
|---|---|---|
| TripCanvas | `1cfe877` | `r46/pack-smoke-trip` (no commit) |
| FounderKit | `5716af4` | `r46/pack-smoke-founder` (this log only) |
| Vibe Atlas | `b01f2e0` | `r46/pack-smoke-atlas` (no commit) |
| Baton | `6d44794` | `r46/pack-smoke-baton` (no commit) |

Cache copies `~/.cache/vibe-r13/r46-pack-{trip,founder,atlas,baton}` for every build and pack, with the
repository `node_modules` symlinked in. Node 24.22.0, npm 11.19.1, bun 1.3.14, `nice -n 19`; no network
outside localhost. No product code or documentation was changed: every documented pack claim checked below
worked. Nothing needed a fix.

Load average was high from other agents throughout (it moved between 82 and 313; wait loops ran before the
heavy steps, but a few one-off builds started while it was still 100–190). No run failed or needed a rerun.

## FounderKit — `founderkit-mcp` 0.1.0 (packed claims all true)

Claims (README "How we know it works", docs/LAUNCH.md "One-command install" and the publish checklist,
STATUS.md Snapshot "Packaging"): five files, 729.9 kB packed, no runtime dependencies, installs offline;
`check:pack` proves `/health`, `founder_dashboard` over HTTP and SIGTERM; `founderkit-mcp --version` and a
stdio `tools/list` of 37 tools (33 model, 4 view-only) and 5 prompts.

- `npm run build` (cache copy): exit 0. `backend/dist/app.html` 767,692 bytes (767.69 kB / 222.77 kB gzip);
  `backend/dist/index.js` 2,436,168 bytes (2.3 MB).
- `npm run check:pack`: exit 0.
  `npm pack: founderkit-mcp-0.1.0.tgz, 5 files, 729.9 kB packed, 3.2 MB unpacked (LICENSE, README.md,
  dist/app.html, dist/index.js, package.json)`; `unpacked: 3.2 MB in 4 entries, no dependencies, no
  node_modules`; `--version -> 0.1.0`; `--http --port 64943: listening in 440 ms`; `GET /health -> 200
  {"ok":true,"version":"0.1.0"}`; `initialize -> founderkit 0.1.0 (protocol 2025-06-18)`; `tools/list -> 37
  tools`; `tools/call founder_dashboard -> FounderKit: Lumen Labs (sample)`; `SIGTERM -> stopped (exit 0)`;
  `PACK HTTP OK ... tarball 5 files, 729.9 kB`.
- `npm pack -w backend` (no destination): exit 0, wrote `founderkit-mcp-0.1.0.tgz` in the working
  directory, 729,921 bytes, 5 files (removed from the cache copy afterwards).
- Throwaway install outside any repository, empty npm cache:
  `npm install --offline --no-audit --no-fund --cache <empty dir> founderkit-mcp-0.1.0.tgz` -> `added 1
  package in 2s`, exit 0; `node_modules/.bin/founderkit-mcp -> ../founderkit-mcp/dist/index.js`.
- `founderkit-mcp --version` -> `0.1.0`, exit 0; `--help` prints usage, exit 0.
- stdio probe (newline-delimited JSON-RPC, `initialize` -> `tools/list` -> `prompts/list` ->
  `resources/list` -> `tools/call founder_dashboard {}`): `founderkit` 0.1.0, protocol 2025-06-18, **37
  tools** (33 model-visible, 4 view-only: `fk_get_state`, `fk_save_section`, `fk_save_investor`,
  `fk_import_holders`), **5 prompts** (`startup-review`, `raise-readiness`, `term-sheet-what-if`,
  `compare-term-sheets`, `investor-update`), 1 resource; `founder_dashboard` answers 2,267 chars starting
  `FounderKit: Lumen Labs (sample)` with `structuredContent` keys `view, today, month, workspace, file,
  revisions`. Exit 0.
- `VERSION` in `backend/src/server.ts` is `'0.1.0'`, equal to `backend/package.json` (checklist item).
- Not fixed, not wrong: the two publish-checklist boxes in docs/LAUNCH.md (lines 95–99) are still `[ ]`;
  both are now demonstrated (ready for the publish round to tick), and the checks remain owner-gated.

## Vibe Atlas — `vibe-atlas` 0.1.0 + `dsh-vibe-atlas` 0.1.0 (pack-check 21/21)

Claims (README "Packaging" row, STATUS "Status at a glance" Release row, `docs/launch-plan.md`):
`infra/scripts/pack-check.mjs` 21/21; `npm pack` of both packages, offline install of the server tarball,
MCP over stdio from the installed bin, packed dsh plugin; server tarball 5 files, plugin 8 files.

- `bun run build`: exit 0. UI 343.84 kB / 98.46 kB gzip; `dist/ui/atlas.html` 343,837 bytes (335.8 KB);
  `dist/index.js` 3,859,526 bytes (3.86 MB).
- `node infra/scripts/pack-check.mjs`: exit 0, **21/21 checks passed**:
  `vibe-atlas@0.1.0 934 KB packed, 5 files; dsh-vibe-atlas@0.1.0 9.0 KB, 8 files`; `the server installs
  offline and adds no other package — ["vibe-atlas"]`; installed bin `0.1.0`; `tools/list: seventeen tools`
  with view-only `atlas_data`, `file_preview`; `resources/read` ui://vibe-atlas/atlas.html 336 KB; show_atlas
  (6 files, 16 lines), highlight_files, atlas_data not-modified, scan; plugin row/main/icon/exports/patch,
  refuses npx while not on npm; with `serverOnNpm` set its registered `npx -y vibe-atlas@^0.1.0 --stdio
  --no-app-tools --root <mini-repo>` starts the packed server offline with 15 model-facing tools.
- Manual throwaway pass, outside the repository: `npm pack` -> `vibe-atlas-0.1.0.tgz` 956,081 bytes, 5
  files; `dsh-vibe-atlas-0.1.0.tgz` 9,250 bytes, 8 files. Empty npm cache: `npm install --offline
  --no-audit --no-fund --cache <empty dir> vibe-atlas-0.1.0.tgz` -> `added 1 package in 493ms`, exit 0.
  Installed bin `vibe-atlas --version` -> `0.1.0`, exit 0. stdio: `vibe-atlas` 0.1.0, protocol
  2025-06-18, 17 tools (15 model-visible, 2 view-only), 1 resource `ui://vibe-atlas/atlas.html`;
  `show_atlas {}` answers `Vibe Atlas for mini-repo: 6 files, 16 lines.` with `_meta.atlas` and
  `_meta.atlasRev`. Exit 0.
- `cd backend && bun pm pack && tar tzf *.tgz` (docs/launch-plan.md item): exit 0, 5 files
  (`package.json`, `LICENSE`, `README.md`, `dist/index.js`, `dist/ui/atlas.html`), 957,164 bytes; removed
  afterwards from the cache copy.
- Small drift, not a command and not edited: STATUS's Release row cites server tarball **932 KB** at main
  `8158dd4` (CI run 52031629370); today at `b01f2e0` it is **934 KB** (956,081 bytes; still "~930 KB" in
  `backend/README.md` and `code/dsh-plugin/README.md`), 5 files, plugin 9.0 KB / 8 files.

## TripCanvas — `tripcanvas-mcp` 0.1.0 + standalone `mcp-app-check` 0.2.0

Claims (README "Check your MCP App" and "Desktop clients", `tools/mcp-app-check/README.md`,
`backend/README.md`, STATUS "Package"/"MCP App check"): `node tools/mcp-app-check/build.mjs` then `npm pack`
gives a package that runs outside the repository with no build tool (not on npm); `tripcanvas-mcp` is
packaged with the data and the built view inside (not on npm); `check:app` on TripCanvas passes 30/30,
4 of 22 tools called.

- `npm run build`: exit 0. `frontend/dist/index.html` 358,693 bytes (358.69 kB / 106.35 kB gzip); `backend/
  dist/index.js` 494,796 bytes (483.2 kB); `backend/assets/view.html`, `assets/data/destinations/` (69 JSON
  files), `assets/data/phrases.json`.
- `npm pack -w backend`: exit 0 -> `tripcanvas-mcp-0.1.0.tgz`, **600,276 bytes (600.3 kB), 75 files**:
  `dist/index.js`, `assets/view.html` (sha256 `b8367222...a973777`, byte-identical to
  `frontend/dist/index.html`), `assets/data/phrases.json`, 69 `assets/data/destinations/*.json`,
  `package.json`, `README.md`, `LICENSE`.
- Offline install of `tripcanvas-mcp`, empty throwaway cache: `npm install --offline ...` -> exit 1,
  `ENOTCACHED ... @modelcontextprotocol%2fclient` (the tarball declares 8 runtime dependencies; TripCanvas
  documents no offline install for this package). Same tarball, offline against the machine's existing npm
  cache (`--offline --cache ~/.npm --registry http://127.0.0.1:4929`, no network): exit 0, `added 89
  packages in 2s`. Installed bin: `--version` -> `TripCanvas MCP 0.1.0`; `--help` exit 0; `plan Tokyo
  --days 2` exit 0; stdio: 22 tools (all 22 model-visible), 2 prompts (`plan-a-trip`, `where-to-go`), 1
  resource `ui://tripcanvas/view.html`; `plan_trip {"destinations":["Tokyo","Kyoto"],"days":5,
  "startDate":"2027-04-12"}` answers `5 days in Tokyo & Kyoto for 2 ... $1,759`.
- `node tools/mcp-app-check/build.mjs` -> exit 0; `npm pack` in `tools/mcp-app-check/dist` ->
  `mcp-app-check-0.2.0.tgz`, **203,575 bytes (203.6 kB), 13 files** (`cli.mjs`, `app-check/` × 9 incl.
  `host.js`, `README.md`, `LICENSE`, `package.json`; `action.yml` is written but not in `files`).
- Offline install of `mcp-app-check`, empty cache -> exit 1, `ENOTCACHED @modelcontextprotocol%2fclient`
  (one declared dependency); machine-cache offline install -> exit 0, `added 15 packages in 4s`
  (`playwright-core` is an optional peer and was not installed). Installed `mcp-app-check --version` ->
  `0.2.0`; `--help` exit 0.
- Installed `mcp-app-check` on the installed `tripcanvas-mcp` (outside the repository, no build tool):
  protocol-only `--strict` -> **21 passed, 0 warnings, 0 failed — 4 of 22 tools called**, 0.3 s, exit 0.
  With `playwright-core` 1.65.2 symlinked from the repository and `APP_CHECK_CHANNEL=chromium` (cached
  Playwright Chromium 1255), under `lockf /tmp/headless-browser.lock`: first four attempts exit 75 (lock
  busy), fifth exit 0 -> **30 passed, 0 warnings, 0 failed — 4 of 22 tools called**, 10.8 s: view loaded
  and connected in 118 ms, drew `plan_trip` / `explore_destinations` / `compare_trips` / `suggest_trip`,
  error result shown as text, no outside requests, no console errors, fits 360 px.
- Not run (network): `npm run check:app:package`, `check:app:git`, `check:create` — they install from the
  npm registry or a git URL (`scripts/app-check-package-check.mjs` header says "network access to the
  registry"; `create-git-check.mjs` likewise), which this round's no-network rule forbids. The packed
  checker and server were exercised directly instead (above).
- Drift noted, not edited: STATUS "Package" is amber and still dated 12-12 round 2 (238.2 kB, 15 files,
  "re-pack at release"); today's tarball is 600.3 kB, 75 files, view byte-identical. `backend/README.md`
  still says "Not on npm yet", which is true.

## Baton — `baton-agent` 0.1.0, `baton-hub` 0.1.0, `baton-protocol` 0.1.0 with `baton-agent` as the main one

Claims (README "Development" and "Connect your agent", STATUS "Verified" and Release rehearsal):
`npm run check:pack`; `npm run release:rehearse` installs the tarballs offline and runs the installed
binaries; `baton-agent` tarball 155 files, 712.2 KB; `baton --version`; a handoff demo.

- `npm run build`: exit 0 (backend, frontend `index.html` 61,976 bytes and `mcp-app.html` 287,592 bytes,
  code, `bundle-ui`).
- `npm run check:pack`: exit 0. `baton-protocol@0.1.0: 4 files, 4.7 KB packed`; `baton-hub@0.1.0: 20
  files, 67.2 KB packed`; `baton-agent@0.1.0: 155 files, 712.2 KB packed, 2690.7 KB unpacked`;
  `packaging checks passed`; `check-version: ok (0.1.0)`.
- `npm run release:rehearse` (`check-pack.mjs --install --vendor`): exit 0. `vendored 18 third-party
  packages from node_modules`; `installed the three tarballs offline in 5.8 s: 21 packages`; `baton --help:
  ok`; `baton-hub --help: ok`; `baton-hub: listening on http://127.0.0.1:53483`; `GET /: web UI served
  (60.5 KB)`; `baton init, push and pull: ok, bytes round-tripped`; `baton-mcp: initialize (baton 0.1.0),
  tools/list (11 tools), tools/call baton_fetch: ok`; `baton up: hub and MCP endpoint answer`; `consumer
  typecheck (baton-protocol, baton-hub, baton-agent declarations): ok`.
- Kept rehearsal (`node infra/check-pack.mjs --install --vendor --keep`, exit 0, same output): installed
  bin `baton --version` -> `0.1.0`; `baton version` -> `0.1.0`; `baton --help` exit 0.
- Handoff demo on the packed build: `node infra/try-handoff.mjs --cli <kept install>/
  node_modules/baton-agent/dist/cli.js` -> exit 0, `Done in 91.9 s: Claude Code to Codex (in place and in a
  worktree) and back to Claude Code, ... devin with no hub, then to a teammate's clone through a hub; each
  pickup checked byte for byte.` (`npm run try` is the same script with the checkout's CLI; this run used
  the installed tarball's CLI through the script's documented `--cli` option.)
- Not run (network): `npm run check:git-install`, quick start `npm ci`, Docker two-machine test. The bare
  `npm install --offline` of the three tarballs without `--vendor` is not claimed: STATUS says the local
  npm cache lacks the third-party tarballs and the rehearsal vendors them from `node_modules` (as run).

## Summary

| Product | Pack / rehearsal | Offline install (throwaway cache) | Entry point from the packed artifact | Result |
|---|---|---|---|---|
| FounderKit | `check:pack` pass (5 files, 729.9 kB) | yes, empty cache, 1 package | `--version` 0.1.0; stdio 37 tools / 33 + 4 / 5 prompts; `founder_dashboard` | all claims true |
| Vibe Atlas | `pack-check.mjs` 21/21 (934 KB 5 files; plugin 9.0 KB 8 files) | yes, empty cache, 1 package | `--version` 0.1.0; stdio 17 tools / 15 + 2; `show_atlas` | all claims true |
| TripCanvas | `npm pack` 600.3 kB 75 files; `mcp-app-check` 203.6 kB 13 files | tarballs need their npm dependencies (declared, not claimed offline); machine-cache offline install OK | `tripcanvas-mcp` 22 tools + `plan_trip`; `mcp-app-check` 21/21 protocol and 30/30 rendered | works; three registry-using scripts not run |
| Baton | `check:pack` pass (agent 155 files 712.2 KB); `release:rehearse` pass | yes, with 18 vendored third-party packages (21 packages) | `baton --version` 0.1.0; `baton-mcp` 11 tools + fetch; try-handoff 0 | all claims true |

No packaging bug (missing files, broken bin) and no wrong documented command was found. No code, test,
workflow or manifest changed; this log is the only commit.
