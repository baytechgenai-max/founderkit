/**
 * The founder split panel: when the assistant calls `cofounder_split`, the cap table view shows the split it
 * computed — each cofounder's factor scores, weighted points and share (two decimals), the factor weights, the
 * shared vesting terms and cliff date, the monthly vesting schedule (cumulative % of the company vested), the
 * warnings, and the whole split as Markdown in a copyable block (Copy Markdown, and Download .md through the
 * view's export action). The numbers come from `cofounderSplit` in @founderkit/core (the same function the tool
 * runs; no separate math), and the Markdown from `cofounderSplitMarkdown` (the tool's structuredContent.markdown).
 *
 * The payload is read strictly: a malformed result (or another tool's result, or a text-only result with no
 * structuredContent) never reaches the panel and leaves the view as it was. Unit-tested in
 * `frontend/test/founder-split-panel.test.ts`.
 */
import {
  COFOUNDER_FACTORS,
  FACTOR_LABELS,
  dayNumber,
  fmtFactorWeight,
  fmtFactorWeightPct,
  fmtPct,
  MAX_COFOUNDERS,
  MIN_COFOUNDERS,
  type CofounderAllocation,
  type CofounderFactorWeight,
  type CofounderSplitResult,
  type CofounderVesting,
  type CofounderVestingMonth,
  type FounderFactor,
} from '@founderkit/core';
import { registerAction, type ActionApi } from './actions';
import { esc, tile } from './components';

/** The fields the `cofounder_split` result carries (structuredContent); no workspace copy needed. */
export type FounderSplitView = CofounderSplitResult & { markdown: string };

/** The id of the panel, the Markdown block and the controls the panel wires up. */
export const FOUNDER_SPLIT_ID = 'founder-split';
export const FOUNDER_SPLIT_MARKDOWN_ID = 'fs-markdown';
export const FOUNDER_SPLIT_COPY_ACTION = 'fs:copy';
export const FOUNDER_SPLIT_DOWNLOAD_ACTION = 'export-founder-split';

const FACTORS: readonly string[] = COFOUNDER_FACTORS;
const MAX_SCORE = 10;
const MAX_FACTORS = COFOUNDER_FACTORS.length;

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const isStr = (v: unknown): v is string => typeof v === 'string';
const isWhole = (v: unknown, lo: number, hi: number): v is number => typeof v === 'number' && Number.isInteger(v) && v >= lo && v <= hi;
// A real calendar date, YYYY-MM-DD: 2026-02-30 or 2026-13-01 is refused like "yesterday".
const isIsoDate = (v: unknown): v is string => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) && dayNumber(v) !== null;
const isFactor = (v: unknown): v is FounderFactor => typeof v === 'string' && FACTORS.includes(v);

function readCofounder(v: unknown): CofounderAllocation | null {
  if (!isObj(v)) return null;
  const { name, title, scores: rawScores, points, percentage, basisPoints } = v;
  if (!isStr(name) || name.length === 0) return null;
  if (title !== null && !isStr(title)) return null;
  if (!isObj(rawScores)) return null;
  if (Object.keys(rawScores).length !== MAX_FACTORS) return null;
  const scores = {} as Record<FounderFactor, number>;
  for (const f of COFOUNDER_FACTORS) {
    const s = rawScores[f];
    if (!isNum(s) || s < 0 || s > MAX_SCORE) return null;
    scores[f] = s;
  }
  if (!isNum(points) || points < 0) return null;
  if (!isNum(percentage) || percentage < 0 || percentage > 100) return null;
  if (!isWhole(basisPoints, 0, 10000)) return null;
  // percentage is basisPoints / 100: the two must agree, so a tampered share cannot show a total that is not 100.
  if (Math.abs(percentage * 100 - basisPoints) > 1e-6) return null;
  return { name, title, scores, points, percentage, basisPoints };
}

function readFactorWeights(v: unknown): CofounderFactorWeight[] | null {
  if (!Array.isArray(v) || v.length === 0 || v.length > MAX_FACTORS) return null;
  const out: CofounderFactorWeight[] = [];
  const seen = new Set<string>();
  for (const raw of v) {
    if (!isObj(raw)) return null;
    const { factor, weight, weightPct } = raw;
    if (!isFactor(factor) || seen.has(factor)) return null;
    seen.add(factor);
    // A tiny weight next to a large one can round to 0.00% of the total: that is still a valid weight.
    if (!isNum(weight) || weight <= 0 || !isNum(weightPct) || weightPct < 0 || weightPct > 100) return null;
    out.push({ factor, weight, weightPct });
  }
  // Each factor's share is its weight over the total weight, to 2 decimals, as cofounderSplit prints it: a weight of
  // 25 of 100 reads 25%, not 25.04%, and the shares then add up to 100 (up to each share's 2-decimal rounding).
  const totalWeight = out.reduce((t, f) => t + f.weight, 0);
  for (const f of out) {
    const expected = Math.round((f.weight / totalWeight) * 100 * 100) / 100 || 0;
    if (Math.abs(f.weightPct - expected) > 1e-9) return null;
  }
  return out;
}

