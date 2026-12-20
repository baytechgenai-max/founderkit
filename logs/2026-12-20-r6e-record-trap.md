# 2026-12-20, round 6e: the out-of-order record trap, and the update table at 390 px

Source: a second independent stranger QA of the live web demo (main's demo).

## 1. The out-of-order trap

Steps: "Draft this month's investor update", then "I sent the update. Record it." before the founder's answer.
Before: an empty December update was recorded and kept in localStorage. Every later draft compared December with
December (every row "no change"), and "Last month you said..." was gone (the empty update had no goals) until
"Reset the demo".

Fixed in the product, not only the demo:

- `investor_update` with `record=true` refuses an update with no words (no highlights, lowlights, goals or asks;
  a period, a signoff or follow-ups alone do not count), with `NOTHING_TO_RECORD`, which names what to fill in.
  Words given in the same call as `record` count. (`code/src/update.ts` `hasWords`, `backend/src/tools/update.ts`.)
- The view's "Record as sent" refuses the same way before asking for confirmation (also in `?demo` mode).
- A draft is compared with the last update recorded for a **different** period (`updateBaseline`); recording a
  second update for the same period replaces the first (`addSentUpdate`), and the tool, the view's status line and
  the draft's flags say so ("You already recorded your December 2026 update on ...; recording this one replaces it").
  This also heals visitors who are already trapped: their empty December update is no longer the baseline, so the
  November comparison and its goals come back without a reset.
- The demo's simulated assistant checks the draft before recording: "There is nothing written yet, so I did not
  record anything..."

Tests that fail on main (62e11a4) and pass here: 4 in `code/test/update.test.ts`, 1 stdio e2e in
`backend/test/server.e2e.test.ts` (refusal, nothing stored, same-period replacement), 1 view test (narrow-layout
cells); and in the demo check, 4 new checks (below). The demo check run against main's sources reproduces the
QA's trap: "Record it" stored the empty December update, the "Since your November update" table vanished, and the
check stopped there (waiting for `#upd-fu-goal-1-status`, exit 1). Two older stdio tests recorded an update and drafted again in
the same month, expecting a comparison with it: they now record last month's update (the realistic case), since a
month is never compared with itself.

## 2. 390 px

- The key-numbers table (`table.upd-table`, `upd-compare` when there is a previous update) stacks at <= 640 px:
  each figure's name, then its three values side by side, each named (Now / November 2026 / Change, from
  `data-col`). No horizontal scroll; checked in light and dark (label and value contrast >= 4.5).
- The demo's "The assistant replied: read it" button now sits at the top of the screen and the page scrolls the view
  to just below it, so it never covers the view's rows; it goes away when the reply is on screen, on a scroll, touch
  or key, or by itself after 6 s.

## Also

The demo banner now says where FounderKit has run, as the README does: our own AppBridge host; a robot has run it in
MCP Inspector and Open WebUI; not yet inside Claude, ChatGPT or VS Code themselves. Pins updated in
`backend/test/web-demo.test.ts` and `infra/web-demo/check.mjs`.

## Gates (macOS, Node 24.22)

`npm run verify` 711/711 (53 files); `npm run demo:build` + demo check 38/38; browser-check 45/45; view-e2e 14/14.
