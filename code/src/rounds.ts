/**
 * Dilution path: the priced round, then up to four later rounds, one after another.
 *
 * Each later round is the same model as the first (`computeCapTable`), applied to the cap table the
 * round before it left: every holder keeps its shares, the SAFEs that converted and the round's new
 * investors become preferred holders (money invested and the round's liquidation terms), granted
 * options stay granted, and the unissued pool after the round is the pool the next round starts
 * from. A later round has no SAFEs of its own (they all converted in the first priced round).
 *
 * The question it answers is "how much will I own after this round and the next one?", and in a
 * sale after the last round, who gets what (every series keeps its own preference and price).
 *
 * Anti-dilution: a note that converted in the priced round with `antiDilution` set keeps its conversion price
 * into the later rounds (`NoteProtection`). A later round priced below that price lowers it (broad-based or
 * narrow-based weighted average, or full ratchet) and adds the note's extra shares before the new money; the path
 * also runs the same rounds without the protections to show what each one changes (`RoundPath.antiDilution`).
 *
 * This is a planning model, not legal or tax advice.
 */
import {
  computeCapTable,
  exitWaterfall,
  resolveHolders,
  MAX_ROUND_SCENARIO_POOL_PCT,
  type AntiDilution,
  type AntiDilutionAdjustment,
  type CapRowKind,
  type CapTableInput,
  type CapTableResult,
  type Holder,
  type NoteProtection,
  type OptionGrant,
  type PayToPlayOutcome,
  type PricedRound,
} from './captable';
import { fmtMoney, fmtNum, fmtPct, fmtRatio, fmtSharePrice } from './format';

/** At most this many rounds after the priced round. */
export const MAX_LATER_ROUNDS = 4;

export const ANTI_DILUTION_LABELS: Record<Exclude<AntiDilution, 'none'>, string> = {
  'broad-based': 'Broad-based weighted average',
  'narrow-based': 'Narrow-based weighted average',
  'full-ratchet': 'Full ratchet',
};

/** `laterRounds` are ignored (with a warning) when `round` is not set. */
export type RoundPathInput = CapTableInput;

export interface StageHolder {
  /** Stable across stages: a holder's id, a SAFE's id, `options-granted`, `option-pool`, `round-<n>`. */
  id: string;
  name: string;
  kind: CapRowKind;
  shares: number;
  pct: number;
}

export interface RoundStage {
  /** "Today", or the round's name. */
  label: string;
  /** Null for today. */
  roundName: string | null;
  pricePerShare: number | null;
  preMoney: number | null;
  postMoney: number | null;
  investment: number | null;
  totalShares: number;
  poolTopUp: number;
  founderPct: number;
  holders: StageHolder[];
}

/** One anti-dilution adjustment in a later round, with the same round's numbers without the protection. */
export interface AntiDilutionAdjustmentCompared extends AntiDilutionAdjustment {
  /** The note's ownership after the round without anti-dilution. */
  pctAfterWithout: number;
}

/** A later round in which at least one converted note's anti-dilution lowered its conversion price. */
export interface AntiDilutionRound {
  roundName: string;
  /** The round's price per share with the anti-dilution shares in its pre-money, and without them. */
  pricePerShare: number;
  pricePerShareWithout: number;
  totalAfter: number;
  totalAfterWithout: number;
  /** Founders' ownership after the round, with and without anti-dilution (the dilution to existing holders). */
  founderPctAfter: number;
  founderPctAfterWithout: number;
  /** Everyone on the table before the round (not the adjusted notes, not the round's new investors), with and without. */
  existingPctAfter: number;
  existingPctAfterWithout: number;
  adjustments: AntiDilutionAdjustmentCompared[];
}

/** One holder's pay-to-play outcome, with the same round without the provision. */
export interface PayToPlayHolderCompared extends PayToPlayOutcome {
  /** The holder's ownership after the round without the pay-to-play provision. */
  pctAfterWithout: number;
  /** The holder's liquidation preference after the round without the provision. */
  preferenceAfterWithout: number;
}

/** A round with a pay-to-play provision that converted or admitted at least one existing preferred holder. */
export interface PayToPlayRound {
  roundName: string;
  /** 0 for the priced round, 1 for the first later round, ... (index into `RoundPath.results`). */
  roundIndex: number;
  /** Total liquidation preferences after the round, with and without the provision. */
  totalPreference: number;
  totalPreferenceWithout: number;
  founderPctAfter: number;
  founderPctAfterWithout: number;
  /** Every holder on the table before the round, with what it buys in the round (not the new investors). */
  existingPctAfter: number;
  existingPctAfterWithout: number;
  holders: PayToPlayHolderCompared[];
}

export interface RoundPath {
  /** Today, then one stage per priced round. Just today when no round is set. */
  stages: RoundStage[];
  /** One cap table per priced round (empty when no round is set). */
  results: CapTableResult[];
  /** The cap table after the last round (or today's when no round is set): use it for an exit. */
  final: CapTableResult;
  /** Name of the last round, or null when no round is set. */
  finalRoundName: string | null;
  /** Later rounds where a note's anti-dilution applied (empty when none did). */
  antiDilution: AntiDilutionRound[];
  /** Rounds (the priced round or a later one) where a pay-to-play provision converted or admitted a holder. */
  payToPlay: PayToPlayRound[];
  /** The cap table after the last round with no pay-to-play provision (null when no round has one). */
  finalWithoutPayToPlay: CapTableResult | null;
  /** Cash the company receives from option exercises across the path (exercised x strike; in the priced round). */
  optionCash: number;
  warnings: string[];
  insights: string[];
}

/** Valid later rounds: positive pre-money and investment, at most `MAX_LATER_ROUNDS`. */
export function laterRoundsOf(input: Pick<RoundPathInput, 'laterRounds'>): PricedRound[] {
  return (input.laterRounds ?? [])
    .filter((r) => r && Number.isFinite(r.preMoney) && r.preMoney > 0 && Number.isFinite(r.investment) && r.investment > 0)
    .slice(0, MAX_LATER_ROUNDS);
}

/**
 * The cap table a round leaves, as the input for the next round. `roundNo` numbers the new-investor
 * row ids (`round-1` is the priced round), so the same investors keep one id through later stages.
 * With `antiDilution`, the notes that converted in the priced round and asked for anti-dilution carry
 * their conversion price into the next round (the current price after any earlier adjustment).
 */
