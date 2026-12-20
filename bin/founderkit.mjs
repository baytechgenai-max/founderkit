#!/usr/bin/env node
// The repository's one command (the root `bin` of package.json), for a run without a clone:
//
//   npx -y github:baytechgenai-max/founderkit#main setup        connect FounderKit to a chat app
//   npx -y github:baytechgenai-max/founderkit#<commit> serve    the FounderKit server (stdio; --http)
//
// Both run the server bundle, backend/dist/index.js: `setup ...` as it is, `serve ...` without the
// word `serve`, so `serve --http` is `node backend/dist/index.js --http`. An install from git builds
// the bundle in `prepare` (infra/prepare.mjs); a clone builds it with `npm run build`, and keeps
// starting it with `npm start` / `node backend/dist/index.js` as before.
// (Adapted from TripCanvas's scripts/cli.mjs, the same owner's project.)
import { existsSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';

const USAGE = `Usage:
  founderkit setup [--write <host> | --remove <host>] [folder]   connect FounderKit to a chat app (setup --help)
  founderkit serve [--http]                                      run the MCP server (stdio, or HTTP on 127.0.0.1:3333)
  founderkit serve --help                                        the server's options`;

const command = process.argv[2];
if (command === 'setup' || command === 'serve') {
  const server = fileURLToPath(new URL('../backend/dist/index.js', import.meta.url));
  if (!existsSync(server)) {
    console.error(`FounderKit is not built here (${server} is missing): run npm install and npm run build first.`);
    process.exitCode = 2;
  } else {
    // The bundle reads its arguments from process.argv, as when started as `node backend/dist/index.js ...`.
    process.argv = [process.argv[0], server, ...(command === 'setup' ? process.argv.slice(2) : process.argv.slice(3))];
    await import(pathToFileURL(server).href);
  }
} else if (command === undefined || command === '--help' || command === '-h') {
  console.log(USAGE);
} else {
  console.error(`founderkit: unknown command "${command}".\n\n${USAGE}`);
  process.exitCode = 2;
}
