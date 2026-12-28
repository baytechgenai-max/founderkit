# 2026-12-28, round 49: security & parser hardening slice (exporters, templates, file loaders, zip/OCF parsing)

Branch `r49/founder-security` (worktree `.claude/worktrees/r49-founder-security`) from local `main` `a2b04c5`
(round 48 merged). Audit + fuzz of everything round 48's MCP-handler fuzz did not reach: the exporters, templates,
CSV/JSON/zip/OCF loaders, the workspace repair and the CLI; every real bug was fixed with a failing-first regression
test. No push, merge or publish by this branch. Scratch files (probe scripts) under
`~/.cache/vibe-r14/r49-founder-security/`, none in the repository.

Environment note: the worktree's `node_modules` symlink points at the main repo's `node_modules`, whose
`@founderkit/core` link resolves to the **main** worktree's `code/` — so a backend test or build run in a git worktree
would otherwise test the old core. For this run only, untracked (gitignored) `backend/node_modules/@founderkit/core`,
`frontend/node_modules/@founderkit/core` and `infra/node_modules/@founderkit/core` links were created pointing at the
worktree's `code/`, so typecheck, vitest, the backend bundle and the web demo all use the worktree's core. (In `main`
the existing root link is already correct; the extra links are not committed.)

## What was probed (and what broke)

### 1. CSV formula injection (`code/src/captable-csv.ts`, `code/src/csv.ts`)

- Probe: `exportCapTableCsv` on holders named `=HYPERLINK("http://evil","x")`, `+cmd|' /C calc'!A0`, `@SUM(A1)`,
  `-2+3`, `\t=1` wrote them **quoted but unguarded** — Excel / Sheets / LibreOffice run a quoted cell that starts with
  `=`, `+`, `-`, `@`, tab or CR as a formula; same for `export_financials_csv`'s vesting holder column.
- Fix: `csvQuoteCell` (shared with the financials CSV) prefixes such cells with one single quote and always double-quotes
  them (`"'=SUM(A1)"`), so they open as text. `unguardCsvFormula` in `csv.ts` takes that one quote off a **quoted**
  guarded cell again; `parseCapTableCsv` (via `CsvLine.quoted`, now exposed by `readCsvRows`) and `parseHoldersCsv`
  apply it, so a hostile name round-trips exactly and `'Quoted` or `O'Brien` are untouched.

### 2. Markdown injection in `export_investor_update` (`code/src/update-export.ts`)

- Probe: a highlight `[click](https://evil.example) ![pixel](https://evil.example/p.png) **bold** # head` came out
  live in the Markdown file (only `& < >` were escaped; pipes in table cells).
