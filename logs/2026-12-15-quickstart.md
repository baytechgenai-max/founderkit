# 2026-12-15 — README quick start followed on a clean machine (D4 launch gate)

Agent `quickstart`, branch `ci/quickstart`, draft PR https://github.com/baytechgenai-max/founderkit/pull/3.
Closes the D4 item "README quick start followed from a clean machine" of
`vibe_mcp_apps/decision_logs/2026-12-12-portfolio-launch-strategy.md`.

## What was added

- `infra/quickstart-check.mjs` (how it works below).
- A `quickstart` job in `.github/workflows/ci.yml`: Node 20, `node infra/quickstart-check.mjs`.
- README: `<!-- quickstart -->` markers; the inline "run `npm start -- --http`" became a one-line
  code block so the check runs exactly that command.

What the job runs, from the README: `npm install`, `npm run build` (the `git clone <this
repository>` line is skipped: the checkout is the clone), then `npm start -- --http` (left running).
Checks:

1. The README's `mcpServers` JSON, with `/ABSOLUTE/PATH/TO/founderkit` replaced by the checkout,
   starts a stdio server: initialize, tools/list (the five view tools and the rest, 13 in all), and
   `founder_dashboard` answers from the fictional sample company ("Lumen Labs (sample)"), as the
   README says a first run does.
2. `http://127.0.0.1:3333/mcp` answers initialize and tools/list over Streamable HTTP.

## Results

First CI run on the PR (run 49368727694): `quickstart (README, fresh runner)` passed in 18 s
(3 README commands, 2 checks); `verify (Node 20)` and `verify (Node 22)` passed too. Locally (install
and build skipped, `FOUNDERKIT_HOME` in a temp folder) the same 2 checks passed.

Found while testing locally: the SDK's stdio transport passes only a minimal environment to the
server by default, so the first local run used the real `~/.founderkit` instead of the temp
`FOUNDERKIT_HOME` (it created a sample workspace there, removed right after). The check now passes
its environment to the servers it starts. Not a product bug; worth knowing for any test that sets
`FOUNDERKIT_HOME` and starts the server through the SDK.

Second run, after the runner update and this log: all jobs green again (quickstart 16 s, verify Node 20 and 22).

## README bugs found

None that break the quick start. The clone line keeps its `<this repository>` placeholder until the
GitHub organization is named.

## How the check works

The commands come from the README, so the docs and CI cannot drift. The check script runs every
fenced code block that follows a `<!-- quickstart -->` line, line by line, in order, from the
repository root of a fresh checkout on a fresh `ubuntu-latest` runner, with the oldest supported
Node (20) and nothing cached:

- blank and `#` lines are skipped, and so is a `git clone` line (the checkout is the clone);
- commands the script lists as long-running (servers) start in the background, as in their own
  terminal; the script waits for the line that says each is ready (120 s at most) and stops the
  whole process group at the end (SIGTERM, SIGKILL after 5 s);
- every other command must exit 0 within 10 minutes; a missing marker, a server that exits early or
  a missing ready line fails the job.

Then it checks the result the way the README describes it, using the repository's own MCP SDK
(`@modelcontextprotocol/client`, resolved from the workspace that depends on it).
`--list` prints the commands it would run. `QUICKSTART_SKIP=<regex>` skips matching commands for a
local run on a machine that is already set up (used for the local runs below, never in CI).

The runner part of the script is identical in all four products (Vibe Atlas, TripCanvas,
FounderKit, Baton); only the README-specific part at the top differs.

## Limits

- The `npx <package>` lines cannot run until the packages are on npm; the job runs the documented
  from-checkout path instead. When the package is published, move the marker to the npx block.
- Ubuntu only. macOS and Windows runners are not used while the repositories are private.
- The job installs from the network, as a new user would, so a registry outage fails it.
