/**
 * Reads a tool result the host passes to the view (`toolresult`): data to show, or an error to say.
 * An error result has `isError: true`, text content and usually no structuredContent; drawing
 * nothing for it left the last good numbers on screen as if they were the answer.
 */
export type ToolResultRead = { kind: 'data'; payload: unknown } | { kind: 'error'; text: string };

export function readToolResult(params: unknown): ToolResultRead {
  const r = (params ?? {}) as { isError?: unknown; content?: unknown; structuredContent?: unknown };
  if (r.isError === true) {
    const parts = Array.isArray(r.content) ? r.content : [];
    const text = parts
      .map((c) => (c && typeof c === 'object' && (c as { type?: unknown }).type === 'text' ? String((c as { text?: unknown }).text ?? '') : ''))
      .join(' ')
      .trim();
    return { kind: 'error', text: text ? `The last FounderKit call failed: ${text}` : 'The last FounderKit call failed.' };
  }
  return { kind: 'data', payload: r.structuredContent };
}