function carryForward(prev: CapTableResult, prevInput: CapTableInput, roundNo: number, antiDilution: boolean): CapTableInput {
  // The rows carry the unique holder ids computeCapTable gave them (a repeated id or a reserved row id was
  // prefixed `holder:`), so the raw holders are keyed by those same ids; otherwise a renamed holder is not found
  // (its preferred terms and pro-rata right are dropped) and a repeated id finds the last holder sent with it.
  const original = new Map(resolveHolders(prevInput.holders).map(({ id, holder }) => [id, holder]));
  const round = prevInput.round!;
  const roundName = prev.roundName ?? `Round ${roundNo}`;
  const terms = round.liquidation ?? {};
  const takes = new Map(prev.proRata.map((t) => [t.id, t]));
  const converted = new Map(prev.payToPlay.filter((o) => o.action === 'converted').map((o) => [o.id, o]));
  // Secondary sales: the seller keeps its remaining shares and its terms after the sale; a buyer keeps the class
  // it bought (common, or the same preferred series with its share of the money invested).
  const sold = new Map(prev.secondarySales.map((o) => [o.seller, o]));
  const buyers = new Map(prev.secondarySales.map((o) => [o.buyer, o]));
  const protections: NoteProtection[] = !antiDilution
    ? []
    : prev.noteProtections.length
      ? prev.noteProtections.map((p) => ({ ...p }))
      : prev.noteConversions
          .filter((c) => c.antiDilution !== 'none' && c.shares > 0 && c.price !== null)
          .map((c) => ({ id: c.id, amount: c.amount, conversionPrice: c.price!, antiDilution: c.antiDilution as Exclude<AntiDilution, 'none'> }));
  // The group's right in the next rounds: the take-up of the holder rows in it (a SAFE's or note's right ends here).
  const groupPct = (group: string): number => {
    let best = 0;
    for (const [id, h] of original) if ((h.proRataGroup || id) === group) best = Math.max(best, h.proRataPct ?? 0);
    return best;
  };
  const holders: Holder[] = [];
  let optionsGranted = 0;
  let pool = 0;
  for (const row of prev.rows) {
    if (row.kind === 'options') optionsGranted = row.sharesAfter;
    else if (row.kind === 'pool') pool = row.sharesAfter;
    else if (row.kind === 'safe' || row.kind === 'note') {
      // Safe Preferred Stock: the round's terms on the SAFE's purchase amount; its own price keeps it its
      // own series unless it converted at the round price (the series key includes the price per share).
      // A converted note is the same, on principal + interest.
      if (row.sharesAfter > 0) {
        holders.push({ id: row.id, name: row.name, kind: 'investor', shares: row.sharesAfter, preferred: { ...terms, invested: row.invested, series: roundName } });
      }
    } else if (row.kind === 'pro-rata') {
      // Bought at the round price, in the round's series; it stays with its group for the next pro rata.
      const t = takes.get(row.id);
      const group = t?.group ?? row.id;
      const pct = t?.continues ? groupPct(group) : 0;
      holders.push({
        id: `${row.id}:${roundNo}`,
        name: row.name,
        kind: 'investor',
        shares: row.sharesAfter,
        preferred: { ...terms, invested: row.invested, series: roundName },
        ...(t?.continues ? { proRataGroup: group } : {}),
        ...(pct > 0 ? { proRataPct: pct } : {}),
      });
    } else if (row.kind === 'new-investor') {
      const pct = round.proRataPct ?? 0;
      holders.push({
        id: `round-${roundNo}`,
        name: row.name,
        kind: 'investor',
        shares: row.sharesAfter,
        preferred: { ...terms, invested: row.invested, series: roundName },
        ...(pct > 0 ? { proRataPct: pct } : {}),
      });
    } else {
      const h = original.get(row.id);
      // Pay-to-play: a holder whose preferred converted keeps the converted terms (common, or the lesser series).
      // Secondary sale: the seller keeps the terms left after it; a buyer keeps the class it bought.
      const conv = converted.get(row.id);
      const s = sold.get(row.id);
      const buyer = buyers.get(row.id);
      // A seller's remaining terms win over a buyer's purchase: a buyer that resold holds only what is left.
      const preferred = s ? s.sellerPreferredAfter : buyer ? buyer.preferred : conv ? conv.preferredAfter : h?.preferred;
      holders.push({
        id: row.id,
        name: row.name,
        kind: row.kind as Holder['kind'],
        shares: row.sharesAfter,
        ...(preferred ? { preferred } : {}),
        ...(h?.proRataPct ? { proRataPct: h.proRataPct } : {}),
        ...(h?.proRataGroup ? { proRataGroup: h.proRataGroup } : {}),
      });
    }
  }
  // Option grants: the unexercised options carry their strikes into the later rounds (the exercised shares are
  // holder rows by now). With grants listed they are the granted options, so optionsGranted is left at 0.
  // A vesting grant carries its schedule and the shares exercised so far (`vestingPriorExercised`), so its
  // remaining options keep vesting on the original grant's dates (round 29).
  const grants: OptionGrant[] = prev.optionGrants
    .filter((g) => g.unexercised > 0)
    .map((g) => {
      const out: OptionGrant = { id: g.id, holder: g.holder, kind: g.kind, shares: g.unexercised, strikePrice: g.strikePrice };
      if (g.vesting) {
        const prior = g.vesting.priorExercised + g.exercised;
        return { ...out, grantDate: g.vesting.grantDate, totalMonths: g.vesting.totalMonths, cliffMonths: g.vesting.cliffMonths, ...(prior > 0 ? { vestingPriorExercised: prior } : {}) };
      }
      return out;
    });
  return {
    holders,
    optionsGranted: grants.length ? 0 : optionsGranted,
    optionPoolAvailable: pool,
    safes: [],
    round: null,
    ...(grants.length ? { optionGrants: grants } : {}),
    ...(protections.length ? { noteProtections: protections } : {}),
    ...(typeof prevInput.asOf === 'string' ? { asOf: prevInput.asOf } : {}),
    ...(typeof prevInput.exitDate === 'string' ? { exitDate: prevInput.exitDate } : {}),
    currency: prevInput.currency,
  };
}

const stageHolders = (r: CapTableResult, after: boolean, roundNo: number): StageHolder[] =>
  r.rows
    .filter((row) => (after ? row.sharesAfter > 0 : row.sharesBefore > 0))
    .map((row) => ({
      id: row.kind === 'new-investor' ? `round-${roundNo}` : row.kind === 'pro-rata' ? `${row.id}:${roundNo}` : row.id,
      name: row.name,
      kind: row.kind,
      shares: after ? row.sharesAfter : row.sharesBefore,
      pct: after ? row.pctAfter : row.pctBefore,
    }));

/** The same input with every round's pay-to-play provision removed (the comparison path). */
function withoutPayToPlay(input: RoundPathInput): RoundPathInput {
  const clean = <T extends PricedRound>(r: T): T => {
    if (!r || r.payToPlay === undefined) return r;
    const { payToPlay: _drop, ...rest } = r;
    return rest as T;
  };
  return {
    ...input,
    ...(input.round ? { round: clean(input.round) } : {}),
    ...(input.laterRounds ? { laterRounds: input.laterRounds.map(clean) } : {}),
  };
}

/**
 * Row ids the dilution path gives its own rows: `round-<n>`, the investors of each round (`round-1` is the priced
 * round, `round-5` the last stage: MAX_LATER_ROUNDS + 1), and `pro-rata:...`, a pro-rata purchase carried into
 * the next round. A holder (or SAFE, note or secondary sale) sent with one of these ids is given a fresh id at the
 * start of the path, as computeCapTable does for the row ids it creates itself (`holder:`, `safe:`, `note:`,
 * `secondary:`). Left as it was, the holder and the path's own row share the id in the stages: `pathRows` merges
 * the two rows (the view's "Later rounds" table showed the holder at the new investor's percent) and
 * `round_forecast` took the holder for the earlier round's investor (QA round 41).
 */
const PATH_ROUND_IDS = new Set(Array.from({ length: MAX_LATER_ROUNDS + 1 }, (_, i) => `round-${i + 1}`));
const isPathRowId = (id: unknown): id is string => typeof id === 'string' && (PATH_ROUND_IDS.has(id) || id.startsWith('pro-rata:'));

/** Row ids the cap table gives its own rows (captable.ts RESERVED_ROW_IDS); no fresh id may take one. */
const CAP_RESERVED_ROW_IDS = ['options-granted', 'option-pool', 'new-investors'];

/** Adds `list:id` (then `list:id#2`, ...) to `taken` and returns the first free id, numbering as captable.ts does. */
function nextFreeId(taken: Set<string>, list: string, id: string): string {
  let out = id;
  for (let n = 1; taken.has(out); n++) out = n === 1 ? `${list}:${id}` : `${list}:${id}#${n}`;
  taken.add(out);
  return out;
}

