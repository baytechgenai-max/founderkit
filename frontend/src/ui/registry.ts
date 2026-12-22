/**
 * Registries are the seam of the pluggable UI.
 *
 * - A view registers itself here; profiles consume whatever is registered.
 * - A profile registers itself here; the composition root cycles through them.
 *
 * Registration is code (this is a bundled single-file app), while the active
 * profile and density are runtime configuration. That split is deliberate:
 * third parties add a module and call `register`, they do not need a plugin
 * loader or a server round-trip.
 *
 * Re-registering an id replaces the earlier entry in place (that is how an override
 * works). In a dev build or under vitest that replacement also logs one console warning
 * per id: a built-in silently shadowed by import order is otherwise hard to debug. The
 * production bundle replaces `import.meta.env.DEV` with `false`, so nothing is logged
 * there.
 */
import type { UiProfile, ViewDefinition } from './types';

/** True in Vite dev and under vitest; replaced by `false` in the production bundle. */
let devWarnings = import.meta.env.DEV === true;

/** Turns replacement warnings on or off. Tests use it to check that production builds stay quiet. */
export function setDevWarnings(enabled: boolean): void {
  devWarnings = enabled;
}

export function devWarningsEnabled(): boolean {
  return devWarnings;
}

function labelOf(item: unknown): string {
  if (item && typeof item === 'object' && typeof (item as { label?: unknown }).label === 'string') {
    return (item as { label: string }).label.trim();
  }
  return '';
}

/**
 * The warning for a registration that replaces an earlier one with the same id.
 * Names the kind, the id, and the labels of the old and new registrations when they have one.
 */
export function replacementWarning(kind: string, id: string, previous: unknown, next?: unknown): string {
  const was = labelOf(previous);
  const now = labelOf(next);
  const detail = was && now && was !== now ? ` (was "${was}", now "${now}")` : was ? ` (was "${was}")` : '';
  return `FounderKit: ${kind} id '${id}' was registered twice; the earlier registration${detail} is replaced.`;
}

/** Insertion-ordered, id-keyed registry. Registering an existing id replaces it in place. */
export class Registry<T extends { id: string }> {
  private readonly items = new Map<string, T>();
  private readonly warned = new Set<string>();

  constructor(readonly kind: string) {}

  register(item: T): void {
    const previous = this.items.get(item.id);
    if (previous && devWarnings && !this.warned.has(item.id)) {
      this.warned.add(item.id);
      console.warn(replacementWarning(this.kind, item.id, previous, item));
    }
    this.items.set(item.id, item);
  }

  get(id: string): T | undefined {
    return this.items.get(id);
  }

  has(id: string): boolean {
    return this.items.has(id);
  }

  list(): T[] {
    return [...this.items.values()];
  }
}

export const viewRegistry = new Registry<ViewDefinition>('view');
export const profileRegistry = new Registry<UiProfile>('profile');
