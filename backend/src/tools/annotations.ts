/**
 * Tool annotations, in one place so they can be reviewed and tested together
 * (backend/test/server.e2e.test.ts pins every tool's four hints).
 *
 * MCP defaults when a hint is omitted are the most cautious ones: readOnlyHint false,
 * destructiveHint true, idempotentHint false, openWorldHint true, so every hint is written
 * out. FounderKit only ever touches one local JSON file, so every tool is closed-world.
 *
 * destructiveHint follows the strict reading the owner accepted on 2026-12-11
 * (key_decisions/2026-12-11-tool-annotations.md): every tool that can write is destructive,
 * because a saved list given to it replaces the old one. Only the read-only tools are not.
 * key_decisions/2026-12-20-tool-annotations-revisited.md proposes marking OVERWRITE and UPSERT
 * non-destructive (so hosts need not confirm each time a view opens); that waits for the owner.
 */
import type { ToolAnnotations } from '@modelcontextprotocol/server';

/** Reads the workspace, never writes it. */
export const READ_ONLY: ToolAnnotations = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false };

/**
 * Shows a view and saves the given fields over the saved ones (nothing with save=false);
 * repeating the call changes nothing more.
 */
export const OVERWRITE: ToolAnnotations = {
  readOnlyHint: false,
  destructiveHint: true,
  idempotentHint: true,
  openWorldHint: false,
};

/** Creates or updates one record; repeating it refreshes timestamps (or appends again), so not idempotent. */
export const UPSERT: ToolAnnotations = {
  readOnlyHint: false,
  destructiveHint: true,
  idempotentHint: false,
  openWorldHint: false,
};

/** Deletes data the founder cannot get back from FounderKit. */
export const DELETE: ToolAnnotations = {
  readOnlyHint: false,
  destructiveHint: true,
  idempotentHint: true,
  openWorldHint: false,
};

/** Adds rows, or replaces the whole list in replace mode; repeating an append adds the rows again. */
export const IMPORT: ToolAnnotations = {
  readOnlyHint: false,
  destructiveHint: true,
  idempotentHint: false,
  openWorldHint: false,
};
