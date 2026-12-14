/**
 * UI preference resolution.
 *
 * Precedence: URL (`?ui=briefing&density=compact`) > local storage > defaults.
 * UI preferences are per viewer and per device, so they do not live in the
 * workspace JSON (that file is company data, shared across hosts).
 *
 * Every storage access is guarded and every stored value is type-checked: some
 * MCP hosts render the view in a sandbox where `localStorage` throws or holds
 * stale/hand-edited values. The view must always render.
 */
import type { Density, UiConfig } from './types';

export const UI_STORAGE_KEY = 'founderkit.ui';

export const DEFAULT_UI: UiConfig = { profile: 'classic', density: 'comfortable' };

function defaultStorage(): Storage | null {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

/** Reads only well-typed fields; anything else is ignored instead of crashing the module. */
function readSaved(store: Storage | null): Partial<UiConfig> {
  try {
    const raw: unknown = JSON.parse(store?.getItem(UI_STORAGE_KEY) ?? '{}');
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
    const rec = raw as Record<string, unknown>;
    const out: Partial<UiConfig> = {};
    if (typeof rec.profile === 'string' && rec.profile.trim()) out.profile = rec.profile.trim();
    if (rec.density === 'compact' || rec.density === 'comfortable') out.density = rec.density;
    return out;
  } catch {
    return {};
  }
}

function firstNonEmpty(...values: Array<string | undefined>): string {
  for (const value of values) {
    if (typeof value === 'string' && value.trim()) return value.trim();
  }
  return DEFAULT_UI.profile;
}

export function resolveUiConfig(search: string, store: Storage | null = defaultStorage()): UiConfig {
  const params = new URLSearchParams(search);
  const saved = readSaved(store);
  const densityRaw = params.get('density') ?? saved.density;
  const density: Density = densityRaw === 'compact' ? 'compact' : 'comfortable';
  return {
    profile: firstNonEmpty(params.get('ui') ?? undefined, saved.profile),
    density,
  };
}

export function persistUiConfig(config: UiConfig, store: Storage | null = defaultStorage()): void {
  try {
    store?.setItem(UI_STORAGE_KEY, JSON.stringify({ profile: config.profile, density: config.density }));
  } catch {
    // Storage is a convenience, never a requirement.
  }
}
