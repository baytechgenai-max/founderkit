/** Error results from the host are shown, not dropped (mcp-app-check "the view does not show an error result"). */
import { describe, expect, it } from 'vitest';
import { callFailureText, isRefusedCall, readToolResult } from '../src/ui/tool-result';

describe('readToolResult', () => {
  it('turns an error result into its text', () => {
    expect(readToolResult({ isError: true, content: [{ type: 'text', text: 'Invalid arguments: cash: too big' }] })).toEqual({
      kind: 'error',
      text: 'The last FounderKit call failed: Invalid arguments: cash: too big',
    });
    expect(readToolResult({ isError: true, content: [] })).toEqual({ kind: 'error', text: 'The last FounderKit call failed.' });
    expect(readToolResult({ isError: true, content: [{ type: 'image', data: 'x' }, { type: 'text', text: 'Nope.' }] })).toMatchObject({ text: 'The last FounderKit call failed: Nope.' });
  });

  it('passes data results through', () => {
    const payload = { view: 'overview' };
    expect(readToolResult({ content: [{ type: 'text', text: 'ok' }], structuredContent: payload })).toEqual({ kind: 'data', payload });
    expect(readToolResult(undefined)).toEqual({ kind: 'data', payload: undefined });
  });
});

/** dsh-mcp-apps 0.3.1's refusals, as seen in DeepSeek Harness on 2026-12-21 (infra/dsh-check.mjs). */
describe('callFailureText', () => {
  it('says a refusal by the chat app is one, with what to do, instead of "Could not reach the server"', () => {
    for (const message of [
      'Tool "fk_save_section" is not permitted for this session',
      'Cannot request approval while agent "session-90ac0ad2" is idle',
      'Tool call "fk_save_section" was rejected by approval policy (denied)',
      'Approval request for tool "fk_save_section" was cancelled',
      'Approval service is unavailable for tool "fk_save_section"',
    ]) {
      const text = callFailureText(new Error(message));
      expect(isRefusedCall(new Error(message))).toBe(true);
      expect(text).toContain('The chat app did not let this view call FounderKit, so nothing changed');
      expect(text).toContain(message);
      expect(text).toContain('allowAppToolCalls: allow');
      expect(text).not.toContain('Could not reach the server');
    }
  });

  it('keeps "Could not reach the server" for everything else', () => {
    expect(callFailureText(new Error('fetch failed'))).toBe('Could not reach the server: fetch failed');
    expect(callFailureText('Request timed out')).toBe('Could not reach the server: Request timed out');
    expect(isRefusedCall(new Error('MCP error -32001: Request timed out'))).toBe(false);
  });
});