/**
 * Whether the path's own `round-<n>` investor row (round 1 is the priced round) already exists when `roundNo`
 * starts. (A `pro-rata:...` id is not checked: whether one exists depends on the groups' claims in earlier rounds.)
 */
function pathRoundInvestorBefore(id: string, roundNo: number): boolean {
  const m = /^round-(\d+)$/.exec(id);
  if (!m) return false;
  const k = Number(m[1]);
  return k >= 1 && k < roundNo;
}

/**
 * The input with holder, SAFE, note and secondary sale ids that collide with the path's own row ids renamed, and
 * every reference to a renamed row pointed at its new id (QA round 42).
 *
 * A renamed row gets a *fresh* id (`holder:round-1`, else `holder:round-1#2`, ...) that no other row in the input
 * uses and that is no other string the cap table compares with a row id — a holder's or secondary buyer's name, a
 * holder's `proRataGroup`, a `payToPlay.participating` entry, a secondary `seller` or a `noteProtections[].id` — so
 * a row that already had that id or name never changes and no reference gains or changes its target (QA round 43).
 * References are keyed by the ids computeCapTable gives the input's rows before the renaming (a repeated id
 * already got its `holder:` prefix there), and remapped:
 * - a secondary sale's `seller` (holder ids, then earlier buyers, before names);
 * - `payToPlay.participating` in the priced round (holders) and in later rounds (holders, converted SAFEs and
 *   notes, and earlier secondary buyers), where an old `round-<n>` id keeps naming the path's own investor row
 *   of that round too, if it exists by then (before round 41 both rows shared the id and both matched);
 * - a holder's `proRataGroup` (a holder, SAFE, note or secondary buyer id: the rows a later round carries);
 * - `noteProtections[].id` (a converted note's holder id).
 * Without it, a secondary sale whose seller was a renamed holder threw "no holder with id or name", a
 * `participating` holder silently stopped participating, and a holder that already had the new id (`holder:round-1`
 * next to `round-1`) was shadowed by the renamed row (a sale or participation went to the wrong holder).
 */
