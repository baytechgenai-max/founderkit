import { STAGES, STAGE_LABELS, fmtAmount, fmtProgressPct, pipelineStats } from '@founderkit/core';
import { esc, field, list, tile } from '../components';
import type { Brief, State, ViewDefinition } from '../types';

const pipeline: ViewDefinition = {
  id: 'pipeline',
  label: 'Pipeline',
  render(s: State): string {
    const ws = s.workspace;
    const c = ws.company.currency;
    const stats = pipelineStats(ws.pipeline.investors, { target: ws.pipeline.target, today: s.today, currency: c });
    const stale = new Set(stats.stale.map((i) => i.id));
    const overdue = new Set(stats.overdue.map((i) => i.id));
    const cols = STAGES.map((stage) => {
      const invs = ws.pipeline.investors.filter((i) => i.stage === stage);
      const cards = invs
        .map(
          (i) => `<div class='inv${stale.has(i.id) || overdue.has(i.id) ? ' stale' : ''}'><b>${esc(i.name)}</b>
          <small>${esc(i.firm ?? '')}${i.checkSize ? ` · ${fmtAmount(i.checkSize, c)}` : ''}</small>
          ${i.intro ? `<small>Intro: ${esc(i.intro)}</small>` : ''}
          ${i.nextStep ? `<small>Next: ${esc(i.nextStep)}${i.nextStepBy ? ` by ${esc(i.nextStepBy)}` : ''}</small>` : ''}
          ${overdue.has(i.id) ? `<small class='g-poor'>Next step is overdue</small>` : ''}
          ${stale.has(i.id) ? `<small class='g-ok'>Needs a follow-up${i.lastContact ? ` (last ${esc(i.lastContact)})` : ''}</small>` : ''}
          <select data-inv='${esc(i.id)}' aria-label='Stage for ${esc(i.name)}'>${STAGES.map((st) => `<option value='${st}'${st === i.stage ? ' selected' : ''}>${STAGE_LABELS[st]}</option>`).join('')}</select>
        </div>`,
        )
        .join('');
      const sum = stats.byStage.find((b) => b.stage === stage);
      return `<div class='col'><h3>${STAGE_LABELS[stage]} · ${invs.length}${sum && sum.amount > 0 ? ` · ${fmtAmount(sum.amount, c)}` : ''}</h3>${cards}</div>`;
    }).join('');
    const isEmpty = ws.pipeline.investors.length === 0;
    const stageNames = STAGES.map((st) => STAGE_LABELS[st]).join(' → ');
    return `<div class='tiles'>
      ${tile('Committed', fmtAmount(stats.committed, c), stats.target ? `${fmtProgressPct(stats.committedPct ?? 0)} of ${fmtAmount(stats.target, c)}` : 'no target set')}
      ${tile('Weighted pipeline', fmtAmount(stats.weighted, c), stats.coveragePct === null ? '' : `${fmtProgressPct(stats.coveragePct)} coverage`, stats.coveragePct !== null && stats.coveragePct < 100 ? 'g-ok' : '')}
      ${tile('Active conversations', String(stats.active), `${stats.total} investors in total`)}
      ${tile('Need attention', String(stats.stale.length + stats.overdue.length), `${stats.stale.length} stale, ${stats.overdue.length} overdue`, stats.stale.length + stats.overdue.length > 0 ? 'g-ok' : '')}
    </div>
    ${list(stats.insights)}
    ${isEmpty ? `<p class='muted'>No investors yet. Add the first one below; new names start in Target.</p>` : `<h2>${esc(ws.pipeline.roundName ?? 'Round')} board</h2>
    <p class='muted'>Stages: ${esc(stageNames)}. Change a stage from the menu on each card; Passed investors stay on the board but drop out of the totals.</p>
    <div class='board'>${cols}</div>`}
    <h2>Add investor</h2>
    <p class='muted'>New investors start in Target. Press Enter in any field to add.</p>
    <div class='add' role='group' aria-label='Add investor'>
      <label class='f'><span>Name (required)</span><input id='nv-name' maxlength='80' required aria-required='true' autocomplete='off'></label>
      <label class='f'><span>Firm</span><input id='nv-firm' maxlength='80' autocomplete='off'></label>
      <label class='f'><span>Cheque size (${esc(c)})</span><input id='nv-check' type='number' min='0' step='any'></label>
      <button data-act='add'>Add investor</button>
    </div>
    <h2>Round</h2>
    <div class='fields'>${field('pipeline', 'target', 'Round target', ws.pipeline.target, c)}</div>`;
  },
  brief(s: State): Brief | null {
    const ws = s.workspace;
    const c = ws.company.currency;
    const stats = pipelineStats(ws.pipeline.investors, { target: ws.pipeline.target, today: s.today, currency: c });
    const attention = stats.stale.length + stats.overdue.length;
    return {
      headline: `${fmtAmount(stats.committed, c)} committed`,
      sub: stats.target ? `of ${fmtAmount(stats.target, c)} target` : 'no target set',
      stats: [
        {
          label: 'Weighted pipeline',
          value: fmtAmount(stats.weighted, c),
          sub: stats.coveragePct === null ? '' : `${fmtProgressPct(stats.coveragePct)} coverage`,
        },
        { label: 'Active conversations', value: String(stats.active), sub: `${stats.total} investors in total` },
        {
          label: 'Need attention',
          value: String(attention),
          sub: `${stats.stale.length} stale, ${stats.overdue.length} overdue`,
          tone: attention > 0 ? 'g-ok' : '',
        },
      ],
    };
  },
};

export default pipeline;
