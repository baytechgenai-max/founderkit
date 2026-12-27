/**
 * The investor update: this month's numbers from the workspace, the change since the last update the
 * founder recorded as sent, what investors will notice, the words (written by the assistant from the
 * conversation, editable here) and the email text to copy. Registers its own actions (ui/actions.ts).
 */
import {
  addSentUpdate,
  buildInvestorUpdate,
  fmtMoney,
  FOLLOW_UP_LABELS,
  FOLLOW_UP_STATUSES,
  hasWords,
  NOTHING_TO_RECORD,
  runwayText,
  sentLists,
  workingDraft,
  type FollowUp,
  type FollowUpItem,
  type FollowUpStatus,
  type InvestorUpdate,
  type UpdateNarrative,
} from '@founderkit/core';
import { registerAction, type ActionApi } from '../actions';
import { esc } from '../components';
import { updateExportBlock } from '../update-export';
import type { Brief, State, UiContext, ViewDefinition, Workspace } from '../types';

/** Same bounds as the server's schema (backend/src/store.ts UPDATE_LIMITS), so a save is never refused for size. */
const LIMITS = { items: 8, itemChars: 400, period: 80, signoff: 80 } as const;

export function updateFor(s: State): InvestorUpdate {
  const ws = s.workspace;
  return buildInvestorUpdate(ws, { month: s.month, today: s.today, narrative: ws.updates?.draft ?? null, sent: ws.updates?.sent ?? [] });
}

const TONE: Record<string, string> = { good: 'g-good', bad: 'g-poor', neutral: '' };
const FLAG: Record<string, string> = { warn: 'g-poor', good: 'g-good', info: 'muted' };

const lines = (items: string[] | undefined): string => esc((items ?? []).join('\n'));

const textarea = (key: 'highlights' | 'lowlights' | 'goals' | 'asks', label: string, hint: string, d: UpdateNarrative): string =>
  `<label class='f upd-words'><span>${esc(label)}</span><textarea id='upd-${key}' rows='3' data-act='upd:words' data-k='${key}' placeholder='${esc(hint)}'>${lines(d[key])}</textarea></label>`;

/** One goal or ask of the last update: what it said, what became of it, the founder's note. */
function followUpRow(f: FollowUpItem): string {
  const id = `upd-fu-${f.kind}-${f.number}`;
  const what = f.kind === 'goal' ? 'Goal' : 'Ask';
  const options = [`<option value=''${f.status === null ? ' selected' : ''}>No status yet</option>`]
    .concat(FOLLOW_UP_STATUSES.map((st) => `<option value='${st}'${f.status === st ? ' selected' : ''}>${esc(FOLLOW_UP_LABELS[f.kind][st])}</option>`))
    .join('');
  return `<tr class='${f.status === null ? 'upd-open' : ''}'><th scope='row'>${what} ${f.number}: ${esc(f.text)}</th>
    <td><select id='${id}-status' data-act='upd:follow' data-kind='${f.kind}' data-n='${f.number}' aria-label='${what} ${f.number}: what became of it'>${options}</select></td>
    <td><input id='${id}-note' data-act='upd:follow' maxlength='${LIMITS.itemChars}' value='${esc(f.note)}' placeholder='In your words (optional)' aria-label='${what} ${f.number}: note, in your words'></td></tr>`;
}

/** Confirm-twice state of "Record as sent" (cleared by any other render-causing action). */
let pendingRecord = false;

/**
 * Disarms "Click again to record as sent". The shell calls this on any other click, change, view switch or new
 * result, so an armed confirmation never survives leaving the button or the view (it used to record on one click
 * after a tab switch, with no visible sign it was armed).
 */
export function resetUpdateConfirm(): void {
  pendingRecord = false;
}

