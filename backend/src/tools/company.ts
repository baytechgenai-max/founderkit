/** Company identity and lifecycle: profile, reset. */
import type { McpServer } from '@modelcontextprotocol/server';
import { registerAppTool } from '@modelcontextprotocol/ext-apps/server';
import { z } from 'zod';
import { emptyWorkspace, sampleWorkspace } from '../store';
import type { ToolDeps } from './deps';
import { DELETE, OVERWRITE } from './annotations';
import { companyShape, defined, modelInput } from './schemas';

export function registerCompanyTools(server: McpServer, deps: ToolDeps): void {
  const { store, payload, ui } = deps;

  registerAppTool(
    server,
    'set_company_profile',
    {
      title: 'Set company profile',
      description: 'Set the company name, reporting currency and stage used across every FounderKit view.',
      inputSchema: modelInput(companyShape),
      annotations: OVERWRITE,
      _meta: { ui },
    },
    async (fields) => {
      const patch = defined(fields);
      if (Object.keys(patch).length === 0) return payload('overview', await store.load());
      // Naming the company is identity data, not a set of financial numbers.
      const ws = await store.update((w) => {
        w.company = { ...w.company, ...patch };
      });
      return payload('overview', ws, 'Saved.');
    },
  );

  registerAppTool(
    server,
    'reset_workspace',
    {
      title: 'Reset workspace',
      description:
        'Replace the whole FounderKit workspace with an empty one (mode "empty") or with the bundled sample company (mode "sample"). This deletes saved numbers, so only call it when the founder explicitly asks.',
      inputSchema: modelInput({ mode: z.enum(['empty', 'sample']) }),
      annotations: DELETE,
      _meta: { ui },
    },
    async ({ mode }) => {
      const ws = await store.update((w) => {
        Object.assign(w, mode === 'sample' ? sampleWorkspace() : emptyWorkspace());
      });
      return payload('overview', ws, mode === 'sample' ? 'Loaded the sample company.' : 'Started an empty workspace.');
    },
  );
}
