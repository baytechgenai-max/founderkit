/** Browser stand-in for the parts of `node:path` that backend/src/store.ts uses (POSIX join). */
export function join(...parts) {
  return parts
    .filter((p) => p !== '')
    .join('/')
    .replace(/\/+/g, '/');
}
export function resolve(...parts) {
  return join(...parts);
}
export default { join, resolve };