const update: ViewDefinition = {
  id: 'update',
  label: 'Investor update',
  render(s: State, ctx: UiContext): string {
    const ws = s.workspace;
    const u = updateFor(s);
    // No assistant to ask (the host takes no messages from the view): the founder types the words.
    const canAsk = ctx.canAsk !== false;
    const d = workingDraft(ws.updates, s.month) ?? {};
    const prev = u.previous;
    const sent = ws.updates?.sent ?? [];
    const intro = prev
      ? `Compared with the update you recorded as sent on ${esc(prev.date)} (${esc(prev.period)}).${u.replaces ? ` Your ${esc(u.replaces.period)} update is already recorded (${esc(u.replaces.date)}); recording this one replaces it.${u.startedFrom ? ' This draft starts from it: edit what changed.' : ''}` : ''}`
      : u.replaces
        ? `Your ${esc(u.replaces.period)} update is already recorded (${esc(u.replaces.date)}); recording this one replaces it.${u.startedFrom ? ' This draft starts from it: edit what changed.' : ''} No earlier update is recorded to compare with.`
        : 'No update recorded yet: once you record one as sent, the next update shows what changed since.';
    // data-col names each value for the narrow layout, where a figure's three values stack under its name.
    const rows = u.rows
      .map(
        (r) =>
          `<tr><th scope='row'>${esc(r.label)}</th><td data-col='Now'>${esc(r.now)}</td>${prev ? `<td data-col='${esc(prev.period)}'>${esc(r.before ?? 'not reported')}</td><td data-col='Change' class='${TONE[r.tone] ?? ''}'>${esc(r.change ?? '–')}</td>` : ''}</tr>`,
      )
      .join('');
    const flags = u.flags.length
      ? `<ul class='insights upd-flags'>${u.flags.map((f) => `<li class='${FLAG[f.tone] ?? ''}'>${esc(f.text)}</li>`).join('')}</ul>`
      : '';
    const history = sent.length
      ? `<h2>Updates you sent</h2>
      <div class='scroll' tabindex='0' role='region' aria-label='Updates you sent, scrollable'><table><caption class='sr-only'>Updates recorded as sent</caption>
      <tr><th scope='col'>Sent</th><th scope='col'>Period</th><th scope='col'>Cash</th><th scope='col'>MRR</th><th scope='col'>Runway</th></tr>
      ${sent
        .slice()
        .reverse()
        .map((x) => `<tr><th scope='row'>${esc(x.date)}</th><td>${esc(x.period)}</td><td>${esc(fmtMoney(x.figures.cash, x.figures.currency))}</td><td>${esc(fmtMoney(x.figures.mrr, x.figures.currency))}</td><td>${esc(runwayText(x.figures))}</td></tr>`)
        .join('')}</table></div>
      ${sent
        .slice()
        .reverse()
        .map((x) => `<details class='detail' data-keep='upd-sent-${esc(x.id)}'><summary>What you sent on ${esc(x.date)}</summary><pre class='upd-text'>${esc(x.text)}</pre></details>`)
        .join('')}`
      : '';
    const open = u.followUp.filter((f) => f.status === null).length;
    const followUp =
      prev && u.followUp.length
        ? `<h2>Since your ${esc(prev.period)} update</h2>
    <p class='muted'>What you said you would do and what you asked investors for. Choose what happened here${canAsk ? ', or tell your assistant and it fills these in' : ''}; only the ones with a status go into the update.${open ? ` Still open: ${open}.` : ''}</p>
    <div class='scroll' tabindex='0' role='region' aria-label='Goals and asks from the last update, scrollable'><table class='upd-follow'><caption class='sr-only'>Goals and asks from the ${esc(prev.period)} update</caption>
    <tr><th scope='col'>You said</th><th scope='col'>What happened</th><th scope='col'>Note</th></tr>${u.followUp.map(followUpRow).join('')}</table></div>`
        : '';
    const what = s.draft ? `<p class='banner'>These numbers include the unsaved what-if on screen; keep or discard it before you send or record the update.</p>` : '';
    return `${what}<h2>Investor update, ${esc(u.period)}</h2>
    <p class='muted'>${intro} Every number comes from your FounderKit numbers; the words come from ${canAsk ? 'you and your assistant' : 'you'}.</p>
    ${flags}
    <div class='scroll' tabindex='0' role='region' aria-label='Key numbers, scrollable'><table class='upd-table${prev ? ' upd-compare' : ''}'><caption class='sr-only'>Key numbers${prev ? ' and the change since the last update' : ''}</caption>
    <tr class='upd-head'><th scope='col'>Figure</th><th scope='col'>Now</th>${prev ? `<th scope='col'>${esc(prev.period)}</th><th scope='col'>Change</th>` : ''}</tr>${rows}</table></div>
    ${followUp}
    <h2>Your words</h2>
    <p class='muted'>${canAsk ? 'Write them here, one item per line, or tell your assistant how the month went and it fills these in.' : 'Type them here, one item per line: each one goes into the update below as you leave the box.'}${u.missing.length ? ` Still empty: ${esc(u.missing.join(', '))}.` : ''}</p>
    <div class='upd-grid'>
      ${textarea('highlights', 'Highlights', 'Signed our largest customer', d)}
      ${textarea('lowlights', 'Lowlights', 'A pilot slipped to next quarter', d)}
      ${textarea('goals', 'Goals for next month', 'Hire an account executive by January', d)}
      ${textarea('asks', 'Asks', 'Intros to heads of finance at logistics companies', d)}
    </div>
    <div class='fields'>
      <label class='f'><span>Period</span><input id='upd-period' maxlength='${LIMITS.period}' data-act='upd:words' data-k='period' value='${esc(d.period ?? '')}' placeholder='${esc(u.period)}'></label>
      <label class='f'><span>Signed by</span><input id='upd-signoff' maxlength='${LIMITS.signoff}' data-act='upd:words' data-k='signoff' value='${esc(d.signoff ?? '')}' placeholder='${esc(ws.company.name)}'></label>
    </div>
    <div class='upd-actions'>
      ${canAsk ? `<button type='button' data-act='upd:ask'>Ask the assistant to write the words</button>` : ''}
      <button type='button' data-act='upd:copy'>Copy the update</button>
      <button type='button' data-act='upd:record'${pendingRecord ? ` class='confirm'` : ''}>${pendingRecord ? 'Click again to record as sent' : 'Record as sent'}</button>
    </div>
    <h2>The update</h2>
    <textarea id='upd-text' class='upd-text' readonly rows='${Math.min(30, u.text.split('\n').length + 1)}' aria-label='The update, ready to copy into an email'>${esc(u.text)}</textarea>
    <p class='muted'>Record it as sent after you send it: its numbers become the baseline the next update is compared with, and the text stays here.</p>
    ${updateExportBlock()}
    ${history}`;
  },
  brief(s: State): Brief | null {
    const u = updateFor(s);
    const warn = u.flags.filter((f) => f.tone === 'warn').length;
    const cash = u.rows.find((r) => r.key === 'cash');
    const runway = u.rows.find((r) => r.key === 'runway');
    return {
      headline: `Update for ${u.period}`,
      sub: u.previous ? `since ${u.previous.period}` : u.replaces ? `${u.replaces.period} recorded` : 'no update sent yet',
      stats: [
        { label: 'To explain', value: String(warn), sub: warn ? 'investors will notice' : 'nothing flagged', tone: warn ? 'g-poor' : '' },
        ...(cash ? [{ label: 'Cash', value: cash.now, sub: cash.change ?? '', tone: TONE[cash.tone] ?? '' }] : []),
        ...(runway ? [{ label: 'Runway', value: runway.now, sub: runway.change ?? '', tone: TONE[runway.tone] ?? '' }] : []),
      ],
    };
  },
};

