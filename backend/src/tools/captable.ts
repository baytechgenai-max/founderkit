/** cap_table_modeler: interactive cap table, SAFE conversion and dilution. */
import type { McpServer } from '@modelcontextprotocol/server';
import { registerAppTool } from '@modelcontextprotocol/ext-apps/server';
import { z } from 'zod';
import { sectionRevisions } from '../store';
import type { ToolDeps } from './deps';
import { OVERWRITE } from './annotations';
import { capTableShape, defined, modelInput } from './schemas';

export function registerCapTableTools(server: McpServer, deps: ToolDeps): void {
  const { store, payload, fromModel, ui } = deps;

  registerAppTool(
    server,
    'cap_table_modeler',
    {
      title: 'Cap table and dilution modeler',
      description:
        'Show an interactive cap table: current ownership, SAFE conversion (post-money and pre-money, caps and discounts), a priced round with option pool top-up, founder dilution and exit payouts. Pass holders, SAFEs or round terms the founder mentioned; omitted fields keep their saved values. holders and safes each replace the saved list, so include the entries that should stay. Set save=false for a hypothetical term sheet.',
      inputSchema: modelInput({
        ...capTableShape,
        save: z.boolean().optional().describe('Default true. false = what-if only, nothing is saved.'),
      }),
      annotations: OVERWRITE,
      _meta: { ui },
    },
    async ({ save, ...fields }) => {
      const patch = defined(fields);
      if (Object.keys(patch).length === 0) return payload('captable', await store.load());
      if (save === false) {
        const saved = await store.load();
        const draft = structuredClone(saved);
        draft.capTable = { ...draft.capTable, ...patch };
        // Revisions of the saved workspace: "Keep" is refused if the capTable changes before it.
        return payload('captable', draft, 'What-if scenario. Nothing was saved.', { draft: true, revisions: sectionRevisions(saved) });
      }
      const { ws, note } = await fromModel((w) => {
        w.capTable = { ...w.capTable, ...patch };
      });
      return payload('captable', ws, note);
    },
  );
}
