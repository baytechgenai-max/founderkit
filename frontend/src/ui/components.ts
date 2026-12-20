/** Small, dependency-free render helpers shared by every view and profile. */
import { toolbarFor, type ToolbarItem } from './actions';
import { boundFor } from './bounds';
import type { State, UiConfig, UiContext, UiProfile, View, ViewDefinition } from './types';

export const esc = (s: unknown): string => String(s ?? '').replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

export const localIso = (d: Date): string =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

const TONES = new Set(['g-great', 'g-good', 'g-ok', 'g-poor', 'muted']);

/** Only the known tone classes pass; a typo or computed string renders untoned instead of injecting markup. */
export const toneClass = (tone: string | undefined): string => (tone && TONES.has(tone) ? tone : '');

export const tile = (label: string, value: string, sub = '', tone = ''): string =>
  `<div class='tile'><span>${esc(label)}</span><b class='${toneClass(tone)}'>${esc(value)}</b>${sub ? `<small>${esc(sub)}</small>` : ''}</div>`;

/** `value` is the attribute list for the shown value, e.g. `value='12'`. */
const numberField = (section: string, key: string, label: string, value: string, suffix: string, extra = ''): string => {
  const b = boundFor(section, key);
  const range = `${b.min > -1e12 ? ` min='${b.min}'` : ''}${b.max < 1e12 ? ` max='${b.max}'` : ''}`;
  return `<label class='f'><span>${esc(label)}</span><input type='number' step='any'${range} data-s='${esc(section)}' data-k='${esc(key)}'${extra} ${value}><em>${esc(suffix)}</em></label>`;
};

/** A labelled number field. `min`/`max` come from the server's bounds (`bounds.ts`); main.ts clamps to the same. */
export const field = (section: string, key: string, label: string, value: unknown, suffix = ''): string =>
  numberField(section, key, label, `value='${Number(value ?? 0) || 0}'`, suffix);

/**
 * Marks an `optionalField`: emptying it clears the saved value back to "Not entered"
 * (`clearField` in `sync.ts`) instead of being refused as "enter a number".
 */
const CLEARABLE = ` data-clear='1'`;

/**
 * A number field for an input that may be left blank: a value that was never entered shows
 * as an empty field, not as 0, because computeMetrics reads it as "not entered" and gives the
 * metrics that need it no grade (key_decisions/2026-12-12-optimize-calls.md, call 1). Emptying
 * the field clears an entered value back to blank.
 */
export const optionalField = (section: string, key: string, label: string, value: unknown, suffix = ''): string =>
  typeof value === 'number' && Number.isFinite(value)
    ? numberField(section, key, label, `value='${Number(value) || 0}'`, suffix, CLEARABLE)
    : numberField(section, key, label, `value='' placeholder='Not entered'`, suffix, CLEARABLE);


export const list = (items: string[]): string =>
  items.length ? `<ul class='insights'>${items.map((i) => `<li>${esc(i)}</li>`).join('')}</ul>` : '';

/**
 * The status after a save that adopted the sample: the server turned it into the founder's
 * workspace in place (key_decisions/2026-12-11-sample-semantics.md, option C).
 */
export function adoptedStatus(ok?: string): string {
  return `${ok ?? 'Saved'}. This is now your workspace: the numbers were kept, including sample rows you have not changed; delete what does not apply.`;
}

export function banner(s: State, ctx: Pick<UiContext, 'demo'>): string {
  const what = s.draftSection === 'capTable' ? ' on the cap table' : s.draftSection ? ` on the ${s.draftSection}` : '';
  const choices = s.draftSection
    ? ` <button data-act='whatif-keep'>Keep these numbers</button><button data-act='whatif-discard'>Discard what-if</button>`
    : '';
  const draft = s.draft ? `<div class='banner'>What-if scenario${what}. Nothing here is saved yet.${choices}</div>` : '';
  if (s.workspace.isSample) {
    // Outside the demo, the first saved edit adopts the sample (the server sends
    // isSample: false), so this banner only ever shows before that edit.
    const text = ctx.demo
      ? `Sample company: explore freely. Tell the assistant your real numbers to replace it.`
      : `Sample company: explore freely. Your first edit here makes it your workspace and keeps these numbers; telling the assistant your real numbers replaces them. Or <button data-act='fresh'>Start empty</button>`;
    return `<div class='banner'>${text}</div>${draft}`;
  }
  return draft;
}

/** The visual status line. Announcements go through the persistent `#live` region in app.html. */
export function footer(status: string, ctx: Pick<UiContext, 'demo' | 'undoLabel' | 'shareLink' | 'canAsk'>): string {
  const undo = ctx.undoLabel ? `<button data-act='undo' aria-label='Undo: ${esc(ctx.undoLabel)}'>Undo</button>` : '';
  return `<footer><span class='status-line'><span data-status>${esc(status)}</span>${undo}</span><span class='footer-actions'><button data-act='share'>Share a read-only link</button>${ctx.demo || ctx.canAsk === false ? '' : `<button data-act='ask'>Ask for advice on this view</button>`}</span></footer>${ctx.shareLink ? shareBox(ctx.shareLink) : ''}`;
}