function reservePathRowIds(input: CapTableInput): CapTableInput {
  const rawHolders = Array.isArray(input.holders) ? input.holders : [];
  const rawSafes = Array.isArray(input.safes) ? input.safes : [];
  const rawNotes = Array.isArray(input.notes) ? input.notes : [];
  const rawSecondaries = Array.isArray(input.secondaries) ? input.secondaries : [];
  const rawGrants = Array.isArray(input.optionGrants) ? input.optionGrants : [];
  const num = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? v : 0);
  // A secondary sale's buyer id is its id, trimmed and cut to 60 characters (captable.ts), else `secondary-<n>`.
  const secondaryGiven = (s: NonNullable<CapTableInput['secondaries']>[number], i: number): string =>
    typeof s.id === 'string' && s.id.trim() ? s.id.trim().slice(0, 60) : `secondary-${i + 1}`;

  // The ids computeCapTable gives the input's rows as sent, in its own order: holders, SAFEs, grants, notes, then
  // the rows it creates before a secondary buyer — pro-rata takes (`pro-rata:<group>`) and exercised options
  // (`option:exercise:<grant>`) — and secondary buyers. A fresh id must avoid all of them (the rows that keep
  // their id) and the cap table's own.
  const taken = new Set<string>(CAP_RESERVED_ROW_IDS);
  const oldHolders = resolveHolders(input.holders);
  for (const h of oldHolders) taken.add(h.id);
  const oldSafeIds = rawSafes.filter((s) => s && num(s.amount) > 0).map((s, i) => nextFreeId(taken, 'safe', s.id || `safe-${i + 1}`));
  const exercisedGrants: string[] = [];
  const pinnedGrantIds = new Map<number, string>();
  for (const [gi, g] of rawGrants.entries()) {
    if (!g || typeof g !== 'object' || !(num(g.shares) > 0)) continue;
    const id = typeof g.id === 'string' && g.id.trim() ? g.id.trim().slice(0, 60) : `grant-${gi + 1}`;
    const gid = nextFreeId(taken, 'grant', id);
    pinnedGrantIds.set(gi, gid);
    if (num(g.exercised) > 0) exercisedGrants.push(gid);
  }
  const oldNoteIds = rawNotes.filter((n) => n && num(n.principal) > 0).map((n, i) => nextFreeId(taken, 'note', n.id || `note-${i + 1}`));
  // Pro-rata takes in the priced round: one per claim group with a take-up (holders in order, then SAFEs, then
  // notes; a holder listed as participating takes 100%). Only the ids matter here, so whether a secondary buyer's
  // id was bumped past a generated `pro-rata:<group>` (QA round 44) matches what computeCapTable will give it.
  const round0 = input.round && num(input.round.preMoney) > 0 && num(input.round.investment) > 0 ? input.round : null;
  if (round0) {
    const p2pRaw = round0.payToPlay && typeof round0.payToPlay === 'object' && !Array.isArray(round0.payToPlay) ? (round0.payToPlay as Record<string, unknown>) : null;
    const listed = new Set<string>(Array.isArray(p2pRaw?.participating) ? p2pRaw!.participating.filter((x): x is string => typeof x === 'string').map((x) => x.trim()) : []);
    const applies = Array.isArray(p2pRaw?.appliesTo) ? p2pRaw!.appliesTo.filter((x): x is string => typeof x === 'string').map((x) => x.trim().toLowerCase()) : [];
    const clampPct = (v: unknown): number => Math.min(100, Math.max(0, num(v)));
    const claims = new Map<string, { group: string; takePct: number }>();
    const addClaim = (key: string, group: string, takePct: number): void => {
      const at = claims.get(key);
      if (at) at.takePct = Math.max(at.takePct, takePct);
      else claims.set(key, { group, takePct });
    };
    const liveHolders = rawHolders.filter((h) => h && num(h.shares) > 0);
    oldHolders.forEach(({ id: oldId }, i) => {
      const h = liveHolders[i]!;
      const group = typeof h.proRataGroup === 'string' && h.proRataGroup ? h.proRataGroup : oldId;
      const pref = h.preferred && num(h.preferred.invested) > 0 ? h.preferred : undefined;
      const series = typeof pref?.series === 'string' ? pref.series.trim().toLowerCase() : '';
      const listedHere = pref !== undefined && listed.has(oldId) && (applies.length === 0 || applies.includes(series));
      addClaim(`holder\u0000${group}`, group, listedHere ? 100 : clampPct(h.proRataPct));
    });
    let sIdx = 0;
    for (const s of rawSafes) {
      if (!s || !(num(s.amount) > 0)) continue;
      const id = oldSafeIds[sIdx++]!;
      const pct = clampPct(s.proRataPct);
      if (pct > 0) addClaim(`safe\u0000${id}`, id, pct);
    }
    let nIdx = 0;
    for (const n of rawNotes) {
      if (!n || !(num(n.principal) > 0)) continue;
      const id = oldNoteIds[nIdx++]!;
      const pct = clampPct(n.proRataPct);
      if (pct > 0) addClaim(`note\u0000${id}`, id, pct);
    }
    for (const c of claims.values()) if (c.takePct > 0) nextFreeId(taken, 'pro-rata', `pro-rata:${c.group}`);
  }
  for (const gid of exercisedGrants) nextFreeId(taken, 'option', `exercise:${gid}`);
  const oldSecondaryIds = rawSecondaries.map((s, i) => {
    if (!s || !(num(s.shares) > 0)) return null;
    return nextFreeId(taken, 'secondary', secondaryGiven(s, i));
  });

  // Strings the cap table compares with row ids that are not row ids: a holder's or secondary buyer's name (a
  // secondary sale's seller matches by id, then by trimmed case-insensitive name), a holder's proRataGroup, a
  // payToPlay.participating entry (trimmed), a secondary seller (trimmed) and a noteProtections id. A fresh id
  // equal to one of them would shadow or bind the wrong reference (QA round 43).
  const avoid = new Set<string>();
  const avoidNames = new Set<string>();
  const addName = (name: unknown): void => {
    if (typeof name === 'string' && name.trim()) avoidNames.add(name.trim().toLowerCase());
  };
  let holderNo = 0;
  for (const h of rawHolders) {
    if (!h || !(num(h.shares) > 0)) continue;
    holderNo += 1;
    addName(h.name || `Holder ${holderNo}`);
    if (typeof h.proRataGroup === 'string' && h.proRataGroup) avoid.add(h.proRataGroup);
  }
  for (const s of rawSecondaries) {
    if (!s || !(num(s.shares) > 0)) continue;
    if (typeof s.seller === 'string' && s.seller.trim()) avoid.add(s.seller.trim());
    const b = s.buyer && typeof s.buyer === 'object' && !Array.isArray(s.buyer) ? (s.buyer as { name?: unknown }) : {};
    const bName = typeof b.name === 'string' && b.name.trim() ? b.name.trim() : 'Secondary buyer';
    addName(bName.slice(0, 80));
  }
  const addParticipating = (round: PricedRound | null | undefined): void => {
    const parts = round?.payToPlay?.participating;
    if (!Array.isArray(parts)) return;
    for (const p of parts) if (typeof p === 'string' && p.trim()) avoid.add(p.trim());
  };
  addParticipating(input.round);
  if (Array.isArray(input.laterRounds)) for (const r of input.laterRounds) addParticipating(r);
  if (Array.isArray(input.noteProtections)) {
    for (const p of input.noteProtections) if (p && typeof p.id === 'string') avoid.add(p.id);
  }

  const used = new Set<string>(taken);
  const freshTaken = new Set<string>();
  // A renamed row always gets its list's prefix (the bare id belongs to the path now), avoiding every existing
  // row's id, every other fresh id and every string listed in `avoid`. Its own old id is free (it is unique to the
  // row, and any reference string equal to it names this row), so a buyer the cap table already prefixed
  // (`secondary:round-1` because a holder held `round-1`) can keep that id unless another renamed row has taken it.
  const freshId = (prefix: string, id: string, oldId: string): string => {
    const isTaken = (x: string): boolean =>
      (used.has(x) && x !== oldId) || freshTaken.has(x) || (x !== oldId && (avoid.has(x) || avoidNames.has(x.toLowerCase())));
    let out = `${prefix}:${id}`;
    for (let n = 2; isTaken(out); n++) out = `${prefix}:${id}#${n}`;
    freshTaken.add(out);
    return out;
  };
  const holderRenames = new Map<string, string>();
  let hi = 0;
  const renamedHolders = rawHolders.map((h) => {
    if (!h || !(num(h.shares) > 0)) return h;
    const oldId = oldHolders[hi++]!.id;
    if (!isPathRowId(h.id)) return h;
    const fresh = freshId('holder', h.id, oldId);
    holderRenames.set(oldId, fresh);
    return { ...h, id: fresh };
  });
  const safeRenames = new Map<string, string>();
  let si = 0;
  const renamedSafes = rawSafes.map((s) => {
    if (!s || !(num(s.amount) > 0)) return s;
    const oldId = oldSafeIds[si++]!;
    if (!isPathRowId(s.id)) return s;
    const fresh = freshId('safe', s.id, oldId);
    safeRenames.set(oldId, fresh);
    return { ...s, id: fresh };
  });
  const noteRenames = new Map<string, string>();
  let ni = 0;
  const renamedNotes = rawNotes.map((n) => {
    if (!n || !(num(n.principal) > 0)) return n;
    const oldId = oldNoteIds[ni++]!;
    if (!isPathRowId(n.id)) return n;
    const fresh = freshId('note', n.id, oldId);
    noteRenames.set(oldId, fresh);
    return { ...n, id: fresh };
  });
  const secondaryRenames = new Map<string, string>();
  const secondaryRenameOrder: Array<{ index: number; oldId: string; fresh: string }> = [];
  const renamedSecondaries = rawSecondaries.map((s, i) => {
    const oldId = oldSecondaryIds[i];
    if (!s || oldId === null || oldId === undefined) return s;
    const given = secondaryGiven(s, i);
    if (!isPathRowId(given)) return s;
    const fresh = freshId('secondary', given, oldId);
    secondaryRenames.set(oldId, fresh);
    secondaryRenameOrder.push({ index: i, oldId, fresh });
    return { ...s, id: fresh };
  });

  // A group names a holder or any row a later round carries as a holder (a converted SAFE, note or secondary
  // buyer); a seller is matched by id among the holder rows and earlier buyers only (SAFEs and notes are not rows
  // yet); participating names holders: the input's, and (in later rounds) converted SAFEs, notes and earlier buyers.
  const rowRenames = new Map<string, string>([...holderRenames, ...safeRenames, ...noteRenames, ...secondaryRenames]);
  const groupRenames = rowRenames;
  const participatingRenames = rowRenames;
  // A carried pro-rata purchase of a group whose name changed with the renames (a renamed holder's own id or a
  // renamed SAFE, note or buyer id, `round-1` -> `holder:round-1`; or a holder's orphan group, `round-1` ->
  // `group:round-1`): its row id in a later round follows the new group, `pro-rata:<group>:<round>` ->
  // `pro-rata:<new group>:<round>` (twice the prefix when a SAFE or note claim sharing the group name took after
  // the holder claim: `pro-rata:pro-rata:<group>:<round>`), so a `participating` entry naming the carried row by
  // the id it would have had (or had before the renames) follows it.
  const carriedGroupId = (id: string, roundNo: number): string | undefined => {
    const prefix = 'pro-rata:';
    if (!id.startsWith(prefix)) return undefined;
    const rest = id.slice(prefix.length);
    const bodies: Array<{ bumps: number; text: string }> = [{ bumps: 0, text: rest }];
    if (rest.startsWith(prefix)) bodies.push({ bumps: 1, text: rest.slice(prefix.length) });
    for (const { bumps, text } of bodies) {
      for (const map of [rowRenames, orphanGroupRenames]) {
        for (const [oldGroup, newGroup] of map) {
          const head = `${oldGroup}:`;
          if (!text.startsWith(head)) continue;
          const round = Number(text.slice(head.length));
          if (Number.isInteger(round) && round >= 1 && round < roundNo) return `${prefix}${prefix.repeat(bumps)}${newGroup}:${round}`;
        }
      }
    }
    return undefined;
  };
  const remapParticipating = (round: PricedRound | null | undefined, roundNo: number): PricedRound | null | undefined => {
    const p2p = round?.payToPlay;
    if (!p2p || !Array.isArray(p2p.participating)) return round;
    let changed = false;
    const out: string[] = [];
    for (const raw of p2p.participating) {
      const id = typeof raw === 'string' ? raw.trim() : '';
      const to = id ? participatingRenames.get(id) : undefined;
      if (to === undefined) {
        const carried = id ? carriedGroupId(id, roundNo) : undefined;
        if (carried === undefined) {
          out.push(raw);
          continue;
        }
        changed = true;
        out.push(carried);
        continue;
      }
      changed = true;
      out.push(to);
      // A later round's old id may also have named a row an earlier round created with it: keep both, as before.
      if (pathRoundInvestorBefore(id, roundNo)) out.push(id);
    }
    return changed ? { ...round!, payToPlay: { ...p2p, participating: out } } : round;
  };

  // A holder's proRataGroup that is a path row id (`round-<n>`, `pro-rata:...`) but names no renamed row would
  // merge with the path's own row carried into a later round (the new investor's row has id `round-<n>`, a carried
  // pro-rata row a `pro-rata:` id, and a row without a group is its own group): give the group its own name.
  const orphanGroupRenames = new Map<string, string>();
  const groupNames = new Set<string>(avoid);
  const freshGroup = (g: string): string => {
    const takenGroup = (x: string): boolean => used.has(x) || freshTaken.has(x) || groupNames.has(x);
    let out = `group:${g}`;
    for (let n = 2; takenGroup(out); n++) out = `group:${g}#${n}`;
    groupNames.add(out);
    return out;
  };
  for (const h of rawHolders) {
    if (!h || !(num(h.shares) > 0)) continue;
    const g = h.proRataGroup;
    if (typeof g === 'string' && g && !groupRenames.has(g) && isPathRowId(g) && !orphanGroupRenames.has(g)) orphanGroupRenames.set(g, freshGroup(g));
  }

  const anyRename = holderRenames.size + safeRenames.size + noteRenames.size + secondaryRenames.size + orphanGroupRenames.size > 0;
  if (!anyRename) return input;

  const holdersOut = renamedHolders.map((h) => {
    if (!h || typeof h.proRataGroup !== 'string') return h;
    const to = groupRenames.get(h.proRataGroup) ?? orphanGroupRenames.get(h.proRataGroup);
    return to === undefined ? h : { ...h, proRataGroup: to };
  });
  const secondariesOut = renamedSecondaries.map((s, i) => {
    if (!s || typeof s.seller !== 'string') return s;
    // A seller is looked up among the holders, exercised option rows and the buyers of EARLIER sales only: a
    // string equal to this sale's or a later sale's old id names no buyer there (it may name a holder by name), so
    // only the earlier sales' renames apply (QA round 45).
    const id = s.seller.trim();
    let to = holderRenames.get(id);
    if (to === undefined) for (const r of secondaryRenameOrder) if (r.index < i && r.oldId === id) { to = r.fresh; break; }
    return to === undefined ? s : { ...s, seller: to };
  });
  const roundOut = remapParticipating(input.round, 1);
  // A later round's number is its place among the valid rounds (laterRoundsOf skips invalid ones and stops at
  // MAX_LATER_ROUNDS), so the priced round is 1 and the first valid later round is 2.
  let roundNo = 1;
  const laterOut = Array.isArray(input.laterRounds)
    ? input.laterRounds.map((r) => {
        const valid = r && Number.isFinite(r.preMoney) && r.preMoney > 0 && Number.isFinite(r.investment) && r.investment > 0;
        if (!valid || roundNo > MAX_LATER_ROUNDS) return r;
        roundNo += 1;
        return remapParticipating(r, roundNo);
      })
    : input.laterRounds;
  const protectionsOut = Array.isArray(input.noteProtections)
    ? input.noteProtections.map((p) => (p && holderRenames.has(p.id) ? { ...p, id: holderRenames.get(p.id)! } : p))
    : input.noteProtections;
  // Grants are not renamed, but the id computeCapTable gives one as sent can depend on a path id that renaming a
  // holder, SAFE or note frees (`round-1`): its exercised row would then take `exercise:<bare id>` instead of the
  // `exercise:grant:<id>` computeCapTable gives the input as sent. Pin each grant to its as-sent id (QA round 45).
  const grantsOut = rawGrants.map((g, gi) => {
    const pinned = pinnedGrantIds.get(gi);
    if (!g || pinned === undefined || g.id === pinned) return g;
    return { ...g, id: pinned };
  });
  const grantsChanged = grantsOut.some((g, gi) => g !== rawGrants[gi]);
  return {
    ...input,
    ...(Array.isArray(input.holders) ? { holders: holdersOut as Holder[] } : {}),
    ...(input.safes !== undefined ? { safes: renamedSafes as CapTableInput['safes'] } : {}),
    ...(input.notes !== undefined ? { notes: renamedNotes as CapTableInput['notes'] } : {}),
    ...(input.secondaries !== undefined ? { secondaries: secondariesOut as CapTableInput['secondaries'] } : {}),
    ...(grantsChanged ? { optionGrants: grantsOut as CapTableInput['optionGrants'] } : {}),
    ...(roundOut !== input.round ? { round: roundOut } : {}),
    ...(laterOut !== input.laterRounds ? { laterRounds: laterOut as PricedRound[] | undefined } : {}),
    ...(protectionsOut !== input.noteProtections ? { noteProtections: protectionsOut } : {}),
  };
}

