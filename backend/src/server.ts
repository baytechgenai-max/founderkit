/**
 * FounderKit MCP server: composition root.
 *
 * Creates the server, builds the helpers every tool shares (payload, fail, fromModel),
 * hands them to the per-concern tool modules under ./tools/, then registers the
 * prompts and the UI resource the host renders.
 */
import {
  CLIENT_CAPABILITIES_META_KEY,
  McpServer,
  PROTOCOL_VERSION_META_KEY,
  type ClientCapabilities,
  type ServerContext,
} from '@modelcontextprotocol/server';
import { RESOURCE_MIME_TYPE, getUiCapability, registerAppResource } from '@modelcontextprotocol/ext-apps/server';
import { z } from 'zod';
import {
  SAMPLE_COMPANY_NAME,
  SAMPLE_INVESTOR_IDS,
  Store,
  currentMonth,
  emptyWorkspace,
  isoDate,
  sectionRevisions,
  type Section,
  type Workspace,
} from './store';
import { summarize, type UiSupport, type View } from './summaries';
import type { Changes, Fail, Payload, ToolDeps, WhatIfBase } from './tools/deps';
import { sectionSchemas } from './tools/schemas';
import { registerDashboardTools } from './tools/dashboard';
import { registerRunwayTools } from './tools/runway';
import { registerCapTableTools } from './tools/captable';
import { registerMetricsTools } from './tools/metrics';
import { registerPipelineTools } from './tools/pipeline';
import { registerCompanyTools } from './tools/company';
import { registerViewTools } from './tools/view';
import { registerUpdateTools } from './tools/update';
import { registerUpdateExportTools } from './tools/update-export';
import { registerFinancialsTools } from './tools/financials';
import { registerSubscriptionTools } from './tools/subscriptions';
import { registerOcfTools } from './tools/ocf';
import { registerCapTableCsvTools } from './tools/captable-csv';
import { registerFinancialsCsvTools } from './tools/financials-csv';
import { registerSummaryTools } from './tools/summary';
import { registerCofounderTools } from './tools/cofounder';
import { registerGrantTools } from './tools/grants';
import { registerStarterTools } from './tools/starter';
import { registerWorkspaceTools } from './tools/workspace';
export type { View };

export const VERSION = '0.1.0';
export const UI_URI = 'ui://founderkit/app.html';

// ---------------------------------------------------------------------------
// Server
// ---------------------------------------------------------------------------

export interface ServerDeps {
  store: Store;
  /** Returns the bundled single-file HTML view. */
  html: () => Promise<string>;
}

const REPLACED = 'Sample data was replaced with the numbers provided.';
const WHAT_IF = 'What-if scenario. Nothing was saved.';
const WHAT_IF_ON_SAMPLE =
  "The saved workspace is still the sample company, so this starts from blank numbers plus the ones given here; none of the sample's numbers are used.";

/**
 * A blank workspace that keeps what the founder added or named themselves (investors, the round
 * target, a company name, currency and stage) and drops the bundled sample's numbers.
 */
function withoutSample(w: Workspace): Workspace {
  const fresh = emptyWorkspace();
  fresh.pipeline.investors = structuredClone(w.pipeline.investors.filter((i) => !SAMPLE_INVESTOR_IDS.has(i.id)));
  fresh.pipeline.target = w.pipeline.target;
  fresh.pipeline.roundName = w.pipeline.roundName;
  if (w.company.name && w.company.name !== SAMPLE_COMPANY_NAME) fresh.company.name = w.company.name;
  if (w.company.currency) fresh.company.currency = w.company.currency;
  if (w.company.stage) fresh.company.stage = w.company.stage;
  return fresh;
}

/**
 * Whether the host renders FounderKit's view, for the text fallback's last line.
 *
 * - The request's own `_meta` envelope (protocol revision 2026-07-28) wins: capabilities come
 *   with each request there, and a server must not infer them from earlier requests.
 * - A 2026-07-28 request that names its revision but declares no capabilities is treated as a
 *   host without a view (the safe default: the numbers go in the model's reply).
 * - Otherwise the capabilities declared at `initialize` on this connection (stdio, stateful HTTP).
 * - Otherwise unknown: a 2025-era stateless HTTP call, which never sees `initialize`. That keeps
 *   the view wording, as before (key_decisions/2026-12-11-tool-annotations.md, decision 4).
 */
export function uiSupportFor(envelope: Record<string, unknown> | undefined, initialized: ClientCapabilities | undefined): UiSupport {
  const declared = envelope?.[CLIENT_CAPABILITIES_META_KEY];
  if (declared !== null && typeof declared === 'object') return getUiCapability(declared as ClientCapabilities) ? 'yes' : 'no';
  if (envelope?.[PROTOCOL_VERSION_META_KEY] !== undefined) return 'no';
  if (initialized) return getUiCapability(initialized) ? 'yes' : 'no';
  return 'unknown';
}

