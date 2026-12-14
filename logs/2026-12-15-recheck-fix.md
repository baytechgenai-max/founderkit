# 2026-12-15 — second claims check fixes

Source: the lead's second-pass claims check (`.lead/recheck-2026-12-15.md`, FounderKit section), against
main 8dcde48. Branch `docs/recheck-fix`. Docs only; no code changed.

1. `docs/LAUNCH.md` X thread post 2: "get a dashboard you can click" now reads "It is built to open a dashboard
   you can click, not a paragraph (MCP Apps hosts; so far tested in our own AppBridge host)."
2. `docs/LAUNCH.md` Show HN body: the first-person opener ("I kept doing the same thing in chat", "So I built")
   now has an `[OWNER: confirm or reword]` note above it, outside the paste text.
3. `STATUS.md`: tests and build cite main 8dcde48, CI run 49378732185 (484 passing + 1 skipped, 38 files;
   view 342.87 kB / 96.88 kB gzip; read from the CI log). The web demo row no longer says the live page names
   ChatGPT or is "not deployed yet": the live page (checked 05:07 HKT, HTTP 200) says "not yet tested in a live
   host". "This branch" references now name `docs/claims-fix`.
4. `docs/ARCHITECTURE.md`: "They cannot drift apart." is now "…come from the same functions, and tests check that
   they agree."
5. Low items:
   - `README.md` opening: adds "It is built for MCP Apps hosts; so far it is tested in our own AppBridge host, not
     yet in a live host such as Claude or VS Code." (outside the `<!-- quickstart -->` blocks).
   - `README.md` and `CONTRIBUTING.md`: "a real host bridge" is now "the local dev host (built on the official MCP
     Apps AppBridge)".
   - `docs/DEMO.md` setup: a note that a live host has not been tried, so rehearse there first.
   - Hire cost: the README said $15K a month, DEMO.md and the web demo $16K. The sample workspace's planned
     hire is $16,000 a month (`data/sample-workspace.json`), so the README now says $16K.

Verified: `npm run verify` from a `/tmp` copy of the worktree: typecheck clean, 485 passed across 38 files, view 342.87 kB / 96.88 kB gzip, demo build ok.