- Fix: `mdText` now backslash-escapes Markdown punctuation as `term-sheet.ts` does (`` \ ` * _ [ ] | ~ # ``),
  `mdCell` = `mdText`. `[text](url)` and `![img](url)` stay text; HTML form was already fully escaped.

### 3. Prototype-key lookups (CSV, financials, subscriptions, OCF, OCF export)

All plain object tables keyed by text from a file returned inherited `Object.prototype` members for `constructor` /
`__proto__` (squash() lowercases, so `toString` was already safe; `constructor`, `__proto__`, `__defineGetter__` were not):

- `csv.ts` `KIND_ALIASES`: role `constructor` set the holder `kind` to the **`Object` function** (probe:
  `JSON.stringify` shows `{"name":"Ann","shares":100}` but `holder.kind` was `function Object()`).
- `financials.ts`: a P&L row labelled `constructor` wrote `'function Object() { [native code] }': 1000` into the month
  object; a monthly spreadsheet column named `constructor` was accepted as a data column (`GENERIC`/`GENERIC_REFUSED`).
- `subscriptions.ts`: a Stripe row with status `constructor` counted as an **active** subscription ($49 MRR, probe) and
  an interval `constructor` returned `{ unit: Object }` (NaN arithmetic); header `constructor` was taken as a known column.
- `ocf.ts`: `file_type: "constructor"` was accepted as an OCF file kind; transaction `object_type: "constructor"` was
  read as an issuance (family = `Object`); `plan_security_type: "constructor"` made an equity issuance look as if it
  had a compensation type; `FAMILY_OF` was likewise unguarded.
- `ocf-export.ts`: a holder/option kind `constructor` picked the `REL` function as the OCF relationship.
- Fix: own-key helper `own(table, key)` (`Object.prototype.hasOwnProperty.call`) at every lookup (`KIND_ALIASES`,
  `PL_ROWS`, `GENERIC`, `GENERIC_REFUSED`, `profile.headings`, `profile.statuses`, `synonyms`, `ZONE_MINUTES`,
  `FILE_TYPES`, `ISSUANCES`, `FAMILY_OF`, `PLAN_SECURITY_TYPES`, `REL`). Unknown `file_type`, transaction type,
  compensation type, status/interval or role now fail or warn as unknown as they should.

### 4. OCF import: cycle hang, quadratic replay, unbounded numbers/records (`code/src/ocf.ts`)

- **Infinite loop (hang)**: a stock transfer A → B followed by B → A (partial transfers leave both securities open)
  set `A.successorOf = B` while `B.successorOf = A`; the option-pool replay's
  `for (let p = s.successorOf; p; p = p.successorOf)` span forever — probe still running after 6 s and killed.
  Fix: `linkSuccessor` refuses any link that would close a cycle (checked on all four assignment sites: successors,
  balance security on removal, consolidation result, convertible balance), plus a step bound in the replay. A test
  package now returns an error ("they would form a cycle of successors").
- **Quadratic pool replay**: one pass per plan over all securities (plans × securities). Probe: 3,000 plans × 3,000
  issuances = 74 ms; 25,000 × 25,000 would be ~seconds of CPU. Fix: one pass totals `drawnByPlan`; plans loop is O(plans).
  Regression test measures `process.cpuUsage` at N=1,000 and N=4,000 (16× the pairs) and requires < 8× + 80 ms.
- **Reissuance scan**: `txs.find(split)` per reissuance → one `Map` by transaction id.
- **Note de-duplication**: `notes.includes` per note (O(notes²)) → a `Set`.
- **Unbounded records**: no cap on item counts. Fix: at most 50 files, 25,000 records in all (stakeholders, classes,
  plans, transactions together) and 100 stock class splits per package; refused with an error before replay.
- **Huge Numeric**: `parseOcfNumeric` accepted any-length digit strings into `BigInt` (probe: 1,000,000 digits = 68 ms
  CPU, 10 MB string seconds and a giant BigInt). Fix: max 330 characters (sign, 309 whole digits, 10 decimals: every
  finite double, `ocfNumeric(1e308)` = 309 digits still parses; existing `ocfNumeric(1e300)` round trip passes).
- **Echoes**: error messages interpolated untrusted values whole (a 100,000-digit quantity would be echoed back in the
  result). `short(v, 60)` cuts echoed values, ids, types and file names to readable lengths.

### 5. Zip reader (`code/src/zip.ts`)

- Probe: entries named `../evil.json`, `a/../../evil.json`, `/etc/evil.json`, `C:\evil.json`, a symlink entry
  (Unix mode `0o120777` in the external attributes), and two entries with the same file name were all accepted (Ocf
  packages are never extracted to disk, but a traversal-named entry was silently treated as a package file and the
  symlink's target text as JSON).
- Fix: refuse absolute paths (`/…`, `C:…`) and `..` segments; skip symbolic links; refuse duplicate JSON file names;
  keep the existing limits (≤ 500 entries, ≤ 10 MB per file, ≤ 20 MB total, declared sizes checked before inflating,
  no ZIP64, no encryption, size and CRC checks; `inflateRaw` stops at the declared size).
- Tests build hostile archives byte by byte (including a deflate-raw 9 MB × 3 "declared" bomb: 18 MB of valid
  entries then a third 9 MB entry refused at the 20 MB total before inflating) and one valid 9 MB entry stays under.

### 6. Workspace file and repair bounds (`code/src/workspace-file.ts`, `backend/src/store.ts`)

- `parseWorkspaceFile` did not enforce `MAX_WORKSPACE_CHARS` (5,000,000) itself: moved the length check before
  `trim()`/`JSON.parse` (direct core callers and the web demo got a full parse; the MCP schema already capped).
- `repairWorkspace` capped notes (100), option grants (200), later rounds (4), offers (4), secondaries (50) and sent
  updates (36) but **not** holders, SAFEs, hires, raises, one-offs or investors: a hostile 5 MB workspace file could
  carry ~150,000 holders into every computation and the view's HTML. Fix: caps at the tools' limits — holders 1,000,
  SAFEs 100, hires 200, raises 50, one-offs 100, investors 1,000. `import_workspace` reports the cut rows in its
  existing `Left out` lines (`droppedRows`). Probe: 1,500 holders + 150 SAFEs + 250 hires + 60 raises + 130 one-offs +
  1,200 investors → repair 77 ms, overview summary 497 ms under load ~100 (before the cap the summary would render
  >100k rows).
- Prototype payloads in `import_workspace` (`__proto__`, `constructor.prototype` at the top, in sections and in rows)
  leave `Object.prototype` clean (own-key repair into fresh objects); `export_summary` still answers.

### 7. HTML / JSON / zip exporters with hostile text

`export_summary` and `export_investor_update` (HTML) already escape every value (`escapeHtml`: `& < > " '` → numeric
entities) and are self-contained (no scripts, links, images, URLs, one `<style>`). New regression tests put
`<script>`, `<img onerror>`, `"><svg onload>`, `</style><script>`, quotes, newlines, NUL and bidi controls into
company, stage, holders, preferred series, round, investor, firm, notes, highlights, goals, asks, signoff and the
year-long OCF/workspace text: every raw `<` in the HTML is one of the template's own allowed tags, no `on*=`/`href=`/
`src=`/`javascript:` in any tag, file names stay ASCII slugs. OCF JSON files and the `.ocf.zip` keep the text as JSON
strings and round-trip through `unzipJsonFiles` → `importOcf`; `export_workspace` JSON round-trips.

