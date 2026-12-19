/** cap_table_modeler: interactive cap table, SAFE conversion and dilution. */
import type { McpServer } from '@modelcontextprotocol/server';
import { registerAppTool } from '@modelcontextprotocol/ext-apps/server';
import { z } from 'zod';
import { sectionRevisions } from '../store';
import type { ToolDeps } from './deps';
import { OVERWRITE } from './annotations';
import { capTableShape, defined, modelInput } from './schemas';
import { exitLines } from '../summaries';

/** `laterRounds: []` or `notes: []` removes the key, so the file is the same as one that never had them. */
function withPatch<T extends { laterRounds?: unknown[]; notes?: unknown[] }>(saved: T, patch: Record<string, unknown>): T {
  const next = { ...saved, ...patch } as T;
  if (Array.isArray(next.laterRounds) && next.laterRounds.length === 0) delete next.laterRounds;
  if (Array.isArray(next.notes) && next.notes.length === 0) delete next.notes;
  return next;
}

export function registerCapTableTools(server: McpServer, deps: ToolDeps): void {
  const { store, payload, fromModel, whatIfBase, ui } = deps;

  registerAppTool(
    server,
    'cap_table_modeler',
    {
      title: 'Cap table and dilution modeler',
      description:
        'Show an interactive cap table: current ownership, SAFE conversion (post-money and pre-money, caps and discounts), convertible notes (simple interest to the round\'s closeDate, pre-money cap, discount, maturity), a priced round with option pool top-up, pro rata rights (proRataPct on holders, SAFEs, notes and rounds), founder dilution and exit payouts through the liquidation waterfall (preferences, participation, seniority). Pass exitValue to answer "what do we each get if we sell for X". Pass holders, SAFEs, notes or round terms the founder mentioned; omitted fields keep their saved values. holders, safes and notes each replace the saved list, so include the entries that should stay. Set save=false for a hypothetical term sheet.',
      inputSchema: modelInput({
        ...capTableShape,
        save: z.boolean().optional().describe('Default true. false = what-if only, nothing is saved.'),
        exitValue: z
          .number()
          .min(0)
          .max(1e15)
          .optional()
          .describe('A sale price to split through the liquidation waterfall (who gets what). Not saved.'),
      }),
      annotations: OVERWRITE,
      _meta: { ui },
    },
    async ({ save, exitValue, ...fields }) => {
      const patch = defined(fields);
      // An exit value is a question about the numbers, not a change: the waterfall goes first in
      // the text, and the view's exit field shows the same value.
      const exit = (ws: Parameters<typeof exitLines>[0], note?: string) => {
        const lines = exitValue === undefined ? [] : exitLines(ws, exitValue);
        return [lines.join('\n'), note].filter(Boolean).join('\n\n') || undefined;
      };
      const extra = exitValue === undefined ? {} : { exitValue };
      if (Object.keys(patch).length === 0) {
        const ws = await store.load();
        return payload('captable', ws, exit(ws), extra);
      }
      if (save === false) {
        const { saved, draft, note } = await whatIfBase();
        draft.capTable = withPatch(draft.capTable, patch);
        // Revisions of the saved workspace: "Keep" is refused if the capTable changes before it.
        return payload('captable', draft, exit(draft, note), {
          draft: true,
          revisions: sectionRevisions(saved),
          ...extra,
        });
      }
      const { ws, note } = await fromModel((w) => {
        w.capTable = withPatch(w.capTable, patch);
      });
      return payload('captable', ws, exit(ws, note), extra);
    },
  );
}