function readVesting(v: unknown): CofounderVesting | null {
  if (!isObj(v)) return null;
  const { startDate, cliffMonths, totalMonths, cliffDate, firstVestDate, fullyVestedDate } = v;
  if (!isIsoDate(startDate) || !isIsoDate(firstVestDate) || !isIsoDate(fullyVestedDate)) return null;
  if (!isWhole(cliffMonths, 0, 120) || !isWhole(totalMonths, 1, 120) || cliffMonths > totalMonths) return null;
  if (cliffMonths === 0 ? cliffDate !== null : !isIsoDate(cliffDate)) return null;
  return { startDate, cliffMonths, totalMonths, cliffDate: cliffDate as string | null, firstVestDate, fullyVestedDate };
}

function readSchedule(v: unknown, vesting: CofounderVesting, names: string[]): CofounderVestingMonth[] | null {
  if (!Array.isArray(v) || v.length !== vesting.totalMonths) return null;
  const out: CofounderVestingMonth[] = [];
  for (let i = 0; i < v.length; i++) {
    const raw = v[i];
    if (!isObj(raw)) return null;
    const { month, date, vestedMonths, vestedFraction, cofounders: rawRows, totalVestedPct } = raw;
    if (month !== i + 1 || !isIsoDate(date)) return null;
    if (!isWhole(vestedMonths, 0, vesting.totalMonths) || !isNum(vestedFraction) || vestedFraction < 0 || vestedFraction > 1) return null;
    if (!Array.isArray(rawRows) || rawRows.length !== names.length) return null;
    const cofounders: { name: string; vestedPct: number }[] = [];
    for (let j = 0; j < rawRows.length; j++) {
      const row = rawRows[j];
      if (!isObj(row) || row.name !== names[j] || !isNum(row.vestedPct) || row.vestedPct < 0 || row.vestedPct > 100) return null;
      cofounders.push({ name: row.name as string, vestedPct: row.vestedPct });
    }
    if (!isNum(totalVestedPct) || totalVestedPct < 0 || totalVestedPct > 100) return null;
    // The total is the sum of the rounded cofounder values (to 4 decimals), so the table adds up.
    if (Math.abs(totalVestedPct - cofounders.reduce((t, c) => t + c.vestedPct, 0)) > 0.001) return null;
    out.push({ month, date, vestedMonths, vestedFraction, cofounders, totalVestedPct });
  }
  return out;
}

/**
 * Reads a `cofounder_split` result (its structuredContent) into the split the panel draws, or null when it is not
 * one or is malformed (missing fields, wrong types, shares that do not add up to 100, a total that is not the sum
 * of the cofounders' points, factor shares that are not the weights' own shares, dates that are not real calendar
 * dates, a schedule that does not match the vesting period). Never throws.
 */
export function founderSplitFromPayload(payload: unknown): FounderSplitView | null {
  if (!isObj(payload)) return null;
  const { cofounders: rawCofounders, totalPoints, factorWeights: rawWeights, vesting: rawVesting, schedule: rawSchedule, warnings: rawWarnings, markdown } = payload;
  if (!Array.isArray(rawCofounders) || rawCofounders.length < MIN_COFOUNDERS || rawCofounders.length > MAX_COFOUNDERS) return null;
  const cofounders: CofounderAllocation[] = [];
  for (const raw of rawCofounders) {
    const read = readCofounder(raw);
    if (!read) return null;
    cofounders.push(read);
  }
  if (cofounders.reduce((t, c) => t + c.basisPoints, 0) !== 10000) return null;
  if (!isNum(totalPoints) || totalPoints < 0) return null;
  // totalPoints is the sum of the cofounders' points as rounded (4 decimals), so the Total row equals the column. It
  // can be 0 when every score is tiny (a valid result: the shares still come from the exact points), so 0 is
  // allowed; a total that is not the rows' sum is not.
  const pointsSum = Math.round(cofounders.reduce((t, c) => t + c.points, 0) * 1e4) / 1e4;
  if (Math.abs(totalPoints - pointsSum) > 1e-6) return null;
  const factorWeights = readFactorWeights(rawWeights);
  const vesting = readVesting(rawVesting);
  if (!factorWeights || !vesting) return null;
  const schedule = readSchedule(rawSchedule, vesting, cofounders.map((c) => c.name));
  if (!schedule) return null;
  if (!Array.isArray(rawWarnings) || !rawWarnings.every(isStr)) return null;
  if (!isStr(markdown) || markdown.length === 0) return null;
  return { cofounders, totalPoints, factorWeights, vesting, schedule, warnings: [...rawWarnings], markdown };
}

