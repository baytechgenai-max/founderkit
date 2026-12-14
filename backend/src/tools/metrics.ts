/** saas_metrics_scorecard: one month of SaaS numbers, graded. */
import type { McpServer } from '@modelcontextprotocol/server';
import { registerAppTool } from '@modelcontextprotocol/ext-apps/server';
import { z } from 'zod';
import { patchMetrics, sectionRevisions } from '../store';
import type { ToolDeps } from './deps';
import { OVERWRITE } from './annotations';
import { defined, metricsShape, modelInput } from './schemas';

export function registerMetricsTools(server: McpServer, deps: ToolDeps): void {
  const { store, payload, fromModel, ui } = deps;

  registerAppTool(
    server,
    'saas_metrics_scorecard',
    {
      title: 'SaaS metrics scorecard',
      description:
        'Show a graded SaaS scorecard from one month of numbers: burn multiple, LTV:CAC, CAC payback, quick ratio, churn, net revenue retention, magic number. Pass the numbers the founder mentioned; omitted fields keep their saved values. A field never entered is not 0: metrics that need it show no data, so pass 0 when the founder says there was none (no churn, no new customers), and null to clear a number back to not entered. Set save=false to model what the scorecard would look like without changing saved numbers.',
      inputSchema: modelInput({
        ...metricsShape,
        save: z.boolean().optional().describe('Default true. false = what-if only, nothing is saved.'),
      }),
      annotations: OVERWRITE,
      _meta: { ui },
    },
    async ({ save, ...fields }) => {
      const patch = defined(fields);
      if (Object.keys(patch).length === 0) return payload('metrics', await store.load());
      if (save === false) {
        const saved = await store.load();
        const draft = structuredClone(saved);
        patchMetrics(draft.metrics, patch);
        // Revisions of the saved workspace: "Keep" is refused if the metrics changes before it.
        return payload('metrics', draft, 'What-if scenario. Nothing was saved.', { draft: true, revisions: sectionRevisions(saved) });
      }
      const { ws, note } = await fromModel((w) => {
        patchMetrics(w.metrics, patch);
      });
      return payload('metrics', ws, note);
    },
  );
}
