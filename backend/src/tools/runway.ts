/** runway_simulator: interactive runway and burn simulator. */
import type { McpServer } from '@modelcontextprotocol/server';
import { registerAppTool } from '@modelcontextprotocol/ext-apps/server';
import { z } from 'zod';
import { sectionRevisions } from '../store';
import type { ToolDeps } from './deps';
import { OVERWRITE } from './annotations';
import { defined, modelInput, runwayShape } from './schemas';

export function registerRunwayTools(server: McpServer, deps: ToolDeps): void {
  const { store, payload, fromModel, whatIfBase, ui } = deps;

  registerAppTool(
    server,
    'runway_simulator',
    {
      title: 'Runway simulator',
      description:
        'Show an interactive runway and burn simulator: months of cash left, cash-out date, default alive or dead, hiring and fundraising what-ifs. The cash in the bank includes the cash the company received from option exercises (exercised x strikePrice) on the cap table, so the runway, cash-out month and the raise needed are computed from it. Pass any numbers the founder mentioned; omitted fields keep their saved values. hires, raises and oneOffs each replace the saved list, so include the entries that should stay. Set save=false for a hypothetical that must not overwrite saved numbers.',
      inputSchema: modelInput({
        ...runwayShape,
        save: z.boolean().optional().describe('Default true. false = what-if only, nothing is saved.'),
      }),
      annotations: OVERWRITE,
      _meta: { ui },
    },
    async ({ save, ...fields }) => {
      const patch = defined(fields);
      if (Object.keys(patch).length === 0) return payload('runway', await store.load());
      if (save === false) {
        const { saved, draft, note } = await whatIfBase();
        draft.runway = { ...draft.runway, ...patch };
        // Revisions of the saved workspace: "Keep" is refused if the runway changes before it.
        return payload('runway', draft, note, { draft: true, revisions: sectionRevisions(saved) });
      }
      const { ws, note } = await fromModel((w) => {
        w.runway = { ...w.runway, ...patch };
      });
      return payload('runway', ws, note);
    },
  );
}
