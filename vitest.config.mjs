// Test timing policy (2026-12-19, logs/2026-12-19-r4-flaky.md).
//
// A test's wall-clock time is not a pass/fail measure in this repo: the gate runs on loaded machines
// (load averages of 30 to 100+), where a process waits for a core without its work growing. So:
// - performance budgets are measured inside the tests in CPU time (process.cpuUsage) or as sizes;
// - waits are on events (a reply, a line on stderr, a process exit), never on a fixed sleep;
// - elapsed time is only ever checked as a lower bound ("not before the stale time");
// - the timeouts below are ceilings that turn a hang into a failure, not speed limits. vitest's
//   default (5 s per test) failed CPU-heavy sweeps on a loaded machine with nothing wrong, and a
//   180 s limit failed an 800-table sweep that took 230 s (the whole suite takes about 25 s on a quiet machine) at load 50 to 77
//   with the suite's own workers. No test sets a lower limit of its own.
export default {
  test: {
    testTimeout: 600_000,
    hookTimeout: 600_000,
  },
};
