/** Error results from the host are shown, not dropped (mcp-app-check "the view does not show an error result"). */
import { describe, expect, it } from 'vitest';
import { readToolResult } from '../src/ui/tool-result';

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