/**
 * What the panel shows after a tool result: a valid `cofounder_split` payload replaces the split, any other
 * structured result (a new model answer) clears it, and a result with no structuredContent (text only) is ignored,
 * leaving whatever is on screen. The view's own saves (`fromView`) never change it.
 */
export function founderSplitAfterResult(current: FounderSplitView | null, payload: unknown, fromView = false): FounderSplitView | null {
  if (fromView) return current;
  if (payload === null || payload === undefined) return current;
  return founderSplitFromPayload(payload);
}

const slug = (s: string): string =>
  s
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60) || 'company';

/** The file name "Download .md" saves under, e.g. "lumen-labs-sample-founder-split.md". */
export const founderSplitFileName = (company: string): string => `${slug(company)}-founder-split.md`;

/** A number as the split report writes it: whole numbers grouped (2,130), fractions to 4 decimals without trailing zeros. */
const num = (n: number): string => (Number.isInteger(n) ? n.toLocaleString('en-US') : String(Number(n.toFixed(4))));

/** The shared vesting terms in one sentence: the same wording as the assistant's text report. */
export function founderSplitVestingText(v: CofounderVesting): string {
  if (v.cliffMonths > 0) {
    return `Vesting: ${v.totalMonths} months in total with a ${v.cliffMonths}-month cliff, starting ${v.startDate}; cliff date ${v.cliffDate}; fully vested ${v.fullyVestedDate}. Nothing vests before the cliff; at the cliff ${v.cliffMonths}/${v.totalMonths} of each grant vests, then 1/${v.totalMonths} each month.`;
  }
  return `Vesting: ${v.totalMonths} months in total with no cliff, starting ${v.startDate}; first vest ${v.firstVestDate}; fully vested ${v.fullyVestedDate}. 1/${v.totalMonths} of each grant vests each month.`;
}

/**
 * The founder split panel for the cap table view: empty when there is no split. Every value is escaped and every
 * number is formatted here from the payload; the split table and the vesting schedule scroll sideways inside
 * their own boxes on a phone, and the Markdown sits in a read-only textarea whose value is exactly `markdown`.
 */