/** The read-only link and what sharing it means, in plain words. */
function shareBox(link: string): string {
  return `<section class='share-box' aria-label='Read-only link'>
    <label class='f'><span>Read-only link to these numbers</span><input type='text' id='share-link' readonly value='${esc(link)}'></label>
    <div class='share-actions'><button data-act='share-copy'>Copy link</button><button data-act='share-close'>Close</button></div>
    <p class='muted'>Whoever opens it sees this company's runway, cap table and metrics as they are now, in a copy in their own browser that saves nothing (the FounderKit web demo). The numbers are inside the link, after the #: browsers do not send that part to the website, so they go only where you paste the link. The investor pipeline is left out. Later edits do not change a link already sent.</p>
  </section>`;
}

/** The registered view for `state.view`, or the first one. Every profile should pick its view this way. */
export const activeView = (views: readonly ViewDefinition[], view: View): ViewDefinition | undefined =>
  views.find((v) => v.id === view) ?? views[0];

/** Renders a view, containing a failure to that view instead of blanking the whole screen. */
export function safeRender(view: ViewDefinition, s: State, ctx: UiContext): string {
  try {
    return view.render(s, ctx);
  } catch (err) {
    return `<div class='banner' role='alert'>The ${esc(view.label)} view could not be drawn: ${esc(err instanceof Error ? err.message : String(err))}</div>`;
  }
}

/** Same isolation for the optional brief: a throwing brief is treated as no brief. */
export function safeBrief(view: ViewDefinition, s: State, ctx: UiContext): ReturnType<NonNullable<ViewDefinition['brief']>> {
  try {
    return view.brief?.(s, ctx) ?? null;
  } catch {
    return null;
  }
}

/**
 * Tab row with WAI-ARIA tab semantics inside a navigation landmark. Roving tabindex:
 * only the active tab is in the Tab order; arrows, Home and End move between them.
 * Pair it with `viewPanel()` so the tabs label the content they control.
 */
export function viewNav(views: readonly ViewDefinition[], active: View, chips = false): string {
  const current = activeView(views, active)?.id;
  return `<nav${chips ? " class='chips'" : ''} data-nav aria-label='FounderKit views'><div class='tabs' role='tablist' aria-label='Views'>${views
    .map((v) => {
      const on = v.id === current;
      return `<button role='tab' id='tab-${esc(v.id)}' data-view='${esc(v.id)}' tabindex='${on ? 0 : -1}' aria-selected='${on}'${on ? " class='on'" : ''}>${esc(v.label)}</button>`;
    })
    .join('')}</div></nav>`;
}

/** The main landmark and tab panel around the active view's content. */
export const viewPanel = (view: ViewDefinition | undefined, body: string): string =>
  `<main id='view-main'><div role='tabpanel' id='view-panel'${view ? ` aria-labelledby='tab-${esc(view.id)}'` : ''}>${body}</div></main>`;

/**
 * Buttons registered with `registerToolbarItem()` for the active view (see `actions.ts`).
 * Empty when there are none, so layouts can always include it.
 */
export function viewToolbar(s: State, ctx: UiContext, items: readonly ToolbarItem[] = toolbarFor(s, ctx)): string {
  if (items.length === 0) return '';
  return `<div class='view-tools' role='group' aria-label='Actions for this view'>${items
    .map((i) => `<button data-act='${esc(i.action)}' data-tool='${esc(i.id)}'${i.title ? ` title='${esc(i.title)}'` : ''}>${esc(i.label)}</button>`)
    .join('')}</div>`;
}

/**
 * Layout and density controls. A labelled select scales to any number of profiles and
 * always shows the active one; density is independent and shown even with one layout.
 */
export function uiTools(config: UiConfig, profiles: readonly UiProfile[]): string {
  const current = profiles.some((p) => p.id === config.profile) ? config.profile : profiles[0]?.id;
  const layout =
    profiles.length < 2
      ? ''
      : `<label class='ui-layout'><span>Layout</span><select data-act='ui-profile' title='Choose how the dashboard is laid out'>${profiles
          .map((p) => `<option value='${esc(p.id)}' title='${esc(p.description)}'${p.id === current ? ' selected' : ''}>${esc(p.label)}</option>`)
          .join('')}</select></label>`;
  const compact = config.density === 'compact';
  return `<div class='ui-tools'>${layout}<button data-act='ui-density' aria-pressed='${compact}' title='Tighter spacing'>Compact</button></div>`;
}
