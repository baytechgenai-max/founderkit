/**
 * starter_scenarios: named, ready-to-run what-if scenarios a founder can load in one call to see what
 * FounderKit does. With no id it lists the scenarios by name (id, section, what it shows, the question it
 * answers, what to try); with an id it loads that scenario as an unsaved what-if draft and opens its view
 * (cap table, runway or metrics), where the view's Keep / Discard banner saves or drops that section.
 *
 * The scenario data is `starterScenarios` in `@founderkit/core`; every number shown is computed by the same
 * models as the saved workspace (the view and the text summary). Nothing is saved and no saved number is used:
 * the draft is a blank workspace holding the scenario's one section (an example company, USD); the saved
 * workspace is loaded only for its section revisions (what Keep checks against).
 */
import type { McpServer } from '@modelcontextprotocol/server';
import { registerAppTool } from '@modelcontextprotocol/ext-apps/server';
import { STARTER_SCENARIO_IDS, starterScenario, starterScenarioInfo } from '@founderkit/core';
import { emptyWorkspace, sectionRevisions } from '../store';
import { starterScenarioNote, starterScenarioView, starterScenariosReport } from '../summaries';
import { READ_ONLY } from './annotations';
import type { ToolDeps } from './deps';
import { starterScenariosSchema } from './schemas';

export function registerStarterTools(server: McpServer, deps: ToolDeps): void {
  const { store, payload, fail, ui } = deps;

  registerAppTool(
    server,
    'starter_scenarios',
    {
      title: 'Starter scenarios: ready-made what-ifs',
      description:
        'Ready-to-run what-if scenarios to show what FounderKit does, with no setup. Call with no id to list them by name (id, section, what it shows, the question it answers, what to try); call with an id to load one as an unsaved what-if draft and open its view, where the founder can explore it and press Keep to save that section or Discard. The scenarios: "seed-round" (Seed round at $24M pre: a $6M seed at $24M pre with a 10% option pool top-up, one converting post-money SAFE and two founders; cap table view), "safe-conversion" (SAFE converting in a seed: two post-money SAFEs in a $4M seed at $12M pre, the $500K at an $8M cap binding at its cap and the $1M at a $12M cap with a 20% discount at its discount), "two-round-path" (Seed now, Series A later: a $4M seed at $16M pre then a $10M Series A at $40M pre, and the founders\' dilution), "hire-two-engineers" (Hiring two engineers: two senior engineers at $16K a month each starting in months 2 and 4, and what they do to runway; runway view), "bridge-raise" (Bridge round extends runway: one hire plus a $1.5M bridge in month 4), "saas-scorecard" (SaaS metrics scorecard: one month of $50K MRR, growth, churn and CAC numbers; metrics view). Each scenario is one complete workspace section for an example company (USD); every number shown is computed by the same models as the saved workspace (computeCapTable, simulateRunway, computeMetrics). Nothing is saved and no saved number is used: the draft is a blank workspace holding only the scenario\'s section, and the saved workspace is loaded only for its section revisions (what Keep checks against). The result carries draft: true, the saved workspace\'s revisions and the scenario, and the view shows it as an unsaved what-if. Text: the list, or the scenario\'s note followed by the view\'s summary of the draft. structuredContent: listing is { scenarios: [{ id, name, section, summary, question, tryThis }] }; loaded is { scenario: { id, name, section, summary, question, tryThis }, draft: true } plus the whole draft workspace and revisions. An unknown id is an error naming the available ids. Read-only (no save field).',
      inputSchema: starterScenariosSchema,
      annotations: READ_ONLY,
      _meta: { ui },
    },
    async ({ id }) => {
      if (id === undefined) {
        const ws = await store.load();
        const report = starterScenariosReport();
        return payload('overview', ws, report.lines.join('\n'), { rawText: true, scenarios: report.scenarios });
      }
      const sc = starterScenario(id);
      if (!sc) {
        return fail(
          `Unknown starter scenario "${id.trim()}". The starter scenarios are: ${STARTER_SCENARIO_IDS.join(', ')}. Call starter_scenarios with no id to see what each one shows.`,
        );
      }
      const saved = await store.load();
      // A blank workspace holding the scenario's one section: an example company, so no saved or sample number
      // mixes into what the scenario shows. Keep in the view saves that section over the saved one.
      const draft = emptyWorkspace();
      if (sc.section === 'capTable') draft.capTable = sc.data;
      else if (sc.section === 'runway') draft.runway = sc.data;
      else draft.metrics = sc.data;
      return payload(starterScenarioView(sc.section), draft, starterScenarioNote(sc), {
        draft: true,
        revisions: sectionRevisions(saved),
        scenario: starterScenarioInfo(sc),
      });
    },
  );
}
