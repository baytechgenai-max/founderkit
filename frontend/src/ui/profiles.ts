/**
 * Built-in layouts. A profile is the switchable outer layer: it owns the
 * header, navigation, banners and footer, and decides how the registered
 * views are presented. It never reaches into a view's internals.
 *
 * To add a layout: write a module that exports a `UiProfile` (see
 * `layouts/one-pager.ts`) and add it to `builtInProfiles` below. The array order
 * is the order of the layout menu.
 */
import { activeView, banner, esc, footer, safeBrief, safeRender, tile, uiTools, viewNav, viewPanel, viewToolbar } from './components';
import { onePagerProfile } from './layouts/one-pager';
import { profileRegistry } from './registry';
import type { UiProfile } from './types';

export const classicProfile: UiProfile = {
  id: 'classic',
  label: 'Classic',
  description: 'Tabs along the top; every section one click away.',
  shell({ state, ctx, views, status, profiles }) {
    const active = activeView(views, state.view);
    const body = active ? safeRender(active, state, ctx) : `<p class='muted'>No view registered.</p>`;
    return `<header><h1>${esc(state.workspace.company.name)}</h1>
      <div class='head-tools'>${viewNav(views, state.view)}${uiTools(ctx.config, profiles)}</div></header>
      ${banner(state, ctx)}${viewPanel(active, viewToolbar(state, ctx) + body)}${footer(status, ctx)}`;
  },
};

export const briefingProfile: UiProfile = {
  id: 'briefing',
  label: 'Briefing',
  description: 'A short brief first; the full view unfolds underneath.',
  shell({ state, ctx, views, status, profiles }) {
    const active = activeView(views, state.view);
    if (!active) return `<p class='muted'>No view registered.</p>${footer(status, ctx)}`;
    const brief = safeBrief(active, state, ctx);
    const head = brief
      ? `<p class='brief-head'><b>${esc(brief.headline)}</b>${brief.sub ? ` <span class='muted'>${esc(brief.sub)}</span>` : ''}</p>`
      : '';
    const stats =
      brief && brief.stats.length
        ? `<div class='tiles brief'>${brief.stats.map((x) => tile(x.label, x.value, x.sub ?? '', x.tone ?? '')).join('')}</div>`
        : '';
    const body = safeRender(active, state, ctx);
    // A brief with no stats means the section is not set up: open the editors instead of hiding them.
    const content = brief
      ? `${head}${stats}<details class='detail full-view' data-keep='full-view'${brief.stats.length ? '' : ' open'}><summary>Full ${esc(active.label.toLowerCase())} view</summary>${body}</details>`
      : `${head}${body}`;
    return `<header><div class='title'><small class='muted'>${esc(state.workspace.company.name)}</small><h1>${esc(active.label)}</h1></div>
      ${uiTools(ctx.config, profiles)}</header>
      ${viewNav(views, state.view, true)}
      ${banner(state, ctx)}${viewPanel(active, viewToolbar(state, ctx) + content)}${footer(status, ctx)}`;
  },
};

const builtInProfiles: UiProfile[] = [classicProfile, briefingProfile, onePagerProfile];

for (const profile of builtInProfiles) profileRegistry.register(profile);

export { onePagerProfile };
