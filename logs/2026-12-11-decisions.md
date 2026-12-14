# 2026-12-11 — Owner decisions: record and follow-ups

One agent, about 22:05–22:35. No servers, browsers, Docker, network, publishing or posting. The repo is not under
git, so no files were deleted. Only the interim `sampleEdited` code inside existing files was removed, as
the sample-semantics record describes.

## Decisions recorded (all accepted by the owner, 2026-12-11)

| # | Decision | Record | Follow-up done |
|---|---|---|---|
| 1 | Pre-money SAFE formula approved. The pool top-up counts in the pre-money Company Capitalization, and the SAFEs do not. Round in display only | `key_decisions/2026-12-11-cap-table-formulas.md` | Note under the SAFE table (display rounding) and a test. README line and LAUNCH checklist item: confirm against the YC pre-money safe text before launch |
| 2 | Keep strict `destructiveHint: true` on all writers | `key_decisions/2026-12-11-tool-annotations.md` | none needed |
| 3 | Sample semantics, option C: the first view save adopts the sample in place | `key_decisions/2026-12-11-sample-semantics.md` | implemented (below) |
| 4 | One-pager stays a built-in | `key_decisions/2026-12-04-ui-layer.md` (open question 3, updated) | none needed |
| 5 | CSV import default stays "Replace all" with confirmation | same note | none needed |
| 6 | Model-tool replies left as is; decide after a live-host check | `key_decisions/2026-12-11-response-shape.md` (decision 4) | pending live-host check |
| 7 | (A) warn, never refuse, when SAFEs convert into more than 50%; (B) keep the status | `key_decisions/2026-12-11-safe-edge-cases.md` | (A) implemented (below) |
| 8 | Version 0.1.0, the first published version. GitHub org not named yet. Name stays `founderkit-mcp`. Copyright: "FounderKit contributors" | `reviews/2026-12-11-release-readiness.md` | CHANGELOG fold, metadata placeholders, publish guard |

Records not touched: `row-merge` and `field-merge` (implemented, no owner question).

## Sample adoption (decision 3)

- `backend/src/store.ts`: `adoptSample(w)` and `ADOPTED_NOTE`. Sets `isSample: false` and keeps every number and
  row. Renames only the bundled company name, "Lumen Labs (sample)", to "My company".
- `backend/src/tools/view.ts`: `fk_save_section` (so what-if Keep too), `fk_save_investor` and
  `fk_import_holders` call it inside `Store.update`, after the edit. A refused save throws first and adopts
  nothing. The reply adds `adopted: true` and the note. A compact reply also carries the company section, because
  the rename moves its revision, and the view would otherwise reload it as "changed elsewhere".
- `frontend/`: removed `sampleEdited` (from `main.ts` and `UiContext`) and the banner's "You are editing the
  sample company" branch. The pre-edit banner now says the first edit makes it your workspace; the demo keeps the
  old text. The model context line is just "SAMPLE data" while `isSample` is true. After an adopting save, the
  status line says so (`adoptedStatus()` in `ui/components.ts`).
- Model-facing tools are unchanged. Numbers from the chat still replace a sample; after adoption there is no
  sample left to replace.
- `frontend/scripts/browser-check.mjs`: the host-suite assertions that expected "editing the sample" now expect
  adoption. **Unrun**, as before: the host suite needs a server.

## SAFE majority warning (decision 7A)

- `code/src/captable.ts`: `SAFE_MAJORITY_PCT = 50`. When `safePctAfter` is above it (with a 1e-9 margin, so
  an exact half that lands at 50.0000000001 stays quiet), one entry goes in `warnings`: "SAFEs convert into 60% of
  the company, more than half. That is rare; check the SAFE amounts and caps for a typo (an extra zero, say)." The
  cap-table view already lists warnings in its insight list, and the text summary as `- Warning:` lines.
- Probe before the margin was added: post-money $5M at a $10M cap gave `safePctAfter` 49.9999999999996, $5.1M
  gave 51.0.

## Release metadata (decision 8)

- `CHANGELOG.md`: "Unreleased (2026-12-11)" folded into `## 0.1.0 (unreleased)`, with sections "Added before
  release" and "Fixed before release". Today's changes were added, and the obsolete sample-banner line was
  rewritten.
- `backend/package.json`: `repository`, `homepage`, `bugs` and `mcpName` use the marked placeholder
  `GITHUB-ORG-TBD`. A `prepublishOnly` script fails while it is present. Checked: `npm run prepublishOnly` in
  `backend/` exits 1 with the message.
- `LICENSE` and `backend/LICENSE` already read "Copyright (c) 2026 FounderKit contributors" and are identical
  (`diff`). No change was needed.
- `docs/LAUNCH.md` publish checklist: YC text check, org placeholder, npm name check, live-host check, changelog
  date.
- The tarball was **not** re-packed after these changes.

## Docs updated

`README.md` (sample adoption; YC check line; display rounding; SAFE warning), `docs/ARCHITECTURE.md` (adoption),
`docs/UI_LAYER.md` (`sampleEdited` removed), `docs/LAUNCH.md`, `STATUS.md`,
`reviews/2026-12-11-release-readiness.md`, and the five decision records above.

## Tests (275 to 286)

- `backend/test/store.test.ts` +3: what adoption changes and keeps, a founder's name kept, inside `Store.update`
  (a refused update adopts nothing; only the edited and company revisions move).
- `backend/test/server.e2e.test.ts` +2 net: the "playground" test was replaced by 3. They cover adopt on a field
  edit with all else kept, summary no longer saying SAMPLE, and later model calls not replacing anything; a
  compact reply with the company section and a chosen name kept; and adoption on what-if Keep, investor save and
  CSV import, with none on a refused save.
- `frontend/test/pluggability.test.ts` +1 (status line), banner test rewritten; `frontend/test/sync.test.ts` +1
  (adopting delta, no stale sections); `frontend/test/ui.test.ts` +2 (SAFE warning in the view, rounding note).
- `code/test/core.test.ts` +1 (60% warns, exactly 50% and 40% do not, a SAFE-heavy priced round warns);
  `backend/test/summaries.test.ts` +1 (warning in the text summary).
- No separate A/B run. The new assertions test behaviour that did not exist before. The replaced e2e test
  asserted the opposite (`isSample` stays true).

## Gate

`npm run verify`: typecheck clean, **286 passed / 18 files**, both builds; view `dist/app.html` **332.34 kB /
92.68 kB gzip** (was 332.06 / 92.54).

An earlier run failed one test, the wall-clock render budget in `frontend/test/perf.test.ts` (p95 28–43 ms
against a 25 ms budget, on views this change did not touch, such as briefing/runway). The machine's load average
was 200–400 on 18 cores at the time. Three isolated reruns also failed, each on a different view. The final full
gate passed under a load average of about 190. Treat that budget as load-sensitive. It is not a regression from
this change, but it was not re-measured on an idle machine.

## Still pending (owner)

- GitHub organization name (replace `GITHUB-ORG-TBD`).
- npm availability check for `founderkit-mcp`.
- Confirm the pre-money SAFE formula against the YC pre-money safe text.
- Live-host check for model-tool reply size (decision 6).

Not done: browser and host checks (blocked by instruction), re-packing the tarball.