/** The priced round and its later rounds, with or without the notes' anti-dilution and the rounds' pay-to-play. */
function runPath(
  reserved: RoundPathInput,
  antiDilution: boolean,
  payToPlay: boolean,
): { first: CapTableResult; results: CapTableResult[]; stages: RoundStage[]; warnings: string[]; ignored: boolean } {
  // `reserved` is the input with the path's row ids reserved (see `reservePathRowIds`), done once in
  // `computeRoundPath` on the input as sent, before pay-to-play is stripped for the comparison run: a fresh id
  // avoids the `payToPlay.participating` strings, so reserving the stripped input would let the two runs give the
  // same row different ids (the comparison then looked the row up under the main run's id and missed it) (QA round 44).
  const source = payToPlay ? reserved : withoutPayToPlay(reserved);
  const later = laterRoundsOf(source);
  const warnings: string[] = [];
  const first = computeCapTable(source);
  const today: RoundStage = {
    label: 'Today',
    roundName: null,
    pricePerShare: null,
    preMoney: null,
    postMoney: null,
    investment: null,
    totalShares: first.totalBefore,
    poolTopUp: 0,
    founderPct: first.founderPctBefore,
    holders: stageHolders(first, false, 1),
  };
  if (!first.hasRound) {
    if (later.length) warnings.push('Later rounds are modelled after the priced round: set the priced round first.');
    return { first, results: [], stages: [today], warnings, ignored: true };
  }

  const stageOf = (r: CapTableResult, roundNo: number, investment: number): RoundStage => ({
    label: r.roundName ?? `Round ${roundNo}`,
    roundName: r.roundName,
    pricePerShare: r.pricePerShare,
    preMoney: r.preMoney,
    postMoney: r.postMoney,
    investment,
    totalShares: r.totalAfter,
    poolTopUp: r.poolTopUp,
    founderPct: r.founderPctAfter,
    holders: stageHolders(r, true, roundNo),
  });

  const results = [first];
  const stages = [today, stageOf(first, 1, source.round!.investment)];
  let prev = first;
  let prevInput: CapTableInput = source;
  later.forEach((round, i) => {
    const roundNo = i + 2;
    const named = { ...round, name: round.name || `Round ${roundNo}` };
    const input: CapTableInput = { ...carryForward(prev, prevInput, roundNo - 1, antiDilution), round: named };
    let r: CapTableResult;
    try {
      r = computeCapTable(input);
    } catch (err) {
      throw new Error(`${named.name}: ${err instanceof Error ? err.message : String(err)}`);
    }
    results.push(r);
    stages.push(stageOf(r, roundNo, named.investment));
    prev = r;
    prevInput = input;
  });
  return { first, results, stages, warnings, ignored: false };
}

