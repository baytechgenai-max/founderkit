/**
 * Tool annotations, in one place so they can be reviewed and tested together.
 *
 * MCP defaults when a hint is omitted are the most cautious ones: readOnlyHint false,
 * destructiveHint true, idempotentHint false, openWorldHint true. FounderKit only ever
 * touches one local JSON file, so every tool is closed-world.
 *
 * destructiveHint follows the spec text: false means "only additive updates". A tool
 * that overwrites a saved value or replaces a saved list (holders, safes, hires) is
 * therefore marked destructive, even though it only changes what the founder asked it
 * to change. See key_decisions/2026-12-11-tool-annotations.md.
 */
import type { ToolAnnotations } from '@modelcontextprotocol/server';

/** Reads the workspace, never writes it. */
export const READ_ONLY: ToolAnnotations = { readOnlyHint: true, openWorldHint: false };

/** Overwrites saved fields with the given values; repeating the call changes nothing more. */
export const OVERWRITE: ToolAnnotations = {
  readOnlyHint: false,
  destructiveHint: true,
  idempotentHint: true,
  openWorldHint: false,
};

/** Creates or updates one record; repeating it refreshes timestamps, so not idempotent. */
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

/** Adds rows, or replaces the list in replace mode; repeating an append adds the rows again. */
export const IMPORT: ToolAnnotations = {
  readOnlyHint: false,
  destructiveHint: true,
  idempotentHint: false,
  openWorldHint: false,
};