### 8. ReDoS / unbounded CPU probes (no bug found)

Non-heavy probes (scratch `probe-redos.ts`, `probe-setup.ts`, 200,000-character inputs, CPU time via `process.cpuUsage`):
holders CSV digits 27.5 ms, commas 77.8 ms, quote/semicolon chaos 29.6 ms, 100,000 rows 261 ms, unterminated quote
10.4 ms, newlines in quotes 9.5 ms; cap table CSV long name 3.4 ms; financials 7.6–11.7 ms; subscriptions 7.1 ms;
`parseOcfNumeric` 0.1 ms (before: BigInt 3 ms for 100k digits, 68 ms for 1M); OCF 2,000 invalid transactions 1.3 ms;
workspace invalid JSON 4 MB 0.4 ms; cofounder Markdown 200k punctuation 21 ms; setup YAML and JSON-comment strippers
0.4–7.4 ms. No nested-quantifier regex in `code/src` or `backend/src` (scan). The CSV `detectDelimiter` still tokenizes
the whole text for each of 3 delimiters, which is linear and bounded by the 1 MB CSV caps.

### 9. Paths / secrets / CLI

- No tool or CLI takes a filesystem path from its input: `fk_import_holders`, `import_workspace`, the CSV/OCF imports
  take text; exports return MCP resources (no writes); the store writes only `workspace.json`, `workspace.json.lock`,
  temp files and `.corrupt-*` in `FOUNDERKIT_HOME` (owner-only). The web demo reads a picked file in the browser only.
- CLI (`bin/founderkit.mjs`, `backend/src/index.ts`): argument checks unchanged; `--port` range-validated,
  `--allowed-hosts` normalised, HTTP body 4 MiB / timeouts in `http.ts`; `setup` writes only its known config paths.
- Redaction: error text never includes stack frames or source paths (round 48 fuzz + new checks). Two JSON parse
  errors echoed Node's message, which quotes a snippet of the input (`Unexpected token 'S', "SECRET=..."`): now a plain
  message without any input text (`parseWorkspaceFile`, OCF `readFiles`). Untrusted text echoed by OCF errors is cut to
  60 characters. The workspace file path appears only where it is meant to (`Workspace file: …` in the assistant note).
  The view does not render the path. No env value, token or API key exists in the code paths (no credentials in the app).

## Tests added

- `code/test/security-hardening.test.ts` — 28 tests: CSV formula guard/unguard and round trips (cap table, financials
  vesting, holders; quoted apostrophes kept); Markdown punctuation escaping; own-key behaviour (`constructor` role,
  P&L row, spreadsheet column, subscription status/interval, OCF object/file/plan types); `parseOcfNumeric` bound;
  100,000-digit quantity refused under 2 s CPU; transfer cycle refused (30 s test timeout); linear pool replay (CPU
  ratio); 25,001-record cap; 100-split cap; zip traversal/absolute/symlink/duplicate/bomb cases; workspace length cap;
  hostile HTML summary/update, OCF JSON+zip, workspace JSON; JSON parse errors do not quote the input text.
