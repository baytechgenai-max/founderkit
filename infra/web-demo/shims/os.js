/** Browser stand-in for the parts of `node:os` that backend/src/store.ts uses. */
const loadedAt = Date.now();
export function homedir() {
  return '~';
}
export function hostname() {
  return 'browser';
}
/** Seconds since the page loaded: the lock code's "boot" is this page. */
export function uptime() {
  return (Date.now() - loadedAt) / 1000;
}
export default { homedir, hostname, uptime };
