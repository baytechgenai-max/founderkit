/**
 * Browser stand-in for the `process` global that backend/src/store.ts reads: one "process"
 * (pid 1) per page, a monotonic clock from performance.now(), no environment.
 */
export const process = {
  env: {},
  pid: 1,
  platform: 'browser',
  hrtime: { bigint: () => BigInt(Math.round(performance.now() * 1e6)) },
  kill(pid) {
    if (pid === 1) return true;
    const err = new Error('ESRCH');
    err.code = 'ESRCH';
    throw err;
  },
};
