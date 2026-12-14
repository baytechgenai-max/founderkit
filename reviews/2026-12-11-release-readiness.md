# 2026-12-11 — Release readiness: `founderkit-mcp` 0.1.0 (local rehearsal)

Reviewer: founder-loop4. Scope: a local-only rehearsal of publishing the server package. Nothing was published,
pushed or posted, and nothing used the network. Gate before the rehearsal: `npm run verify` green, 275 tests in
18 files.

**Update, 2026-12-11 (owner decisions, decision 8):** the version is **0.1.0**, the first published version, and
the Unreleased changes are folded into the 0.1.0 entry in `CHANGELOG.md` (still undated). The repository goes under
a GitHub organization whose name is not given yet. `repository`, `homepage`, `bugs` and `mcpName` now hold the
marked placeholder `GITHUB-ORG-TBD`, and a `prepublishOnly` script refuses `npm publish` while it is there (checked:
it exits 1 with a message). The name stays `founderkit-mcp` until an availability check. The copyright holder is
"FounderKit contributors"; `LICENSE` and `backend/LICENSE` already said so and are identical. Still needs the owner:
the organization name, the npm availability check, the YC pre-money safe text check and the live-host check. The
tarball was not re-packed after these changes. Rows below that changed are marked *(12-11 decisions)*.

Legend: **ready** (checked and fine), **fixed** (found and fixed in this loop), **blocked** (could not be
checked here), **needs owner** (a decision or an account only the owner has).

## Which workspaces publish

| Package | `private` | Publishes? |
|---|---|---|
| `founderkit` (root) | true | no |
| `@founderkit/core` (`code/`) | true | no. It is bundled into the server. |
| `@founderkit/frontend` (`frontend/`) | true | no. Its `dist/app.html` ships inside the server package. |
| `founderkit-mcp` (`backend/`) | not set | **yes, the only publishable package** |

## Tarball contents (`npm pack -w backend`)

- **ready**: the tarball has 5 files, 385.5 kB packed and 1.93 MB unpacked:

  | File | Size |
  |---|---|
  | `LICENSE` | 1,080 B |
  | `README.md` | 1,012 B |
  | `dist/app.html` | 331,834 B |
  | `dist/index.js` | 1,595,819 B, mode 755 |
  | `package.json` | |

  SHA-256 of the final tarball: `e0e068fd…7bf515d`, at `/tmp/fk-release-HGR0/`, outside the repository.
- **ready**: no tests, fixtures, sources, source maps, scripts or workspace files. `files: ["dist"]` plus npm's
  automatic README, LICENSE and package.json.
- **ready**: `LICENSE` is present. It is MIT, identical to the root `LICENSE`, "Copyright (c) 2026 FounderKit
  contributors".
- **ready**: `dist/index.js` starts with `#!/usr/bin/env node` and is executable. The only external imports in
  the bundle are `node:` built-ins. Five `require("ajv/...")` strings remain, but they are code-generation
  templates inside ajv, never executed.
- **optional**: `dist/index.js` is not minified (1.6 MB). Minifying would cut the download but make stack traces
  in bug reports harder to read. It is left as is.

## Install and run (offline, temp directories)

- **fixed**: the first offline install of the tarball failed with `ENOTCACHED` for `@modelcontextprotocol/node`.
  `backend/package.json` declared the MCP SDKs and zod as `dependencies`, although the bundle inlines them. Real
  users would have downloaded five packages they never load. They moved to `devDependencies`, and the root
  lockfile was refreshed offline (`npm install --package-lock-only --offline`). The backend entry is the only
  change.
- **ready**: `npm install --offline <tarball>` into an empty temp directory reports "added 1 package"
  (`node_modules` is 1.9 MB). `node_modules/.bin/founderkit-mcp` is linked. `--version` prints `0.1.0`, and
  `--help` prints usage, options and environment.