export function founderSplitPanel(fs: FounderSplitView | null | undefined): string {
  if (!fs) return '';
  const v = fs.vesting;
  const factors = fs.factorWeights.map((f) => f.factor);
  const tiles = [
    tile('Cofounders', String(fs.cofounders.length), 'shares add up to 100.00%'),
    tile('Total points', num(fs.totalPoints), 'weight x score'),
    tile('Vesting', `${v.totalMonths} months`, v.cliffMonths > 0 ? `${v.cliffMonths}-month cliff` : 'no cliff'),
    tile('Fully vested', v.fullyVestedDate),
  ].join('');
  const splitHeads = factors.map((f) => `<th scope='col'>${esc(FACTOR_LABELS[f])}</th>`).join('');
  const splitRows = fs.cofounders
    .map((c) => {
      const cells = factors.map((f) => `<td>${esc(num(c.scores[f]))}</td>`).join('');
      const title = c.title ? ` <span class='muted'>${esc(c.title)}</span>` : '';
      return `<tr><th scope='row'>${esc(c.name)}${title}</th>${cells}<td>${esc(num(c.points))}</td><td><b>${esc(c.percentage.toFixed(2))}%</b></td></tr>`;
    })
    .join('');
  const splitTotal = `<tr class='total'><th scope='row'>Total</th>${factors.map(() => '<td></td>').join('')}<td>${esc(num(fs.totalPoints))}</td><td><b>100.00%</b></td></tr>`;
  // The weight and its share as the text report and the Markdown write them: a positive weight too small to print
  // reads "<0.000001", and its share "<0.01%", not 0.
  const weightItems = fs.factorWeights
    .map((f) => `<li><b>${esc(FACTOR_LABELS[f.factor])}</b> weight ${esc(fmtFactorWeight(f.weight))} <span class='muted'>· ${esc(fmtFactorWeightPct(f))} of the total weight</span></li>`)
    .join('');
  const schedHeads = fs.cofounders.map((c) => `<th scope='col'>${esc(c.name)}</th>`).join('');
  const schedRows = fs.schedule
    .map(
      (m) =>
        `<tr><th scope='row'>${m.month}</th><td>${esc(m.date)}</td>${m.cofounders.map((c) => `<td>${esc(fmtPct(c.vestedPct, 4))}</td>`).join('')}<td>${esc(fmtPct(m.totalVestedPct, 4))}</td></tr>`,
    )
    .join('');
  const warnings = fs.warnings.length
    ? `<ul class='insights fs-warnings'>${fs.warnings.map((w) => `<li>${esc(w)}</li>`).join('')}</ul>`
    : `<p class='muted'>None.</p>`;
  const lines = fs.markdown.split('\n').length;
  return `<section class='fs-panel' id='${FOUNDER_SPLIT_ID}' aria-label='Founder split'>
    <h2>Founder split</h2>
    <p class='muted'>How the cofounders split founder equity on their weighted factor scores, with a shared vesting schedule. Built when the assistant called cofounder_split; ask again after changing the scores. A planning model, not legal or tax advice.</p>
    <div class='tiles fs-tiles'>${tiles}</div>
    <h3>Cofounder shares</h3>
    <div class='scroll' tabindex='0' role='region' aria-label='Founder split by cofounder, scrollable'><table class='fs-table'><caption class='sr-only'>Founder split: each cofounder&#39;s factor scores, weighted points and share of the company</caption><tr><th scope='col'>Cofounder</th>${splitHeads}<th scope='col'>Points</th><th scope='col'>Share</th></tr>${splitRows}${splitTotal}</table></div>
    <h3>Factor weights</h3>
    <ul class='fs-weights'>${weightItems}</ul>
    <p class='muted'>Relative weights; a factor left out has weight 0. Points = weight x score (scores 0 to ${MAX_SCORE}; a missing score counts as 0).</p>
    <h3>Vesting</h3>
    <p class='fs-vesting'>${esc(founderSplitVestingText(v))}</p>
    <h3>Vesting schedule</h3>
    <p class='muted'>Cumulative percent of the company vested on each date.</p>
    <div class='scroll' tabindex='0' role='region' aria-label='Monthly vesting schedule, scrollable'><table class='fs-schedule'><caption class='sr-only'>Monthly vesting schedule: each cofounder&#39;s cumulative vested percent of the company and the total</caption><tr><th scope='col'>Month</th><th scope='col'>Date</th>${schedHeads}<th scope='col'>Total</th></tr>${schedRows}</table></div>
    <h3>Warnings</h3>
    ${warnings}
    <h3>Markdown</h3>
    <p class='muted'>The whole split as Markdown. Copy it into an email or document, or download it as a .md file.</p>
    <div class='csv-bar'>
      <button type='button' data-act='${FOUNDER_SPLIT_COPY_ACTION}' id='fs-copy'>Copy Markdown</button>
      <button type='button' data-act='${FOUNDER_SPLIT_DOWNLOAD_ACTION}' id='fs-download'>Download .md</button>
    </div>
    <textarea id='${FOUNDER_SPLIT_MARKDOWN_ID}' class='fs-markdown' readonly rows='${Math.min(20, Math.max(6, lines))}' spellcheck='false' aria-label='Founder split in Markdown'>
${esc(fs.markdown)}</textarea>
  </section>`;
}

/**
 * "Copy Markdown": copies the textarea's exact value with the clipboard API, and where the host or browser refuses
 * it (a sandboxed view without clipboard permission) selects the text and copies it with execCommand instead.
 */
export function copyFounderSplitMarkdown(api: ActionApi): void {
  const box = api.el.ownerDocument.getElementById(FOUNDER_SPLIT_MARKDOWN_ID) as HTMLTextAreaElement | null;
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
    api.setStatus(ok ? 'Copied the founder split Markdown.' : 'The Markdown is selected: press Ctrl+C (Cmd+C on a Mac) to copy it.', ok ? 'ok' : 'info');
  };
  const clip = typeof navigator !== 'undefined' ? navigator.clipboard : undefined;
  if (clip?.writeText) clip.writeText(text).then(() => api.setStatus('Copied the founder split Markdown.', 'ok'), fallback);
  else fallback();
}

registerAction({ id: FOUNDER_SPLIT_COPY_ACTION, run: copyFounderSplitMarkdown });
