# 2026-12-22, round 20: versioned `founderkit.ui` key and dev replacement warnings

Branch `r20/ui-registry` from main e77cfe3. Next queue item 8, first two parts; the optional third
(built-in row/form actions onto the action registry) was left out.

## Versioned `founderkit.ui` key

The only reader/writer of the key is `frontend/src/ui/config.ts` (layout and density, per device;
the workspace JSON is company data and stays untouched).

- **Current key:** `founderkit.ui.v2` (`UI_SCHEMA_VERSION = 2`, `UI_STORAGE_KEY`). The version is
  in the key name, as the 2026-12-04 UI review suggested. The payload is unchanged:
  `{ profile, density }`.
- **Older keys:** the unversioned `founderkit.ui` written by every build before this round (schema
  v1), `founderkit.ui.v1`, and any `founderkit.ui.v<n>` with `n < 2`. On load the first usable one
  is read, copied to `founderkit.ui.v2`, and removed; the status line (and the live region) says
  "Saved layout preference from an older key (founderkit.ui) was moved to founderkit.ui.v2."
  If the store refuses the write, the old value is still used and left in place so the next load
  retries. An unusable old value is dropped instead of being read again.
- **Newer or unknown keys:** `founderkit.ui.v3`, `founderkit.ui.vnext`, or a non-canonical suffix
  (`v02`) are never read and never modified. The defaults are used and the status line says
  "Saved layout preference was written by a newer FounderKit version (founderkit.ui.v3) and was
  not read; using the defaults." An older build therefore cannot misread a newer preference shape.
- **Precedence unchanged:** URL `?ui=` / `?density=` > stored > defaults. `persistUiConfig` writes
  only the current key.
- **API:** `resolveUiConfigState(search, store)` returns `{ config, source, notice? }` with
  `source` one of `current`, `migrated`, `unsupported`, `default`; `resolveUiConfig()` still returns
  just the config (existing callers and tests). `main.ts` shows `notice` in the status line on load
  and announces it.

## Dev warning on replacement registrations

- `Registry<T>` in `frontend/src/ui/registry.ts` now takes a `kind` (`view`, `profile`, `action`,
  `toolbar item`) and, when a registration replaces an existing id, logs one `console.warn` per id
  per registry: `FounderKit: view id 'kpis' was registered twice; the earlier registration (was
  "KPIs", now "KPIs 2") is replaced.` The message names the kind, the id and the replaced (and new)
  labels when the entries have them. Distinct ids are silent; a third registration of the same id
  does not warn again. The replacement itself still happens (override stays a feature).
- `registerAction` keeps refusing reserved shell ids with its existing warning; non-reserved
  duplicates now warn through the same registry path. Toolbar items get the same warning.
- **Dev only:** gated on `import.meta.env.DEV` (true in Vite dev and under vitest, `false` in the
  production bundle; typed by the new `frontend/src/env.d.ts`). Verified in the built bundle:
  `frontend/dist/app.html` and `infra/web-demo/dist/app.html` contain 0 occurrences of
  "was registered twice". `setDevWarnings(false)` is the test hook for the production path.

## Not done (optional): built-in row/form actions onto the action registry

`add-row`, `del-row`, `add`, `undo`, `import-csv`, `import-ocf`, … in `main.ts` are dispatched
before the registry and close over module state (pending CSV replace, OCF/financials/subscription
previews, undo closure, focus targets, field messages). Moving them onto `ActionApi` would need
new API surface (`ActionApi` has no row-draft, preview or confirm state) and touches the event
dispatch every view depends on — not a small, clean change. Left as a known limit in
`docs/UI_LAYER.md`.

## Tests

- `frontend/test/ui.test.ts` (+9, `describe('versioned UI key')`): current key read with no notice;
  unversioned key and explicit v1 migrated (config used, current key written, old key removed,
  notice names both keys, next load is `current`); migration survives a store that refuses writes;
  newer (`v3`) and unknown (`vnext`) keys refused with a clear notice, defaults used, key left
  untouched; current key wins over leftovers; URL still overrides a migrated value.
- `frontend/test/registry.test.ts` (new, 9): dev warnings are on under vitest; view, profile and
  non-reserved action each warn once with the id and the replaced label; distinct ids are silent;
  one warning per replaced id; dev warnings off is silent and still replaces.
- All 18 fail on the old code (the new exports and behaviour did not exist).

## Gates

Scratch copy under `~/.cache/vibe-r13/r20-ui-registry/` (node_modules copied from the main
checkout), Node 24.22.0, through `~/.cache/vibe-r13/heavy.sh founder`:

- `npm run verify`: exit 0; typecheck clean; 69 test files, 1057 passed, 1 skipped (was 1039
  passed, 1 skipped before this round's 18); frontend build 570.81 kB (168.15 kB gzip), backend
  build and web demo build clean.
- `npm run demo:check` (headless Chrome under `lockf /tmp/headless-browser.lock`): exit 0, 71 passed, 0 failed, no page errors.
