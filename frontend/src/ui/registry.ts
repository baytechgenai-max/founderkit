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
 */
import type { UiProfile, ViewDefinition } from './types';

/** Insertion-ordered, id-keyed registry. Registering an existing id replaces it in place. */
export class Registry<T extends { id: string }> {
  private readonly items = new Map<string, T>();

  register(item: T): void {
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

export const viewRegistry = new Registry<ViewDefinition>();
export const profileRegistry = new Registry<UiProfile>();
