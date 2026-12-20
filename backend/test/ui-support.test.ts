/** uiSupportFor: which capabilities decide the text fallback's last line, request by request. */
import { describe, expect, it } from 'vitest';
import { uiSupportFor } from '../src/server';

const CAPS = 'io.modelcontextprotocol/clientCapabilities';
const VERSION = 'io.modelcontextprotocol/protocolVersion';
const UI = { extensions: { 'io.modelcontextprotocol/ui': { mimeTypes: ['text/html;profile=mcp-app'] } } };

describe('uiSupportFor', () => {
  it('reads the 2026-07-28 envelope first', () => {
    expect(uiSupportFor({ [VERSION]: '2026-07-28', [CAPS]: UI }, undefined)).toBe('yes');
    expect(uiSupportFor({ [VERSION]: '2026-07-28', [CAPS]: {} }, undefined)).toBe('no');
  });

  it('lets the envelope override what initialize declared on the connection', () => {
    expect(uiSupportFor({ [CAPS]: {} }, UI)).toBe('no');
    expect(uiSupportFor({ [CAPS]: UI }, {})).toBe('yes');
  });

  it('treats a 2026-07-28 request without capabilities as a host without a view (safe default)', () => {
    expect(uiSupportFor({ [VERSION]: '2026-07-28' }, undefined)).toBe('no');
    expect(uiSupportFor({ [VERSION]: '2026-07-28', [CAPS]: null }, undefined)).toBe('no');
    // Never inferred from an earlier initialize either.
    expect(uiSupportFor({ [VERSION]: '2026-07-28' }, UI)).toBe('no');
  });

  it('falls back to initialize when there is no envelope (stdio, stateful HTTP): unchanged', () => {
    expect(uiSupportFor(undefined, UI)).toBe('yes');
    expect(uiSupportFor(undefined, {})).toBe('no');
    expect(uiSupportFor({ traceparent: 'x' }, {})).toBe('no');
  });

  it('is unknown with neither (2025-era stateless HTTP), which keeps the view wording as before', () => {
    expect(uiSupportFor(undefined, undefined)).toBe('unknown');
    expect(uiSupportFor({}, undefined)).toBe('unknown');
  });
});
