/**
 * UI preference resolution.
 *
 * Precedence: URL (`?ui=briefing&density=compact`) > local storage > defaults.
 * UI preferences are per viewer and per device, so they do not live in the
 * workspace JSON (that file is company data, shared across hosts).
 *
 * The storage key carries its schema version: `founderkit.ui.v2`. Builds before
 * 2026-12-22 wrote the unversioned `founderkit.ui` key (schema v1). Reading is
 * deterministic across builds:
 * - the current key is read as is;
 * - an older key (`founderkit.ui`, `founderkit.ui.v1`, or any `founderkit.ui.v<n>`
 *   with n < current) is read once, copied to the current key and removed;
 * - a key from a newer or unknown version (`founderkit.ui.v3`, `founderkit.ui.vnext`)
 *   is never read: the caller gets a notice and the defaults, so an older build cannot
 *   misread a newer preference shape.
 *
 * Every storage access is guarded and every stored value is type-checked: some
 * MCP hosts render the view in a sandbox where `localStorage` throws or holds
 * stale/hand-edited values. The view must always render.
 */
import type { Density, UiConfig } from './types';

export const UI_KEY_PREFIX = 'founderkit.ui';
/** Schema version written today. Bump it with the key name when the stored shape changes. */
export const UI_SCHEMA_VERSION = 2;
/** Current storage key: the version is explicit in the key. */
export const UI_STORAGE_KEY = `${UI_KEY_PREFIX}.v${UI_SCHEMA_VERSION}`;
/** Pre-versioning key (schema v1) written by builds before 2026-12-22. */
export const LEGACY_UI_STORAGE_KEY = UI_KEY_PREFIX;
/** An explicit v1 key, accepted as an older version too. */
export const LEGACY_UI_STORAGE_KEY_V1 = `${UI_KEY_PREFIX}.v1`;

export const DEFAULT_UI: UiConfig = { profile: 'classic', density: 'comfortable' };

export type UiConfigSource = 'current' | 'migrated' | 'unsupported' | 'default';

export interface UiConfigState {
  config: UiConfig;
  /** Where the stored preference came from (or why it was left alone). */
  source: UiConfigSource;
  /** A user-facing sentence when a stored preference was migrated or refused; absent otherwise. */
  notice?: string;
}

function defaultStorage(): Storage | null {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

function getItem(store: Storage | null, key: string): string | null {
  try {
    return store?.getItem(key) ?? null;
  } catch {
    return null;
  }
}

function setItem(store: Storage | null, key: string, value: string): boolean {
  try {
    store?.setItem(key, value);
    return true;
  } catch {
    return false;
  }
}

function removeItem(store: Storage | null, key: string): void {
  try {
    store?.removeItem(key);
  } catch {
    // Storage is a convenience, never a requirement.
  }
}

/** Every key in storage, or [] when the store cannot be enumerated (or throws). */
function storageKeys(store: Storage | null): string[] {
  try {
    if (!store || typeof store.length !== 'number' || typeof store.key !== 'function') return [];
    const out: string[] = [];
    for (let i = 0; i < store.length; i++) {
      const key = store.key(i);
      if (typeof key === 'string') out.push(key);
    }
    return out;
  } catch {
    return [];
  }
}

/** Reads only well-typed fields; anything else is ignored instead of crashing the module. */
function parseFields(text: string | null): Partial<UiConfig> {
  try {
    const raw: unknown = JSON.parse(text ?? '{}');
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

const hasFields = (fields: Partial<UiConfig>): boolean => fields.profile !== undefined || fields.density !== undefined;

const VERSION_PREFIX = `${UI_KEY_PREFIX}.v`;

/**
 * Reads the stored preference and reports what happened to it. Never throws.
 * `source`: `current` (read from `founderkit.ui.v2`), `migrated` (copied from an older key),
 * `unsupported` (a newer/unknown version key was present and left unread) or `default`.
 */
export function resolveUiConfigState(search: string, store: Storage | null = defaultStorage()): UiConfigState {
  let saved: Partial<UiConfig> = {};
  let source: UiConfigSource = 'default';
  let notice: string | undefined;

  const currentRaw = getItem(store, UI_STORAGE_KEY);
  if (currentRaw !== null) {
    saved = parseFields(currentRaw);
    source = 'current';
  } else {
    const others = storageKeys(store)
      .filter((key) => key.startsWith(VERSION_PREFIX) && key !== UI_STORAGE_KEY)
      .map((key) => ({ key, suffix: key.slice(VERSION_PREFIX.length) }));
    // A newer, non-canonical or non-numeric version key: leave it untouched and do not guess its shape.
    const unsupported = others.find(({ suffix }) => !/^(0|[1-9]\d*)$/.test(suffix) || Number(suffix) >= UI_SCHEMA_VERSION);
    if (unsupported) {
      source = 'unsupported';
      notice = `Saved layout preference was written by a newer FounderKit version (${unsupported.key}) and was not read; using the defaults.`;
    } else {
      // Older keys, newest first: explicit v1, the pre-versioning key, then any lower v<n>.
      const legacyKeys = [
        LEGACY_UI_STORAGE_KEY_V1,
        LEGACY_UI_STORAGE_KEY,
        ...others.map(({ key }) => key).filter((key) => key !== LEGACY_UI_STORAGE_KEY_V1),
      ];
      for (const key of new Set(legacyKeys)) {
        const raw = getItem(store, key);
        if (raw === null) continue;
        const fields = parseFields(raw);
        if (!hasFields(fields)) {
          // An unusable old value is dropped so it is not read again.
          removeItem(store, key);
          continue;
        }
        saved = fields;
        source = 'migrated';
        notice = `Saved layout preference from an older key (${key}) was moved to ${UI_STORAGE_KEY}.`;
        const migrated: UiConfig = { ...DEFAULT_UI, ...saved };
        // Only remove the old key once the new one is written (a blocked store keeps the old value).
        if (setItem(store, UI_STORAGE_KEY, JSON.stringify({ profile: migrated.profile, density: migrated.density }))) {
          removeItem(store, key);
        }
        break;
      }
    }
  }

  const params = new URLSearchParams(search);
  const densityRaw = params.get('density') ?? saved.density;
  const density: Density = densityRaw === 'compact' ? 'compact' : 'comfortable';
  const profile = firstNonEmpty(params.get('ui') ?? undefined, saved.profile);
  const result: UiConfigState = { config: { profile, density }, source };
  if (notice) result.notice = notice;
  return result;
}

function firstNonEmpty(...values: Array<string | undefined>): string {
  for (const value of values) {
    if (typeof value === 'string' && value.trim()) return value.trim();
  }
  return DEFAULT_UI.profile;
}

export function resolveUiConfig(search: string, store: Storage | null = defaultStorage()): UiConfig {
  return resolveUiConfigState(search, store).config;
}

export function persistUiConfig(config: UiConfig, store: Storage | null = defaultStorage()): void {
  setItem(store, UI_STORAGE_KEY, JSON.stringify({ profile: config.profile, density: config.density }));
}
