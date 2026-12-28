/**
 * What-if scenarios: Keep or Discard.
 *
 * A model tool called with `save: false` returns a workspace with one section changed
 * and `draft: true`. The view shows it read-only. These two actions finish the loop
 * with the existing view-only tools, no new server support:
 *
 * - Keep: `fk_save_section` with the whole changed section (the tools validate it like
 *   any view edit), and `expectedRevision` set to the saved section's revision when the
 *   what-if was made. If the section was saved elsewhere since (another chat, another
 *   window, a hand edit), the server refuses instead of overwriting it, and the refusal
 *   is shown like any other. The response ends the scenario.
 * - Discard: `fk_get_state`, which shows the saved workspace again.
 *
 * Registered through the action registry like any third-party action; the banner in
 * `components.ts` shows the buttons.
 */
import { registerAction } from './actions';
import type { DraftSection, KnownView } from './types';

const LABELS: Record<DraftSection, string> = { runway: 'runway', capTable: 'cap table', metrics: 'metrics' };
const KNOWN_VIEWS: readonly KnownView[] = ['overview', 'runway', 'captable', 'metrics', 'pipeline'];

/** The draft's section from the `view` the server sent with it. */
export function draftSectionFor(view: unknown): DraftSection | undefined {
  return view === 'runway' ? 'runway' : view === 'captable' ? 'capTable' : view === 'metrics' ? 'metrics' : undefined;
}

registerAction({
  id: 'whatif-keep',
  async run(a) {
    const s = a.state;
    const section = s.draftSection;
    if (!s.draft || !section) return;
    const label = LABELS[section];
    if (a.ctx.demo) {
      s.draft = false;
      s.draftSection = undefined;
      a.render();
      a.setStatus(`Kept the what-if ${label} numbers (demo, not saved).`, 'ok');
      return;
    }
    const data = structuredClone(s.workspace[section]) as unknown as Record<string, unknown>;
    const view = (KNOWN_VIEWS as readonly string[]).includes(s.view) ? s.view : undefined;
    const expectedRevision = s.revisions?.[section];
    await a.callTool(
      'fk_save_section',
      // `delta: false`: the draft can be a blank example company (starter_scenarios) or have the sample's numbers
      // dropped (a sample what-if), so a compact reply (only this section) merged into it would blank every other
      // view until a reload. The whole saved workspace replaces the draft in the view.
      { section, data, ...(view ? { view } : {}), ...(expectedRevision ? { expectedRevision } : {}), delta: false },
      { ok: `Kept the what-if ${label} numbers. Saved.` },
    );
  },
});

registerAction({
  id: 'whatif-discard',
  async run(a) {
    if (!a.state.draft) return;
    await a.reload('Discarded the what-if. Showing your saved numbers.');
  },
});
