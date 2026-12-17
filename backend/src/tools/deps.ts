/**
 * The small dependency bundle every tool module registers against.
 * server.ts builds these once; modules never reach into the store directly.
 */
import type { CallToolResult } from '@modelcontextprotocol/server';
import type { View } from '../summaries';
import type { Investor } from '@founderkit/core';
import type { Section, Store, Workspace } from '../store';
import type { sectionSchemas } from './schemas';

/** The MCP tool result: text for the model, structured state for the view. */
export type ToolResult = CallToolResult;

/** Wraps a workspace snapshot into the tool result the host renders (whole workspace + section revisions). */
export type Payload = (view: View, ws: Workspace, note?: string, extra?: Record<string, unknown>) => ToolResult;

/**
 * What a view save changed. `sections` are sent whole and replace the view's copy. The
 * narrower forms are only safe when the save's `expectedRevision` matched, because then
 * the view's copy of the rest of the section is known to be current:
 * - `investors`: upserted into the pipeline by id;
 * - `patches`: shallow-merged into a section (e.g. the pipeline's target and round name).
 */
export interface Touched {
  sections: readonly Section[];
  investors?: Investor[];
  patches?: Partial<Record<Section, Record<string, unknown>>>;
}

/** The compact result for the view's own saves: the touched sections plus every revision, no whole workspace. */
export type Changes = (view: View, ws: Workspace, touched: Touched, note?: string, extra?: Record<string, unknown>) => ToolResult;

/** An error result the model can read; `structured` gives the view a machine-readable reason. */
export type Fail = (message: string, structured?: Record<string, unknown>) => ToolResult;

/** Apply data that came from the conversation. Real numbers evict the sample workspace. */
export type FromModel = (mutate: (ws: Workspace) => void) => Promise<{ ws: Workspace; note: string }>;

/**
 * The base of a model's what-if (`save: false`): the saved workspace (for the revisions "Keep" is checked
 * against), the copy to change, and the note to show. While the saved workspace is still the bundled sample,
 * the copy is blank: a what-if never takes a number from the sample that it was not given.
 */
export type WhatIfBase = () => Promise<{ saved: Workspace; draft: Workspace; note: string }>;

/** Everything a tool module needs from the composition root. */
export interface ToolDeps {
  store: Store;
  payload: Payload;
  changes: Changes;
  fail: Fail;
  fromModel: FromModel;
  whatIfBase: WhatIfBase;
  /** Section validators used by fk_save_section. */
  sectionSchemas: typeof sectionSchemas;
  /** `_meta.ui` for tools the model calls. */
  ui: { resourceUri: string };
  /** `_meta.ui` for tools only the view calls. */
  appOnly: { resourceUri: string; visibility: ('app' | 'model')[] };
}
