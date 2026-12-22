/**
 * Registry replacement warnings: a view, a profile or a non-reserved action registered
 * twice replaces the earlier registration and logs one dev warning naming the id and
 * what was replaced. Distinct ids are silent, and production (dev warnings off) is silent.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { actionRegistry, registerAction } from '../src/ui/actions';
import { devWarningsEnabled, profileRegistry, setDevWarnings, viewRegistry } from '../src/ui/registry';
import type { UiProfile, ViewDefinition } from '../src/ui/types';

const view = (id: string, label = id): ViewDefinition => ({ id, label, render: () => `<p>${id}</p>` });
const profile = (id: string, label = id): UiProfile => ({ id, label, description: '', shell: () => '' });

afterEach(() => {
  vi.restoreAllMocks();
  setDevWarnings(true);
});

describe('replacement warnings', () => {
  it('dev warnings are on under vitest', () => {
    expect(devWarningsEnabled()).toBe(true);
  });

  it('warns once when a view id replaces an earlier registration, naming the id and what was replaced', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    viewRegistry.register(view('dup-view', 'First view'));
    expect(warn).not.toHaveBeenCalled();
    viewRegistry.register(view('dup-view', 'Second view'));
    viewRegistry.register(view('dup-view', 'Third view'));
    expect(warn).toHaveBeenCalledOnce();
    const message = String(warn.mock.calls[0]?.[0]);
    expect(message).toContain("view id 'dup-view'");
    expect(message).toContain('was "First view"');
    expect(message).toContain('now "Second view"');
    expect(message).toContain('replaced');
    expect(viewRegistry.get('dup-view')?.label).toBe('Third view');
  });

  it('does not warn for distinct view ids', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    viewRegistry.register(view('fresh-view-a'));
    viewRegistry.register(view('fresh-view-b'));
    expect(warn).not.toHaveBeenCalled();
  });

  it('warns once when a profile id replaces an earlier registration', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    profileRegistry.register(profile('dup-profile', 'Old layout'));
    profileRegistry.register(profile('dup-profile', 'New layout'));
    profileRegistry.register(profile('dup-profile', 'Newer layout'));
    expect(warn).toHaveBeenCalledOnce();
    const message = String(warn.mock.calls[0]?.[0]);
    expect(message).toContain("profile id 'dup-profile'");
    expect(message).toContain('was "Old layout"');
    expect(profileRegistry.get('dup-profile')?.label).toBe('Newer layout');
  });

  it('does not warn for distinct profile ids', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    profileRegistry.register(profile('fresh-profile-a'));
    profileRegistry.register(profile('fresh-profile-b'));
    expect(warn).not.toHaveBeenCalled();
  });

  it('warns once when a non-reserved action id is registered twice and still replaces it', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const first = (): void => undefined;
    const second = (): void => undefined;
    const third = (): void => undefined;
    expect(registerAction({ id: 'dup:action', run: first })).toBe(true);
    expect(warn).not.toHaveBeenCalled();
    expect(registerAction({ id: 'dup:action', run: second })).toBe(true);
    expect(registerAction({ id: 'dup:action', run: third })).toBe(true);
    expect(warn).toHaveBeenCalledOnce();
    const message = String(warn.mock.calls[0]?.[0]);
    expect(message).toContain("action id 'dup:action'");
    expect(message).toContain('replaced');
    expect(actionRegistry.get('dup:action')?.run).toBe(third);
  });

  it('does not warn for distinct action ids', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    registerAction({ id: 'fresh:action-a', run: () => undefined });
    registerAction({ id: 'fresh:action-b', run: () => undefined });
    expect(warn).not.toHaveBeenCalled();
  });

  it('warns once per replaced id, not once overall', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    viewRegistry.register(view('dup-view-one'));
    viewRegistry.register(view('dup-view-one'));
    viewRegistry.register(view('dup-view-two'));
    viewRegistry.register(view('dup-view-two'));
    expect(warn).toHaveBeenCalledTimes(2);
  });

  it('stays silent in production (dev warnings off) while still replacing', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    setDevWarnings(false);
    expect(devWarningsEnabled()).toBe(false);
    viewRegistry.register(view('quiet-view'));
    viewRegistry.register(view('quiet-view', 'Replacement'));
    profileRegistry.register(profile('quiet-profile'));
    profileRegistry.register(profile('quiet-profile', 'Replacement'));
    registerAction({ id: 'quiet:action', run: () => undefined });
    registerAction({ id: 'quiet:action', run: () => undefined });
    expect(warn).not.toHaveBeenCalled();
    expect(viewRegistry.get('quiet-view')?.label).toBe('Replacement');
    expect(profileRegistry.get('quiet-profile')?.label).toBe('Replacement');
  });
});
