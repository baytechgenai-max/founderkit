# Decision: the macOS CI job runs on the Intel runner `macos-15-intel`

Date: 2026-12-24 (round 32). Branch `r32/fk-macos-ci`.

## Context

Every `verify (macos-latest)` job on main on 2026-12-23 was cancelled at exactly 15m01s: run
51348614770 (head 17563b2) attempts 1, 2 and 3; run 51343837573 (head 3813eb7); run 51331170989
(head 06cea38). The GitHub API shows `runner_name` empty, `steps: []` and the annotation "The job
was not acquired by Runner of type hosted even after multiple attempts" / "Due to capacity
constraints, jobs targeting macOS arm64 runners may experience longer queue times".

Nothing in the job was slow or hung. When the same job got a runner (run 51335522006, head
7c01ed2: runner `GitHub Actions 1000003553`), `npm ci` took 2 s and `npm run verify` took 1m29s
(1m45s for the whole job); run 51259770935 (9fa31d1) was green the same way. Locally on an Apple
Silicon Mac the whole verify passes in under 3 minutes (typecheck 2.4 s, vitest ~130–155 s, build
~5 s, demo:build ~5 s).

`macos-latest` is GitHub's macOS 26 arm64 image (3 M1 cores, 7 GB). `macos-15` and `macos-26` are
arm64 too; `macos-15-intel` and `macos-26-intel` are the standard Intel x64 runners (4 cores,
14 GB), listed in GitHub's public-repo standard runner table and free for public repositories.

## Decision

- The `os` job's macOS matrix entry is `macos-15-intel`, not `macos-latest`: the Intel macOS pool
  is the long-standing standard one, and the tests are architecture-independent (the arm64 path
  is covered on the Apple Silicon dev Macs).
- The job keeps `npm ci` and `npm run verify` unchanged on macOS and Windows: no test is removed,
  skipped or retried differently, and `fail-fast: false` stays.
- The job gets `timeout-minutes: 20`, the Linux verify job's ceiling, so a real hang fails on its
  own limit instead of GitHub's default. (GitHub's 15-minute runner-acquisition cancel happens
  before that limit and is not what this fixes; the runner pool is.)
- `backend/test/ci-workflow.test.ts` holds the workflow to this: the macOS label is a standard
  Intel one, not `macos-latest`; `npm ci` + `npm run verify` run without `continue-on-error`; the
  timeout and `fail-fast: false` are present; the Linux verify keeps Node 20/22 and the lock/store
  Linux-branch step; `scripts.verify` is still the full gate.

## Considered and left out

- **Arm64 label pin (`macos-15` or `macos-26`)**: same arm64 pool that did not hand out a runner.
- **Dropping the macOS job**: loses the macOS-only paths (the lock's `os.uptime()` boot identity,
  path handling); Windows and Linux do not run them.
- **Retry / `continue-on-error`**: a cancelled job is not retried by the workflow language and
  `continue-on-error` would hide a real failure.
- **An Intel lockfile check**: `package-lock.json` already lists the `darwin-x64` optional binaries
  for esbuild, rolldown, lightningcss and typescript, so `npm ci` resolves them on `macos-15-intel`.
