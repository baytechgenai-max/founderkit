/**
 * `infra/app-check.calls.json` is what `npm run check:app` (mcp-app-check) calls each UI tool with.
 * The checker ignores an entry for a tool that does not exist and falls back to arguments it makes up,
 * and it skips a destructive tool that has no entry: a renamed tool or a stale argument would quietly
 * stop testing the real call. This holds the file to the server: every model-facing UI tool has an
 * entry, every entry is one, and each call succeeds, in the file's order, on a throwaway workspace.
 */
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client, InMemoryTransport } from '@modelcontextprotocol/client';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createFounderKitServer } from '../src/server';
import { Store } from '../src/store';

const here = path.dirname(fileURLToPath(import.meta.url));
const calls = JSON.parse(readFileSync(path.join(here, '..', '..', 'infra', 'app-check.calls.json'), 'utf8')) as Record<
  string,
  Record<string, unknown>
>;
const home = mkdtempSync(path.join(os.tmpdir(), 'fk-app-check-calls-'));

let client: Client;
let server: ReturnType<typeof createFounderKitServer>;

beforeAll(async () => {
  server = createFounderKitServer({ store: new Store(home), html: async () => '<!doctype html><html></html>' });
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await server.connect(serverSide);
  client = new Client({ name: 'app-check-calls-test', version: '0.0.0' });
  await client.connect(clientSide);
});

afterAll(async () => {
  await client?.close();
  await server?.close();
  rmSync(home, { recursive: true, force: true });
});

describe('infra/app-check.calls.json', () => {
  it('names exactly the model-facing tools with a UI', async () => {
    const { tools } = await client.listTools();
    const modelUi = tools
      .filter((t) => {
        const ui = (t._meta as { ui?: { resourceUri?: string; visibility?: string[] } } | undefined)?.ui;
        return ui?.resourceUri && (!ui.visibility || ui.visibility.includes('model'));
      })
      .map((t) => t.name);
    expect(modelUi.length).toBeGreaterThan(0);
    expect(Object.keys(calls).sort()).toEqual(modelUi.sort());
  });

  it('each call succeeds', async () => {
    for (const [name, args] of Object.entries(calls)) {
      const result = (await client.callTool({ name, arguments: args })) as { isError?: boolean; content: { text?: string }[] };
      expect({ name, isError: result.isError ?? false, text: result.isError ? result.content[0]?.text : undefined }).toEqual({
        name,
        isError: false,
        text: undefined,
      });
    }
  });
});
