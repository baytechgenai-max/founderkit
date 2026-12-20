# 2026-12-20: the investor update (round 6, branch `r6/founder`)

Agent `r6-founder`, no sub-agents. Brief: `.lead/ROUND6.md` and the lead's prompt (the auditor's fit 4/10 and
innovation 4/10, "an accurate calculator in a crowded, free category": find the founder job FounderKit does better
*because* it lives in the assistant's conversation, check the 14 tools, close the most valuable gap end to end).
Built and tested from an APFS copy under `~/.cache/vibe-r5/r6-founder` (esbuild hangs under `~/Documents`), heavy
steps under `nice -n 10`, headless Chrome only. Rebased onto main `fdb2fc7` (the Windows fixes) before the first
commit; nothing pushed or deployed. Decision record: `key_decisions/2026-12-20-investor-update.md`.

## The pick

Of the in-chat jobs (what-if in words, reading a pasted term sheet, answering an investor, writing the monthly
update), the first two already exist (`save: false` on every tool; `compare_term_sheets` takes extracted terms), the
third is covered by every tool's text. The monthly investor update was missing, and it is the one where the chat
does half the work: the assistant writes the words, FounderKit computes the numbers and remembers what was sent.
It is monthly (term sheets are once a round). Evidence (HN Algolia API, `gh search repos`): 1,117 HN comments
mention "investor update"; the YC line "the main indication of impending doom is when we don't hear from you"
(quoted in item 21506314); the closest open-source tool, Pitchdrive/investor-update-skill (4 stars), is a prompt
skill where the model does the arithmetic, with no runway projection and no interactive view.

What a founder gains: a ten-minute update instead of an afternoon, with every number exact and the same as their
FounderKit numbers; the change since the last update they sent, worked out (cash, burn, the cash-out month, MRR,
growth, customers, burn multiple, commitments); a warning before investors notice ("your November update showed no
cash-out on the plan; now cash runs out in January 2028"); and a record of what was sent, so "what did we tell
investors last month?" has an answer.

## What landed (5 commits)

1. `code/src/update.ts`: figures, rows, flags, the email text, the sample's last-month update. `investor_update`
   (15th tool), `updates` in the store (repair, bounds, 36 kept, dropped from the sample on adoption), the model's
   text (`updateLines`), an `investor-update` prompt.
2. The view (`frontend/src/ui/views/update.ts`), registered actions: words saved as the draft, ask the assistant,
   copy, record as sent (confirm twice; local in the view's demo mode).
3. The web demo: three questions (draft from the founder's words, what investors were told, record), the reply's
   first sentence built from the tool's text; the lede leads with the update; four new checks.
4. README first screen (`docs/screenshots/investor-update.png`, made by `infra/web-demo/readme-shot.mjs`),
   ACCURACY, ARCHITECTURE, CHANGELOG, the record.

Bug found by the new agreement test: the tool's text quoted the draft between `"""` marks that a script edit had
eaten (`', u.text, '`); fixed before the gate.

## Checks

| Check | Result |
|---|---|
| `npm run verify` (typecheck, tests, build, demo build), Node 24.22 | green, **695 tests / 53 files** (main: 668 / 51) |
| `npm test`, Node 20.19.4 | **695 / 53** |
| Web demo check (`demo:check`, playwright-core from the TripCanvas deploy copy), load 98 to 120 | **30/30**, twice (main: 27) |
| `browser-check.mjs` | **45/45** |
| `view-e2e.mjs` | **14/14** |
| `mcp-app-check --render --allow-destructive` (throwaway `FOUNDERKIT_HOME`) | **44 passed, 1 warning** (r5: 41 / 1; the same expected `remove_investor {}` warning); without the flag 11 passed, 11 skipped |
| View size | 458.62 kB / 132.92 kB gzip (+17.4 / +5.9) |

Independent numbers: hand calculations in `code/test/update.test.ts` (cash 1,250,000 at 100,000 a month from
December 2026: 12.5 months, cash out December 2027; against February 2028, 2 months earlier; -150,000 is -10.7% of
1,400,000; net new MRR 5,000 on 50,000 is 10%; burn multiple 60,000 / 60,000 = 1.0x), a seeded sweep of 300 flat
plans against `start + floor(cash / burn)` written without the engine's helpers, and the stdio e2e (-$200K, -16.0%).

## Hexagon

- **Fit to the user** (4): a monthly job every funded founder has, in the founder's own words, with their numbers.
- **Innovation** (4): the split only an MCP App can make: the model writes, the server computes and remembers, the
  view is where the founder checks and edits, inside the conversation.
- **Solving real problems**: the "what changed since we last told investors" check is the part founders get wrong
  by hand.
- Not changed: performance (one more engine call per update, a few ms), the other views.

## Needs the owner

- Redeploy the demo from this branch (the live demo has no update tab until then).
- Not tried with a founder's real update or in a live host. The record was decided by the agent; the owner may
  overturn it.