/** The priced round and every later round, in order. Throws as `computeCapTable` does, naming the round. */
export function computeRoundPath(raw: RoundPathInput): RoundPath {
  const later = laterRoundsOf(raw);
  // Reserve the path's row ids once, on the input as sent, and use it for the main run and both comparisons (the
  // same ids as the main run in every run). `holderGroup` is each input holder's pro-rata claim group, as the cap
  // table reads it (`proRataGroup`, else its row id); a carried pro-rata purchase's group is its creation take's.
  const reserved = reservePathRowIds(raw);
  const holderGroup = new Map<string, string>();
  for (const { id, holder } of resolveHolders(reserved.holders)) {
    holderGroup.set(id, typeof holder.proRataGroup === 'string' && holder.proRataGroup ? holder.proRataGroup : id);
  }
  const main = runPath(reserved, true, true);
  const { first, results, stages } = main;
  const warnings = [...main.warnings];
  if (main.ignored) return { stages, results: [], final: first, finalRoundName: null, antiDilution: [], payToPlay: [], finalWithoutPayToPlay: null, optionCash: first.optionCash, warnings, insights: [] };

  // Without anti-dilution (notes' protections left out) and without pay-to-play: the same path again, to show
  // what each one changes. Taken separately, so one comparison does not hide the other.
  const anyProtected = first.noteConversions.some((c) => c.antiDilution !== 'none' && c.shares > 0 && c.price !== null);
  const anyPayToPlay = raw.round?.payToPlay !== undefined || later.some((r) => r.payToPlay !== undefined);
  const plain = anyProtected ? runPath(reserved, false, true) : null;
  const plainP2P = anyPayToPlay ? runPath(reserved, true, false) : null;
  const currency = raw.currency || 'USD';
  const insights: string[] = [];
  if (later.length && first.founderPctBefore > 0) {
    insights.push(`Founders: ${stages.map((s) => `${fmtPct(s.founderPct)} ${s.roundName ? `after ${s.label}` : 'today'}`).join(' → ')}.`);
  }
  const antiDilution: AntiDilutionRound[] = [];
  for (let i = 1; i < results.length; i++) {
    const r = results[i]!;
    const prevPrice = results[i - 1]!.pricePerShare!;
    const step = r.pricePerShare! / prevPrice;
    const r0 = plain?.results[i] ?? null;
    const adjusted = r.antiDilution;
    if (adjusted.length) {
      const adjIds = new Set(adjusted.map((a) => a.id));
      // Everyone on the table before the round: not the round's new investors or pro rata buyers, not the notes adjusted here.
      const existingPct = (res: CapTableResult): number =>
        res.rows.filter((row) => row.kind !== 'new-investor' && row.kind !== 'pro-rata' && !adjIds.has(row.id)).reduce((s, row) => s + row.pctAfter, 0);
      const ar: AntiDilutionRound = {
        roundName: r.roundName ?? `Round ${i + 1}`,
        pricePerShare: r.pricePerShare!,
        pricePerShareWithout: r0?.pricePerShare ?? r.pricePerShare!,
        totalAfter: r.totalAfter,
        totalAfterWithout: r0?.totalAfter ?? r.totalAfter,
        founderPctAfter: r.founderPctAfter,
        founderPctAfterWithout: r0?.founderPctAfter ?? r.founderPctAfter,
        existingPctAfter: existingPct(r),
        existingPctAfterWithout: existingPct(r0 ?? r),
        adjustments: adjusted.map((a) => {
          const without = r0?.rows.find((row) => row.id === a.id);
          return { ...a, pctAfterWithout: without ? without.pctAfter : (a.sharesBefore / (r0?.totalAfter ?? r.totalAfter)) * 100 };
        }),
      };
      antiDilution.push(ar);
      for (const a of ar.adjustments) {
        insights.push(
          `${ar.roundName} is priced below ${a.name}'s conversion price (${fmtSharePrice(a.conversionPriceBefore, currency)} a share): ${ANTI_DILUTION_LABELS[a.type]} lowers it to ${fmtSharePrice(a.conversionPriceAfter, currency)}; the note's shares go from ${fmtNum(a.sharesBefore)} to ${fmtNum(a.sharesAfter)} (+${fmtNum(a.extraShares)}), ${fmtPct(a.pctAfter)} of the company against ${fmtPct(a.pctAfterWithout)} without anti-dilution. Founders ${fmtPct(ar.founderPctAfter)} against ${fmtPct(ar.founderPctAfterWithout)} without; existing holders ${fmtPct(ar.existingPctAfter)} against ${fmtPct(ar.existingPctAfterWithout)}.`,
        );
      }
    }
    insights.push(
      `${r.roundName}: ${fmtMoney(stages[i + 1]!.investment!, currency)} at ${fmtMoney(r.preMoney!, currency)} pre-money, ${fmtSharePrice(r.pricePerShare!, currency)} a share (${step >= 1 ? fmtRatio(step, 'x', 2) : `down ${fmtPct((1 - step) * 100)}`} on ${results[i - 1]!.roundName}).`,
    );
    if (step < 1) {
      const p2pNote = later[i - 1]?.payToPlay !== undefined ? ' Pay-to-play is applied to existing preferred holders that do not participate.' : '';
      warnings.push(
        `${r.roundName} is priced below ${results[i - 1]!.roundName} (a down round). ${adjusted.length ? 'Anti-dilution is applied to the convertible notes that have it; anti-dilution for the round’s other preferred shares is not modelled.' : 'Anti-dilution for preferred shares is not modelled.'}${p2pNote}`,
      );
      // Notes without protection: their shares do not change, and the founder should know why.
      for (const c of first.noteConversions) {
        if (c.antiDilution === 'none' && c.shares > 0 && c.price !== null && c.price > r.pricePerShare! * (1 + 1e-12)) {
          insights.push(`${r.roundName} is priced below ${c.investor}'s conversion price (${fmtSharePrice(c.price, currency)} a share): the note has no anti-dilution (antiDilution: none), so its shares do not change.`);
        }
      }
    }
  }
  for (const r of results.slice(1)) for (const w of r.warnings) if (!w.startsWith('No holder is marked as a founder')) warnings.push(`${r.roundName}: ${w}`);
  // Pay-to-play: each round where a holder converted or participated, against the same round without it.
  const payToPlay: PayToPlayRound[] = [];
  const prefOf = (res: CapTableResult): number => exitWaterfall(res, 0, { breakpoints: false }).totalPreference;
  // The main and no-pay-to-play runs can give the same row different generated ids: with pay-to-play a pro-rata
  // purchase is carried as `pro-rata:<group>:<round>`, which a group whose id is `<group>:<round>` takes as its own
  // new `pro-rata:<group>` row in the run without it, a take the main run made can push another take to `#2` or
  // `pro-rata:pro-rata:...`, and a purchase that exists only because of participation has no row there at all.
  // Every holder row keeps its id in both runs. A carried pro-rata purchase is found only by the take that made it:
  // the same group and claim kind in its creation round r, then that take's carried row `pro-rata:<id>:<r>` (or no
  // row when the comparison run makes no such take). Its id and name are not enough: when a holder claim is absent
  // from the comparison run, the SAFE or note claim that then takes its group can carry the same id under the same
  // name (QA rounds 44-46).
  const compared = plainP2P?.results ?? null;
  const carriedTake = (o: PayToPlayOutcome, i: number): { round: number; group: string; continues: boolean } | null => {
    for (let r = 1; r <= i; r++) {
      const t = results[r - 1]?.proRata.find((x) => `${x.id}:${r}` === o.id);
      if (t) return { round: r, group: t.group, continues: t.continues };
    }
    return null;
  };
  const outcomeRow = (rows: CapTableResult['rows'], o: PayToPlayOutcome, i: number): CapTableResult['rows'][number] | undefined => {
    const take = carriedTake(o, i);
    if (!take) return rows.find((x) => x.id === o.id && x.name === o.name);
    if (!compared) return rows.find((x) => x.id === o.id && x.name === o.name);
    const made = compared[take.round - 1];
    const same = made ? made.proRata.filter((t) => t.group === take.group && t.continues === take.continues) : [];
    if (!same.length) return undefined;
    const match = same.length === 1 ? same[0] : same.find((t) => `${t.name} (pro rata, ${made!.roundName})` === o.name);
    return match ? rows.find((x) => x.id === `${match.id}:${take.round}`) : undefined;
  };
  // The pro-rata claim a participant's purchase belongs to in the comparison run: the carried purchase's creation
  // group when its claim continues (carryForward carries `proRataGroup` with the purchase), else its row id there;
  // a holder's own group (its `proRataGroup`, else its id); a converted SAFE/note, buyer or exercised row is its
  // own group (its id). The group is read from the held row, never guessed from a claim that merely shares its id.
  const takeGroupIn = (o: PayToPlayOutcome, own: { id: string } | undefined, i: number): string => {
    const take = carriedTake(o, i);
    if (take) return take.continues ? take.group : own?.id ?? o.id;
    return holderGroup.get(o.id) ?? own?.id ?? o.id;
  };
  // The participant's own take in a result: a holder claim in its group (not a SAFE's or note's claim that has the
  // same group name, a separate row in both results), matching the take the cap table adds to its outcome.
  const ownTake = (res: CapTableResult, o: PayToPlayOutcome, row: { id: string } | undefined, i: number) => {
    if (!row || o.action !== 'participated') return undefined;
    const group = takeGroupIn(o, row, i);
    return res.proRata.find((t) => t.group === group && t.continues);
  };
  // A holder's ownership in a result. A participant's includes its pro-rata purchase (as its outcome's pctAfter
  // does); for a converted or unchanged holder its own pro-rata right, if any, is a separate pro-rata row in
  // both results and is left out on both sides, so the comparison is like for like.
  const pctAfterIn = (res: CapTableResult, o: PayToPlayOutcome, i: number): number => {
    const row = outcomeRow(res.rows, o, i);
    const take = ownTake(res, o, row, i);
    return res.totalAfter > 0 && row ? ((row.sharesAfter + (take?.shares ?? 0)) / res.totalAfter) * 100 : o.pctAfter;
  };
  // A holder's liquidation preference in a result: its preferred terms on the shares it holds there (0 for
  // common), plus, for a participant, the preference of its pro-rata purchase (round terms).
  const prefIn = (res: CapTableResult | null, o: PayToPlayOutcome, i: number): number => {
    if (!res) return o.preferenceBefore;
    const own = outcomeRow(res.rows, o, i);
    const c = own ? res.exit.find((x) => x.id === own.id && x.name === own.name) : undefined;
    let p = c ? c.terms.multiple * c.invested : 0;
    const t = ownTake(res, o, own, i);
    const pr = t ? res.exit.find((x) => x.id === t.id) : undefined;
    if (pr) p += pr.terms.multiple * pr.invested;
    return p;
  };
  const existingOf = (res: CapTableResult): number => res.rows.filter((row) => row.kind !== 'new-investor').reduce((s, row) => s + row.pctAfter, 0);
  for (let i = 0; i < results.length; i++) {
    const r = results[i]!;
    const outcomes = r.payToPlay.filter((o) => o.action === 'converted' || o.action === 'participated');
    if (!outcomes.length) continue;
    const r0 = plainP2P?.results[i] ?? null;
    const pr: PayToPlayRound = {
      roundName: r.roundName ?? `Round ${i + 1}`,
      roundIndex: i,
      totalPreference: prefOf(r),
      totalPreferenceWithout: r0 ? prefOf(r0) : prefOf(r),
      founderPctAfter: r.founderPctAfter,
      founderPctAfterWithout: r0?.founderPctAfter ?? r.founderPctAfter,
      existingPctAfter: existingOf(r),
      existingPctAfterWithout: existingOf(r0 ?? r),
      holders: outcomes.map((o) => ({
        ...o,
        // Without pay-to-play: no conversion and no participation purchase; the holder keeps its shares (and
        // what a secondary sale at the close left of them) and its preference.
        pctAfterWithout: r0 ? pctAfterIn(r0, o, i) : o.pctAfter,
        preferenceAfterWithout: r0 ? prefIn(r0, o, i) : o.preferenceBefore,
      })),
    };
    payToPlay.push(pr);
    const converted = pr.holders.filter((h) => h.action === 'converted');
    const participated = pr.holders.filter((h) => h.action === 'participated');
    if (converted.length) {
      insights.push(
        `${pr.roundName} pay-to-play: ${converted.map((h) => `${h.name} (${h.series ?? 'preferred'} preferred) does not participate and converts to ${h.convertedTo === 'lesser' ? `the lesser ${h.convertedName} series` : 'common stock'}, giving up ${fmtMoney(h.preferenceBefore, currency)}${h.preferenceAfter > 0 ? ` for ${fmtMoney(h.preferenceAfter, currency)}` : ''}; it owns ${fmtPct(h.pctAfter)} against ${fmtPct(h.pctAfterWithout)} without pay-to-play`).join('; ')}. Liquidation preferences ${fmtMoney(pr.totalPreference, currency)} against ${fmtMoney(pr.totalPreferenceWithout, currency)} without pay-to-play; founders ${fmtPct(pr.founderPctAfter)} against ${fmtPct(pr.founderPctAfterWithout)}.`,
      );
    }
    if (participated.length) {
      insights.push(
        `${pr.roundName} pay-to-play: ${participated.map((h) => `${h.name} participates and buys its pro rata share, keeping its ${h.series ?? 'preferred'} preference and owning ${fmtPct(h.pctAfter)} against ${fmtPct(h.pctAfterWithout)} without pay-to-play`).join('; ')}. Founders ${fmtPct(pr.founderPctAfter)} against ${fmtPct(pr.founderPctAfterWithout)} without pay-to-play.`,
      );
    }
  }
  const finalWithoutPayToPlay = plainP2P ? plainP2P.results[plainP2P.results.length - 1] ?? null : null;
  const optionCash = results.reduce((a, r) => a + r.optionCash, 0);
  return { stages, results, final: results[results.length - 1]!, finalRoundName: results[results.length - 1]!.roundName, antiDilution, payToPlay, finalWithoutPayToPlay, optionCash, warnings, insights };
}