- `backend/test/security-hardening.test.ts` — 5 tests over MCP: a hostile workspace imported through `import_workspace`
  and exported by `export_summary`, `export_investor_update` (HTML+Markdown), `export_cap_table_csv` (+ round trip
  through `import_cap_table_csv` into another workspace), `export_financials_csv`, `export_ocf` (files + zip) and
  `export_workspace`; `import_workspace` caps (1,500 holders → 1,000 etc., `Left out` lines, file on disk); CSV role
  `constructor`; OCF cycle / 100,000-digit / 25,001-record refusals over `fk_import_holders`; `__proto__` payloads.

## Gates (via `heavy.sh founder`)

The machine was running a heavy game (600–800 % CPU) and two sibling agents' jobs for the whole session, so work
under `heavy.sh` (nice 19) got a small CPU share:

- `npm run typecheck`: passed (code, backend, frontend).
- `npm run check:pack`: passed — tarball 5 files, **754.6 kB packed**, 3.3 MB unpacked; **41 tools** over HTTP,
  `/health` 200 `{"ok":true,"version":"0.1.0"}`, `founder_dashboard` answered, SIGTERM exit 0.
- `npm run verify` run 1 (before the JSON-echo edits, 26 core security tests): typecheck passed; vitest **4 failed
  files | 169 passed (173)**, **6 failed | 2,525 passed (2,531)**. Failures: `backend/test/lock.clock.test.ts` (1)
  and `backend/test/lock.litter.test.ts` (3) — lock-fence timing asserts under CPU starvation; the 300-workspace
  round-trip in `code/test/ocf-export.test.ts` and the 120-random-cap-table test in `code/test/offers.test.ts` both
  hit vitest's 600 s timeout while starved (they take 21 s and 11 s alone). No failure in any security test or in
  any file touched by this branch.
- `npm run verify` run 2 (final code, 28 core security tests): typecheck passed; vitest **2 failed files | 171
  passed (173)**, **3 failed | 2,530 passed (2,533)** — only the load-timing lock asserts (`lock.clock.test.ts` 1,
  `lock.litter.test.ts` 2; `LockLost` from the fence before the rename because the save took longer than the
  200–600 ms stale time under load). The heavy random tests passed in this run. Run alone right after, both lock
  files pass: `vitest run backend/test/lock.clock.test.ts backend/test/lock.litter.test.ts` **19 passed (2 files)**,
  3.3 s.
- Standalone runs of the files that failed run 1: `code/test/ocf-export.test.ts` 16/16 passed (21.2 s),
  `code/test/offers.test.ts` 22/22 passed (10.6 s). `code/test/security-hardening.test.ts` 28/28,
  `backend/test/security-hardening.test.ts` 5/5. Since `npm test` failed, `verify`'s `npm run build` and
  `npm run demo:build` did not run in that invocation; both were run separately through `heavy.sh` and exited 0
  (`backend/dist/index.js` 2.4 MB + `dist/app.html` 807 kB; demo `host.js` 1.44 MB, `app.html` 807 kB).
- `demo:check` (built web demo, cached Playwright Chromium 1255 from a cache copy of `check.mjs` in the scratch dir
  that only swaps the browser launch to the flag-carrying wrapper and raises Playwright click timeouts for the loaded machine, under `heavy.sh founder lockf -t 600
  /tmp/headless-browser.lock`; scratch copy also raises click timeouts under the heavy load): **86 passed, 0 failed** (exit 0) on the rebuilt `infra/web-demo/dist` (807,378-byte `app.html`, 1,442,198-byte `host.js`). Earlier attempts on the loaded machine stopped before the end: fixture paths in the relocated scratch copy still pointed at `here`'s old depth (fixed in the scratch copy), and Playwright's 30 s click/scroll timeouts expired while `heavy.sh` SIGSTOPped the job at load >120 (timeouts raised in the scratch copy only). No repository file was changed for those.

## Limits

- The CSV guard is a single leading apostrophe in double quotes (the OWASP CSV-injection convention); it is undone by
  FounderKit's own CSV readers, but a receiving system other than FounderKit sees the apostrophe as part of the text
  (the name is still shown as text, never run as a formula). Spreadsheet apps that treat a cell starting with tab/CR
  differently from `= + - @` are covered by the same guard.
- OCF limits are resource caps, not the OCF specification: 50 files, 25,000 records, 100 stock class splits, a Numeric
  of at most 330 characters ("every finite double"). A legitimate package past those would be refused with a clear
  error; none in the fixtures (or a 1,000-holder, 4,000-transaction package) comes close.
- HTML escaping keeps NUL and bidi controls as inert text characters (no markup); the exports do not strip them.
- Not run: browser gates beyond `demo:check`, `npm run check:app` (network), Docker, live MCP hosts.
