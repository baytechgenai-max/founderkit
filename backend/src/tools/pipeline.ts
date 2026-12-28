/**
 * Fundraising pipeline: the investor board, and upsert/remove of investors.
 * upsertInvestor is shared with the view-only tools (fk_save_investor).
 */
import type { McpServer } from '@modelcontextprotocol/server';
import { registerAppTool } from '@modelcontextprotocol/ext-apps/server';
import { z } from 'zod';
import { STAGE_LABELS, type Investor, type Stage } from '@founderkit/core';
import { isoDate, newId, type Workspace } from '../store';
import type { ToolDeps } from './deps';
import { DELETE, OVERWRITE, UPSERT } from './annotations';
import { defined, investorShape, modelInput, pipelineMetaShape } from './schemas';

/** Thrown inside a store update that turns out to have nothing to do, so nothing is written. */
class NothingToRemove extends Error {}

export function upsertInvestor(w: Workspace, args: z.infer<z.ZodObject<typeof investorShape>>): Investor {
  const today = isoDate();
  const now = new Date().toISOString();
  const list = w.pipeline.investors;
  const wanted = args.name.trim().toLowerCase();
  let inv = args.id ? list.find((i) => i.id === args.id) : undefined;
  inv ??= list.find((i) => i.name.trim().toLowerCase() === wanted);
  if (!inv) {
    const stage: Stage = args.stage ?? 'target';
    inv = { id: newId('inv'), name: args.name.trim(), stage, createdAt: now };
    if (stage !== 'target') inv.lastContact = today;
    list.push(inv);
  } else if (args.stage && args.stage !== inv.stage && args.stage !== 'target') {
    inv.lastContact = today;
  }
  inv.name = args.name.trim();
  if (args.stage) inv.stage = args.stage;
  if (args.firm !== undefined) inv.firm = args.firm;
  if (args.checkSize !== undefined) inv.checkSize = args.checkSize;
  if (args.nextStep !== undefined) inv.nextStep = args.nextStep;
  if (args.nextStepBy !== undefined) inv.nextStepBy = args.nextStepBy;
  if (args.notes !== undefined) inv.notes = args.notes;
  if (args.intro !== undefined) inv.intro = args.intro;
  if (args.lastContact) inv.lastContact = args.lastContact;
  inv.updatedAt = now;
  return inv;
}

export function registerPipelineTools(server: McpServer, deps: ToolDeps): void {
  const { store, payload, fail, fromModel, ui } = deps;

  registerAppTool(
    server,
    'fundraising_pipeline',
    {
      title: 'Fundraising pipeline',
      description:
        'Show the investor pipeline as a board: stages from target to committed, committed versus target, weighted coverage and stale conversations that need a follow-up. Optionally set the round target or name.',
      inputSchema: modelInput(pipelineMetaShape),
      annotations: OVERWRITE,
      _meta: { ui },
    },
    async (fields) => {
      const patch = defined(fields);
      if (Object.keys(patch).length === 0) return payload('pipeline', await store.load());
      const { ws, note } = await fromModel((w) => {
        if (patch.target !== undefined) w.pipeline.target = patch.target && patch.target > 0 ? patch.target : null;
        if (patch.roundName !== undefined) w.pipeline.roundName = patch.roundName;
      });
      return payload('pipeline', ws, note);
    },
  );

  registerAppTool(
    server,
    'upsert_investor',
    {
      title: 'Add or update an investor',
      description:
        'Add an investor to the fundraising pipeline or update one (matched by id, else by name). Use when the founder reports investor activity, e.g. "met Priya at Northwind today, she wants the data room" or "Harbor committed 750k", and capture promised deadlines with nextStep and nextStepBy (YYYY-MM-DD).',
      inputSchema: modelInput(investorShape),
      annotations: UPSERT,
      _meta: { ui },
    },
    async (args) => {
      let saved: Investor | undefined;
      // Investor updates are CRM data, not financial numbers: applying them must not wipe the sample.
      const ws = await store.update((w) => {
        saved = upsertInvestor(w, args);
      });
      const what = saved ? `${saved.name} is now at stage "${STAGE_LABELS[saved.stage]}".` : '';
      return payload('pipeline', ws, `Saved. ${what}`.trim(), { focusInvestor: saved?.id });
    },
  );

  registerAppTool(
    server,
    'remove_investor',
    {
      title: 'Remove an investor',
      description: 'Remove an investor from the fundraising pipeline by id or exact name. Prefer moving them to the "passed" stage, which keeps the history.',
      inputSchema: modelInput({ id: z.string().max(60).optional(), name: z.string().max(80).optional() }),
      annotations: DELETE,
      _meta: { ui },
    },
    async ({ id, name }) => {
      if (!id && !name) return fail('Pass an investor id or name.');
      // Read first: an unmatched removal must not write (the refusal says "Nothing was removed", and a save
      // would create or rewrite workspace.json, bumping updatedAt, for a removal that removed nothing).
      let removed = 0;
      const ws = await store.update((w) => {
        const wanted = name?.trim().toLowerCase();
        const before = w.pipeline.investors.length;
        const kept = w.pipeline.investors.filter((i) => !(id ? i.id === id : i.name.trim().toLowerCase() === wanted));
        removed = before - kept.length;
        if (removed === 0) throw new NothingToRemove();
        w.pipeline.investors = kept;
      }).catch((err: unknown) => {
        if (err instanceof NothingToRemove) return null;
        throw err;
      });
      if (ws === null) return fail('No investor matched. Nothing was removed.');
      return payload('pipeline', ws, `Removed ${removed} investor${removed === 1 ? '' : 's'}.`);
    },
  );
}