/** Most future priced rounds `roundForecast` (and the round_forecast tool) chains at once. */
export const MAX_ROUND_FORECAST_ROUNDS = 5;
/** Largest option pool target `roundForecast` accepts per round, as a percent of post-money fully diluted. */
export const MAX_ROUND_FORECAST_POOL_PCT = MAX_ROUND_SCENARIO_POOL_PCT;

/** One future priced round to forecast: new money, pre-money and optional pool target and investor name. */
export interface RoundForecastRoundInput {
  /** Pre-money valuation of the round (more than 0). */
  preMoney: number;
  /** New money the round raises (more than 0). */
  raise: number;
  /** Unissued option pool after the round, in percent of post-money fully diluted (0 to 30). Omitted: no top-up. */
  poolPct?: number;
  /** Name of the round's new money. Default "New investor" for one round, "Round N investor" for several. */
  investor?: string;
}

/** The rounds to forecast, in order: 1 to `MAX_ROUND_FORECAST_ROUNDS` future priced rounds. */
export interface RoundForecastOptions {
  rounds: readonly RoundForecastRoundInput[];
}

/** One holder's ownership before and after a forecast round, in percent of the fully diluted cap table. */
export interface RoundForecastHolder {
  holder: string;
  /** Percent of the fully diluted cap table entering the round (after the round before it; 0 for that round's new money). */
  before: number;
  /** Percent of the post-round fully diluted cap table. */
  after: number;
}