/** The narrative as the fields on screen show it, within the server's bounds. */
function narrativeFromForm(api: ActionApi): UpdateNarrative {
  const doc = api.el.ownerDocument;
  const val = (id: string): string => (doc.getElementById(id) as HTMLInputElement | HTMLTextAreaElement | null)?.value ?? '';
  const list = (id: string): string[] =>
    val(id)
      .split(/\r?\n/)
      .map((x) => x.replace(/^\s*[-*•]\s*/, '').trim())
      .filter(Boolean)
      .slice(0, LIMITS.items)
      .map((x) => x.slice(0, LIMITS.itemChars));
  return {
    period: val('upd-period').trim().slice(0, LIMITS.period),
    highlights: list('upd-highlights'),
    lowlights: list('upd-lowlights'),
    goals: list('upd-goals'),
    asks: list('upd-asks'),
    signoff: val('upd-signoff').trim().slice(0, LIMITS.signoff),
  };
}

const clean = (n: UpdateNarrative): UpdateNarrative | null => {
  const out: UpdateNarrative = {};
  if (n.period) out.period = n.period;
  for (const k of ['highlights', 'lowlights', 'goals', 'asks'] as const) if (n[k]?.length) out[k] = n[k];
  if (n.followUp?.length) out.followUp = n.followUp;
  if (n.signoff) out.signoff = n.signoff;
  return Object.keys(out).length ? out : null;
};

function setDraft(ws: Workspace, draft: UpdateNarrative | null): void {
  ws.updates = { draft, sent: ws.updates?.sent ?? [] };
}

registerAction({
  id: 'upd:words',
  mutates: true,
  run(api) {
    pendingRecord = false;
    const n = narrativeFromForm(api);
    // Shown at once (also with no host); the server keeps the draft (and its follow-ups, not sent here).
    setDraft(api.state.workspace, clean({ ...n, followUp: workingDraft(api.state.workspace.updates, api.state.month)?.followUp }));
    api.render();
    void api.callTool('investor_update', { ...n }, { ok: 'Saved the draft.' });
  },
});

