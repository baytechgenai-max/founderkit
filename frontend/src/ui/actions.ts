/**
 * Actions and toolbar buttons: the extension seam for interactive views.
 *
 * A view (built in or third party) contributes behaviour by registration, never by
 * editing `main.ts`:
 *
 * - `registerAction({ id, run })`: any element in the view with `data-act='<id>'` runs
 *   it on click (buttons, links) or on change (inputs, selects).
 * - `registerToolbarItem({ id, label, action, views })`: a button in the shell's
 *   toolbar for the listed views (or every view), wired to an action.
 *
 * `main.ts` builds the `ActionApi` (state, saving, tool calls, status, focus, inline
 * errors) and calls `runAction()`. Its own shell actions (`RESERVED_ACTIONS`) are
 * handled first and cannot be replaced.
 */
import { Registry } from './registry';
import type { State, UiContext, View } from './types';

export type StatusTone = 'info' | 'busy' | 'ok' | 'warn' | 'error';

/** What an action can do. Every method is safe in demo mode and in a what-if scenario. */
export interface ActionApi {
  /** The live state. Mutate `state.workspace` and then call `save()` (or `render()` for view-only changes). */
  readonly state: State;
  readonly ctx: UiContext;
  /** The element carrying `data-act`. */
  readonly el: HTMLElement;
  /** `click` for buttons and links, `change` for inputs and selects. */
  readonly trigger: 'click' | 'change';
  /** Saves one workspace section through `fk_save_section`. Refused in a what-if scenario; local only in demo mode. */
  save(section: string, data: Record<string, unknown>, note?: string): void;
  /** Calls a server tool and applies its result. Resolves false on error or in demo mode (nothing is sent). */
  callTool(name: string, args: Record<string, unknown>, opts?: { ok?: string }): Promise<boolean>;
  /** Reloads the saved workspace (the bundled sample in demo mode), keeping the current view. */
  reload(note?: string): Promise<boolean>;
  /** Re-renders on the next task (safe while a click is still in flight). */
  render(): void;
  navigate(view: View, layout?: string): void;
  /** Shows the status line and announces it ("busy" is shown, not announced). */
  setStatus(text: string, tone?: StatusTone): void;
  /** Where focus goes after the next render (a CSS selector inside the view). */
  focusAfterRender(selector: string, select?: boolean): void;
  /** Inline message under a field, linked with `aria-describedby`; `null` clears it. */
  fieldError(target: HTMLElement | string, message: string | null): void;
  /** Sends a message to the chat as the founder (ignored in demo mode). */
  ask(text: string): void;
}

export interface ActionDefinition {
  /** Matches `data-act`. Namespace third-party ids (`kpis:refresh`) to avoid clashes. */
  id: string;
  run(api: ActionApi): void | Promise<void>;
  /**
   * The action changes saved data. While a what-if scenario is on screen it is refused
   * with a notice instead of running. Default false.
   */
  mutates?: boolean;
}

export interface ToolbarItem {
  id: string;
  label: string;
  /** Action id to run on click. */
  action: string;
  /** Tooltip, and the accessible description of the button. */
  title?: string;
  /** Views that show the button; omit for every view. */
  views?: readonly View[];
  /** Hide the button when this returns false. A throw hides it too. */
  when?(state: State, ctx: UiContext): boolean;
}

/** Shell actions owned by `main.ts`. They are dispatched before the registry and cannot be replaced. */
export const RESERVED_ACTIONS: ReadonlySet<string> = new Set([
  'ui-profile',
  'ui-density',
  'ask',
  'sample',
  'fresh',
  'import-csv',
  'import-ocf',
  'ocf-cancel',
  'add-row',
  'del-row',
  'add',
  'undo',
  'add-later',
  'del-later',
  'share',
  'share-copy',
  'share-close',
  'audit-dismiss',
]);

export const actionRegistry = new Registry<ActionDefinition>('action');
export const toolbarRegistry = new Registry<ToolbarItem>('toolbar item');

/**
 * Registers an action. A reserved (shell) id is refused with a console warning, because it
 * would never run. Any other id that is already registered replaces the earlier action; in
 * a dev build or under vitest that logs one warning per id (see `registry.ts`).
 */
export function registerAction(action: ActionDefinition): boolean {
  if (RESERVED_ACTIONS.has(action.id)) {
    console.warn(`FounderKit: action id '${action.id}' is reserved by the shell; pick a namespaced id such as 'myview:${action.id}'.`);
    return false;
  }
  actionRegistry.register(action);
  return true;
}

export function registerToolbarItem(item: ToolbarItem): void {
  toolbarRegistry.register(item);
}

/** Toolbar items for this view, in registration order. */
export function toolbarFor(state: State, ctx: UiContext, items: readonly ToolbarItem[] = toolbarRegistry.list()): ToolbarItem[] {
  return items.filter((item) => {
    if (item.views && !item.views.includes(state.view)) return false;
    try {
      return item.when ? item.when(state, ctx) !== false : true;
    } catch {
      return false;
    }
  });
}

/**
 * Runs a registered action. Returns false when `id` is not registered (the caller
 * then ignores the event). A throw or a rejected promise becomes an error status, so
 * one faulty action never breaks the view.
 */
export function runAction(id: string, api: ActionApi, registry: Registry<ActionDefinition> = actionRegistry): boolean {
  const action = registry.get(id);
  if (!action || RESERVED_ACTIONS.has(id)) return false;
  if (action.mutates && api.state.draft) {
    api.setStatus('What-if scenario: changes are not saved. Keep or discard the scenario first.', 'warn');
    return true;
  }
  const fail = (err: unknown): void =>
    api.setStatus(`That action failed: ${err instanceof Error ? err.message : String(err)}`, 'error');
  try {
    const out = action.run(api);
    if (out && typeof (out as Promise<void>).catch === 'function') (out as Promise<void>).catch(fail);
  } catch (err) {
    fail(err);
  }
  return true;
}
