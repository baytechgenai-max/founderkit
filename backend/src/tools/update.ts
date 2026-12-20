/** investor_update: the monthly investor update, drafted from the workspace, with a record of what was sent. */
import type { McpServer } from '@modelcontextprotocol/server';
import { registerAppTool } from '@modelcontextprotocol/ext-apps/server';
import { z } from 'zod';
import { addSentUpdate, buildInvestorUpdate, FOLLOW_UP_STATUSES, hasWords, NOTHING_TO_RECORD, sentLists, workingDraft, type FollowUp, type UpdateNarrative } from '@founderkit/core';
import { MAX_SENT_UPDATES, UPDATE_LIMITS, currentMonth, isoDate, newId, repairFollowUp, repairNarrative, sectionRevisions } from '../store';
import type { ToolDeps } from './deps';
import { UPSERT } from './annotations';
import { modelInput } from './schemas';

const lines = (what: string) =>
  z
    .array(z.string().max(UPDATE_LIMITS.itemChars))
    .max(UPDATE_LIMITS.items)
    .optional()
    .describe(`${what}, one short sentence each, in the founder's words. Replaces the draft's list; [] clears it; omit to keep it.`);

export function registerUpdateTools(server: McpServer, deps: ToolDeps): void {
  const { store, payload, fail, ui } = deps;

  registerAppTool(
    server,
    'investor_update',
    {
      title: 'Investor update',
      description:
        "Draft the founder's monthly investor update. FounderKit supplies every number from the saved workspace (cash, net burn, runway and cash-out month, MRR and growth, customers, burn multiple, the round's committed amount), the change since the last update recorded as sent, and what investors will notice (a cash-out month that moved earlier, MRR that fell). You supply the words: highlights, lowlights, goals for next month and asks, written from what the founder told you in this conversation, and what became of the goals and asks of the last update sent (follow_up; this tool's text lists them as Goal 1, Ask 1, ...). Opens the update view, where the founder edits and copies it. Call it with no arguments to show the draft; pass highlights, lowlights, goals, asks or follow_up to fill it in (saved as the draft). Set record=true only when the founder says the update was sent: it stores the numbers and the text, so the next update compares with them and \"what did we tell investors in October?\" has an answer. Recording is refused while the update has no highlights, lowlights, goals or asks; recording a second update for the same period replaces the first.",
      inputSchema: modelInput({
        period: z.string().max(UPDATE_LIMITS.period).optional().describe('Label of the period, e.g. "December 2026". Default: the current month.'),
        highlights: lines('Highlights: wins, launches, hires, big customers'),
        lowlights: lines('Lowlights: what went wrong or slipped'),
        asks: lines('Asks: specific help wanted from investors (intros, hires, advice)'),
        goals: lines('Goals for next month: what the founder says they will do before the next update ("Hire an account executive by January")'),
        follow_up: z
          .array(
            z.object({
              kind: z.enum(['goal', 'ask']).describe('A goal or an ask of the last update recorded as sent.'),
              number: z.number().int().min(1).max(UPDATE_LIMITS.items).describe('Its number in that list, as this tool\'s text shows it ("Goal 1", "Ask 1").'),
              status: z
                .enum([...FOLLOW_UP_STATUSES, 'open'])
                .describe('done | partly | not-done | dropped, as the founder said (for an ask: done = answered, not-done = no answer yet, dropped = no longer needed); open = no status yet (clears it).'),
              note: z.string().max(UPDATE_LIMITS.itemChars).optional().describe('One short sentence in the founder\'s words ("Sarah starts January 4", "2 intros came in"); a number only if the founder said it.'),
            }),
          )
          .max(UPDATE_LIMITS.items * 2)
          .optional()
          .describe("What became of the last update's goals and asks, from what the founder told you. Merged into the draft item by item; [] clears them all; omit to keep them."),
        signoff: z.string().max(UPDATE_LIMITS.signoff).optional().describe('Who signs the update, e.g. "Maya". Default: the company name.'),
        record: z.boolean().optional().describe('true = the founder sent this update: store its numbers and text as the new baseline and clear the draft. Only when the founder says so.'),
      }),
      annotations: UPSERT,
      _meta: { ui },
    },
    async ({ record, follow_up, ...given }) => {
      const words = Object.fromEntries(Object.entries(given).filter(([, v]) => v !== undefined)) as UpdateNarrative;
      // Follow-ups merge item by item, so the assistant can fill them in as the founder answers.
      const mergeFollowUp = (old: FollowUp[] | undefined): FollowUp[] | undefined => {
        if (follow_up === undefined) return old;
        if (follow_up.length === 0) return [];
        const given = new Map(follow_up.map((f) => [`${f.kind}:${f.number}`, f]));
        const kept = (old ?? []).filter((f) => !given.has(`${f.kind}:${f.number}`));
        return repairFollowUp([...kept, ...[...given.values()].filter((f) => f.status !== 'open')]);
      };
      const merge = (draft: UpdateNarrative | null | undefined): UpdateNarrative | null =>
        repairNarrative({ ...(draft ?? {}), ...words, followUp: mergeFollowUp(draft?.followUp) });
      const saved = await store.load();
      if (saved.isSample) {
        if (record) {
          return fail(
            'The workspace is still the bundled sample company, so there is no real update to record. Ask the founder for their numbers (cash, burn, MRR) and save them with the other tools first.',
          );
        }
        // The draft is shown on the sample's fictional numbers without saving: words from the founder
        // must not be mixed into the sample, and the sample must not be replaced by a draft.
        const draft = structuredClone(saved);
        draft.updates = { draft: merge(workingDraft(saved.updates, currentMonth())), sent: saved.updates?.sent ?? [] };
        return payload(
          'update',
          draft,
          'The workspace is still the bundled SAMPLE company: these numbers are fictional and nothing was saved. Ask the founder for their real numbers before drafting a real update.',
          { revisions: sectionRevisions(saved) },
        );
      }
      if (!record && Object.keys(words).length === 0 && follow_up === undefined) return payload('update', saved);
      // An update with no words is not an update: recording it would make an empty baseline that the
      // next draft compares with (and would drop the last update's goals and asks from the follow-up).
      // With no draft, this month's update already recorded is the starting point (its words, its follow-ups).
      if (record && !hasWords(merge(workingDraft(saved.updates, currentMonth())))) return fail(NOTHING_TO_RECORD);
      let recorded: { date: string; period: string; replaced: string | null } | null = null;
      const ws = await store.update((w) => {
        const updates = w.updates ?? { draft: null, sent: [] };
        const draft = merge(workingDraft(updates, currentMonth()));
        if (record && hasWords(draft)) {
          const month = currentMonth();
          const today = isoDate();
          const built = buildInvestorUpdate(w, { month, today, narrative: draft, sent: updates.sent });
          // A second update for the same period replaces the first: a month is never compared with itself.
          const added = addSentUpdate(updates.sent, { id: newId('update'), date: today, period: built.period, figures: built.figures, text: built.text, ...sentLists(draft) });
          updates.sent = added.sent.slice(-MAX_SENT_UPDATES);
          updates.draft = null;
          recorded = { date: today, period: built.period, replaced: added.replaced ? added.replaced.date : null };
        } else {
          updates.draft = draft;
        }
        w.updates = updates;
      });
      const r = recorded as { date: string; period: string; replaced: string | null } | null;
      const note = r
        ? `Recorded the ${r.period} update as sent on ${r.date}${r.replaced ? `, replacing the ${r.period} update recorded on ${r.replaced}` : ''}. The next update is compared with it; the draft is cleared.`
        : 'Saved the draft.';
      return payload('update', ws, note);
    },
  );
}
