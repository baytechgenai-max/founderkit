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

/**
 * What the view says when its own tool call throws. A chat app can refuse a view's call by policy
 * rather than fail to reach the server: DeepSeek Harness with dsh-mcp-apps refuses by default
 * (`Tool "fk_save_section" is not permitted for this session`) and, under `approve`, once the chat
 * turn is over (`Cannot request approval while agent "…" is idle`). Calling that "Could not reach
 * the server" sent founders to the wrong place; this says what happened and what to do instead.
 */
export function callFailureText(err: unknown): string {
  const message = (err instanceof Error ? err.message : String(err)).trim();
  if (REFUSED.test(message)) {
    return `The chat app did not let this view call FounderKit, so nothing changed (${message}). Ask in the chat instead, or allow this app's tool calls in the chat app's settings (DeepSeek Harness: allowAppToolCalls: allow).`;
  }
  return `Could not reach the server: ${message}`;
}

/** Host refusals, not transport failures (dsh-mcp-apps 0.3.1's wording, read 2026-12-21). */
const REFUSED = /not permitted for this session|cannot request approval|rejected by approval policy|approval request .* was cancelled|approval service is unavailable/i;

/** True when `callFailureText` reads the error as a refusal by the chat app. */
export function isRefusedCall(err: unknown): boolean {
  return REFUSED.test(err instanceof Error ? err.message : String(err));
}