/** A result's text, rebuilt per request once the request's capabilities are read (see `perRequestText`). */
const REQUEST_TEXT = Symbol('founderkit.requestText');
type TextBuilder = { ui: UiSupport; build: (ui: UiSupport) => string };
type WithBuilder = { [REQUEST_TEXT]?: TextBuilder; content?: unknown };

export function createFounderKitServer({ store, html }: ServerDeps): McpServer {
  const server = new McpServer({ name: 'founderkit', version: VERSION });

  /** The connection-wide answer, from `initialize` (stdio, stateful HTTP); a request's envelope may override it. */
  const uiSupport = (): UiSupport => uiSupportFor(undefined, server.server.getClientCapabilities());

  /**
   * Every tool's result passes through here with its request's context. When the request
   * carried a `_meta` envelope that changes the answer, the text is rebuilt with it. The
   * builder rides on the result under a symbol, so it never reaches the wire.
   */
  const perRequestText = (result: unknown, ctx: ServerContext | undefined): unknown => {
    const r = result as WithBuilder | undefined;
    const builder = r?.[REQUEST_TEXT];
    if (!r || !builder) return result;
    delete r[REQUEST_TEXT];
    const envelope = ctx?.mcpReq?.envelope as Record<string, unknown> | undefined;
    if (!envelope) return result;
    const ui = uiSupportFor(envelope, server.server.getClientCapabilities());
    if (ui === builder.ui || !Array.isArray(r.content) || r.content[0]?.type !== 'text') return result;
    r.content[0] = { type: 'text', text: builder.build(ui) };
    return result;
  };
  const registerTool = server.registerTool.bind(server) as (...args: unknown[]) => unknown;
  server.registerTool = ((name: unknown, config: unknown, handler: (...args: unknown[]) => unknown) =>
    registerTool(name, config, async (...args: unknown[]) =>
      perRequestText(await handler(...args), args[args.length - 1] as ServerContext | undefined),
    )) as unknown as typeof server.registerTool;

  // `dissolution`: the request is a Dissolution Event question (cap_table_modeler's dissolution: true), so the
  // cap table summary leaves out the discount-only SAFE's sale warning (the view filters it too). `exitDate`
  // (cap_table_modeler's exitDate): before a priced round, notes accrue interest to it in the summary too.
  const text = (view: View, ws: Workspace, today: string, note?: string, dissolution = false, exitDate?: string) => {
    const build = (ui: UiSupport) => `${note ? `${note}\n\n` : ''}${summarize(view, ws, today, store.file, ui, { dissolution, ...(exitDate ? { exitDate } : {}) })}`;
    const ui = uiSupport();
    return { content: [{ type: 'text' as const, text: build(ui) }], builder: { ui, build } };
  };
  const withBuilder = <T extends object>(result: T, builder: TextBuilder): T => {
    Object.defineProperty(result, REQUEST_TEXT, { value: builder, enumerable: false, configurable: true });
    return result;
  };

  /**
   * The full result: the whole workspace for the view, plus a revision per section.
   * `extra.revisions` overrides them (a what-if passes the saved workspace's revisions).
   * `extra.rawText: true` makes `note` the whole text (a document the founder hands over, such as a term sheet
   * draft) instead of a note in front of the view's summary; it is not copied into structuredContent.
   */
  const payload: Payload = (view, ws, note, extra = {}) => {
    const today = isoDate();
    if (extra.rawText === true) {
      const { rawText: _raw, ...rest } = extra;
      const raw = note ?? '';
      const ui = uiSupport();
      return withBuilder({
        content: [{ type: 'text' as const, text: raw }],
        structuredContent: {
          view,
          today,
          month: currentMonth(),
          workspace: ws,
          file: store.file,
          revisions: rest.revisions ?? sectionRevisions(ws),
          ...rest,
        },
      }, { ui, build: () => raw });
    }
    const { content, builder } = text(view, ws, today, note, extra.dissolution === true, typeof extra.exitDate === 'string' ? extra.exitDate : undefined);
    return withBuilder({
      content,
      structuredContent: {
        view,
        today,
        month: currentMonth(),
        workspace: ws,
        file: store.file,
        // A what-if passes the saved workspace's revisions; hashing the draft would be wasted work.
        revisions: extra.revisions ?? sectionRevisions(ws),
        ...extra,
      },
    }, builder);
  };

  /**
   * The compact result the view asks for after its own saves (`delta: true`): only the
   * sections the save touched, plus every section's revision so the view can tell when
   * something else changed and reload. The text for the model is the same as `payload`.
   */
  const changes: Changes = (view, ws, touched, note, extra = {}) => {
    const today = isoDate();
    const sections: Partial<Pick<Workspace, Section>> = {};
    for (const s of touched.sections) (sections as Record<Section, unknown>)[s] = ws[s];
    const { content, builder } = text(view, ws, today, note, extra.dissolution === true, typeof extra.exitDate === 'string' ? extra.exitDate : undefined);
    return withBuilder({
      content,
      structuredContent: {
        view,
        today,
        month: currentMonth(),
        file: store.file,
        revisions: sectionRevisions(ws),
        delta: {
          isSample: ws.isSample,
          updatedAt: ws.updatedAt,
          sections,
          ...(touched.patches ? { patches: touched.patches } : {}),
          ...(touched.investors ? { investors: touched.investors } : {}),
        },
        ...extra,
      },
    }, builder);
  };

  const fail: Fail = (message, structured) => ({
    content: [{ type: 'text' as const, text: message }],
    isError: true,
    ...(structured ? { structuredContent: structured } : {}),
  });

  /** Apply data that came from the conversation. Real numbers evict the sample workspace. */
  const fromModel = async (mutate: (ws: Workspace) => void): Promise<{ ws: Workspace; note: string }> => {
    let replaced = false;
    const ws = await store.update((w) => {
      if (w.isSample) {
        Object.assign(w, withoutSample(w));
        replaced = true;
      }
      mutate(w);
    });
    return { ws, note: replaced ? REPLACED : 'Saved.' };
  };

  /**
   * The base of a model's what-if: a copy of the saved workspace, or, while that is still the
   * bundled sample, the same blank workspace a save would start from. A what-if that gives its own
   * holders but no option count must not pick up the sample company's options (audit, 2026-12-17).
   */
  const whatIfBase: WhatIfBase = async () => {
    const saved = await store.load();
    if (!saved.isSample) return { saved, draft: structuredClone(saved), note: WHAT_IF };
    return { saved, draft: withoutSample(saved), note: `${WHAT_IF} ${WHAT_IF_ON_SAMPLE}` };
  };

  const ui = { resourceUri: UI_URI };
  const appOnly = { resourceUri: UI_URI, visibility: ['app' as const] };

  registerAppResource(
    server,
    'FounderKit',
    UI_URI,
    { description: 'Interactive founder dashboard: runway, cap table, SaaS metrics and fundraising pipeline.' },
    async () => ({ contents: [{ uri: UI_URI, mimeType: RESOURCE_MIME_TYPE, text: await html() }] }),
  );

  // ---- Tools the model calls, and tools only the view calls -----------------

  const deps: ToolDeps = { store, payload, changes, fail, fromModel, whatIfBase, sectionSchemas, ui, appOnly };
  registerDashboardTools(server, deps);
  registerRunwayTools(server, deps);
  registerCapTableTools(server, deps);
  registerMetricsTools(server, deps);
  registerPipelineTools(server, deps);
  registerCompanyTools(server, deps);
  registerUpdateTools(server, deps);
  registerUpdateExportTools(server, deps);
  registerFinancialsTools(server, deps);
  registerSubscriptionTools(server, deps);
  registerOcfTools(server, deps);
  registerCapTableCsvTools(server, deps);
  registerFinancialsCsvTools(server, deps);
  registerSummaryTools(server, deps);
  registerCofounderTools(server, deps);
  registerGrantTools(server, deps);
  registerStarterTools(server, deps);
  registerWorkspaceTools(server, deps);
  registerViewTools(server, deps);

  // ---- Prompts (shown in the host's prompt menu) ----------------------------

  const userPrompt = (text: string) => ({ messages: [{ role: 'user' as const, content: { type: 'text' as const, text } }] });

  server.registerPrompt(
    'startup-review',
    {
      title: 'Review my startup',
      description: 'A structured review of runway, cap table, SaaS metrics and fundraising, ending in three actions.',
    },
    async () =>
      userPrompt(
        [
          'Review my startup with FounderKit. Call founder_dashboard first so the interactive view is open, then assess:',
          '1. Runway: months left, burn trend, whether breakeven arrives before cash runs out, and the raise needed for 18 months.',
          '2. Cap table: founders after the current round, what the SAFEs convert into, and what the option pool top-up costs existing holders.',
          '3. SaaS metrics: which graded metrics are poor, and the one fix that would move the most.',
          '4. Fundraising: committed versus target, weighted coverage, stale conversations and overdue next steps.',
          'Finish with the three actions that would improve the company most this month. Use only the numbers in the workspace; if something important is missing, ask for it instead of guessing.',
        ].join('\n'),
      ),
  );

  server.registerPrompt(
    'raise-readiness',
    {
      title: 'Am I ready to raise?',
      description: 'Check whether the numbers and the pipeline support the next round, and what to fix first.',
    },
    async () =>
      userPrompt(
        [
          'Assess whether this startup is ready to raise. Call founder_dashboard, saas_metrics_scorecard and fundraising_pipeline.',
          'Judge: (a) do growth and efficiency metrics support the stage, (b) does runway give at least six months of room to raise, (c) is the pipeline wide enough (most rounds take 50 to 100 conversations) and is committed capital growing, (d) is the cap table clean enough for a new lead.',
          'Then give a short verdict, the three biggest gaps, and a 30-day plan to close them. Mark anything that is a judgment call, and do not invent benchmarks beyond the ones the scorecard shows.',
        ].join('\n'),
      ),
  );

  server.registerPrompt(
    'term-sheet-what-if',
    {
      title: 'Model a term sheet',
      description: 'Compare a term sheet with the saved round without overwriting it.',
      argsSchema: z.object({
        preMoney: z.string().max(20).optional().describe('Pre-money valuation, e.g. 24000000'),
        investment: z.string().max(20).optional().describe('New investment, e.g. 6000000'),
        poolPct: z.string().max(6).optional().describe('Post-round unissued option pool, in percent'),
      }),
    },
    async ({ preMoney, investment, poolPct }) => {
      const terms = [
        preMoney ? `pre-money ${preMoney}` : 'the saved pre-money',
        investment ? `an investment of ${investment}` : 'the saved investment',
        poolPct ? `a post-round option pool of ${poolPct}%` : 'no pool change',
      ].join(', ');
      return userPrompt(
        [
          `Model a term sheet with ${terms}. Call cap_table_modeler with those terms and save=false so the saved round is not overwritten.`,
          'Then compare founder ownership, founder dilution and the new investor percentage with the saved round, and say what the pool top-up costs existing holders.',
          'If a number is missing from both the term sheet and the workspace, ask for it. Do not change any saved data.',
        ].join('\n'),
      );
    },
  );

  server.registerPrompt(
    'compare-term-sheets',
    {
      title: 'Compare term sheets',
      description: 'Which of my term sheets is better for us, where that changes with the sale price, and what to counter with.',
    },
    async () =>
      userPrompt(
        [
          'Help me compare the term sheets I have for my next round. For each one I need: the investor, the pre-money (or post-money) valuation, the amount, the option pool after the round, the liquidation preference multiple, participating or not (and any cap), seniority, and whether it has a pay-to-play provision (if so: which existing holders participate, and whether the others convert to common or to a lesser series). Ask me for anything missing; do not assume a term I did not give.',
          'Then call compare_term_sheets with all of them (save=false unless I say to keep them). If my cap table is not set up, ask for the shareholders, SAFEs and notes and pass them in the same call.',
          'Explain in plain words: the effective pre-money of each (after the option pool top-up), which offer pays the founders the most in which range of sale prices and where that flips, what each differing term costs us, and the counter-offer (the pre-money, or the lower preference, that would make the weaker offer as good) at the sale price I think is likely; ask me for it if I have not said. If my cap table has convertible notes, say what their anti-dilution, MFN or annual compounding does under each offer. Say that this is a planning model, not legal advice, and that terms such as board seats, protective provisions and the new preferred\'s own anti-dilution are not compared.',
        ].join('\n'),
      ),
  );

  server.registerPrompt(
    'investor-update',
    {
      title: 'Write this month\'s investor update',
      description: 'Draft the monthly investor update: the numbers and what changed come from FounderKit, the story from you.',
    },
    async () =>
      userPrompt(
        [
          'Help me write this month\'s investor update. Call investor_update first to open the draft with this month\'s numbers and what changed since the last update I sent.',
          'Then ask me, in one short message, what became of each goal and ask of my last update (quote them: "Last month you said you would ...: did it happen?"), what went well, what went badly, what I will do before the next update and what I need from investors, unless I already told you in this conversation or the text of investor_update says it is answered (when the update for this month is already recorded, the draft starts from it: ask only about what is still without a status, and what I want to change). Turn my answers into follow_up, highlights, lowlights, goals and asks (one short sentence each, my words, no new numbers) and call investor_update with them.',
          'Point out anything in "what investors will notice" that the update does not explain yet, and suggest one sentence for it. When I say I sent it, call investor_update with record=true.',
        ].join('\n'),
      ),
  );

  return server;
}