- **ready**: a stdio smoke with a temp `FOUNDERKIT_HOME` (`/tmp/fk-release-HGR0/scripts/smoke.mjs`):

  | Node | `initialize` | `tools/list` | `runway_simulator` call | `resources/list` | workspace file |
  |---|---|---|---|---|---|
  | 20.19.4 | `founderkit 0.1.0`, protocol 2025-06-18 | 13 tools | ok, text summary | `ui://founderkit/app.html`, `text/html;profile=mcp-app` | written, mode 600, cash 1,200,000 |
  | 22.23.2 | same | 13 | ok | | written, mode 600 |
  | 24.22.0 | same | 13 | ok | | written, mode 600 |
  | 18.17.0 | same | 13 | ok | | written, mode 600 |

  Which tarball each row ran on:
  - **20.19 and 24.22**: the final tarball, with the installed bin (under Node 24's `PATH` for the 24.22 run).
  - **22.23 and 18.17**: the earlier tarball from this loop. It already had the dependency fix, but not the later
    text and sync changes.

  Node 18 also works, but `engines` says `>=20` (Node 18 is past end of life), so it stays unadvertised.
- **ready**: the full test suite on Node 24.22.0 passes, 275/275.
- **ready**: the server logs only to stderr (`[founderkit] 0.1.0 serving over stdio. Workspace: ...`), so stdout
  stays clean JSON-RPC.

## `package.json` metadata (`backend/package.json`)

| Field | State |
|---|---|
| `name` | `founderkit-mcp`, **kept** *(12-11 decisions)*. Name availability on npm is **blocked** (no network) and still pending. |
| `version` | **ready**: `0.1.0`, the same as `VERSION` in `backend/src/server.ts`, and `--version` prints it |
| `description` | **ready** |
| `license` | **ready**: MIT |
| `keywords` | **ready**: mcp, mcp-apps, founder, startup, runway, cap-table, safe, fundraising, saas-metrics, claude, chatgpt. Optionally add `model-context-protocol` and `vscode`. |
| `type` | **ready**: module |
| `bin` | **ready**: `founderkit-mcp` → `dist/index.js` |
| `files` | **ready**: `["dist"]` |
| `engines` | **ready**: `node >=20` (tested on 20, 22 and 24) |
| `dependencies` | **fixed**: none |
| `repository`, `homepage`, `bugs` | **placeholder** *(12-11 decisions)*: `https://github.com/GITHUB-ORG-TBD/founderkit…`. **Needs owner**: the organization name. `prepublishOnly` blocks publishing until it is replaced. |
| `author` | **needs owner**: missing (optional for npm) |
| `mcpName` | **placeholder** *(12-11 decisions)*: `io.github.GITHUB-ORG-TBD/founderkit-mcp`. **Needs owner**: the organization name. |
| `publishConfig` | not needed for an unscoped package. A scoped rename would need `"access": "public"`. |

## Docs that ship or point at the package

- **ready**: `backend/README.md` (in the tarball) matches the CLI. It covers `npx -y founderkit-mcp`, `--http`,
  `FOUNDERKIT_HOME`, the text fallback and the "not a system of record" line.
- **fixed**: `docs/LAUNCH.md` said the tarball had three files and no runtime dependencies. It now says five files
  and no declared dependencies, and links this review.
- **needs owner**: the root README still says "not on npm yet, run it from a clone". This changes at publish time,
  per the LAUNCH checklist.
- **ready** *(12-11 decisions)*: `CHANGELOG.md` has one `0.1.0 (unreleased)` entry. The Unreleased section was
  folded into it, and it gets its date at release (a `docs/LAUNCH.md` checklist item).

## Blocked or not checked here (per the brief: no network, no servers, no Docker)

- **blocked**: name availability on npm, `npm publish --dry-run` against the registry, and provenance or 2FA
  settings.
- **blocked**: the HTTP transport from the tarball (`--http` starts a server), the Docker image, and any live MCP
  Apps host.
- **blocked**: the real browser save path (`backend/scripts/view-e2e.mjs`), unrun since loop 2.

## Verdict

The package is **technically ready**. It installs offline, runs on Node 20, 22 and 24, and contains exactly what
it should. The one packaging defect, the phantom runtime dependencies, is fixed. Publishing still **needs the
owner**:

- the npm availability check for `founderkit-mcp` (the name is decided);
- the GitHub organization name, to replace `GITHUB-ORG-TBD` in `repository`, `homepage`, `bugs` and `mcpName`;
- ~~the version number for the Unreleased changes~~: decided 2026-12-11, 0.1.0;
- the YC pre-money safe text check (`docs/LAUNCH.md`);
- the live-host check that STATUS lists before launch.
