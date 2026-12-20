# 2026-12-20: what became of last month's goals and asks (round 6b, branch `r6b/founder`)

Agent `r6b-founder`, no sub-agents. Brief: `.lead/ROUND6.md` and the lead's prompt: close the gap to
Pitchdrive/investor-update-skill, which tracks last month's promises and asks, end to end; then the worst rough edge
of the update flow, found by using the demo headlessly; then three items from an independent stranger QA. Built and
tested from a copy under `~/.cache/vibe-r5/r6b-founder` (esbuild hangs under `~/Documents`), heavy steps under
`nice -n 10`, headless Chrome only. Nothing pushed or deployed. The machine rebooted at about 09:19; the worktree and
the copy were intact.

## Design: the founder's words stay theirs

- The update takes a fourth list, **goals for next month** ("Hire our first account executive by January").
- Recording an update as sent keeps its goals and asks next to its figures and text.
- The next draft lists them, numbered as sent (Goal 1, Goal 2, Ask 1). FounderKit does not judge them: the assistant
  asks the founder ("Last month you said ...: did it happen?") or uses what they already said, and passes
  `follow_up: [{ kind, number, status, note }]`: `done | partly | not-done | dropped` (for asks: answered, partly
  answered, no answer yet, no longer needed) and a note in the founder's words. Merged item by item, so the assistant
  can fill them in as the founder answers; `open` clears one, `[]` clears all. The item's own text is never retyped by
  the model, so it reads exactly as investors got it.
- Only items with a status go into the email ("Goals from our November 2026 update:", "Asks from ..."). Open ones are
  flagged under what investors will notice ("1 goal from your November 2026 update has no status yet: ...") so a
  promise is not dropped silently.
- Visible in: the tool's text (a "Since the November 2026 update" block with each item and its status, and what to
  ask), the view (a table with a status select and a note per item), the prompt, the web demo (the sample's November
  update has two goals and an ask; the assistant opens with them, the founder's answer fills them in).

## Rough edges found by using the demo headlessly

- **Fixed (the worst):** the demo chat scrolled to its bottom after each question, so a long founder answer showed
  only its last line and the assistant's question above it was out of sight. The chat now shows the question at its
  top. Also: follow-up notes were cut at about 25 characters (column widened) and the note placeholder read like a
  real note ("Starts January 4" under "Ship SSO").
- QA (b), same family: at 390 px the changed view was ~900 px above the tapped question and the reply ~900 px below.
  After a question the view now scrolls into sight and a button leads to the reply.

## QA items

- (a) Annotations: `destructiveHint` only where data is removed; read-only tools say `destructiveHint: false`;
  pinned per tool. Revisits the owner's 2026-12-11 decision under its own revisit condition:
  `key_decisions/2026-12-20-tool-annotations-revisited.md`.
- (b) 390 px scroll: above.
- (c) `npm run demo` builds and serves the demo on 127.0.0.1:4173 (or a free port), with the public demo's headers;
  only files inside `dist`; README quick start and first screen mention it. Not a quick-start-marked block (it runs
  until stopped).

## Checks

| Check | Result |
|---|---|
| `npm run verify`, Node 24.22 | green, **706 tests / 53 files** (main: 695) |
| `vitest run`, Node 20.19.4 | **706 / 53** |
| Web demo check | **34/34** (main: 30) |
| `browser-check.mjs` | **45/45** |
| `view-e2e.mjs` | **14/14** |
| `mcp-app-check --render` 0.3.0 (throwaway `FOUNDERKIT_HOME`) | **55 passed, 0 warnings, 2 skipped** (the two deleting tools); with `--allow-destructive` **59 passed, 1 warning** |
| View size | 463.16 kB / 134.43 kB gzip (+4.5 / +1.5) |

## Needs the owner

- Redeploy the demo from this branch. The annotation change revisits an owner decision; one file to revert.
