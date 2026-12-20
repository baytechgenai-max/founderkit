# 2026-12-20: the investor update (what FounderKit does because it lives in the chat)

Status: decided by agent `r6-founder` (round 6), implemented on branch `r6/founder`. **The owner may overturn any of
them.** Log: `logs/2026-12-20-r6-investor-update.md`. Rules and checks: `docs/ACCURACY.md`, "Investor update".

## The question

The auditor scored FounderKit's fit to the user 4/10 and innovation 4/10: "an accurate calculator in a crowded, free
category". Free spreadsheets and Carta's and Pulley's calculators already do runway and dilution. The brief for round
6: find the founder job FounderKit does better than a spreadsheet or a web calculator *because* it lives in the
assistant's conversation, check which of the 14 tools already do it, and close the most valuable gap end to end.

## Candidates, against the 14 tools

| Job | In the chat, because... | Already in FounderKit? |
|---|---|---|
| "What if" in words while the view updates | the assistant turns a sentence into a scenario | Yes: every model tool takes `save: false`; the web demo shows it |
| Read a term sheet the founder pastes and fill the model | the assistant reads the text | Mostly: `compare_term_sheets` takes the terms the assistant extracts (round 5); no per-term quote check |
| Answer an investor's question from the workspace | the assistant answers in words | Partly: every tool's text gives the assistant the numbers |
| **Write the monthly investor update** | the assistant writes the words; the numbers must be exact and consistent with what was sent last month | **No** |

## Evidence (free sources, 2026-12-20)

- It is a recurring job, not a one-off: a monthly update to investors is standard advice to seed founders. On Hacker
  News (Algolia API) 1,117 comments mention "investor update"; stories include "Investor Updates" (Aaron Harris, YC,
  2014), "Why we send our friends investor updates" (61 points), "A Fill-In-The-Blank Investor Update Template",
  "Show HN: Automate Investor Updates with SQL". Comment 21506314 quotes the YC line "the main indication of
  impending doom is when we don't hear from you", and its author sent an update every month for four years:
  "The updates around that time were the hardest ones send out" (about nearly running out of money).
- What a spreadsheet and a web calculator cannot do: write the update. What an assistant alone does badly: the
  numbers (retyped or invented) and memory (it does not know what the founder told investors last month). The job
  needs both halves, which is the shape of an MCP App: the model writes, the server computes and remembers, the view
  lets the founder check and edit.
- Others doing this (`gh search repos "investor update"`, 2026-12-20): Pitchdrive/investor-update-skill (4 stars, a
  Claude Code skill from a VC): the model pulls KPIs from connected tools or asks for them, writes in the founder's
  voice, tracks last month's promises, renders a branded page, and "never invents a number"; the arithmetic is the
  model's, there is no runway projection and no interactive view. alanagoyal/rebase (12 stars): an email platform
  for sending updates. Paid investor-update products exist too; not compared. FounderKit's difference: the figures
  come from a tested engine (runway projection, cash-out month, metrics), the change since the last update sent is
  computed and flagged, and the founder checks and edits in a view inside the chat, all local. Their promise
  tracking is a good idea FounderKit does not have yet (see "Not done").

## Decisions

1. **Build the investor update** (a 15th tool `investor_update`, a sixth view, an `investor-update` prompt), not a
   term sheet quote check. It is monthly (fit to the user) where term sheets are once a round, and it is the job where
   the chat does half the work (innovation), where round 5's comparison was still a better calculator.
2. **Numbers from the workspace, words from the conversation.** The tool takes highlights, lowlights and asks (and a
   period and sign-off), never a number; every figure is recomputed (`code/src/update.ts`), so the text cannot carry
   a number the founder did not enter. The assistant is told to write the words in the founder's words and never to
   add numbers.
3. **Record what was sent.** `record=true` (or "Record as sent" in the view, confirm twice) stores the figures and the
   text; the next update is compared with the most recent one, and the assistant can say what investors were told.
   Kept: the last 36 (three years). Only when the founder says it was sent.
4. **Runway changes are reported as a change in the cash-out month**, not in months of runway: a month later, one
   month less of runway with the same cash-out month is on plan, and the month is what investors compare.
5. **What investors will notice** (flags): a cash-out month earlier or later, a cash-out that appeared or went away,
   MRR that fell, under 6 months of runway, more than 45 days since the last update, a currency change. The
   assistant is asked to explain the first one in the text.
6. **Storage**: `updates: { draft, sent }` in the workspace, not a revisioned section (an append under the store's
   lock cannot lose a record; the draft is free text where the last save wins). Never in read-only links. On the
   untouched sample the tool shows a draft without saving and refuses to record; adopting the sample drops its
   fictional past update.
7. **The sample company carries last month's update** (computed by the same engine from last month's numbers in
   `data/sample-workspace.json`), so the first draft already shows changes and a flag: November said default alive,
   December's plan runs out in January 2028.
8. **README and demo lead with it.** The README's first screen is the demo after "Draft this month's investor
   update", with the simulated assistant's reply naming the flag; the other views follow.

## Not done

- ~~No tracking of last month's asks and promises~~: done in round 6b (goals for next month, and `follow_up` on the
  last update's goals and asks; `logs/2026-12-20-r6b-follow-ups.md`).
- No quote check for pasted term sheets (the other candidate); no charts in the update; no sending (the founder copies
  the text; FounderKit makes no network requests).
- Not tried with a founder's real update, nor in a live host.
