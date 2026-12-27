# Architecture

FounderKit is an [MCP App](https://github.com/modelcontextprotocol/ext-apps): a Model Context Protocol server
whose tools point at a `ui://` resource. The host (an MCP Apps host such as Claude, VS Code or Goose) fetches that
resource, renders it in a sandboxed iframe next to the conversation, and connects the view to the server's tools.
It has run in the local dev host built on the official SDK's AppBridge and, driven by a robot, in MCP Inspector, Open WebUI and DeepSeek Harness (see `docs/HOST_RUNS.md`); not yet in Claude, ChatGPT or VS Code.

```
┌──────────── host (Claude, VS Code, Goose, dev host) ────────────┐
│                                                                │
│   model ──tool call──► MCP client ──stdio/HTTP──► MCP server    │
│     ▲                                              │           │
│     │ text + structuredContent                     │ data/     │
│     │                                              ▼           │
│   view (iframe) ◄── ui:// resource ──────── store: workspace.json
│     │  ▲                                                       │
│     └──┴── app-only tools (fk_get_state, fk_save_section, …)   │
└────────────────────────────────────────────────────────────────┘
```

## Layers

| Directory | Role | Depends on |
|---|---|---|
| `code/` | Pure domain math: runway simulation, cap table and SAFE conversion, the term sheet comparison (`offers.ts`), SaaS metrics, pipeline stats, the investor update (`update.ts`). No I/O, no framework. | nothing |
| `backend/` | MCP server, tool schemas and summaries, workspace store, stdio and HTTP transports. | `code/`, MCP SDKs, zod (build time only: esbuild bundles them into `dist/index.js`, so the published package has no runtime dependencies) |
| `frontend/` | The view: one `index.html` + TypeScript, bundled into a single self-contained HTML file. | `code/`, `@modelcontextprotocol/ext-apps` (App class) |
| `data/` | The bundled sample workspace (fictional company). | nothing |
| `infra/` | Dockerfile, compose file, example client config, local dev host. | nothing |

`code/` is shared by the other two, so the numbers the model reads and the numbers the view draws come from the
same functions, and tests check that they agree.

## Two directions of data

The server also registers five MCP prompts (`startup-review`, `raise-readiness`, `term-sheet-what-if`,
`compare-term-sheets`, `investor-update`) so hosts
can offer FounderKit starting points from a menu; a prompt is just a user message that names the tools to call.

**Model to server.** Tools such as `runway_simulator` take partial input. Omitted fields keep their saved values,
so the model can say "what if we hire two engineers in March" without restating the whole company. Every tool
returns:

- `content`: a short text summary tuned for the model ("Runway: 13.3 months, default dead. Cash $1.45M, ...",
  built in `backend/src/summaries.ts`). When the client declared no MCP Apps support, its last line tells the
  model to put the numbers in its reply instead of pointing at a view the founder cannot see. The exact wording
  is pinned by `backend/test/summaries.test.ts`.
- `structuredContent`: `{ view, today, month, workspace, revisions, ... }`, which the host hands to the view
  verbatim. `revisions` holds one content hash per section (`company`, `runway`, `capTable`, `metrics`,
  `pipeline`); a what-if (`save: false`) result carries the saved workspace's revisions, not the draft's.

**Investor updates** (`investor_update`, round 6) are the one place where the model supplies words rather than
numbers: highlights, lowlights and asks, saved as the draft in `updates.draft`. The figures are always recomputed
from the workspace (`code/src/update.ts`), so the text cannot carry a number the founder did not enter. Recording an
update as sent appends its figures and text to `updates.sent`; `updates` is not a revisioned section (an append
under the store's lock cannot lose an earlier one, and the draft is free text where the last save wins), and it is
never put in a read-only link. On the untouched sample the tool shows the draft without saving it and refuses to
record.

When the model supplies numbers, the server treats them as real company data and retires the bundled sample
(`isSample` flips to false). Hypotheticals pass `save: false` and never touch the file. The view's first
successful save on the sample (an edit, what-if Keep, an investor or a CSV import) **adopts** it instead
(`adoptSample` in `store.ts`): `isSample` flips to false, every number and row is kept, and only the bundled
company name becomes "My company". The reply carries `adopted: true` and, in a compact reply, the company
section. See `key_decisions/2026-12-11-sample-semantics.md`.

**View to server.** The view calls four tools that the model cannot see (`visibility: ["app"]`):
`fk_get_state`, `fk_save_section`, `fk_save_investor`, `fk_import_holders`. A field edit is a patch of the
fields it changed, a list edit is a set of row changes, and both are validated by the same field shapes the
model's tools use (lenient for the view: unknown keys are dropped instead of refused). OCF import runs through `code/src/ocf.ts` (and `zip.ts` for `.ocf.zip`) in both the view, for the preview, and the server, which saves. CSV import runs through `code/src/csv.ts`, a small
forgiving parser (BOM, CRLF, quoted fields, Carta-style headers; comma, semicolon or tab, chosen from up to 50 rows by a recognised header, then by which delimiter splits every row with a steady field count; a file two delimiters read equally well is refused with its line)
that reports unusable rows with line numbers instead of guessing, including share counts that read two ways
("12.500" is 12.5 or 12,500).

The view's save tools accept optional fields that make saves safe and cheap; a caller that omits them gets the
original behaviour (design records: `key_decisions/2026-12-11-response-shape.md`,
`2026-12-11-row-merge.md`, `2026-12-11-field-merge.md`):

- `expectedRevision` (`fk_save_section`, `fk_save_investor`): the revision of the section the edit was based on.
  The store checks it inside its write queue; on a mismatch nothing is written and the tool returns `isError`
  with a plain sentence and `structuredContent.conflict: { section, expected, actual }`.
- Row-level saves: `fk_save_section` also takes `rows` (insert/update/delete of `holders`, `safes`, `hires`,
  `raises`, `oneOffs` by row id, each with the row it was based on), and `fk_save_investor` takes `base`. With
  a stale revision these are checked row by row in `backend/src/rows.ts` instead of refused: different rows
  merge (`merged: true`, whole section in the reply), the same row is refused with
  `conflict: { section, list, id, reason }`. A save that sends fields or whole lists in `data` is still
  checked per section, unless every field in it is named in `base` (next item).
- Field-level saves: `fk_save_section` takes `base`, the value each field in `data` had when the view loaded
  it. With a stale revision each field is compared with the saved one (`checkFieldBases`, in saved form via
  `canonicalField` in `store.ts`): an unchanged field merges with whatever else changed in the section
  (`merged: true`), a changed one is refused with `conflict: { section, field, reason: 'changed' }`. Lists
  and the priced round sent as a field are compared as one value.
- `delta: true` (also `fk_import_holders`): the reply carries `revisions` and
  `delta: { isSample, updatedAt, sections?, patches?, investors? }` instead of `workspace`: only the sections the
  save touched, or narrower patches when the revision was verified. On a 165 KB workspace a field save drops
  from about 166 KB to 1–16 KB. The view merges it in `frontend/src/ui/sync.ts`.

Model-facing tools take neither field and still return the whole workspace; `content` for the model is the
same either way.

The view also calls `updateModelContext` after edits, so the next question the founder asks is answered from
current numbers even though the last tool result in the transcript is stale.

## The workspace

One JSON file, `~/.founderkit/workspace.json` (override with `FOUNDERKIT_HOME`). It holds `company`, `runway`,
`capTable`, `metrics` and `pipeline`. Reads repair anything missing or wrong-typed, including nested arrays, and
never write: with no file yet, or one that cannot be parsed, they show the bundled sample, held in memory; an
older file is migrated in memory. The first save writes the sample with its change (moving an unparseable file
aside as `workspace.json.corrupt-<timestamp>` first), so a manual edit can never brick the tool and the
read-only tools (`readOnlyHint: true`) never touch the disk.

Writes are serialized through an in-process queue and land with an atomic rename. Every chat runs its own
server process, so the queue alone cannot order two chats: each update also holds `workspace.json.lock`
(created with O_EXCL; a lock whose process is gone, or older than 10 s, is taken over), so concurrent tool calls
from two hosts cannot interleave. No file time is trusted, since a network drive or a VM stamps it with another
clock: a lock from this boot is aged by the monotonic clock it records, and one from elsewhere by how long the
waiter has seen it unchanged. A holder past half the stale time re-reads its token before the rename and refuses
the write (`LockLost`) if it was taken over, or if the lock is within 250 ms of the stale time (so a rename never
starts when a waiter may take the lock over before it finishes; on Windows, where a replace held open by a reader
is retried for up to 10 s, the fence is checked again after every retry's backoff sleep, just before the next
attempt, so the retry starts at least the margin before the stale time; the check and the rename remain two
steps, since POSIX rename has no compare-and-swap). Under the lock, before it writes, a save removes temp files left by saves
that died before their rename (`workspace.json.<pid>.<boot>-<id>.tmp`): when the boot in the name is this one and
its pid no longer runs, or when the file is older than 10 minutes (a save holds its temp file for milliseconds). A lock's pid is trusted only in the boot that wrote it (`lockMachine()`: the
Linux boot id plus pid namespace, elsewhere the boot time from `os.uptime()`), not by host name, which on macOS
follows the network; a lock from another machine or boot waits for the age rule. A folder that cannot be written (read-only, full disk) fails a save with
`WorkspaceNotWritable`, a message in words that names the folder, and nothing is written; on a first run there,
or with a corrupt file there, reads still show the sample, unsaved. `Store.update(mutate, { expect })` checks expected section revisions inside that
queue and rejects with `RevisionConflict` before calling `mutate`; with `{ merge: true }` it passes the stale
sections to `mutate` instead, and a row- or field-level save checks its rows and fields there (a throw writes
nothing). A revision is
a 16-character SHA-256 of the section's repaired form, so a hand edit of the file changes it too. Every list row
and investor has a stable `id`: repair derives a missing or duplicate one from the row's position and content
(the same on every load, never random), and `update()` fills in ids before each write, so the file gains them
on its next save.

## The math, in one place

- **`simulateRunway`** projects month by month: revenue grows at `revenueGrowthPct`, payroll steps up at each
  hire, opex grows at `opexGrowthPct`, and fundraises or one-offs hit their month. Status is one of
  `not-started`, `no-burn`, `profitable`, `default-alive`, `default-dead`, `beyond-horizon`. Runway is
  fractional: the month cash crosses zero plus the fraction of that month's burn the cash covers.
- **`computeCapTable`** solves a fixed point, because SAFE shares, the pool top-up and the round price depend on
  each other. Post-money SAFEs give `amount / cap` of the capitalization that includes all converting SAFEs; a
  SAFE converts at the lowest of its cap price, its discount price and the round price; the round pre-money
  covers converted SAFEs and the pool top-up, so both dilute existing holders. The iteration stops on a
  relative error bound (at most 50,000 steps) and detects divergence early, so terms with no consistent price
  are refused with an error in a few milliseconds instead of being priced wrong.
- **`computeMetrics`** grades each metric against documented rules of thumb and returns the formula with every
  value, so nobody has to guess how a number was produced. A blank input is not 0: a metric whose inputs were
  never entered has no value, no grade and a `needs` list (new and churned MRR for anything built on the month's
  movement; expansion and contraction count as 0 when blank; gross margin defaults to 80%). A save clears an
  input back to blank with `null` (`patchMetrics()`; the view sends it when an optional field is emptied).
  [record](../key_decisions/2026-12-12-optimize-calls.md)
- **`pipelineStats`** weights each stage with a closing probability for coverage, flags active conversations with
  no touch in ten days, and flags next steps whose promised date has passed.

Each is covered by tests with hand-checked numbers (`code/test/core.test.ts`), and the server is driven end to
end over real stdio in `backend/test/server.e2e.test.ts`.

## The view is pluggable

`frontend/src/main.ts` is a composition root: state, the MCP App connection and event
handlers. Everything drawn lives in `frontend/src/ui/`:

- `ui/views/*.ts` — one module per section, implementing `ViewDefinition` (`render`,
  optional `brief`). Views register themselves in `ui/views/index.ts`.
- `ui/profiles.ts`, `ui/layouts/*.ts` — layouts implementing `UiProfile.shell`, which
  returns the whole screen: header, navigation, banner, footer, content slot. `classic`,
  `briefing` and `one-pager` ship; all consume the same registered views.
- `ui/actions.ts` — the action and toolbar registries: a view adds interactive buttons
  and inputs (`data-act`) without editing `main.ts`. What-if Keep / Discard
  (`ui/whatif.ts`) is built on it.
- `ui/sync.ts` — revisions, compact-reply merging, row diffs (`rowChanges`) and field
  bases (`fieldBases`) for the save path; pure and unit-tested.
- `ui/field-errors.ts` — inline field messages linked with `aria-describedby`.
- `ui/registry.ts`, `ui/types.ts`, `ui/config.ts`, `ui/components.ts`, `ui/bounds.ts` —
  the seam, the contracts, URL/localStorage configuration, shared render helpers and the
  input bounds mirrored from the server schemas.

Views and layouts never import each other. Events are wired by `data-*` attributes and
stable element ids, so a view can be rearranged without touching `main.ts`.
`docs/UI_LAYER.md` is the contributor guide.

## Why a single-file view

MCP Apps hosts render one HTML resource; relative script and CSS URLs would 404. Vite's single-file plugin inlines
everything; the resource is about 768 kB (223 kB gzipped, 2026-12-27 build; `app.html` 767,692 bytes). The MCP SDK's client and core modules are marked side-effect
free in `frontend/vite.config.ts`; `frontend/scripts/sdk-treeshake-smoke.mjs` checks that the protocol still works
with that setting (rerun it after an SDK upgrade). The same file opens directly in a
browser for design work, where it runs in demo mode on bundled sample data.

## Transport choice

- **stdio** is the default: hosts launch `node dist/index.js` and speak JSON-RPC on stdin and stdout. All logging
  goes to stderr.
- **Streamable HTTP** (`--http`) uses the SDK's web handler (`createMcpHandler`) adapted to Node, so it serves
  both the 2024-2025 request era and the 2026-07-28 era. Each stateless request gets a fresh server sharing one
  store: no session id is issued, a client-sent one is ignored, and `GET`/`DELETE` on `/mcp` are `405`. It binds
  to `127.0.0.1`, rejects foreign `Host` headers and foreign `Origin` headers (CORS headers go only to local and
  `--allowed-hosts` origins), caps request bodies at 4 MiB (`413`), and times out stalled headers (30 s) and
  requests (120 s) with `408` (`backend/src/http.ts`). It has no authentication; it is meant for local use and
  dev hosts, behind your own proxy if you ever expose it.

## Deliberate limits

- No cloud sync, accounts or telemetry.
- Option grants carry a strike price, optional monthly vesting (grant date, months, cliff; only vested shares are exercisable and paid at an exit) and exercise (spread in the exit, strike cash to the company: `code/src/waterfall.ts`); the plain `optionsGranted` total has no strike. Taxes, option expiry and early exercise are not modelled.
- The option pool is a single unissued bucket; grants are `optionGrants` rows when entered, else one `optionsGranted` total.
- Invoices, bank feeds and live accounting integrations are out of scope; this is a planning tool.
