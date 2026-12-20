#!/usr/bin/env node
// The MCP server as `npm run check:app` checks it: FounderKit's stdio server (backend/dist/index.js)
// on a throwaway workspace, so the checker's calls never touch your own ~/.founderkit.
//
//   node infra/app-check-server.mjs      speaks MCP on stdin/stdout, like `node backend/dist/index.js`
//
// FOUNDERKIT_HOME points at a new temporary folder (the server writes the sample company there on
// its first read), and the folder is removed when the server exits: the checker closes stdin,
// then sends SIGTERM. The server runs in this process, so nothing else writes to stdout.
import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const home = mkdtempSync(path.join(os.tmpdir(), 'founderkit-app-check-'));
process.env.FOUNDERKIT_HOME = home;
process.on('exit', () => rmSync(home, { recursive: true, force: true }));
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => process.exit(0));
await import('../backend/dist/index.js');
