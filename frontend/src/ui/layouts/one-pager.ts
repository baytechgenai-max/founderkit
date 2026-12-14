/**
 * One-pager: every section's brief on a single page, in tab order, with no tabs and no
 * editors. Made for a weekly look, a screenshot or a printout (print CSS hides the
 * controls). Each section links to its full view in the classic layout through the
 * `data-view` + `data-ui` contract, so the page is a summary, never a dead end.
 *
 * Added through the documented path: this module plus one entry in `profiles.ts`.
 */
import { banner, esc, footer, safeBrief, tile, uiTools } from '../components';
import type { ShellInput, UiProfile } from '../types';

export const onePagerProfile: UiProfile = {
  id: 'one-pager',
  label: 'One-pager',
  description: 'Every summary on one compact, printable page.',
  shell({ state, ctx, views, status, profiles }: ShellInput): string {
    const sections = views
      .map((view) => {
        const brief = safeBrief(view, state, ctx);
        if (!brief) return '';
        const id = `op-${esc(view.id)}`;
        const stats = brief.stats.length
          ? `<div class='tiles brief'>${brief.stats.map((x) => tile(x.label, x.value, x.sub ?? '', x.tone ?? '')).join('')}</div>`
          : '';
        return `<section class='op-section' aria-labelledby='${id}'>
          <div class='op-head'><h2 id='${id}'>${esc(view.label)}</h2>
            <button class='op-open' data-view='${esc(view.id)}' data-ui='classic' aria-label='Open the full ${esc(view.label.toLowerCase())} view'>Open</button></div>
          <p class='brief-head'><b>${esc(brief.headline)}</b>${brief.sub ? ` <span class='muted'>${esc(brief.sub)}</span>` : ''}</p>
          ${stats}
        </section>`;
      })
      .join('');
    const body = sections || `<p class='muted'>No registered view offers a summary yet.</p>`;
    return `<header><div class='title'><h1>${esc(state.workspace.company.name)}</h1><small class='muted'>One-pager as of ${esc(state.today)}</small></div>
      ${uiTools(ctx.config, profiles)}</header>
      ${banner(state, ctx)}<main id='view-main'>${body}</main>${footer(status, ctx)}`;
  },
};
