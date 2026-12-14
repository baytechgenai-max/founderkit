/** founder_dashboard: the all-in-one overview view the founder opens first. */
import type { McpServer } from '@modelcontextprotocol/server';
import { registerAppTool } from '@modelcontextprotocol/ext-apps/server';
import { READ_ONLY } from './annotations';
import type { ToolDeps } from './deps';
import { modelInput } from './schemas';

export function registerDashboardTools(server: McpServer, deps: ToolDeps): void {
  const { store, payload, ui } = deps;

  registerAppTool(
    server,
    'founder_dashboard',
    {
      title: 'Founder dashboard',
      description:
        'Open the founder dashboard: runway, cap table, SaaS metrics and fundraising pipeline at a glance. Use for general questions like "how is my startup doing" or "show my numbers".',
      inputSchema: modelInput({}),
      annotations: READ_ONLY,
      _meta: { ui },
    },
    async () => payload('overview', await store.load()),
  );
}
