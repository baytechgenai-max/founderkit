# data/

| Path | What it is | Committed? |
|---|---|---|
| `sample-workspace.json` | A fictional seed-stage company. FounderKit loads it on first run so every view has something to show. All names and firms are invented. | Yes |
| `local/` | Your real workspace when you run from a clone with `FOUNDERKIT_HOME=./data/local`. | No (git-ignored) |

By default your workspace lives outside the repo at `~/.founderkit/workspace.json`.
It is a single human-readable JSON file: back it up, diff it, or edit it by hand.
Nothing in it leaves your machine unless the AI host you connect sends tool results to its model.

`lastContactDaysAgo` and `nextStepDaysFromNow` in the sample are converted to real dates at first load, so the
follow-up and overdue nudges look current whenever you try it.
