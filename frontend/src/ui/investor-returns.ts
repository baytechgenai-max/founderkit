/**
 * The investor returns panel: when the assistant calls `investor_returns`, the cap table view shows what each
 * investor makes at each exit price — the money invested, the proceeds and the multiple at every price, the best
 * and worst exit, and the totals (investors, founders and common, all holders) — as a compact table that scrolls
 * sideways on a phone. The numbers come from `investorReturns` in @founderkit/core (the exit waterfall; no
 * separate math).
 *
 * The payload is read strictly: a malformed result (or another tool's result, or a text-only result with no
 * structuredContent) never reaches the panel and leaves the view as it was. Unit-tested in
 * `frontend/test/investor-returns-panel.test.ts`.
 */
import { fmtMoney, type CapRowKind } from '@founderkit/core';
import { esc } from './components';

/** One investor row of the `investor_returns` result (structuredContent.investors[i]). */
export interface InvestorReturnRowView {
  holder: string;
  kind: CapRowKind;
  invested: number;
  proceeds: number[];
  multiples: number[];
  bestMultiple: number;
  bestAt: number;
  worstMultiple: number;
  worstAt: number;
}

/** The `investor_returns` fields the panel draws (structuredContent); no workspace copy needed. */
export interface InvestorReturnsView {
  exitPrices: number[];
  investors: InvestorReturnRowView[];
  common: { label: string; holders: string[]; proceeds: number[] };
}

const KINDS: readonly string[] = ['founder', 'investor', 'employee', 'advisor', 'other', 'options', 'pool', 'safe', 'note', 'new-investor', 'pro-rata'];
const MAX_PRICES = 20;

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const isStr = (v: unknown): v is string => typeof v === 'string';

/** A list of finite non-negative numbers of the expected length (prices are strictly positive). */
function readNumbers(v: unknown, length: number, positive = false): number[] | null {
  if (!Array.isArray(v) || v.length !== length) return null;
  const out: number[] = [];
  for (const x of v) {
    if (!isNum(x) || (positive ? x <= 0 : x < 0)) return null;
    out.push(x);
  }
  return out;
}

function readInvestor(v: unknown, prices: number[]): InvestorReturnRowView | null {
  if (!isObj(v) || !isStr(v.holder) || v.holder.length === 0) return null;
  if (!isStr(v.kind) || !KINDS.includes(v.kind)) return null;
  const { invested, bestMultiple, bestAt, worstMultiple, worstAt } = v;
  if (!isNum(invested) || invested <= 0) return null;
  const proceeds = readNumbers(v.proceeds, prices.length);
  const multiples = readNumbers(v.multiples, prices.length);
  if (!proceeds || !multiples) return null;
  if (!isNum(bestMultiple) || bestMultiple < 0 || !isNum(worstMultiple) || worstMultiple < 0) return null;
  if (bestMultiple < worstMultiple) return null;
  if (!isNum(bestAt) || !prices.includes(bestAt) || !isNum(worstAt) || !prices.includes(worstAt)) return null;
  return {
    holder: v.holder,
    kind: v.kind as CapRowKind,
    invested,
    proceeds,
    multiples,
    bestMultiple,
    bestAt,
    worstMultiple,
    worstAt,
  };
}

/**
 * Reads an `investor_returns` result (its structuredContent) into what the panel draws, or null when it is not
 * one or is malformed (missing fields, wrong types, lengths that do not match the exit prices, non-finite
 * numbers). Never throws.
 */
export function investorReturnsFromPayload(payload: unknown): InvestorReturnsView | null {
  if (!isObj(payload)) return null;
  const prices = readNumbers(payload.exitPrices, Array.isArray(payload.exitPrices) ? payload.exitPrices.length : 0, true);
  if (!prices || prices.length === 0 || prices.length > MAX_PRICES) return null;
  if (!Array.isArray(payload.investors)) return null;
  const investors: InvestorReturnRowView[] = [];
  for (const raw of payload.investors) {
    const read = readInvestor(raw, prices);
    if (!read) return null;
    investors.push(read);
  }
  const c = payload.common;
  if (!isObj(c) || !isStr(c.label) || c.label.length === 0) return null;
  if (!Array.isArray(c.holders) || !c.holders.every(isStr)) return null;
  const proceeds = readNumbers(c.proceeds, prices.length);
  if (!proceeds) return null;
  return { exitPrices: prices, investors, common: { label: c.label, holders: c.holders, proceeds } };
}

/**
 * What the panel shows after a tool result: a valid `investor_returns` payload replaces it, any other structured
 * result (a new model answer) clears it, and a result with no structuredContent (text only) is ignored, leaving
 * whatever is on screen. The view's own saves (`fromView`) never change it.
 */
export function investorReturnsAfterResult(current: InvestorReturnsView | null, payload: unknown, fromView = false): InvestorReturnsView | null {
  if (fromView) return current;
  if (payload === null || payload === undefined) return current;
  return investorReturnsFromPayload(payload);
}

const kindLabel = (k: string): string => (k === 'new-investor' ? 'new investor' : k === 'pro-rata' ? 'pro rata' : k === 'safe' ? 'SAFE' : k);

/** A multiple as the assistant writes it: 0.67x, 1x, 5.05x (2 decimals, trailing zeros dropped). */
const fmtMult = (m: number): string => (Number.isFinite(m) ? `${Number(m.toFixed(2))}x` : '–');

const ratio = (proceeds: number, invested: number): string => (invested > 0 ? fmtMult(proceeds / invested) : '–');