/** Every goal and ask of the last update as the form shows it ('open' = no status, which clears it on the server). */
function followUpFromForm(api: ActionApi): Array<Omit<FollowUp, 'status'> & { status: FollowUpStatus | 'open' }> {
  const doc = api.el.ownerDocument;
  return [...doc.querySelectorAll<HTMLSelectElement>("select[data-act='upd:follow']")].map((sel) => {
    const kind = sel.dataset.kind === 'ask' ? 'ask' : 'goal';
    const number = Number(sel.dataset.n);
    const note = ((doc.getElementById(`upd-fu-${kind}-${number}-note`) as HTMLInputElement | null)?.value ?? '').trim().slice(0, LIMITS.itemChars);
    const status = (FOLLOW_UP_STATUSES as readonly string[]).includes(sel.value) ? (sel.value as FollowUpStatus) : 'open';
    return { kind, number, status, ...(note ? { note } : {}) };
  });
}

registerAction({
  id: 'upd:follow',
  mutates: true,
  run(api) {
    pendingRecord = false;
    const all = followUpFromForm(api);
    const followUp = all.filter((f): f is FollowUp => f.status !== 'open');
    const ws = api.state.workspace;
    setDraft(ws, clean({ ...(workingDraft(ws.updates, api.state.month) ?? {}), followUp }));
    api.render();
    void api.callTool('investor_update', { follow_up: all }, { ok: 'Saved the draft.' });
  },
});

registerAction({
  id: 'upd:ask',
  run(api) {
    api.ask(
      "Help me write this month's investor update in FounderKit. Ask me in one short message what became of the goals and asks of my last update, what went well, what went badly, what I will do next month and what I need from investors, unless I already told you, then call investor_update with follow_up, highlights, lowlights, goals and asks in my words. Keep every number as FounderKit has it, and suggest a sentence for anything under \"what investors will notice\".",
    );
    api.setStatus('Asked your assistant to fill in the words and what became of last time\'s goals and asks.', 'ok');
  },
});

registerAction({
  id: 'upd:copy',
  run(api) {
    const box = api.el.ownerDocument.getElementById('upd-text') as HTMLTextAreaElement | null;
    if (!box) return;
    const text = box.value;
    const fallback = (): void => {
      box.focus();
      box.select();
      let ok = false;
      try {
        ok = api.el.ownerDocument.execCommand('copy');
      } catch {
        ok = false;
      }
      api.setStatus(ok ? 'Copied the update.' : 'The text is selected: press Ctrl+C (Cmd+C on a Mac) to copy it.', ok ? 'ok' : 'info');
    };
    const clip = navigator.clipboard;
    if (clip?.writeText) {
      clip.writeText(text).then(() => api.setStatus('Copied the update.', 'ok'), fallback);
    } else {
      fallback();
    }
  },
});

registerAction({
  id: 'upd:record',
  mutates: true,
  async run(api) {
    // The founder's words are the update: an empty one is never recorded (it would become the baseline
    // the next update is compared with, and drop the last update's goals and asks).
    if (!hasWords(workingDraft(api.state.workspace.updates, api.state.month))) {
      pendingRecord = false;
      api.render();
      api.setStatus(NOTHING_TO_RECORD, 'warn');
      return;
    }
    if (!pendingRecord) {
      pendingRecord = true;
      api.render();
      api.focusAfterRender("[data-act='upd:record']");
      api.setStatus('Record as sent stores these numbers and this text as the baseline for the next update. Click again to confirm.', 'warn');
      return;
    }
    pendingRecord = false;
    if (api.ctx.demo) {
      // No server in demo mode: record on this copy only, so the history and the next comparison can be seen.
      const ws = api.state.workspace;
      const u = updateFor(api.state);
      const added = addSentUpdate(ws.updates?.sent ?? [], {
        id: `update-demo-${(ws.updates?.sent.length ?? 0) + 1}`,
        date: api.state.today,
        period: u.period,
        figures: u.figures,
        text: u.text,
        ...sentLists(workingDraft(ws.updates, api.state.month)),
      });
      ws.updates = { draft: null, sent: added.sent };
      api.render();
      api.setStatus(
        `Recorded as sent (demo, not saved)${added.replaced ? `, replacing the ${u.period} update recorded on ${added.replaced.date}` : ''}. The next update is compared with it.`,
        'ok',
      );
      return;
    }
    const ok = await api.callTool('investor_update', { record: true }, { ok: 'Recorded as sent. The next update is compared with it.' });
    if (!ok) api.render();
  },
});

export default update;