/** What one forecast round does: its terms and every holder's ownership before and after it. */
export interface RoundForecastRound {
  preMoney: number;
  raise: number;
  postMoney: number;
  /** Pre-money / fully diluted shares before the round (the round before's post-round shares). */
  pricePerShare: number;
  /** Every share the round issues: raise / price per share. */
  newShares: number;
  /**
   * One entry per row of the round's cap table, in row order: existing holders, options granted, SAFEs and notes
   * converting, the unissued pool ("Option pool (unissued)", always present), pro rata purchases, earlier rounds'
   * investors, and last this round's new investor (named `investor`).
   */
  holders: RoundForecastHolder[];
}

/** Where ownership goes across several future priced rounds, and the founders' total dilution. */
export interface RoundForecast {
  rounds: RoundForecastRound[];
  /** Founders' percent of the fully diluted cap table today (before the first forecast round). */
  founderPctBefore: number;
  /** Founders' percent after the last forecast round. */
  founderPctAfter: number;
  /** Relative dilution of the founders from today to the last round, in percent of their starting stake. */
  founderDilutionPct: number;
  /** Absolute fall in the founders' ownership, in percentage points. */
  founderDilutionPoints: number;
  warnings: string[];
}

/**
 * Where ownership goes across 1 to 5 future priced rounds, applied in order to the cap table with the same
 * priced-round model as `computeRoundPath` (no round math of its own): each round is the next priced round on
 * the cap table the round before it leaves, so its price per share is built on the fully diluted shares after
 * the previous one. SAFEs and notes convert in the first round; a saved `round` and saved `laterRounds` are
 * replaced by the forecast, and offers and secondary sales are left out. Each round may top the option pool up
 * to `poolPct` (0 to 30 percent of post-money fully diluted) and name its new money `investor`. Nothing is saved.
 */
export function roundForecast(input: CapTableInput, opts: RoundForecastOptions): RoundForecast {
  const rounds = opts?.rounds;
  if (!Array.isArray(rounds) || rounds.length === 0) {
    throw new Error(`Pass at least one future priced round (1 to ${MAX_ROUND_FORECAST_ROUNDS} rounds).`);
  }
  if (rounds.length > MAX_ROUND_FORECAST_ROUNDS) {
    throw new Error(`At most ${MAX_ROUND_FORECAST_ROUNDS} future rounds can be forecast at once (got ${rounds.length}).`);
  }
  rounds.forEach((r, i) => {
    if (r === null || typeof r !== 'object' || Array.isArray(r)) {
      throw new Error(`rounds[${i}] must be an object with preMoney and raise.`);
    }
    if (typeof r.preMoney !== 'number' || !Number.isFinite(r.preMoney) || !(r.preMoney > 0)) {
      throw new Error(`rounds[${i}].preMoney must be a positive number (more than 0 and finite); got ${String(r.preMoney)}.`);
    }
    if (typeof r.raise !== 'number' || !Number.isFinite(r.raise) || !(r.raise > 0)) {
      throw new Error(`rounds[${i}].raise must be a positive number (more than 0 and finite); got ${String(r.raise)}.`);
    }
    if (r.poolPct !== undefined && (typeof r.poolPct !== 'number' || !Number.isFinite(r.poolPct) || r.poolPct < 0 || r.poolPct > MAX_ROUND_FORECAST_POOL_PCT)) {
      throw new Error(`rounds[${i}].poolPct must be a number from 0 to ${MAX_ROUND_FORECAST_POOL_PCT} (percent of post-money fully diluted); got ${String(r.poolPct)}.`);
    }
    if (r.investor !== undefined && (typeof r.investor !== 'string' || r.investor.trim() === '')) {
      throw new Error(`rounds[${i}].investor must be a non-empty name when given.`);
    }
  });
  const many = rounds.length > 1;
  const names = rounds.map((r, i) => r.investor?.trim() || (many ? `Round ${i + 1} investor` : 'New investor'));
  const priced: PricedRound[] = rounds.map((r, i) => ({
    name: `Round ${i + 1}`,
    investor: names[i]!,
    preMoney: r.preMoney,
    investment: r.raise,
    ...(r.poolPct !== undefined ? { targetPoolPct: r.poolPct } : {}),
    ...(i === 0 && input.round?.closeDate ? { closeDate: input.round.closeDate } : {}),
  }));
  const { laterRounds: _later, offers: _offers, secondaries: _secondaries, ...rest } = input as CapTableInput & { offers?: unknown };
  const path = computeRoundPath({ ...rest, round: priced[0]!, laterRounds: priced.slice(1) });
  // A round's own new money is named `investor`; an earlier round's new money keeps that name through later rounds
  // (carryForward gives it id `round-<n>` and a " (Round n)" suffix on its row name).
  const investorName = (id: string, roundIndex: number): string | undefined => {
    const m = /^round-(\d+)$/.exec(id);
    if (!m) return undefined;
    const k = Number(m[1]);
    return k >= 1 && k <= roundIndex ? names[k - 1] : undefined;
  };
  const outRounds: RoundForecastRound[] = path.results.map((r, i) => {
    const round = rounds[i]!;
    const investor = names[i]!;
    const holders: RoundForecastHolder[] = r.rows.map((row) => ({
      holder: row.kind === 'new-investor' ? investor : investorName(row.id, i) ?? row.name,
      before: row.pctBefore,
      after: row.pctAfter,
    }));
    // The unissued pool is always shown, at 0% when there is none; keep it just before the new investor.
    if (!r.rows.some((row) => row.kind === 'pool')) {
      const at = r.rows.findIndex((row) => row.kind === 'new-investor');
      const pool = { holder: 'Option pool (unissued)', before: 0, after: 0 };
      if (at < 0) holders.push(pool);
      else holders.splice(at, 0, pool);
    }
    return {
      preMoney: round.preMoney,
      raise: round.raise,
      postMoney: r.postMoney!,
      pricePerShare: r.pricePerShare!,
      newShares: r.newInvestorShares,
      holders,
    };
  });
  const first = path.results[0]!;
  const last = path.results[path.results.length - 1]!;
  const founderPctBefore = first.founderPctBefore;
  const founderPctAfter = last.founderPctAfter;
  return {
    rounds: outRounds,
    founderPctBefore,
    founderPctAfter,
    founderDilutionPct: founderPctBefore > 0 ? (1 - founderPctAfter / founderPctBefore) * 100 : 0,
    founderDilutionPoints: founderPctBefore - founderPctAfter,
    warnings: path.warnings,
  };
}

/** Ownership by holder across the stages: one row per id, `pcts[i]` null where the holder is not yet on the table. */
export function pathRows(path: RoundPath): Array<{ id: string; name: string; kind: CapRowKind; pcts: Array<number | null> }> {
  const out = new Map<string, { id: string; name: string; kind: CapRowKind; pcts: Array<number | null> }>();
  path.stages.forEach((stage, i) => {
    for (const h of stage.holders) {
      let row = out.get(h.id);
      if (!row) {
        row = { id: h.id, name: h.name, kind: h.kind, pcts: path.stages.map(() => null) };
        out.set(h.id, row);
      }
      row.pcts[i] = h.pct;
    }
  });
  return [...out.values()];
}