/** Who reaches a best or worst multiple and at which price(s): "Cedar Angels at $50M", "3 investors at $5M". */
function atSummary(who: InvestorReturnRowView[], key: 'bestAt' | 'worstAt', c: string): string {
  const prices = [...new Set(who.map((i) => i[key]))].map((p) => fmtMoney(p, c)).join(', ');
  return who.length <= 2 ? `${who.map((i) => i.holder).join(' and ')} at ${prices}` : `${who.length} investors at ${prices}`;
}

/**
 * The investor returns panel for the cap table view: empty when there is no result. Every value is escaped and
 * every number is formatted here from the payload; the table scrolls sideways inside its own box on a phone.
 */
export function investorReturnsPanel(ir: InvestorReturnsView | null | undefined, currency = 'USD'): string {
  if (!ir) return '';
  const c = currency || 'USD';
  const n = ir.exitPrices.length;
  const exitHeads = ir.exitPrices.map((p) => `<th scope='col'>Exit ${esc(fmtMoney(p, c))}</th>`).join('');
  const body = ir.investors
    .map((inv) => {
      const cells = inv.proceeds
        .map((p, i) => `<td>${esc(fmtMoney(p, c))} <span class='ir-x'>${esc(fmtMult(inv.multiples[i]!))}</span></td>`)
        .join('');
      return `<tr><th scope='row'>${esc(inv.holder)} <span class='muted'>${esc(kindLabel(inv.kind))}</span></th><td>${esc(fmtMoney(inv.invested, c))}</td>${cells}<td>${esc(fmtMult(inv.bestMultiple))} <span class='muted'>at ${esc(fmtMoney(inv.bestAt, c))}</span></td><td>${esc(fmtMult(inv.worstMultiple))} <span class='muted'>at ${esc(fmtMoney(inv.worstAt, c))}</span></td></tr>`;
    })
    .join('');
  const totalInvested = ir.investors.reduce((t, inv) => t + inv.invested, 0);
  const investorProceeds = Array.from({ length: n }, (_, i) => ir.investors.reduce((t, inv) => t + inv.proceeds[i]!, 0));
  const allProceeds = investorProceeds.map((p, i) => p + ir.common.proceeds[i]!);
  const invTotalRow = `<tr class='total'><th scope='row'>Investors total</th><td>${esc(fmtMoney(totalInvested, c))}</td>${investorProceeds.map((p) => `<td>${esc(fmtMoney(p, c))} <span class='ir-x'>${esc(ratio(p, totalInvested))}</span></td>`).join('')}<td>–</td><td>–</td></tr>`;
  const commonRow = `<tr><th scope='row'>${esc(ir.common.label)}</th><td>–</td>${ir.common.proceeds.map((p) => `<td>${esc(fmtMoney(p, c))}</td>`).join('')}<td>–</td><td>–</td></tr>`;
  const allRow = `<tr class='total'><th scope='row'>All holders</th><td>${esc(fmtMoney(totalInvested, c))}</td>${allProceeds.map((p) => `<td><b>${esc(fmtMoney(p, c))}</b></td>`).join('')}<td>–</td><td>–</td></tr>`;
  let summary: string;
  if (!ir.investors.length) {
    summary = `<p class='ir-summary muted'>No investor money in the cap table; founders and common take the whole exit.</p>`;
  } else {
    const bestM = Math.max(...ir.investors.map((i) => i.bestMultiple));
    const worstM = Math.min(...ir.investors.map((i) => i.worstMultiple));
    const best = ir.investors.filter((i) => i.bestMultiple === bestM);
    const worst = ir.investors.filter((i) => i.worstMultiple === worstM);
    summary = `<p class='ir-summary'><b>Best exit ${esc(fmtMult(bestM))}</b> (${esc(atSummary(best, 'bestAt', c))}). <b>Worst exit ${esc(fmtMult(worstM))}</b> (${esc(atSummary(worst, 'worstAt', c))}).</p>`;
  }
  const commonNote = ir.common.holders.length
    ? (() => {
        const shown = ir.common.holders.slice(0, 12).join(', ');
        const more = ir.common.holders.length > 12 ? ` and ${ir.common.holders.length - 12} more` : '';
        return `${ir.common.label} (${shown}${more}): no invested amount and no multiple; common stock, founders, advisors, employees, option grants and any investor row with 0 invested are summed in this row.`;
      })()
    : `${ir.common.label}: no common stock or option holders.`;
  const notes = [
    'Multiples are proceeds / invested, rounded to 2 decimals; invested is the money put in (a note’s principal, not its interest).',
    commonNote,
    'At each exit price the investors, founders and common add up to what the company pays out. A planning model, not legal or tax advice.',
  ];
  return `<section class='ir-panel' id='investor-returns' aria-label='Investor returns'>
    <h2>Investor returns at exit</h2>
    <p class='muted'>What each investor put in, takes and makes on it at each sale price, through the same liquidation waterfall as the exit table. Built from your saved cap table when the assistant called investor_returns; ask again after changing the numbers. A planning model, not legal advice.</p>
    <div class='scroll' tabindex='0' role='region' aria-label='Investor returns by exit price, scrollable'><table class='ir-table'><caption class='sr-only'>Investor returns: invested, proceeds and multiple at each exit price, with the best and worst exit and the totals</caption><tr><th scope='col'>Investor</th><th scope='col'>Invested</th>${exitHeads}<th scope='col'>Best exit</th><th scope='col'>Worst exit</th></tr>${body}${invTotalRow}${commonRow}${allRow}</table></div>
    ${summary}
    <ul class='insights ir-notes'>${notes.map((t) => `<li>${esc(t)}</li>`).join('')}</ul>
  </section>`;
}
