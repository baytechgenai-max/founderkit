/**
 * Cap table modelling: current ownership, SAFE conversion and a priced round.
 *
 * Assumptions (stated in the UI as well, because they change the answer):
 * - Post-money SAFEs follow the YC post-money definition: the cap price is
 *   cap / company capitalization, where capitalization includes all issued shares,
 *   granted options, the unissued pool and every converting SAFE, but not the new
 *   round's shares or any pool increase made for the round.
 * - Pre-money SAFEs follow the YC pre-money definition: cap / (capitalization before any
 *   SAFE converts, plus any pool increase made for the round). The pool top-up is in the
 *   denominator, so pre-money SAFE holders are not diluted by it; other SAFEs are not, so
 *   pre-money SAFEs do not dilute each other.
 * - A SAFE converts at the lowest of its cap price, its discount price and the round price.
 * - The round's pre-money valuation covers the converted SAFEs and the pool top-up,
 *   so both dilute existing holders and not the new investor.
 * - Shares are kept fractional; real cap tables round per holder.
 * - Exits follow a liquidation waterfall (`waterfall.ts`): preferred stock takes the greater
 *   of its liquidation preference or its as-converted share, as set by `LiquidationTerms`.
 *
 * This is a planning model, not legal or tax advice.
 */
import { fmtMoney, fmtNum, fmtPct, fmtSharePrice } from './format';
import { payingTerms } from './waterfall';

export type HolderKind = 'founder' | 'investor' | 'employee' | 'advisor' | 'other';
export const HOLDER_KINDS: readonly HolderKind[] = ['founder', 'investor', 'employee', 'advisor', 'other'];

/**
 * Liquidation terms of a series of preferred stock. Every field is optional; the defaults are
 * the standard terms: a 1x non-participating preference, pari passu with the other preferred.
 */
export interface LiquidationTerms {
  /** Liquidation preference as a multiple of the money invested. Default 1; 0 means none. */
  multiple?: number;
  /** Participating preferred takes its preference and then shares in the rest as converted. Default false. */
  participating?: boolean;
  /**
   * Participating only: the most the series takes in total (preference included), as a multiple of the
   * money invested, e.g. 3. Omit or 0 for no cap. Above the cap the series converts if that pays more.
   */
  participationCap?: number;
  /** Order of payment: a higher number is paid first; equal numbers share pro rata (pari passu). Default 0. */
  seniority?: number;
}

/** A holder's shares are preferred stock from an earlier priced round. */
export interface PreferredTerms extends LiquidationTerms {
  /** Money paid for these shares; the preference is `multiple x invested`. */
  invested: number;
  /** Series name, e.g. "Seed". Holders of the same series with the same terms and price decide together. */
  series?: string;
}

export interface Holder {
  id?: string;
  name: string;
  kind?: HolderKind;
  shares: number;
  /** Set when the shares are preferred stock; omit for common stock. */
  preferred?: PreferredTerms;
  /**
   * Pro rata right: the percent of its pro rata share of each priced round this holder buys (100 = all of
   * it, 0 or omitted = no right). Its pro rata share is its shares over the Company Capitalization before
   * the round (see `ProRataTake`).
   */
  proRataPct?: number;
  /**
   * Rows with the same group are one holder for pro rata (a founder's common and the preferred it bought
   * pro rata in an earlier round). Set by the dilution path; default the row's id.
   */
  proRataGroup?: string;
}

export interface Safe {
  id?: string;
  investor: string;
  amount: number;
  kind?: 'post-money' | 'pre-money';
  /** Valuation cap. Omit or 0 for an uncapped SAFE. */
  cap?: number;
  /** Discount to the round price, in percent. */
  discountPct?: number;
  /**
   * Pro rata side letter: the percent of its pro rata share of the round it converts in that this SAFE's
   * holder buys (YC Pro Rata Side Letter: the right is to Standard Preferred in the Equity Financing and ends
   * at its initial closing).
   */
  proRataPct?: number;
}

/**
 * A convertible note: a loan that converts into the next priced round, with simple interest.
 *
 * - Interest: simple, `principal x rate x days / 365` (Actual/365 Fixed), from `issueDate` to the round's
 *   `closeDate`. Without both dates (or with a close date before the issue date) no interest is counted, and a
 *   warning says so.
 * - Conversion: principal plus accrued interest, at the lowest of the cap price, the discount price and the round
 *   price. The cap is a pre-money cap: `cap / (shares before the round + the round's pool increase)`, the same
 *   denominator as a YC pre-money safe, so notes do not dilute each other or pre-money SAFEs, and the pool
 *   increase does not dilute them. Post-money SAFEs count the note's shares in their Company Capitalization (YC
 *   post-money safe, "Converting Securities" names convertible promissory notes). The round's pre-money covers the
 *   note's shares, so they dilute existing holders, not the new investor.
 * - Maturity: a round after `maturityDate` gets a warning; the note is still converted in the round (as if its
 *   holder agreed to extend it), with interest to the close date. What a note does at maturity is in its own
 *   terms (repayment, conversion at a set price, extension) and is not modelled.
 * - Before any priced round a note does not convert: in a sale or a dissolution it is a debt, repaid its
 *   principal plus interest accrued to the exit date (`CapTableInput.exitDate`; principal only without one)
 *   ahead of every SAFE and share. Any repayment premium is not counted.
 * - MFN (`mfn`): converts at the lowest price of any later note in the list (lowest cap, highest discount).
 * - Anti-dilution (`antiDilution`): if a LATER priced round (`laterRounds`) prices below the note's conversion
 *   price, the conversion price falls (broad-based or narrow-based weighted average, or full ratchet; see
 *   `NoteProtection`) and the extra shares dilute existing holders, not the new investor. The conversion round
 *   itself never triggers it: the note converts at the lowest of cap, discount and round price.
 *
 * Decided in key_decisions/2026-12-19-convertible-notes-pro-rata.md and
 * key_decisions/2026-12-22-convertible-anti-dilution-mfn.md.
 */
export interface ConvertibleNote {
  id?: string;
  investor: string;
  /** Money lent. */
  principal: number;
  /** Interest per year, in percent (6 means 6%). */
  interestRatePct?: number;
  /**
   * How interest accrues (default 'simple'): 'simple' is `principal x rate x days / 365`; 'annual' compounds
   * once for each full 365 days (`principal x (1 + rate)^years x (1 + rate x daysLeft / 365)`), Actual/365.
   */
  compounding?: NoteCompounding;
  /** YYYY-MM-DD: interest accrues from this date. */
  issueDate?: string;
  /** YYYY-MM-DD: the note is due. A round that closes later gets a warning. */
  maturityDate?: string;
  /** Pre-money valuation cap. Omit or 0 for an uncapped note. */
  cap?: number;
  /** Discount to the round price, in percent. */
  discountPct?: number;
  /** Pro rata right in the round the note converts in, as for a SAFE (`Safe.proRataPct`). */
  proRataPct?: number;
  /**
   * Anti-dilution on the note's conversion price if a later priced round (`laterRounds`) prices below it:
   * 'none' (default), 'broad-based' or 'narrow-based' weighted average, or 'full-ratchet' (see
   * `NoteProtection` for the formulas and which shares enter A).
   */
  antiDilution?: AntiDilution;
  /**
   * Most-favoured-nation clause (default false): the note converts at the lowest price of any later note
   * in the list (a note issued after it by `issueDate`; without dates, a note listed after it): the lowest
   * cap and the highest discount among those notes. MFN changes nothing when no later note is better.
   */
  mfn?: boolean;
}

/**
 * A lesser preferred series that a non-participating holder's shares convert to under pay-to-play. Its
 * liquidation preference is `multiple x` the holder's original money invested (`invested`). Terms omitted
 * take the standard defaults (1x non-participating, seniority 0); set e.g. `{ multiple: 0.5 }` for a
 * 0.5x shadow series.
 */
export interface PayToPlayLesserSeries extends LiquidationTerms {
  /** Series name shown in the tables and carried into later rounds. Default "Shadow preferred". */
  name?: string;
}

/**
 * Pay-to-play provision in a priced round (usual in a down round): an existing preferred holder that does not
 * participate in the round (buy its pro rata share) loses its preference: its standalone preferred converts to
 * common stock, or to a defined lesser series.
 *
 * - `participating`: holder ids that participate. They keep their preferred and buy their full pro rata share
 *   of the round (the same rule as a holder's `proRataPct: 100`), out of the round's investment.
 * - Every other existing preferred holder in scope that is priced down (the round price is below the holder's
 *   own price per share, `invested / shares`) and is not listed as participating converts: same shares, so
 *   ownership is unchanged, but its liquidation preference goes (to common) or shrinks (lesser series).
 * - `appliesTo`: series names (case-insensitive). Omit for every existing preferred holder.
 * - `convertTo`: `'common'` (default) or a lesser series.
 *
 * Conversion changes no share count: the round price and the new investors' shares are unaffected; only the
 * exit waterfall (and later rounds' view of the holder's preference) changes. Decided in
 * key_decisions/2026-12-22-pay-to-play.md.
 */
export interface PayToPlay {
  participating?: string[];
  appliesTo?: string[];
  convertTo?: 'common' | PayToPlayLesserSeries;
}

/**
 * Option pool top-up made before a priced round closes: the new unallocated option shares are issued pre-money, so
 * existing holders (founders and earlier investors) bear the dilution; the new investors' ownership and the price
 * per share are what the round's pre-money and investment give. Give one form:
 * - `shares`: that many new unallocated option shares are created immediately before the round closes;
 * - `percentOfPost`: the pool is sized so the unissued pool after the round is this percent (0 to 50) of the
 *   post-money fully diluted cap table (the same rule as `targetPoolPct`, which stays for older files).
 */
export interface PoolTopUp {
  /** New unallocated option shares created before the round closes (0 or more). */
  shares?: number;
  /** Size the new pool so the unissued pool after the round is this percent of post-money fully diluted (0 to 50). */
  percentOfPost?: number;
}

export interface PricedRound {
  name?: string;
  investor?: string;
  preMoney: number;
  investment: number;
  /** Unissued option pool as a percent of the post-round fully diluted cap table. */
  targetPoolPct?: number;
  /** Option pool top-up before the round: `{ shares }` or `{ percentOfPost }` (see `PoolTopUp`). */
  poolTopUp?: PoolTopUp;
  /**
   * Liquidation terms of the round's preferred. The SAFEs that convert in the round get the same
   * terms on their own purchase amount (YC post-money safe, "Safe Preferred Stock").
   */
  liquidation?: LiquidationTerms;
  /** Pay-to-play provision in this round (see `PayToPlay`). */
  payToPlay?: PayToPlay;
  /** YYYY-MM-DD the round closes: convertible notes accrue interest to this date. */
  closeDate?: string;
  /** Pro rata right of this round's new investors in the rounds after it (percent of their pro rata share). */
  proRataPct?: number;
}

/** At most this many secondary sales (see `SecondarySale`). */
export const MAX_SECONDARIES = 50;

/** The buyer of secondary shares: a new holder row of the sale's id (`SecondarySaleOutcome.buyer`). */
export interface SecondaryBuyer {
  /** Default "Secondary buyer". */
  name?: string;
  /** Default 'investor'. */
  kind?: HolderKind;
}

/**
 * A secondary sale: an existing holder (the seller) sells some of its shares to a buyer at a price per share.
 * The company receives none of the money and issues no shares: the sale moves shares between holders when the
 * priced round closes (or today when no round is modelled), so the round price, SAFE and note conversions, pool
 * top-up, pro rata and anti-dilution are unchanged; the seller's shares fall and the buyer holds them.
 *
 * - The buyer holds the seller's class: common stock, or preferred stock of the same series and terms with the
 *   money invested moved in proportion (`invested x shares sold / shares held`), so total preferences do not
 *   change. Pro rata rights are not transferred: the seller keeps its right on its remaining shares, the buyer
 *   has none. The seller's pro rata in the round itself is on the shares it held entering the round.
 * - `pricePerShare` is the price the buyer pays; `atRoundPrice: true` prices the sale at the modelled round's
 *   price per share instead (one of the two, not both).
 * - The buyer is a separate row: a buyer with the same name as an existing holder is not merged (a warning
 *   says so). A buyer may sell in a later secondary sale.
 * - A row with 0 shares is ignored (a row being filled in the view). Anything else the engine cannot read is
 *   refused with a sentence.
 *
 * Decided in key_decisions/2026-12-23-secondary-sale.md.
 */
export interface SecondarySale {
  id?: string;
  /** Holder id, or name (case-insensitive). */
  seller: string;
  /** Shares sold: more than 0 and no more than the seller holds after the round. */
  shares: number;
  /** Price per share the buyer pays. Give this or `atRoundPrice: true`. */
  pricePerShare?: number;
  /** Price the sale at the modelled round's price per share (needs a priced round). */
  atRoundPrice?: boolean;
  buyer?: SecondaryBuyer;
}

/** At most this many option grants (see `OptionGrant`). */
export const MAX_OPTION_GRANTS = 200;

/**
 * An option grant: `shares` options to buy common stock at `strikePrice` a share, and `exercised` of them
 * already exercised. Vesting (`totalMonths`, `cliffMonths`, `grantDate`) is monthly (see `vestedShares`); a grant
 * without `totalMonths` is fully vested, as before. Expiry and tax are not modelled.
 *
 * - Vesting: a grant with `totalMonths` vests 1/totalMonths of its options each month from `grantDate`, after
 *   `cliffMonths` months (nothing vests before the cliff; the cliff months all vest on the cliff date). Vesting is
 *   measured at one date: the priced round's `closeDate` when it has one, else `exitDate`, else `asOf` (today in
 *   the app). Vested shares are rounded down to whole shares. The unvested part is not exercisable and is not paid
 *   in an exit; the exit waterfall pays only the vested unexercised options, and an exercise of more than the
 *   vested shares is refused. Granted options (vested and unvested) still count as fully diluted from the start.
 *
 * - The grants are the granted options (each counts as fully diluted from the start, as `optionsGranted` always
 *   did): when `optionGrants` is non-empty, `optionsGranted` is not added.
 * - An exercise issues `exercised` new common shares to the holder and pays `exercised x strikePrice` cash to the
 *   company. The shares were already counted as granted options, so the fully diluted total and every holder's
 *   fully diluted ownership are unchanged; issued shares rise by `exercised` (so the other holders' share of the
 *   issued stock falls), the exercised shares move from "Options granted" to a new common row for the holder, and
 *   the unexercised options stay granted. The exercise is modelled when the priced round closes (or today without
 *   a round), like a secondary sale; the round price, SAFE and note conversions, pool top-up, pro rata,
 *   anti-dilution and pay-to-play are unchanged.
 * - In the exit waterfall an unexercised option is paid its spread: `shares x (common price - strike)` when the
 *   common price is above the strike (in the money), nothing when it is at or below (out of the money, where it is
 *   left out of the common split). The strike on in-the-money options is cash to the company on exercise
 *   (`ExitWaterfall.strikeCash`). Exercised shares are common stock: paid the common price, having paid the strike.
 *
 * Decided in key_decisions/2026-12-23-option-grants-and-exercise.md.
 */
export interface OptionGrant {
  id?: string;
  /** Option holder (the common row an exercise creates is named after them). */
  holder: string;
  /** Options granted, in shares. */
  shares: number;
  /** Exercise (strike) price per share. */
  strikePrice: number;
  /** Shares already exercised (default 0; at most `shares`). */
  exercised?: number;
  /** Kind of the common row an exercise creates. Default 'employee'. */
  kind?: HolderKind;
  /**
   * true = the grant was made AFTER the priced round closes, out of the post-round pool (the effective date is the
   * round's close). The shares are not in the round's pre-money: they come out of the unissued pool the round
   * leaves, so the round price, SAFE/note conversions and pool top-up are unchanged, the total after the round is
   * unchanged (pool shares become options) and the existing holders are not diluted by the grant until later
   * rounds. With no priced round it is a grant today, as usual. Default false (granted before the round).
   */
  afterRound?: boolean;
  /** YYYY-MM-DD the options were granted (the vesting start). Needed when `totalMonths` is set. */
  grantDate?: string;
  /**
   * Vesting period in months (monthly vesting, 1 to 600); omitted or 0 = no vesting (all vested, as before).
   * Vesting is measured at the round's closeDate, else the exit date, else `CapTableInput.asOf`.
   */
  totalMonths?: number;
  /** Cliff in months (0 to totalMonths, default 0): nothing vests before it; the first cliffMonths vest on the cliff date. */
  cliffMonths?: number;
  /**
   * Set by `computeRoundPath` on a grant carried into a later round: shares already exercised before the carry, so
   * the vesting schedule stays the original grant's (vested = vested fraction of shares + priorExercised, less
   * priorExercised). Not saved.
   */
  vestingPriorExercised?: number;
}

/** Vesting as modelled on one grant (in `OptionGrantOutcome.vesting`). */
export interface OptionVestingOutcome {
  /** YYYY-MM-DD the options were granted. */
  grantDate: string;
  totalMonths: number;
  cliffMonths: number;
  /** The date vested shares were measured at (round close date, else exit date, else `asOf`). */
  asOf: string;
  /** Whole months of vesting in (capped at totalMonths; 0 before the cliff). */
  vestedMonths: number;
  /** Shares exercised before this grant was carried into a later round (0 otherwise). */
  priorExercised: number;
}

/** One option grant as modelled, with its exercise (in `CapTableResult.optionGrants`). */
export interface OptionGrantOutcome {
  id: string;
  holder: string;
  kind: HolderKind;
  /** Options granted. */
  shares: number;
  strikePrice: number;
  /** Shares exercised. */
  exercised: number;
  /** Shares still unexercised (shares - exercised). */
  unexercised: number;
  /** Vested as of the vesting date (all shares when the grant has no vesting). */
  vested: number;
  /** Not vested yet (shares - vested): not exercisable and not paid at an exit. */
  unvested: number;
  /** Vested shares still unexercised (vested - exercised): the shares the exit pays a spread on. */
  vestedUnexercised: number;
  /** Vesting schedule as modelled; null when the grant has no vesting (all vested). */
  vesting: OptionVestingOutcome | null;
  /** Granted after the priced round's close, out of the post-round pool (false when before the round or no round). */
  afterRound: boolean;
  /** Cash paid to the company on exercise: exercised x strikePrice. */
  cashPaid: number;
  /** Row id of the common shares an exercise creates (null when none are exercised). */
  holderId: string | null;
  /** Ownership of the exercised common shares after the round (0 when none are exercised). */
  pctAfter: number;
  /** Value of the exercised shares at the round price (null without a priced round). */
  valueAtRoundPrice: number | null;
  /** Gain on the exercised shares at the round price: value less cash paid (null without a priced round). */
  gainAtRoundPrice: number | null;
  /** The strike is below the round price (in the money); null without a priced round. */
  inTheMoney: boolean | null;
}

/** One secondary sale as modelled (in `CapTableResult.secondarySales`). */
export interface SecondarySaleOutcome {
  /** The sale's id, which is also the buyer's row id (`buyer`). */
  id: string;
  /** The seller's row id and name. */
  seller: string;
  sellerName: string;
  sellerKind: HolderKind;
  buyer: string;
  buyerName: string;
  buyerKind: HolderKind;
  shares: number;
  pricePerShare: number;
  /** Priced at the round's price per share. */
  atRoundPrice: boolean;
  /** Money the buyer pays the seller: shares x price per share. The company receives nothing. */
  proceeds: number;
  /** 'common' or 'preferred': the class of the shares sold (the buyer receives the same). */
  shareClass: 'common' | 'preferred';
  /** The seller's series name before the sale (null for common or unnamed preferred). */
  series: string | null;
  /** The seller's shares right before and after this sale (after the round). */
  sellerSharesBefore: number;
  sellerSharesAfter: number;
  /** The seller's ownership after the round, before and after this sale. */
  sellerPctBefore: number;
  sellerPctAfter: number;
  /** The buyer's ownership after the sale. */
  buyerPctAfter: number;
  /** What the buyer receives: the same preferred series with its share of the money invested (omitted for common). */
  preferred?: PreferredTerms;
  /** The seller's preferred terms after the sale (omitted when it holds none). */
  sellerPreferredAfter?: PreferredTerms;
}

export interface CapTableInput {
  holders: Holder[];
  /** Options already granted (counted as fully diluted shares). */
  optionsGranted?: number;
  /** Unissued option pool. */
  optionPoolAvailable?: number;
  safes?: Safe[];
  /** Convertible notes; they convert in `round` (see `ConvertibleNote`). */
  notes?: ConvertibleNote[];
  /**
   * YYYY-MM-DD the exit closes (a query for the exit waterfall, not saved): before a priced round a note is a
   * debt repaid its principal plus interest accrued to this date (its own compounding), ahead of every SAFE and
   * share. Without it no interest is counted. Ignored when `round` is set: the notes convert in it, on interest
   * accrued to its closeDate. Also the date option vesting is measured at when there is no priced round closeDate
   * (see `asOf`).
   */
  exitDate?: string;
  /**
   * YYYY-MM-DD the date option vesting is measured at (today in the app; not saved). A priced round's `closeDate`
   * takes precedence, then `exitDate`, then `asOf`. Without any of them a vesting grant is treated as fully vested
   * with a warning.
   */
  asOf?: string;
  /**
   * Anti-dilution carried into `round` by notes that converted in an earlier priced round. Set by the
   * dilution path (`computeRoundPath`); not saved on the workspace.
   */
  noteProtections?: NoteProtection[];
  round?: PricedRound | null;
  /**
   * Secondary sales: existing holders sell shares to a buyer at a price per share (see `SecondarySale`). The sale
   * is modelled when `round` closes (or today without a round): it moves shares and preferences between rows and
   * changes no total, price or conversion.
   */
  secondaries?: SecondarySale[];
  /**
   * Option grants with a strike price and any exercise (see `OptionGrant`). When present these are the granted
   * options (each counts as fully diluted; `optionsGranted` is ignored); exercised shares become a common row for
   * the holder and pay `exercised x strikePrice` to the company.
   */
  optionGrants?: OptionGrant[];
  /**
   * Priced rounds after `round`, in order (`computeRoundPath` in rounds.ts). `computeCapTable` ignores
   * them: it is the cap table after `round`.
   */
  laterRounds?: PricedRound[];
  /**
   * Term sheets for the next priced round, compared side by side (`compareOffers` in offers.ts). Every cap table
   * computation ignores them; they are not in read-only links.
   */
  offers?: Array<{ name: string; preMoney: number; investment: number; targetPoolPct?: number; liquidation?: LiquidationTerms; payToPlay?: PayToPlay }>;
  currency?: string;
}

export type CapRowKind = HolderKind | 'options' | 'pool' | 'safe' | 'note' | 'new-investor' | 'pro-rata';
export type SafeBasis = 'cap' | 'discount' | 'round' | 'unconverted';

/**
 * Anti-dilution on a convertible note's conversion price: what happens if a LATER priced round prices below
 * the note's conversion price (a down round). The note converts in the priced round at the lowest of its cap,
 * discount and the round price, so that round can never price below its conversion price; the protection
 * applies at `laterRounds` (see `NoteProtection` and `rounds.ts`).
 */
export type AntiDilution = 'none' | 'broad-based' | 'narrow-based' | 'full-ratchet';
/** Note interest: simple (default) or compounded once per full 365 days. */
export type NoteCompounding = 'simple' | 'annual';
export const NOTE_COMPOUNDING_TYPES: readonly NoteCompounding[] = ['simple', 'annual'];
export const ANTI_DILUTION_TYPES: readonly AntiDilution[] = ['none', 'broad-based', 'narrow-based', 'full-ratchet'];

/**
 * A note that converted in an earlier priced round and carries anti-dilution protection into this round.
 * Carried by the dilution path (`computeRoundPath`), not saved on the workspace.
 *
 * At a round priced below `conversionPrice`:
 * - full-ratchet: the conversion price becomes the round price;
 * - broad-based weighted average: CP' = CP x (A + B) / (A + C), where A is the fully diluted capitalization
 *   just before the round's new shares (every holder's shares, granted options, the unissued pool after its
 *   top-up, and every SAFE and note converting in the round), B = round investment / CP and C = round
 *   investment / round price;
 * - narrow-based weighted average: the same formula with A = issued shares only (every holder's shares,
 *   including earlier conversions; no granted options, no unissued pool, no pool top-up, no convertibles).
 * The note's shares become amount / CP'. The extra shares are issued before the round's new money, so they
 * dilute existing holders and not the new investor, and the round price is solved with them in the pre-money.
 */
export interface NoteProtection {
  /** Holder row id of the converted note (its note id). */
  id: string;
  /** Principal + interest the note converted on. */
  amount: number;
  /** The note's conversion price entering this round (its shares are amount / conversionPrice). */
  conversionPrice: number;
  antiDilution: Exclude<AntiDilution, 'none'>;
}

/** One anti-dilution adjustment applied in a round (in `CapTableResult.antiDilution`). */
export interface AntiDilutionAdjustment {
  /** Holder (note) row id. */
  id: string;
  name: string;
  type: Exclude<AntiDilution, 'none'>;
  conversionPriceBefore: number;
  conversionPriceAfter: number;
  /** The note's shares at the old and the new conversion price (amount / CP). */
  sharesBefore: number;
  sharesAfter: number;
  extraShares: number;
  /** The note's ownership of the company after the round, with anti-dilution shares in the pre-money. */
  pctAfter: number;
  /** Denominator A of the weighted-average formula; null for full ratchet. */
  a: number | null;
  /** Shares the round's money would buy at the old conversion price (B) and buys at the round price (C); null for full ratchet. */
  b: number | null;
  c: number | null;
}

export interface CapRow {
  id: string;
  name: string;
  kind: CapRowKind;
  sharesBefore: number;
  pctBefore: number;
  sharesAfter: number;
  pctAfter: number;
  invested: number;
  /** Value at the round price, or null when no round is modelled. */
  value: number | null;
}

export interface SafeConversion {
  id: string;
  investor: string;
  amount: number;
  shares: number;
  price: number | null;
  basis: SafeBasis;
  pctAfter: number;
}

export interface NoteConversion {
  id: string;
  investor: string;
  principal: number;
  /** Interest accrued to the round's close date, or before a priced round to the exit date (0 without the dates): simple unless `compounding` is 'annual'. */
  interest: number;
  /** How the note's interest accrues ('simple' by default). */
  compounding: NoteCompounding;
  /** Days of interest (Actual/365 Fixed), or null when the dates needed are not set. */
  days: number | null;
  /** What converts in a round, or what is repaid as debt before one: principal + interest. */
  amount: number;
  shares: number;
  price: number | null;
  basis: SafeBasis;
  pctAfter: number;
  maturityDate: string | null;
  /** The round closes after the maturity date. */
  pastMaturity: boolean;
  /** The note's anti-dilution type ('none' by default). */
  antiDilution: AntiDilution;
  /** The note has an MFN clause. */
  mfn: boolean;
  /** MFN lowered this note's conversion price (a later note had a lower cap or a higher discount). */
  mfnApplied: boolean;
  /** Ids of the later notes whose terms MFN applied (empty unless `mfnApplied`). */
  mfnFrom: string[];
}

/**
 * One holder's pro rata purchase in a priced round. Its pro rata share is its shares (all rows of its group;
 * a SAFE's or note's conversion shares) over the Company Capitalization just before the round: every issued
 * share, granted option and unissued share of the pool, and every SAFE and note converting in it, but not the
 * round's new shares or its pool increase (the YC post-money safe's definition, which its Pro Rata Side Letter
 * uses). It buys `takePct` of that share of the round's investment, at the round price; the new investors buy
 * the rest. The round's price, size and pool are unchanged.
 */
export interface ProRataTake {
  /** Row id in `rows`: `pro-rata:<group>`. */
  id: string;
  group: string;
  name: string;
  /** Its pro rata share of the round, in percent. */
  sharePct: number;
  /** Percent of that share it takes up. */
  takePct: number;
  /** Money its full pro rata share of the round is. */
  entitled: number;
  /** Money it puts in (after any cut when the rights add up to more than the round). */
  amount: number;
  shares: number;
  /** The right carries on to later rounds (a shareholder's or a round investor's); a SAFE's or note's ends with this round. */
  continues: boolean;
}

/** What a pay-to-play provision did to one existing preferred holder in a round. */
export interface PayToPlayOutcome {
  id: string;
  name: string;
  /** The holder's preferred series before the round (null when unnamed). */
  series: string | null;
  /** `participated`: listed in `participating`, keeps its preferred and buys its pro rata share. `converted`: did not participate in a down round, lost its preferred. `unchanged`: did not participate, but the round is not below its price per share. */
  action: 'participated' | 'converted' | 'unchanged';
  /** For a converted holder: 'common' or 'lesser' (a defined lesser series); null otherwise. */
  convertedTo: 'common' | 'lesser' | null;
  /** For a converted holder: the lesser series' name (null for common). */
  convertedName: string | null;
  /** The holder's shares after any secondary sale at the round's close (unchanged by pay-to-play). */
  shares: number;
  /** Ownership after the round (and any secondary sale at its close). */
  pctAfter: number;
  /** Liquidation preference (multiple x money invested) of the holder's shares before the round, and after it (after any secondary sale at its close). */
  preferenceBefore: number;
  preferenceAfter: number;
  /** Preferred terms after the round (and any secondary sale): the original (participated/unchanged), the lesser series' (converted to it), or omitted (common or nothing left). */
  preferredAfter?: PreferredTerms;
}

export interface CapTableResult {
  rows: CapRow[];
  safeConversions: SafeConversion[];
  noteConversions: NoteConversion[];
  /** Anti-dilution adjustments applied in this round (empty unless `noteProtections` triggered). */
  antiDilution: AntiDilutionAdjustment[];
  /** Note protections carried out of this round, with their conversion prices after any adjustment. */
  noteProtections: NoteProtection[];
  /** Existing preferred holders affected by this round's pay-to-play provision (empty when the round has none). */
  payToPlay: PayToPlayOutcome[];
  /** Secondary sales modelled at this round's close, or today without a round (empty when there are none). */
  secondarySales: SecondarySaleOutcome[];
  /** Option grants with a strike price (empty when only the plain `optionsGranted` total is used). */
  optionGrants: OptionGrantOutcome[];
  /** Shares exercised under option grants (0 when none). */
  optionsExercised: number;
  /** Cash the company receives from exercises: sum of exercised x strikePrice. */
  optionCash: number;
  /** Options granted and still unexercised (0 when none). */
  optionsOutstanding: number;
  /** Vested shares across the grants (includes exercised shares; 0 when none). */
  optionsVested: number;
  /** Unvested shares across the grants (0 when none or all vested). */
  optionsUnvested: number;
  /** Vested unexercised shares across the grants: what the exit pays a spread on (0 when none). */
  optionsVestedUnexercised: number;
  /** The date vesting was measured at; null when no grant has vesting or no date was given. */
  vestingAsOf: string | null;
  /** Issued shares entering (every holder's shares, after any anti-dilution) and after the exercise (before the round's new shares). */
  issuedSharesBefore: number;
  issuedSharesAfterExercise: number;
  /** Pro rata purchases in the round (empty without a round or rights). */
  proRata: ProRataTake[];
  hasRound: boolean;
  roundName: string | null;
  pricePerShare: number | null;
  preMoney: number | null;
  postMoney: number | null;
  totalBefore: number;
  totalAfter: number;
  poolTopUp: number;
  /** Every share the round sells (the new investors' and any pro rata purchases). */
  newInvestorShares: number;
  founderPctBefore: number;
  founderPctAfter: number;
  /** Relative dilution of founders, in percent of their starting stake. */
  founderDilutionPct: number;
  safePctAfter: number;
  notePctAfter: number;
  warnings: string[];
  insights: string[];
  currency: string;
  /** Who has which claim in a sale; `exitWaterfall` splits an exit value with it. */
  exit: ExitClass[];
}

/** Normalised liquidation terms (`normalizeTerms`). */
export interface Terms {
  multiple: number;
  participating: boolean;
  /** Total-return cap as a multiple of the money invested; Infinity when uncapped or non-participating. */
  capMultiple: number;
  seniority: number;
}

/**
 * One payable row of the cap table in a sale (the unissued pool is never paid).
 * `series` null is common stock (founders' and employees' shares, granted options).
 */
export interface ExitClass {
  id: string;
  name: string;
  kind: CapRowKind;
  /** As-converted shares. For a capped SAFE in a sale before a priced round, see `liquidity`. */
  shares: number;
  /** Money invested; the preference is `terms.multiple x invested`. 0 for common. */
  invested: number;
  terms: Terms;
  /** Conversion unit: rows with the same key are one series and convert or not together. */
  series: string | null;
  /**
   * A SAFE in a sale before any priced round (a "Liquidity Event"): it takes its Purchase Amount or
   * converts to common at cap / Liquidity Capitalization; `fraction` is amount / cap.
   */
  liquidity?: { kind: 'post-money' | 'pre-money'; fraction: number };
  /**
   * Exercise price per share of a granted option (an unexercised `OptionGrant`; common terms, series null).
   * Paid its spread when in the money at the exit, nothing when out of the money; 0 or omitted is a common share.
   */
  strike?: number;
}

/** The standard terms: 1x, non-participating, seniority 0. Clamps what an older file or hand edit may hold. */
export function normalizeTerms(t: LiquidationTerms | undefined | null): Terms {
  const multiple = clamp(num(t?.multiple, 1), 0, 10);
  const participating = t?.participating === true;
  const cap = num(t?.participationCap, 0);
  return {
    multiple,
    participating,
    // A cap below the preference would cap the preference itself; read it as "no participation".
    capMultiple: participating && cap > 0 ? Math.max(cap, multiple) : Infinity,
    seniority: Math.round(clamp(num(t?.seniority, 0), -100, 100)),
  };
}

const p2pIdList = (key: string, v: unknown): string[] => {
  if (v === undefined || v === null) return [];
  const what = key === 'participating' ? 'holder ids' : 'series names';
  if (!Array.isArray(v) || v.some((s) => typeof s !== 'string' || !s.trim())) throw new Error(`payToPlay.${key} must be a list of names (${what}).`);
  return [...new Set(v.map((s) => (s as string).trim()))];
};

/** Reads a round's `payToPlay` (refusing what the engine cannot read); null when there is none. */
function normalizePayToPlay(v: unknown): { participating: string[]; appliesTo: string[]; convertTo: 'common' | ({ name: string } & PayToPlayLesserSeries) } | null {
  if (v === undefined || v === null) return null;
  if (typeof v !== 'object' || Array.isArray(v)) throw new Error('payToPlay must be an object.');
  const p = v as Record<string, unknown>;
  const participating = p2pIdList('participating', p.participating);
  const appliesTo = p2pIdList('appliesTo', p.appliesTo);
  let convertTo: 'common' | ({ name: string } & PayToPlayLesserSeries);
  if (p.convertTo === undefined || p.convertTo === null || p.convertTo === 'common') convertTo = 'common';
  else if (typeof p.convertTo === 'object' && !Array.isArray(p.convertTo)) {
    const o = p.convertTo as Record<string, unknown>;
    if (o.name !== undefined && typeof o.name !== 'string') throw new Error('payToPlay.convertTo.name must be text.');
    if (o.multiple !== undefined && !(typeof o.multiple === 'number' && Number.isFinite(o.multiple) && o.multiple >= 0)) throw new Error('payToPlay.convertTo.multiple must be 0 or more.');
    if (o.participating !== undefined && typeof o.participating !== 'boolean') throw new Error('payToPlay.convertTo.participating must be true or false.');
    if (o.participationCap !== undefined && !(typeof o.participationCap === 'number' && Number.isFinite(o.participationCap) && o.participationCap >= 0)) throw new Error('payToPlay.convertTo.participationCap must be 0 or more.');
    if (o.seniority !== undefined && !(typeof o.seniority === 'number' && Number.isFinite(o.seniority))) throw new Error('payToPlay.convertTo.seniority must be a whole number.');
    convertTo = {
      name: typeof o.name === 'string' && o.name.trim() ? o.name.trim().slice(0, 80) : 'Shadow preferred',
      ...(o.multiple !== undefined ? { multiple: o.multiple as number } : {}),
      ...(o.participating !== undefined ? { participating: o.participating as boolean } : {}),
      ...(o.participationCap !== undefined ? { participationCap: o.participationCap as number } : {}),
      ...(o.seniority !== undefined ? { seniority: Math.round(clamp(o.seniority as number, -100, 100)) } : {}),
    };
  } else throw new Error("payToPlay.convertTo must be 'common' or an object of lesser-series terms.");
  return { participating, appliesTo, convertTo };
}

/**
 * Same terms as they pay (`payingTerms`: a participation cap at or below the preference pays as non-participating) and
 * the same price per share: one series (one conversion decision).
 */
const seriesKey = (prefix: string, written: Terms, pricePerShare: number): string => {
  const terms = payingTerms(written);
  return `${prefix}|${terms.multiple}|${terms.participating}|${terms.capMultiple}|${terms.seniority}|${pricePerShare.toPrecision(12)}`;
};

const num = (v: unknown, fallback = 0): number =>
  typeof v === 'number' && Number.isFinite(v) ? v : fallback;
const sum = (xs: number[]): number => xs.reduce((a, b) => a + b, 0);
const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v));
const pct = (part: number, whole: number): number => (whole > 0 ? (part / whole) * 100 : 0);

/** The largest `poolTopUp.percentOfPost` accepted (percent of post-money fully diluted). */
export const MAX_POOL_TOP_UP_PCT = 50;

/**
 * Read `round.poolTopUp`: `{ shares }` or `{ percentOfPost }`, never both and never neither, non-negative, percent
 * at most 50. Absent (undefined or null) is null. Refused with a sentence otherwise.
 */
function normalizePoolTopUp(input: unknown, targetPoolPct: unknown): { shares: number | null; percent: number | null } {
  if (input === undefined || input === null) return { shares: null, percent: null };
  if (typeof input !== 'object' || Array.isArray(input)) throw new Error('poolTopUp must be an object with shares or percentOfPost.');
  const p = input as Record<string, unknown>;
  const hasShares = p.shares !== undefined && p.shares !== null;
  const hasPct = p.percentOfPost !== undefined && p.percentOfPost !== null;
  if (hasShares && hasPct) throw new Error('poolTopUp: give shares or percentOfPost, not both.');
  if (!hasShares && !hasPct) throw new Error('poolTopUp needs shares or percentOfPost.');
  if (hasShares) {
    if (typeof p.shares !== 'number' || !Number.isFinite(p.shares)) throw new Error('poolTopUp.shares must be a number.');
    if (p.shares < 0) throw new Error('poolTopUp.shares cannot be negative.');
    if (num(targetPoolPct) > 0) throw new Error('Give either poolTopUp or targetPoolPct, not both.');
    return { shares: p.shares, percent: null };
  }
  if (typeof p.percentOfPost !== 'number' || !Number.isFinite(p.percentOfPost)) throw new Error('poolTopUp.percentOfPost must be a number.');
  if (p.percentOfPost < 0) throw new Error('poolTopUp.percentOfPost cannot be negative.');
  if (p.percentOfPost > MAX_POOL_TOP_UP_PCT) throw new Error(`poolTopUp.percentOfPost cannot be more than ${MAX_POOL_TOP_UP_PCT}.`);
  if (num(targetPoolPct) > 0) throw new Error('Give either poolTopUp or targetPoolPct, not both.');
  return { shares: null, percent: p.percentOfPost };
}

/** Above this share of the company (after conversion), SAFE terms get a warning, never a refusal. */
export const SAFE_MAJORITY_PCT = 50;

/** Day count for note interest: Actual/365 Fixed (actual calendar days over a 365-day year, leap years too). */
export const NOTE_DAY_COUNT = 365;

/**
 * Note and round dates outside this range are refused: a typo'd year (0202 for 2025) gave a $100K note centuries of
 * interest and two thirds of the company (QA 2026-12-19, B2). Decided in key_decisions/2026-12-19-qa-fixes.md.
 */
export const DATE_MIN = '1970-01-01';
export const DATE_MAX = '2100-12-31';

/** A real YYYY-MM-DD date from `DATE_MIN` to `DATE_MAX`. */
export function plausibleDate(date: string | undefined | null): boolean {
  const d = dayNumber(date);
  return d !== null && d >= dayNumber(DATE_MIN)! && d <= dayNumber(DATE_MAX)!;
}

/** A calendar date "YYYY-MM-DD" as days since 1970-01-01 (UTC), or null when it is not a real date. */
export function dayNumber(date: string | undefined | null): number | null {
  if (typeof date !== 'string') return null;
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date.trim());
  if (!m) return null;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const t = Date.UTC(y, mo - 1, d);
  const back = new Date(t);
  // Date.UTC rolls 2026-02-30 over to March 2; a real date reads back the same.
  if (back.getUTCFullYear() !== y || back.getUTCMonth() !== mo - 1 || back.getUTCDate() !== d) return null;
  return Math.round(t / 86_400_000);
}

/**
 * Simple interest on a note from `from` to `to` (YYYY-MM-DD), Actual/365 Fixed:
 * `principal x ratePct / 100 x days / 365`. `days` is null when a date is missing or not a real date;
 * a `to` before `from` accrues nothing (days 0).
 */
export function noteInterest(
  principal: number,
  ratePct: number,
  from: string | undefined,
  to: string | undefined,
  compounding: NoteCompounding = 'simple',
): { days: number | null; interest: number } {
  const a = dayNumber(from);
  const b = dayNumber(to);
  if (a === null || b === null) return { days: null, interest: 0 };
  const days = Math.max(0, b - a);
  const rate = Math.max(0, num(ratePct));
  if (compounding === 'annual') {
    // Each full 365 days (Actual/365) compounds once; the days left over add simple interest: the same as
    // simple interest up to a year, more after it.
    const years = Math.floor(days / NOTE_DAY_COUNT);
    const rest = days - years * NOTE_DAY_COUNT;
    const r = rate / 100;
    const amount = principal * (1 + r) ** years * (1 + (r * rest) / NOTE_DAY_COUNT);
    return { days, interest: amount - principal };
  }
  return { days, interest: (principal * rate * days) / (100 * NOTE_DAY_COUNT) };
}

/** The date `months` calendar months after `date` (YYYY-MM-DD); the day is clamped to the month's last day. */
export function addMonths(date: string, months: number): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date.trim());
  if (!m) return date;
  const [y, mo, d] = [Number(m[1]), Number(m[2]) - 1, Number(m[3])];
  const total = y * 12 + mo + months;
  const ny = Math.floor(total / 12);
  const nm = total - ny * 12;
  const last = new Date(Date.UTC(ny, nm + 1, 0)).getUTCDate();
  const pad = (v: number, w = 2): string => String(v).padStart(w, '0');
  return `${pad(ny, 4)}-${pad(nm + 1)}-${pad(Math.min(d, last))}`;
}

/** Whole calendar months from `from` to `to` (0 when `to` is before `from` or either is not a real date). */
export function calendarMonthsBetween(from: string, to: string): number {
  const a = dayNumber(from);
  const b = dayNumber(to);
  if (a === null || b === null || b < a) return 0;
  const ym = (d: string): [number, number] => [Number(d.slice(0, 4)), Number(d.slice(5, 7))];
  const [ay, am] = ym(from.trim());
  const [by, bm] = ym(to.trim());
  let n = (by - ay) * 12 + (bm - am);
  while (n > 0 && dayNumber(addMonths(from, n))! > b) n--;
  while (dayNumber(addMonths(from, n + 1))! <= b) n++;
  return n;
}

/**
 * Vested shares of a grant with monthly vesting as of `asOf` (`OptionGrant`): 1/totalMonths of the grant vests
 * each month from `grantDate`; nothing vests before `cliffMonths` months, when the first cliffMonths all vest.
 * Vested shares are rounded down to whole shares (`floor(shares x vestedMonths / totalMonths)`). `priorExercised`
 * (a grant carried into a later round) keeps the original schedule: vested = fraction of (shares + priorExercised)
 * less priorExercised. `vestedMonths` is 0 before the cliff and capped at totalMonths.
 */
export function vestedShares(
  shares: number,
  grant: { grantDate: string; totalMonths: number; cliffMonths?: number; priorExercised?: number },
  asOf: string,
): { vested: number; unvested: number; vestedMonths: number } {
  const total = grant.totalMonths;
  const cliff = Math.max(0, Math.min(Math.round(num(grant.cliffMonths)), total));
  const prior = Math.max(0, num(grant.priorExercised));
  const elapsed = calendarMonthsBetween(grant.grantDate, asOf);
  const vestedMonths = elapsed < cliff ? 0 : Math.min(elapsed, total);
  const base = shares + prior;
  const vestedBase = vestedMonths >= total ? base : Math.floor((base * vestedMonths) / total + 1e-9);
  const vested = Math.max(0, Math.min(shares, vestedBase - prior));
  return { vested, unvested: shares - vested, vestedMonths };
}

/** Today in the local timezone, as FounderKit dates everything. */
const todayLocal = (): string => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

/** One vesting event of an option grant: the date and the cumulative vested shares on it. */
export interface VestingEvent {
  /** YYYY-MM-DD: the cliff date, then each monthly vesting date through the end of the period. */
  date: string;
  /** Cumulative vested shares on that date (whole shares; all shares on the last date). */
  vested: number;
}

/** One option grant's vesting schedule as of a date (`vestingSchedule`). */
export interface VestingScheduleGrant {
  /** Grant id (the saved grant's id, or `grant-N` when it has none). */
  id: string;
  holder: string;
  /** YYYY-MM-DD the options were granted; null when the grant is not time-based (no vesting period). */
  grantDate: string | null;
  /** Vesting period in months; null when the grant is not time-based. */
  totalMonths: number | null;
  /** Cliff in months; null when the grant is not time-based. */
  cliffMonths: number | null;
  /** Options granted. */
  shares: number;
  strikePrice: number;
  /** Shares exercised so far (as entered). */
  exercised: number;
  /** Vested shares as of `asOf` (all shares when the grant is not time-based). */
  vestedAtAsOf: number;
  /** Shares not vested as of `asOf` (0 when the grant is not time-based). */
  unvestedAtAsOf: number;
  /** The vesting dates (the cliff, then each month) and cumulative vested shares; [] when not time-based. */
  schedule: VestingEvent[];
}

/** The vesting schedules of the option grants on a cap table as of a date (`vestingSchedule`). */
export interface VestingSchedule {
  /** YYYY-MM-DD the vested shares were measured at. */
  asOf: string;
  grants: VestingScheduleGrant[];
}

export interface VestingScheduleOptions {
  /** A holder name or id, or a grant id: only that holder's (or grant's) schedule. Omitted = every grant. */
  grant?: string;
  /** YYYY-MM-DD to measure vesting at; default today (local time). */
  asOf?: string;
}

/**
 * The vesting schedule of the option grants (2026-12-24, round 33), reusing `vestedShares` and `addMonths` (no
 * vesting math of its own): for each grant (or the one matching `grant`), its terms, the vested and unvested shares
 * at `asOf`, and the vesting dates from the cliff (or month 1 without a cliff) through the end of the period with
 * the cumulative vested shares on each. A grant without vesting (`totalMonths`) is not time-based: all its shares
 * are vested and its schedule is empty. `grant` matches a grant id, a holder name, or a holder row id (by that
 * holder's name), case-insensitively. Read-only: the input is not mutated.
 */
export function vestingSchedule(
  input: Pick<CapTableInput, 'holders' | 'optionGrants'> | null | undefined,
  options: VestingScheduleOptions = {},
): VestingSchedule {
  let asOf: string;
  if (options.asOf === undefined || options.asOf === null) asOf = todayLocal();
  else {
    if (typeof options.asOf !== 'string' || dayNumber(options.asOf) === null) throw new Error('asOf must be a YYYY-MM-DD date.');
    if (!plausibleDate(options.asOf)) throw new Error(`asOf ${options.asOf.trim()} is outside ${DATE_MIN} to ${DATE_MAX}. Check the year.`);
    asOf = options.asOf.trim();
  }
  let needle: string | null = null;
  if (options.grant !== undefined && options.grant !== null) {
    if (typeof options.grant !== 'string' || options.grant.trim() === '') throw new Error('grant must be a holder name or id, or a grant id.');
    needle = options.grant.trim().toLowerCase();
  }
  // A holder row id given as `grant` matches that holder's grants by name.
  const holderNamesForId = new Set<string>();
  if (needle !== null) {
    for (const h of Array.isArray(input?.holders) ? input.holders : []) {
      if (!h || typeof h.id !== 'string' || typeof h.name !== 'string') continue;
      if (h.id.trim().toLowerCase() === needle && h.name.trim() !== '') holderNamesForId.add(h.name.trim().toLowerCase());
    }
  }
  const grants: VestingScheduleGrant[] = [];
  for (const g of parseOptionGrants(input?.optionGrants)) {
    const holderKey = g.holder.toLowerCase();
    if (needle !== null && g.id.toLowerCase() !== needle && holderKey !== needle && !holderNamesForId.has(holderKey)) continue;
    if (g.vesting === null) {
      grants.push({
        id: g.id,
        holder: g.holder,
        grantDate: null,
        totalMonths: null,
        cliffMonths: null,
        shares: g.shares,
        strikePrice: g.strikePrice,
        exercised: g.exercised,
        vestedAtAsOf: g.shares,
        unvestedAtAsOf: 0,
        schedule: [],
      });
      continue;
    }
    const v = g.vesting;
    const at = vestedShares(g.shares, v, asOf);
    const schedule: VestingEvent[] = [];
    for (let m = Math.max(1, v.cliffMonths); m <= v.totalMonths; m++) {
      const date = addMonths(v.grantDate, m);
      schedule.push({ date, vested: vestedShares(g.shares, v, date).vested });
    }
    grants.push({
      id: g.id,
      holder: g.holder,
      grantDate: v.grantDate,
      totalMonths: v.totalMonths,
      cliffMonths: v.cliffMonths,
      shares: g.shares,
      strikePrice: g.strikePrice,
      exercised: g.exercised,
      vestedAtAsOf: at.vested,
      unvestedAtAsOf: at.unvested,
      schedule,
    });
  }
  return { asOf, grants };
}

/**
 * The cash the company receives from option exercises: sum of `exercised x strikePrice` over the valid grants
 * (`CapTableResult.optionCash`). Lenient (a 0-share row is ignored, exercised is capped at shares, the strike at
 * 1e12): a grant with an invalid strike or exercised is left out rather than throwing as `computeCapTable` does,
 * so the runway can add the exercise cash without pricing the whole cap table.
 */
export function optionExerciseCash(input: Pick<CapTableInput, 'optionGrants' | 'asOf' | 'round' | 'exitDate'> | null | undefined): number {
  const grants = Array.isArray(input?.optionGrants) ? input.optionGrants : [];
  const roundClose = typeof input?.round?.closeDate === 'string' && dayNumber(input.round.closeDate) !== null ? input.round.closeDate.trim() : null;
  const exitD = typeof input?.exitDate === 'string' && dayNumber(input.exitDate) !== null ? input.exitDate.trim() : null;
  const asOfD = typeof input?.asOf === 'string' && dayNumber(input.asOf) !== null ? input.asOf.trim() : null;
  const vestingDate = roundClose ?? exitD ?? asOfD;
  let cash = 0;
  for (const entry of grants) {
    const g = (entry && typeof entry === 'object' && !Array.isArray(entry) ? entry : {}) as Record<string, unknown>;
    const shares = num(g.shares, 0);
    if (!(shares > 0)) continue;
    if (typeof g.strikePrice !== 'number' || !Number.isFinite(g.strikePrice) || g.strikePrice < 0) continue;
    if (g.exercised !== undefined && g.exercised !== null && (typeof g.exercised !== 'number' || !Number.isFinite(g.exercised) || g.exercised < 0)) continue;
    let exercised = Math.min(num(g.exercised, 0), shares);
    // Vesting: only vested shares can be exercised (a grant without a usable schedule or date is all vested, as computeCapTable warns).
    const total = num(g.totalMonths, 0);
    if (total > 0 && typeof g.grantDate === 'string' && dayNumber(g.grantDate) !== null && plausibleDate(g.grantDate) && vestingDate) {
      const cliff = num(g.cliffMonths, 0);
      if (Number.isFinite(cliff) && cliff >= 0 && cliff <= total) {
        const v = vestedShares(shares, { grantDate: g.grantDate.trim(), totalMonths: total, cliffMonths: cliff, priorExercised: num(g.vestingPriorExercised, 0) }, vestingDate);
        exercised = Math.min(exercised, v.vested);
      }
    }
    cash += exercised * Math.min(g.strikePrice, 1e12);
  }
  return cash;
}

/** One option grant as parsed (shared by `computeCapTable` and `vestingSchedule`). */
interface ParsedOptionGrant {
  id: string;
  holder: string;
  shares: number;
  strikePrice: number;
  exercised: number;
  kind: HolderKind;
  afterRound: boolean;
  vesting: { grantDate: string; totalMonths: number; cliffMonths: number; priorExercised: number } | null;
}

/**
 * Option grants as entered (2026-12-23): holder, shares, strike price, any shares exercised, and vesting
 * (2026-12-23, round 29: grantDate, totalMonths monthly vesting and cliffMonths). A row with 0 shares is one being
 * filled in (the view): not a grant. Validation is shared by `computeCapTable` and `vestingSchedule`.
 */
function parseOptionGrants(raw: unknown): ParsedOptionGrant[] {
  return (Array.isArray(raw) ? raw : [])
    .map((entry, gi) => {
      const g = (entry && typeof entry === 'object' && !Array.isArray(entry) ? entry : {}) as Record<string, unknown>;
      const shares = num(g.shares, 0);
      if (!(shares > 0)) return null;
      const who = typeof g.holder === 'string' && g.holder.trim() ? g.holder.trim().slice(0, 80) : `Option holder ${gi + 1}`;
      const label = `Option grant ${gi + 1} (${who})`;
      if (typeof g.strikePrice !== 'number' || !Number.isFinite(g.strikePrice) || g.strikePrice < 0) {
        throw new Error(`${label}: strikePrice must be 0 or more.`);
      }
      const rawEx = num(g.exercised, 0);
      if (g.exercised !== undefined && g.exercised !== null && (typeof g.exercised !== 'number' || !Number.isFinite(g.exercised) || g.exercised < 0)) {
        throw new Error(`${label}: exercised must be 0 or more.`);
      }
      if (rawEx > shares * (1 + 1e-9)) {
        throw new Error(`${label}: cannot exercise ${fmtNum(rawEx)} options; the grant is for ${fmtNum(shares)} shares.`);
      }
      const kindRaw = g.kind === undefined || g.kind === null ? 'employee' : g.kind;
      if (typeof kindRaw !== 'string' || !HOLDER_KINDS.includes(kindRaw as HolderKind)) {
        throw new Error(`${label}: kind must be founder, investor, employee, advisor or other.`);
      }
      if (g.afterRound !== undefined && typeof g.afterRound !== 'boolean') {
        throw new Error(`${label}: afterRound must be true or false.`);
      }
      // Vesting: totalMonths (monthly vesting) turns it on; grantDate is then required, cliffMonths defaults to 0.
      let vesting: ParsedOptionGrant['vesting'] = null;
      const tm = g.totalMonths;
      if (tm !== undefined && tm !== null && tm !== 0) {
        if (typeof tm !== 'number' || !Number.isInteger(tm) || tm < 1 || tm > 600) {
          throw new Error(`${label}: totalMonths must be a whole number of months from 1 to 600.`);
        }
        if (typeof g.grantDate !== 'string' || dayNumber(g.grantDate) === null) {
          throw new Error(`${label}: grantDate must be a YYYY-MM-DD date (the vesting start) when totalMonths is set.`);
        }
        if (dayNumber(g.grantDate)! < dayNumber(DATE_MIN)! || dayNumber(g.grantDate)! > dayNumber(DATE_MAX)!) {
          throw new Error(`${label}: grantDate ${g.grantDate.trim()} is outside ${DATE_MIN} to ${DATE_MAX}. Check the year.`);
        }
        const cm = g.cliffMonths === undefined || g.cliffMonths === null ? 0 : g.cliffMonths;
        if (typeof cm !== 'number' || !Number.isInteger(cm) || cm < 0 || cm > tm) {
          throw new Error(`${label}: cliffMonths must be a whole number from 0 to totalMonths (${tm}).`);
        }
        const prior = num(g.vestingPriorExercised, 0);
        vesting = { grantDate: g.grantDate.trim(), totalMonths: tm, cliffMonths: cm, priorExercised: prior > 0 && Number.isFinite(prior) ? prior : 0 };
      } else if (g.cliffMonths !== undefined && g.cliffMonths !== null && num(g.cliffMonths, 0) !== 0) {
        throw new Error(`${label}: cliffMonths needs totalMonths (the vesting period in months).`);
      }
      return {
        id: typeof g.id === 'string' && g.id.trim() ? g.id.trim().slice(0, 60) : `grant-${gi + 1}`,
        holder: who,
        shares,
        strikePrice: Math.min(g.strikePrice, 1e12),
        exercised: Math.min(rawEx, shares),
        kind: kindRaw as HolderKind,
        afterRound: g.afterRound === true,
        vesting,
      };
    })
    .filter((g): g is ParsedOptionGrant => g !== null);
}

export function computeCapTable(raw: CapTableInput): CapTableResult {
  return capTable(raw, true);
}

/** Row ids the cap table creates itself; a holder sent with one of these gets the `holder:` prefix. */
const RESERVED_ROW_IDS = ['options-granted', 'option-pool', 'new-investors'];

/**
 * The holder rows `computeCapTable` keeps (positive shares), each with the unique id it is given there: the row's
 * id, or a positional `holder-N`; a repeated id, or one that collides with a row id the cap table creates itself,
 * gets the `holder:` prefix (then `#2`, ...), as a SAFE or note id does. Exported so the dilution path
 * (`carryForward` in rounds.ts) can match a carried row back to its holder: it must use the same ids, or a renamed
 * holder is missed and a repeated id finds the wrong holder (QA round 40).
 */
export function resolveHolders(rawHolders: readonly Holder[] | undefined): Array<{ id: string; holder: Holder }> {
  const taken = new Set<string>(RESERVED_ROW_IDS);
  const out: Array<{ id: string; holder: Holder }> = [];
  for (const h of rawHolders ?? []) {
    if (!h || !(num(h.shares) > 0)) continue;
    const given = h.id || `holder-${out.length + 1}`;
    let id = given;
    for (let n = 1; taken.has(id); n++) id = n === 1 ? `holder:${given}` : `holder:${given}#${n}`;
    taken.add(id);
    out.push({ id, holder: h });
  }
  return out;
}

/**
 * `withCounterfactuals` lets an MFN note compare against the same cap table with its own clause off (one
 * level only, so the comparison cannot recurse).
 */
function capTable(raw: CapTableInput, withCounterfactuals: boolean): CapTableResult {
  const currency = raw.currency || 'USD';
  const warnings: string[] = [];
  const insights: string[] = [];

  // Holder ids are made unique here too (a what-if calls computeCapTable directly, without the store's withRowIds):
  // two holders sent with the same id were merged into one pro-rata claim, so the second holder's shares took the
  // first holder's pro-rata right, and their rows and exit classes collided (QA round 39). The first row keeps its
  // id; a repeated one gets the list prefix, as a SAFE or note id does below ("holder:1").
  const holders = resolveHolders(raw.holders).map(({ id, holder: h }, i) => {
    // A row without a group of its own is its own group, keyed by its (unique) id.
    const group = typeof h.proRataGroup === 'string' && h.proRataGroup ? h.proRataGroup : id;
    return {
      id,
      name: h.name || `Holder ${i + 1}`,
      kind: (h.kind ?? 'other') as HolderKind,
      shares: num(h.shares),
      preferred: h.preferred && num(h.preferred.invested) > 0 ? h.preferred : undefined,
      proRataPct: clamp(num(h.proRataPct), 0, 100),
      proRataGroup: group,
    };
  });
  const grantedPlain = Math.max(0, num(raw.optionsGranted));
  const available = Math.max(0, num(raw.optionPoolAvailable));
  // Option grants (2026-12-23; vesting round 29) are parsed and validated by `parseOptionGrants`, shared with
  // `vestingSchedule`. When grants are listed they are the granted options.
  const grantsIn = parseOptionGrants(raw.optionGrants).map((g) => ({ ...g, vested: undefined as number | undefined, vestedMonths: undefined as number | undefined }));
  const granted = grantsIn.length ? sum(grantsIn.map((g) => g.shares)) : grantedPlain;
  const safes = (raw.safes ?? [])
    .filter((s) => s && num(s.amount) > 0)
    .map((s, i) => ({
      id: s.id || `safe-${i + 1}`,
      investor: s.investor || `SAFE ${i + 1}`,
      amount: num(s.amount),
      kind: s.kind === 'pre-money' ? ('pre-money' as const) : ('post-money' as const),
      cap: Math.max(0, num(s.cap)),
      discountPct: clamp(num(s.discountPct), 0, 90),
      proRataPct: clamp(num(s.proRataPct), 0, 100),
    }));
  // Row ids are unique within each list only (the store's withRowIds; a model may send "1" for a holder and for a
  // SAFE). Rows, pro rata claims, exit classes and the dilution path are keyed by id, so a SAFE's or note's id that
  // a holder (or an earlier SAFE or note) already uses gets its list's prefix: "safe:1", "note:1" (QA 2026-12-19, B1).
  const taken = new Set<string>(['options-granted', 'option-pool', 'new-investors', ...holders.map((h) => h.id)]);
  const uniqueId = (list: 'safe' | 'note' | 'pro-rata' | 'secondary' | 'grant' | 'option', id: string): string => {
    let out = id;
    for (let n = 1; taken.has(out); n++) out = n === 1 ? `${list}:${id}` : `${list}:${id}#${n}`;
    taken.add(out);
    return out;
  };
  for (const s of safes) s.id = uniqueId('safe', s.id);
  const grants = grantsIn.map((g) => ({ ...g, id: uniqueId('grant', g.id) }));
  const exercisedTotal = sum(grants.map((g) => g.exercised));
  const optionCash = sum(grants.map((g) => g.exercised * g.strikePrice));
  if (grants.length && grantedPlain > 0 && Math.abs(grantedPlain - granted) > 1e-9) {
    warnings.push(`Option grants total ${fmtNum(granted)} shares; optionsGranted (${fmtNum(grantedPlain)}) is ignored while grants are listed.`);
  }
  const poolTopUp = raw.round && num(raw.round.preMoney) > 0 && num(raw.round.investment) > 0 ? normalizePoolTopUp(raw.round.poolTopUp, raw.round.targetPoolPct) : { shares: null, percent: null };
  const round =
    raw.round && num(raw.round.preMoney) > 0 && num(raw.round.investment) > 0
      ? {
          name: raw.round.name || 'Priced round',
          investor: raw.round.investor || 'New investors',
          preMoney: num(raw.round.preMoney),
          investment: num(raw.round.investment),
          // Pool top-up before the round: `poolTopUp.shares` (fixed), `poolTopUp.percentOfPost` or the older
          // `targetPoolPct` (both size the unissued pool to a percent of post-money fully diluted).
          targetPool: (poolTopUp.percent !== null ? poolTopUp.percent : clamp(num(raw.round.targetPoolPct), 0, MAX_POOL_TOP_UP_PCT)) / 100,
          poolTopUpShares: poolTopUp.shares,
          terms: normalizeTerms(raw.round.liquidation),
          payToPlay: normalizePayToPlay(raw.round.payToPlay),
          closeDate: typeof raw.round.closeDate === 'string' ? raw.round.closeDate : undefined,
        }
      : null;
  // Option grants made after the priced round's close (afterRound): out of the post-round pool, so they are not in
  // the pre-round fully diluted count (grantedBefore). With no priced round they are grants today, as usual.
  const afterClose = round ? grants.filter((g) => g.afterRound) : [];
  const afterGranted = sum(afterClose.map((g) => g.shares));
  const grantedBefore = granted - afterGranted;
  // Dates out of range or out of order are refused, not read (QA 2026-12-19, B2 and B4).
  const refuseDate = (what: string, date: string | undefined): void => {
    if (dayNumber(date) !== null && !plausibleDate(date)) {
      throw new Error(`${what} ${date!.trim()} is outside ${DATE_MIN} to ${DATE_MAX}. Check the year.`);
    }
  };
  if (round) refuseDate("The round's close date", round.closeDate);
  refuseDate('The exit date', raw.exitDate);
  // A real exit date (YYYY-MM-DD in range) or undefined: without a priced round, note interest accrues to it.
  const exitDate = dayNumber(raw.exitDate) !== null ? raw.exitDate!.trim() : undefined;
  // Option vesting (round 29) is measured at one date: the priced round's closeDate, else the exit date, else asOf.
  let asOfDate: string | undefined;
  if (raw.asOf !== undefined && raw.asOf !== null) {
    if (typeof raw.asOf !== 'string' || dayNumber(raw.asOf) === null) throw new Error('asOf must be a YYYY-MM-DD date.');
    refuseDate('The as-of date', raw.asOf);
    asOfDate = raw.asOf.trim();
  }
  const roundClose = round && dayNumber(round.closeDate) !== null ? round.closeDate!.trim() : undefined;
  const vestingDate: string | null = roundClose ?? exitDate ?? asOfDate ?? null;
  const hasVesting = grants.some((g) => g.vesting !== null);
  if (hasVesting && vestingDate === null) {
    warnings.push('Option vesting needs a date to measure vested shares; set the round close date, the exit date or asOf (today). The vesting options are treated as fully vested.');
  }
  for (const g of grants) {
    if (!g.vesting) continue;
    if (vestingDate === null) {
      g.vesting = null;
      continue;
    }
    const v = vestedShares(g.shares, g.vesting, vestingDate);
    g.vested = v.vested;
    g.vestedMonths = v.vestedMonths;
    if (g.exercised > v.vested * (1 + 1e-9)) {
      const sched = `${g.vesting.totalMonths}-month vesting${g.vesting.cliffMonths > 0 ? ` with a ${g.vesting.cliffMonths}-month cliff` : ''}, granted ${g.vesting.grantDate}`;
      throw new Error(
        `Option grant (${g.holder}): cannot exercise ${fmtNum(g.exercised)} options; only ${fmtNum(v.vested)} are vested on ${vestingDate} (${sched}). Unvested options are not exercisable.`,
      );
    }
  }
  for (const [i, n] of (raw.notes ?? []).entries()) {
    if (!n) continue;
    const who = n.investor || `Note ${i + 1}`;
    refuseDate(`${who}: the note's issue date`, n.issueDate);
    refuseDate(`${who}: the note's maturity date`, n.maturityDate);
    const issued = dayNumber(n.issueDate);
    const due = dayNumber(n.maturityDate);
    if (issued !== null && due !== null && due < issued) {
      throw new Error(`${who}: the note's maturity date (${n.maturityDate!.trim()}) is before its issue date (${n.issueDate!.trim()}). Check the dates.`);
    }
    if (n.antiDilution !== undefined && !ANTI_DILUTION_TYPES.includes(n.antiDilution)) {
      throw new Error(`${who}: antiDilution must be one of none, broad-based, narrow-based, full-ratchet (got "${String(n.antiDilution)}").`);
    }
    if (n.mfn !== undefined && typeof n.mfn !== 'boolean') {
      throw new Error(`${who}: mfn must be true or false.`);
    }
    if (n.compounding !== undefined && !NOTE_COMPOUNDING_TYPES.includes(n.compounding)) {
      throw new Error(`${who}: compounding must be simple or annual (got "${String(n.compounding)}").`);
    }
  }
  const notes = (raw.notes ?? [])
    .map((n, rawIndex) => ({ n, rawIndex }))
    .filter(({ n }) => n && num(n.principal) > 0)
    .map(({ n, rawIndex }, i) => {
      const principal = num(n.principal);
      const rate = clamp(num(n.interestRatePct), 0, 100);
      const compounding = (n.compounding ?? 'simple') as NoteCompounding;
      const accrued = round
        ? noteInterest(principal, rate, n.issueDate, round.closeDate, compounding)
        : noteInterest(principal, rate, n.issueDate, exitDate, compounding);
      const maturity = dayNumber(n.maturityDate);
      const close = round ? dayNumber(round.closeDate) : null;
      return {
        id: uniqueId('note', n.id || `note-${i + 1}`),
        investor: n.investor || `Note ${i + 1}`,
        principal,
        rate,
        issueDate: n.issueDate,
        maturityDate: maturity === null ? null : n.maturityDate!.trim(),
        cap: Math.max(0, num(n.cap)),
        discountPct: clamp(num(n.discountPct), 0, 90),
        proRataPct: clamp(num(n.proRataPct), 0, 100),
        antiDilution: (n.antiDilution ?? 'none') as AntiDilution,
        mfn: n.mfn === true,
        compounding,
        rawIndex,
        days: accrued.days,
        interest: accrued.interest,
        amount: principal + accrued.interest,
        pastMaturity: maturity !== null && close !== null && close > maturity,
      };
    });

  // Options or a pool alone are not a company: the table showed "Option pool 100%" and an exit
  // paid no one, while the message below already said a holder is needed.
  if (!(sum(holders.map((h) => h.shares)) > 0)) throw new Error('The cap table needs at least one holder with shares.');
  const holderIndex = new Map(holders.map((h, i) => [h.id, i]));
  const protections = (raw.noteProtections ?? []).map((pr) => {
    const at = holderIndex.get(pr.id);
    if (at === undefined) throw new Error(`noteProtections: no holder with id "${pr.id}".`);
    const who = holders[at]!.name;
    if (pr.antiDilution !== 'broad-based' && pr.antiDilution !== 'narrow-based' && pr.antiDilution !== 'full-ratchet') {
      throw new Error(`${who}: antiDilution must be broad-based, narrow-based or full-ratchet.`);
    }
    if (!(Number.isFinite(pr.conversionPrice) && pr.conversionPrice > 0)) throw new Error(`${who}: the conversion price must be more than 0.`);
    if (!(Number.isFinite(pr.amount) && pr.amount > 0)) throw new Error(`${who}: the amount converted must be more than 0.`);
    return { id: pr.id, amount: pr.amount, conversionPrice: pr.conversionPrice, antiDilution: pr.antiDilution, holderIndex: at };
  });
  const sPreBase = sum(holders.map((h) => h.shares)) + grantedBefore + available;

  // MFN: a note with the clause converts on the lowest cap and the highest discount of any LATER note in the
  // list (by issueDate; without both dates, list order). Notes all convert in `round`, before the next priced
  // round, so every note in the list is a candidate; only notes issued after this one count.
  const noteDays = notes.map((n) => dayNumber(n.issueDate));
  const isLaterNote = (i: number, j: number): boolean =>
    i !== j && (noteDays[i] !== null && noteDays[j] !== null ? noteDays[j]! > noteDays[i]! : j > i);
  const mfnTerms = notes.map((n, i) => {
    let cap = n.cap;
    let capFrom: string | null = null;
    let discountPct = n.discountPct;
    let discFrom: string | null = null;
    if (n.mfn) {
      for (let j = 0; j < notes.length; j++) {
        if (!isLaterNote(i, j)) continue;
        const other = notes[j]!;
        if (other.cap > 0 && (cap === 0 || other.cap < cap)) {
          cap = other.cap;
          capFrom = other.id;
        }
        if (other.discountPct > discountPct) {
          discountPct = other.discountPct;
          discFrom = other.id;
        }
      }
    }
    return { cap, capFrom, discountPct, discFrom };
  });
  // Same order as a SAFE (a tie keeps the earlier name): cap, discount, round.
  const notePrice = (cap: number, discountPct: number, capDenom: number, p: number): { price: number; why: SafeBasis } => {
    let best = Infinity;
    let why: SafeBasis = 'round';
    if (cap > 0) {
      best = cap / capDenom;
      why = 'cap';
    }
    if (discountPct > 0) {
      const discounted = p * (1 - discountPct / 100);
      if (discounted < best) {
        best = discounted;
        why = 'discount';
      }
    }
    if (p < best) {
      best = p;
      why = 'round';
    }
    return { price: best, why };
  };

  const postCapFraction = sum(
    safes.filter((s) => s.kind === 'post-money' && s.cap > 0).map((s) => s.amount / s.cap),
  );
  if (postCapFraction >= 0.95) {
    throw new Error('Post-money SAFEs would convert into 95% or more of the company. Check amounts and caps.');
  }
  if (round && round.targetPool * (1 + round.investment / round.preMoney) >= 0.95) {
    throw new Error('The target option pool is too large for this round size. Lower the pool target.');
  }

  // Fixed-point solve: SAFE shares, pool top-up and round price depend on each other.
  // The map is a contraction whenever a solution exists, but its rate is the share of the
  // pre-money the SAFEs and the pool claim, so heavy SAFE stacks converge slowly. The stop
  // rule is relative to the share count: the old fixed one (a step under 1e-7 shares) is
  // below one float step once the cap table passes ~1e9 shares, and with slow convergence
  // it threw "cannot be priced" on terms that have a price (see safe-edge-cases record).
  // It stops once a step is under 1e-12 of the capitalization and either the remaining
  // error (step x rate / (1 - rate)) is negligible or the steps stopped shrinking (float
  // noise). Without a solution the shares grow without bound; stop as soon as that is certain.
  let safeShares = safes.map(() => 0);
  let noteShares = notes.map(() => 0);
  // A fixed poolTopUp.shares is known before the solve; a percent target is solved with SAFE and note shares.
  let topUp = round && round.poolTopUpShares !== null ? round.poolTopUpShares : 0;
  const basis: SafeBasis[] = safes.map(() => 'unconverted');
  const noteBasis: SafeBasis[] = notes.map(() => 'unconverted');
  // Anti-dilution: each protected note's shares at its conversion price entering this round. The extra shares
  // sit in the round's pre-money and raise the round price, so they are solved with it.
  let protShares = protections.map((pr) => pr.amount / pr.conversionPrice);
  let protPrices = protections.map((pr) => pr.conversionPrice);
  let protAbc = protections.map(() => ({ a: null as number | null, b: null as number | null, c: null as number | null }));
  let converged = false;
  let lastDelta = Infinity;
  let stalled = 0;
  for (let iter = 0; iter < 50_000; iter++) {
    const extraShares = protections.map((pr, k) => Math.max(0, protShares[k]! - holders[pr.holderIndex]!.shares));
    const sPre = sPreBase + sum(extraShares);
    // Company Capitalization of the YC post-money safe: every Converting Security, notes included.
    const companyCap = sPre + sum(safeShares) + sum(noteShares);
    const preFD = companyCap + topUp;
    const p = round ? round.preMoney / preFD : NaN;
    const postFD = round ? preFD + round.investment / p : preFD;
    const nextTopUp =
      round && round.poolTopUpShares !== null
        ? round.poolTopUpShares
        : round && round.targetPool > 0
          ? Math.max(0, round.targetPool * postFD - available)
          : 0;
    const nextShares = safes.map((s, i) => {
      let best = Infinity;
      let why: SafeBasis = 'unconverted';
      if (s.cap > 0) {
        // Pre-money SAFE: Company Capitalization includes the pool "created or increased in
        // connection with the Equity Financing". Post-money SAFE: it does not (YC post-money safe).
        best = s.cap / (s.kind === 'pre-money' ? sPre + topUp : companyCap);
        why = 'cap';
      }
      if (round) {
        if (s.discountPct > 0) {
          const discounted = p * (1 - s.discountPct / 100);
          if (discounted < best) {
            best = discounted;
            why = 'discount';
          }
        }
        if (p < best) {
          best = p;
          why = 'round';
        }
      }
      basis[i] = why;
      return Number.isFinite(best) && best > 0 ? s.amount / best : 0;
    });
    // Notes convert only in a priced round, on principal + interest; the cap is a pre-money cap with the
    // round's pool increase in the denominator, as for a pre-money safe (ConvertibleNote). An MFN note uses
    // the lowest cap and the highest discount among the notes issued after it.
    const nextNoteShares = notes.map((n, i) => {
      if (!round) {
        noteBasis[i] = 'unconverted';
        return 0;
      }
      const q = notePrice(mfnTerms[i]!.cap, mfnTerms[i]!.discountPct, sPre + topUp, p);
      noteBasis[i] = q.why;
      return Number.isFinite(q.price) && q.price > 0 ? n.amount / q.price : 0;
    });
    // Anti-dilution: a round priced below a protected note's conversion price lowers that conversion price.
    // A (broad-based) = the fully diluted pre-round capitalization before this round's adjustment: every
    // holder's shares as they entered the round, granted options, the unissued pool after its top-up, and
    // every converting SAFE and note. A (narrow-based) = issued shares only: the holders' shares, with no
    // options, no unissued pool and no convertibles. B = investment / CP; C = investment / round price.
    const preFDBase = sPreBase + sum(safeShares) + sum(noteShares) + topUp;
    const narrowA = sum(holders.map((h) => h.shares));
    const nextProt = protections.map((pr) => {
      const cp = pr.conversionPrice;
      if (!round || !(p > 0) || p >= cp) return { price: cp, shares: pr.amount / cp, a: null, b: null, c: null };
      if (pr.antiDilution === 'full-ratchet') return { price: p, shares: pr.amount / p, a: null, b: null, c: null };
      const a = pr.antiDilution === 'broad-based' ? preFDBase : narrowA;
      const b = round.investment / cp;
      const c = round.investment / p;
      const next = cp * ((a + b) / (a + c));
      return { price: next, shares: pr.amount / next, a, b, c };
    });
    let delta = Math.abs(nextTopUp - topUp);
    for (let i = 0; i < nextShares.length; i++) delta = Math.max(delta, Math.abs(nextShares[i]! - safeShares[i]!));
    for (let i = 0; i < nextNoteShares.length; i++) delta = Math.max(delta, Math.abs(nextNoteShares[i]! - noteShares[i]!));
    for (let k = 0; k < nextProt.length; k++) delta = Math.max(delta, Math.abs(nextProt[k]!.shares - protShares[k]!));
    safeShares = nextShares;
    noteShares = nextNoteShares;
    protShares = nextProt.map((x) => x.shares);
    protPrices = nextProt.map((x) => x.price);
    protAbc = nextProt.map(({ a, b, c }) => ({ a, b, c }));
    topUp = nextTopUp;
    const scale = Math.max(1, preFD);
    const rate = delta / lastDelta;
    lastDelta = delta;
    if (delta === 0 || (delta <= 1e-12 * scale && (rate >= 1 || (delta * rate) / (1 - rate) <= 1e-14 * scale))) {
      converged = true;
      break;
    }
    // No finite price: the shares outgrow the company, or the steps stop shrinking while
    // still large (a contraction's steps shrink every time; 200 in a row is divergence).
    stalled = rate >= 1 && delta > 1e-9 * scale ? stalled + 1 : 0;
    if (!(preFD < sPre * 1e6) || stalled >= 200) break;
  }
  if (!converged) {
    throw new Error(
      `These ${notes.length ? 'SAFE, note' : 'SAFE'} and round terms cannot be priced consistently: the ${notes.length ? 'SAFEs and notes' : 'SAFEs'} would have to own more than the round gives them. Raise the pre-money valuation, lower the ${notes.length ? 'SAFE and note amounts' : 'SAFE amounts'}, or add (or lower) valuation caps.`,
    );
  }

  // Holder shares with any anti-dilution shares in place; rows, pro rata and exits use them.
  const adjustedHolderShares = holders.map((h) => h.shares);
  const antiDilution: AntiDilutionAdjustment[] = [];
  protections.forEach((pr, k) => {
    const cpAfter = protPrices[k]!;
    const sharesBefore = pr.amount / pr.conversionPrice;
    const sharesAfter = pr.amount / cpAfter;
    adjustedHolderShares[pr.holderIndex] = sharesAfter;
    if (round && cpAfter < pr.conversionPrice * (1 - 1e-12)) {
      antiDilution.push({
        id: pr.id,
        name: holders[pr.holderIndex]!.name,
        type: pr.antiDilution,
        conversionPriceBefore: pr.conversionPrice,
        conversionPriceAfter: cpAfter,
        sharesBefore,
        sharesAfter,
        extraShares: sharesAfter - sharesBefore,
        pctAfter: 0,
        a: protAbc[k]!.a,
        b: protAbc[k]!.b,
        c: protAbc[k]!.c,
      });
    }
  });
  const sPre = sum(adjustedHolderShares) + grantedBefore + available;
  const companyCap = sPre + sum(safeShares) + sum(noteShares);
  const preFD = companyCap + topUp;
  const price = round ? round.preMoney / preFD : null;
  if (price !== null && (!Number.isFinite(price) || price <= 0)) {
    throw new Error('These round terms do not produce a positive share price. Check the pre-money valuation and investment.');
  }
  const newInvestorShares = round && price ? round.investment / price : 0;
  const totalAfter = preFD + newInvestorShares;
  for (const a of antiDilution) a.pctAfter = pct(a.sharesAfter, totalAfter);
  const valueOf = (shares: number): number | null => (price === null ? null : shares * price);

  // Pay-to-play (2026-12-22): in a round with the provision, an existing preferred holder (a holder with
  // preferred terms on the table) that does not participate and whose series is priced down (the round price is
  // below the holder's own price per share, invested / shares) has its preferred convert to common or to a lesser
  // series: the shares stay, the preference goes (or shrinks). A holder listed in `participating` keeps its
  // preferred and buys its full pro rata share of the round. No share count changes here, so the price solved
  // above is unaffected.
  type P2PDecision = { holderIndex: number; action: PayToPlayOutcome['action']; convertedTo: PayToPlayOutcome['convertedTo']; preferredAfter?: PreferredTerms };
  const p2pDecisions: P2PDecision[] = [];
  const p2pParticipating = new Set<number>();
  if (round?.payToPlay && price !== null) {
    const cfg = round.payToPlay;
    const listed = new Set(cfg.participating);
    const applies = cfg.appliesTo.map((s) => s.toLowerCase());
    const matched = new Set<string>();
    holders.forEach((h, i) => {
      const pref = h.preferred;
      if (!pref) return;
      if (applies.length && !applies.includes((pref.series ?? '').trim().toLowerCase())) return;
      if (listed.has(h.id)) matched.add(h.id);
      const holderPrice = num(pref.invested) / h.shares;
      const down = holderPrice > 0 && price < holderPrice * (1 - 1e-12);
      if (listed.has(h.id)) {
        p2pParticipating.add(i);
        p2pDecisions.push({ holderIndex: i, action: 'participated', convertedTo: null, preferredAfter: pref });
      } else if (down) {
        if (cfg.convertTo === 'common') {
          p2pDecisions.push({ holderIndex: i, action: 'converted', convertedTo: 'common' });
        } else {
          const lesser: PreferredTerms = {
            invested: num(pref.invested),
            series: cfg.convertTo.name,
            ...(cfg.convertTo.multiple !== undefined ? { multiple: cfg.convertTo.multiple } : {}),
            ...(cfg.convertTo.participating !== undefined ? { participating: cfg.convertTo.participating } : {}),
            ...(cfg.convertTo.participationCap !== undefined ? { participationCap: cfg.convertTo.participationCap } : {}),
            ...(cfg.convertTo.seniority !== undefined ? { seniority: cfg.convertTo.seniority } : {}),
          };
          p2pDecisions.push({ holderIndex: i, action: 'converted', convertedTo: 'lesser', preferredAfter: lesser });
        }
      } else {
        p2pDecisions.push({ holderIndex: i, action: 'unchanged', convertedTo: null, preferredAfter: pref });
      }
    });
    for (const id of listed) if (!matched.has(id)) warnings.push(`${round.name}: payToPlay.participating names "${id}", but no existing preferred holder in scope has that id.`);
    if (p2pDecisions.length === 0) warnings.push(`${round.name}: pay-to-play is set, but no existing preferred holder is in scope, so it changes nothing.`);
    else if (!p2pDecisions.some((d) => d.action === 'converted' || d.action === 'participated')) warnings.push(`${round.name}: pay-to-play is set, but the round is not priced below any in-scope holder's price per share, so no preferred converts.`);
  }

  // Pro rata purchases (ProRataTake): a share of the round's money, not extra money; price and size unchanged.
  const proRata: ProRataTake[] = [];
  if (round && price) {
    type Claim = { group: string; name: string; shares: number; takePct: number; continues: boolean };
    // Keyed by list and id, never by a bare id: a holder and a SAFE may share an id, and one claim then took the
    // other's place (QA 2026-12-19, B1). Holder rows of one group are one claim.
    const claims = new Map<string, Claim>();
    holders.forEach((h, i) => {
      const shares = adjustedHolderShares[i]!;
      const key = `holder\u0000${h.proRataGroup}`;
      // A holder that participates in a pay-to-play round buys its full pro rata share of the round.
      const takePct = p2pParticipating.has(i) ? 100 : h.proRataPct;
      const g = claims.get(key);
      if (g) {
        g.shares += shares;
        if (h.id === h.proRataGroup) g.name = h.name;
        g.takePct = Math.max(g.takePct, takePct);
      } else {
        claims.set(key, { group: h.proRataGroup, name: h.name, shares, takePct, continues: true });
      }
    });
    safes.forEach((s, i) => {
      if (s.proRataPct > 0) claims.set(`safe\u0000${s.id}`, { group: s.id, name: s.investor, shares: safeShares[i]!, takePct: s.proRataPct, continues: false });
    });
    notes.forEach((n, i) => {
      if (n.proRataPct > 0) claims.set(`note\u0000${n.id}`, { group: n.id, name: n.investor, shares: noteShares[i]!, takePct: n.proRataPct, continues: false });
    });
    const takers = [...claims.values()].filter((c) => c.takePct > 0 && c.shares > 0);
    const asked = takers.map((c) => (c.shares / companyCap) * round.investment * (c.takePct / 100));
    const total = sum(asked);
    // Rights that add up to more than the round are cut back in proportion; the new investors get nothing.
    const cut = total > round.investment ? round.investment / total : 1;
    if (cut < 1) {
      warnings.push(
        `Pro rata rights add up to ${fmtMoney(total, currency)}, more than the ${fmtMoney(round.investment, currency)} ${round.name}: each is cut back in proportion (to ${fmtPct(cut * 100)}), and the new investors buy nothing. Raise the round or lower the pro rata take-up.`,
      );
    }
    takers.forEach((c, i) => {
      const amount = asked[i]! * cut;
      proRata.push({
        id: uniqueId('pro-rata', `pro-rata:${c.group}`),
        group: c.group,
        name: c.name,
        sharePct: pct(c.shares, companyCap),
        takePct: c.takePct,
        entitled: (c.shares / companyCap) * round.investment,
        amount,
        shares: amount / price,
        continues: c.continues,
      });
    });
  }
  const proRataMoney = sum(proRata.map((t) => t.amount));
  const proRataShares = sum(proRata.map((t) => t.shares));
  // Pro rata can take the whole round: then the new investors' row is exactly 0, not float dust.
  const leadInvestment = round ? Math.max(0, round.investment - proRataMoney) : 0;
  const leadShares = proRata.length === 0 ? newInvestorShares : price ? leadInvestment / price : 0;

  // Secondary sales (2026-12-23): existing shares move from a holder to a buyer at a price per share, at the
  // priced round's close (or today without a round). No new shares are issued, so the price, SAFE and note
  // shares, pool top-up, pro rata and anti-dilution solved above are unchanged; the buyer holds the seller's
  // class (common, or the same preferred series with the money invested moved in proportion).
  const p2pByHolder = new Map(p2pDecisions.map((d) => [d.holderIndex, d]));
  type Eff = { id: string; name: string; kind: HolderKind; shares: number; preferred?: PreferredTerms; holderIndex: number | null };
  const eff: Eff[] = holders.map((h, i) => {
    const d = p2pByHolder.get(i);
    const preferred = d ? d.preferredAfter : h.preferred;
    return { id: h.id, name: h.name, kind: h.kind, shares: adjustedHolderShares[i]!, ...(preferred ? { preferred } : {}), holderIndex: i };
  });
  // Option exercises (2026-12-23): exercised shares become a common row for the holder (paid for at the strike, cash
  // to the company). They were already counted as granted options, so the totals and fully diluted ownership do not
  // change; the new rows hold issued common stock. A holder of the same name stays a separate row (said in a warning);
  // two grants to one holder are two rows of that holder's, not a clash with a shareholder, so they are not warned.
  const optionHolderIds: Array<string | null> = grants.map((g) => {
    if (!(g.exercised > 0)) return null;
    if (holders.some((h) => h.name.trim().toLowerCase() === g.holder.toLowerCase())) {
      warnings.push(`Option grant (${g.holder}): the exercised shares are a separate common row from the holder already on the table with that name; the two are not merged.`);
    }
    const id = uniqueId('option', `exercise:${g.id}`);
    eff.push({ id, name: g.holder, kind: g.kind, shares: g.exercised, holderIndex: null });
    return id;
  });
  const secondarySales: SecondarySaleOutcome[] = [];
  const rawSecondaries: unknown[] = Array.isArray(raw.secondaries) ? raw.secondaries : [];
  rawSecondaries.forEach((entry, si) => {
    const s = (entry && typeof entry === 'object' && !Array.isArray(entry) ? entry : {}) as Record<string, unknown>;
    const rawShares = num(s.shares, 0);
    // A row with 0 shares is one being filled in (the view): not a sale.
    if (!(rawShares > 0)) return;
    const label = `Secondary sale ${si + 1}`;
    const sellerRaw = typeof s.seller === 'string' ? s.seller.trim() : '';
    if (!sellerRaw) throw new Error(`${label}: the seller must be a holder id or name.`);
    const byId = eff.find((e) => e.id === sellerRaw);
    const byName = eff.filter((e) => e.name.trim().toLowerCase() === sellerRaw.toLowerCase());
    const seller = byId ?? (byName.length === 1 ? byName[0] : undefined);
    if (!seller) {
      if (byName.length > 1) throw new Error(`${label}: "${sellerRaw}" matches more than one holder; use the holder's id.`);
      throw new Error(`${label}: no holder with id or name "${sellerRaw}".`);
    }
    if (s.atRoundPrice !== undefined && typeof s.atRoundPrice !== 'boolean') throw new Error(`${label}: atRoundPrice must be true or false.`);
    const atRound = s.atRoundPrice === true;
    const fixed = typeof s.pricePerShare === 'number' && Number.isFinite(s.pricePerShare) ? s.pricePerShare : undefined;
    if (atRound && fixed !== undefined) throw new Error(`${label}: give pricePerShare or atRoundPrice, not both.`);
    if (!atRound && fixed === undefined) throw new Error(`${label}: give pricePerShare (more than 0) or atRoundPrice: true.`);
    if (!atRound && !(fixed! > 0)) throw new Error(`${label}: pricePerShare must be more than 0.`);
    let unitPrice: number;
    if (atRound) {
      if (!round || price === null) throw new Error(`${label}: atRoundPrice needs a priced round; give pricePerShare instead.`);
      unitPrice = price;
    } else unitPrice = fixed!;
    if (s.buyer !== undefined && s.buyer !== null && (typeof s.buyer !== 'object' || Array.isArray(s.buyer))) throw new Error(`${label}: buyer must be an object with a name and kind.`);
    const b = (s.buyer && typeof s.buyer === 'object' ? s.buyer : {}) as Record<string, unknown>;
    const bKind = b.kind === undefined ? 'investor' : b.kind;
    if (typeof bKind !== 'string' || !HOLDER_KINDS.includes(bKind as HolderKind)) throw new Error(`${label}: buyer.kind must be founder, investor, employee, advisor or other.`);
    if (b.name !== undefined && b.name !== null && typeof b.name !== 'string') throw new Error(`${label}: buyer.name must be text.`);
    const bName = (typeof b.name === 'string' && b.name.trim() ? b.name.trim() : 'Secondary buyer').slice(0, 80);
    const available = seller.shares;
    if (rawShares > available * (1 + 1e-9)) {
      throw new Error(`${label}: ${seller.name} cannot sell ${fmtNum(rawShares)} shares; it holds ${fmtNum(available)} shares${round ? ` after ${round.name}` : ''}.`);
    }
    const take = Math.min(rawShares, available);
    const before = available;
    const sellerPref = seller.preferred;
    const buyerId = uniqueId('secondary', typeof s.id === 'string' && s.id.trim() ? s.id.trim().slice(0, 60) : `secondary-${si + 1}`);
    let buyerPref: PreferredTerms | undefined;
    let sellerPrefAfter: PreferredTerms | undefined;
    if (sellerPref && before > 0) {
      const invested = num(sellerPref.invested);
      const left = before - take;
      buyerPref = { ...sellerPref, invested: invested * (take / before) };
      if (left > 1e-9 * Math.max(1, before)) sellerPrefAfter = { ...sellerPref, invested: invested * (left / before) };
    }
    // A buyer with a holder's name is kept as its own row (never merged): say so.
    if (eff.some((e) => e.name.trim().toLowerCase() === bName.toLowerCase())) {
      warnings.push(`${label}: the buyer "${bName}" has the same name as a holder already on the table; it is a separate row and the two are not merged.`);
    }
    seller.shares = before - take;
    seller.preferred = sellerPrefAfter;
    eff.push({ id: buyerId, name: bName, kind: bKind as HolderKind, shares: take, ...(buyerPref ? { preferred: buyerPref } : {}), holderIndex: null });
    secondarySales.push({
      id: buyerId,
      seller: seller.id,
      sellerName: seller.name,
      sellerKind: seller.kind,
      buyer: buyerId,
      buyerName: bName,
      buyerKind: bKind as HolderKind,
      shares: take,
      pricePerShare: unitPrice,
      atRoundPrice: atRound,
      proceeds: take * unitPrice,
      shareClass: sellerPref ? 'preferred' : 'common',
      series: sellerPref?.series ?? null,
      sellerSharesBefore: before,
      sellerSharesAfter: seller.shares,
      sellerPctBefore: pct(before, totalAfter),
      sellerPctAfter: pct(seller.shares, totalAfter),
      buyerPctAfter: pct(take, totalAfter),
      ...(buyerPref ? { preferred: buyerPref } : {}),
      ...(sellerPrefAfter ? { sellerPreferredAfter: sellerPrefAfter } : {}),
    });
  });

  const rows: CapRow[] = [];
  holders.forEach((h, i) => {
    const shares = adjustedHolderShares[i]!;
    const after = eff[i]!.shares;
    rows.push({
      id: h.id,
      name: h.name,
      kind: h.kind,
      sharesBefore: shares,
      pctBefore: pct(shares, sPre),
      sharesAfter: after,
      pctAfter: pct(after, totalAfter),
      invested: 0,
      value: valueOf(after),
    });
  });
  // Secondary buyers: their own rows (not holders before the sale).
  for (const e of eff) {
    if (e.holderIndex !== null) continue;
    rows.push({
      id: e.id,
      name: e.name,
      kind: e.kind,
      sharesBefore: 0,
      pctBefore: 0,
      sharesAfter: e.shares,
      pctAfter: pct(e.shares, totalAfter),
      invested: 0,
      value: valueOf(e.shares),
    });
  }
  if (granted > 0) {
    // Before the exercise every granted option is here; after it the exercised shares are the holder's common row.
    // Grants made after the round's close (afterRound) are not in Before: they are granted out of the post-round pool.
    const unexercised = granted - exercisedTotal;
    rows.push({
      id: 'options-granted',
      name: 'Options granted',
      kind: 'options',
      sharesBefore: grantedBefore,
      pctBefore: pct(grantedBefore, sPre),
      sharesAfter: unexercised,
      pctAfter: pct(unexercised, totalAfter),
      invested: 0,
      value: valueOf(unexercised),
    });
  }
  const safeConversions: SafeConversion[] = safes.map((s, i) => {
    const shares = safeShares[i]!;
    if (shares === 0) {
      warnings.push(`${s.investor}: an uncapped SAFE only converts in a priced round, so it is not shown as shares yet.`);
    }
    rows.push({
      id: s.id,
      name: s.investor,
      kind: 'safe',
      sharesBefore: 0,
      pctBefore: 0,
      sharesAfter: shares,
      pctAfter: pct(shares, totalAfter),
      invested: s.amount,
      value: valueOf(shares),
    });
    return {
      id: s.id,
      investor: s.investor,
      amount: s.amount,
      shares,
      price: shares > 0 ? s.amount / shares : null,
      basis: basis[i]!,
      pctAfter: pct(shares, totalAfter),
    };
  });
  // MFN: did a later note lower this note's conversion price? Compare the effective terms with its own at the
  // solved price and cap denominator; the binding better term names the note it came from.
  const capDenom = sPre + topUp;
  const mfnApplied = notes.map((n, i) => {
    if (!round || !n.mfn || price === null) return false;
    const eff = notePrice(mfnTerms[i]!.cap, mfnTerms[i]!.discountPct, capDenom, price);
    const own = notePrice(n.cap, n.discountPct, capDenom, price);
    return eff.price < own.price * (1 - 1e-12);
  });
  const mfnFrom = notes.map((_, i) => {
    if (!mfnApplied[i] || price === null) return [];
    const eff = notePrice(mfnTerms[i]!.cap, mfnTerms[i]!.discountPct, capDenom, price);
    const src = eff.why === 'cap' ? mfnTerms[i]!.capFrom : eff.why === 'discount' ? mfnTerms[i]!.discFrom : null;
    return src ? [src] : [];
  });
  const noteConversions: NoteConversion[] = notes.map((n, i) => {
    const shares = noteShares[i]!;
    rows.push({
      id: n.id,
      name: n.investor,
      kind: 'note',
      sharesBefore: 0,
      pctBefore: 0,
      sharesAfter: shares,
      pctAfter: pct(shares, totalAfter),
      invested: n.amount,
      value: valueOf(shares),
    });
    return {
      id: n.id,
      investor: n.investor,
      principal: n.principal,
      interest: n.interest,
      compounding: n.compounding,
      days: n.days,
      amount: n.amount,
      shares,
      price: shares > 0 ? n.amount / shares : null,
      basis: noteBasis[i]!,
      pctAfter: pct(shares, totalAfter),
      maturityDate: n.maturityDate,
      pastMaturity: n.pastMaturity,
      antiDilution: n.antiDilution,
      mfn: n.mfn,
      mfnApplied: mfnApplied[i]!,
      mfnFrom: mfnFrom[i]!,
    };
  });
  if (notes.length && !round) {
    const debt = exitDate ? `its principal plus interest accrued to ${exitDate}` : 'its principal (no interest is counted without an exit date)';
    warnings.push(
      `${notes.length === 1 ? 'The convertible note converts' : 'Convertible notes convert'} only in a priced round, so ${notes.length === 1 ? 'it is' : 'they are'} not shown as shares yet. In a sale or dissolution before then a note is a debt: the exit split repays ${debt} ahead of all stock; a repayment premium in the note is not counted.`,
    );
  }
  notes.forEach((n, i) => {
    if (!round) {
      if (!exitDate) return;
      if (n.rate > 0 && n.days === null) {
        warnings.push(`${n.investor}: no interest is counted on this note to ${exitDate}, because its issue date is not set. It is repaid its principal only.`);
      } else if (n.rate > 0 && n.days === 0 && dayNumber(n.issueDate)! > dayNumber(exitDate)!) {
        warnings.push(`${n.investor}: the exit date is before the note's issue date, so no interest is counted.`);
      }
      if (n.maturityDate !== null && dayNumber(exitDate)! > dayNumber(n.maturityDate)!) {
        warnings.push(
          `${n.investor}: the exit date (${exitDate}) is after this note's maturity date (${n.maturityDate}). What a note does at maturity (repayment, conversion at a set price, an extension) is in its own terms and is not modelled; it is shown repaid as debt with interest to the exit date, as if extended.`,
        );
      }
      // The debt's figures, so a text-only host (no view) can say what the note is repaid: the interest accrued to
      // the exit date and the debt (principal + interest). Annual compounding that adds interest gets its own line.
      if (n.rate > 0 && n.days !== null && n.days > 0) {
        const simple = noteInterest(n.principal, n.rate, n.issueDate, exitDate, 'simple').interest;
        if (n.compounding === 'annual' && n.interest > simple + 1e-9) {
          insights.push(
            `${n.investor}: interest compounds annually to ${exitDate}: ${fmtMoney(n.interest, currency)} against ${fmtMoney(simple, currency)} simple over ${fmtNum(n.days)} days, so it is repaid ${fmtMoney(n.amount, currency)} instead of ${fmtMoney(n.principal + simple, currency)}.`,
          );
        } else {
          insights.push(
            `${n.investor}: interest accrued to ${exitDate} is ${fmtMoney(n.interest, currency)} over ${fmtNum(n.days)} days, so the debt repaid ahead of all stock is ${fmtMoney(n.amount, currency)}.`,
          );
        }
      }
      return;
    }
    if (n.rate > 0 && n.days === null) {
      warnings.push(
        `${n.investor}: no interest is counted on this note, because ${dayNumber(n.issueDate) === null ? 'its issue date' : "the round's close date"} is not set. It converts on its principal only.`,
      );
    } else if (n.rate > 0 && n.days === 0 && dayNumber(n.issueDate)! > dayNumber(round.closeDate)!) {
      warnings.push(`${n.investor}: the round closes before the note's issue date, so no interest is counted.`);
    }
    if (n.pastMaturity) {
      warnings.push(
        `${n.investor}: the round closes after this note's maturity date (${n.maturityDate}). What a note does at maturity (repayment, conversion at a set price, an extension) is in its own terms and is not modelled; it is shown converting in this round, with interest to the close date, as if extended.`,
      );
    }
    if (n.compounding === 'annual' && n.rate > 0 && n.days !== null && n.days > 0) {
      const simple = noteInterest(n.principal, n.rate, n.issueDate, round.closeDate, 'simple').interest;
      if (n.interest > simple + 1e-9) {
        insights.push(
          `${n.investor}: interest compounds annually: ${fmtMoney(n.interest, currency)} against ${fmtMoney(simple, currency)} simple over ${fmtNum(n.days)} days, so it converts on ${fmtMoney(n.amount, currency)} instead of ${fmtMoney(n.principal + simple, currency)}.`,
        );
      }
    }
    if (n.mfn) {
      const hasLater = notes.some((_, j) => isLaterNote(i, j));
      if (!hasLater) {
        warnings.push(`${n.investor}: the note has an MFN clause, but no later note is in the list, so MFN changes nothing.`);
      } else if (!mfnApplied[i]) {
        warnings.push(`${n.investor}: MFN changes nothing: no later note has a lower cap or a higher discount that lowers this note's conversion price.`);
      } else if (price !== null) {
        const srcNames = mfnFrom[i].map((id) => notes.find((x) => x.id === id)?.investor ?? id).join(', ');
        // The same cap table with this note's MFN off: its own price and shares, for the comparison.
        const ownInput: CapTableInput = { ...raw, notes: (raw.notes ?? []).map((x, j) => (j === n.rawIndex && x ? { ...x, mfn: false } : x)) };
        const without = withCounterfactuals ? capTable(ownInput, false).noteConversions.find((c) => c.id === n.id) : undefined;
        const eff = notePrice(mfnTerms[i]!.cap, mfnTerms[i]!.discountPct, capDenom, price);
        const ownPrice = without?.price ?? notePrice(n.cap, n.discountPct, capDenom, price).price;
        const ownShares = without?.shares ?? n.amount / ownPrice;
        const terms = [mfnTerms[i]!.cap > 0 ? `cap ${fmtMoney(mfnTerms[i]!.cap, currency)}` : '', mfnTerms[i]!.discountPct > 0 ? `${fmtPct(mfnTerms[i]!.discountPct)} discount` : ''].filter(Boolean).join(', ');
        insights.push(
          `${n.investor}: MFN applies ${srcNames}'s terms (${terms}): its conversion price falls from ${fmtSharePrice(ownPrice, currency)} to ${fmtSharePrice(eff.price, currency)} and its shares rise from ${fmtNum(ownShares)} to ${fmtNum(noteShares[i]!)} (${fmtNum(noteShares[i]! - ownShares)} more).`,
        );
      }
    }
  });
  // Pay-to-play outcomes and what each one did (the round's provision, converted holders, participants).
  // A secondary sale moves part of the holder's shares (and preference) to its buyer at the same close: the
  // outcome states what is left of the holder's holding after the sale, so it agrees with the ownership rows.
  const payToPlay: PayToPlayOutcome[] = p2pDecisions.map((d) => {
    const h = holders[d.holderIndex]!;
    const orig = h.preferred!;
    const shares = adjustedHolderShares[d.holderIndex]!;
    const left = eff[d.holderIndex]!.shares;
    const frac = shares > 0 ? left / shares : 1;
    const preferredAfter = d.preferredAfter && frac > 0 ? (frac === 1 ? d.preferredAfter : { ...d.preferredAfter, invested: num(d.preferredAfter.invested) * frac }) : undefined;
    // A participant's ownership and preference include what it buys pro rata in the round (round terms).
    const take = d.action === 'participated' ? proRata.find((t) => t.group === h.proRataGroup) : undefined;
    return {
      id: h.id,
      name: h.name,
      series: orig.series ?? null,
      action: d.action,
      convertedTo: d.convertedTo,
      convertedName: d.convertedTo === 'lesser' ? preferredAfter?.series ?? 'Shadow preferred' : null,
      shares: left,
      pctAfter: pct(left + (take?.shares ?? 0), totalAfter),
      preferenceBefore: normalizeTerms(orig).multiple * num(orig.invested),
      preferenceAfter: (preferredAfter ? normalizeTerms(preferredAfter).multiple * num(preferredAfter.invested) : 0) + (take ? round!.terms.multiple * take.amount : 0),
      ...(preferredAfter ? { preferredAfter } : {}),
    };
  });
  if (round && payToPlay.length) {
    for (const o of payToPlay) {
      const label = o.series ?? 'preferred';
      if (o.action === 'converted') {
        const what = o.convertedTo === 'lesser' ? `the lesser ${o.convertedName} series` : 'common stock';
        const held = o.shares > 0 ? `its ${label} preferred (${fmtNum(o.shares)} shares)` : `its ${label} preferred (all its shares are sold in a secondary sale at the close)`;
        insights.push(
          `${o.name} does not participate in ${round.name}'s pay-to-play: ${held} converts to ${what}, giving up its ${fmtMoney(o.preferenceBefore, currency)} liquidation preference${o.preferenceAfter > 0 ? ` for ${fmtMoney(o.preferenceAfter, currency)}` : ''}. It owns ${fmtPct(o.pctAfter)} after the round.`,
        );
      } else if (o.action === 'participated') {
        const h = holders.find((x) => x.id === o.id)!;
        const take = proRata.find((t) => t.group === h.proRataGroup);
        insights.push(
          `${o.name} participates in ${round.name}'s pay-to-play: it keeps its ${label} preference (${fmtMoney(o.preferenceAfter, currency)}) and buys ${take ? `${fmtMoney(take.amount, currency)} (${fmtNum(take.shares)} shares)` : 'no shares'} of the round at ${fmtSharePrice(price!, currency)} a share; it owns ${fmtPct(o.pctAfter)} after the round.`,
        );
      } else {
        insights.push(`${o.name} does not participate in ${round.name}'s pay-to-play, but the round is not priced below its ${label} price per share, so its preferred is unchanged.`);
      }
    }
  }
  // Secondary sales: what each seller sold, at what price, and what it kept.
  for (const s of secondarySales) {
    const cls = s.shareClass === 'preferred' ? `${s.series ?? 'preferred'} preferred` : 'common';
    const at = s.atRoundPrice && round ? ` (the ${round.name} price)` : '';
    insights.push(
      `Secondary sale: ${fmtNum(s.shares)} ${cls} shares from ${s.sellerName} to ${s.buyerName} at ${fmtSharePrice(s.pricePerShare, currency)} a share${at}, ${fmtMoney(s.proceeds, currency)} to ${s.sellerName} and none to the company. ${s.sellerName}: ${fmtNum(s.sellerSharesAfter)} shares left, ${fmtPct(s.sellerPctAfter)}${round ? ` after ${round.name}` : ''} against ${fmtPct(s.sellerPctBefore)} before the sale.`,
    );
  }
  // Option grants and exercises (2026-12-23): cash to the company, new common shares, issued vs fully diluted
  // ownership, and whether the strike is in the money at the round price.
  const issuedSharesBefore = sum(adjustedHolderShares);
  const issuedSharesAfterExercise = issuedSharesBefore + exercisedTotal;
  const optionGrants: OptionGrantOutcome[] = grants.map((g, gi) => {
    const valueAtRoundPrice = price === null ? null : g.exercised * price;
    const vested = g.vested === undefined ? g.shares : g.vested;
    return {
      id: g.id,
      holder: g.holder,
      kind: g.kind,
      shares: g.shares,
      strikePrice: g.strikePrice,
      exercised: g.exercised,
      unexercised: g.shares - g.exercised,
      vested,
      unvested: g.shares - vested,
      vestedUnexercised: vested - g.exercised,
      vesting: g.vesting && vestingDate !== null
        ? { grantDate: g.vesting.grantDate, totalMonths: g.vesting.totalMonths, cliffMonths: g.vesting.cliffMonths, asOf: vestingDate, vestedMonths: g.vestedMonths ?? 0, priorExercised: g.vesting.priorExercised }
        : null,
      afterRound: round !== null && g.afterRound,
      cashPaid: g.exercised * g.strikePrice,
      holderId: optionHolderIds[gi] ?? null,
      pctAfter: pct(g.exercised, totalAfter),
      valueAtRoundPrice,
      gainAtRoundPrice: valueAtRoundPrice === null ? null : valueAtRoundPrice - g.exercised * g.strikePrice,
      inTheMoney: price === null ? null : g.strikePrice < price * (1 - 1e-12),
    };
  });
  for (const o of optionGrants) {
    const per = `${fmtSharePrice(o.strikePrice, currency)} a share`;
    const money = o.inTheMoney === null || price === null || !round ? '' : o.inTheMoney
      ? ` At the ${round.name} price of ${fmtSharePrice(price, currency)} a share they are worth ${fmtMoney(o.valueAtRoundPrice!, currency)}, a gain of ${fmtMoney(o.gainAtRoundPrice!, currency)} over the strike.`
      : ` The strike (${fmtSharePrice(o.strikePrice, currency)}) is above the ${round.name} price (${fmtSharePrice(price, currency)}): the options are out of the money, so the exercise paid ${fmtMoney(o.cashPaid, currency)} for shares worth ${fmtMoney(o.valueAtRoundPrice!, currency)} at that price.`;
    const after = o.afterRound && round ? ` Granted after ${round.name} closed, out of the post-round pool: the shares are not in the round's pre-money, so the round price, SAFE and note conversions and pool top-up are unchanged; the unissued pool falls by ${fmtNum(o.shares)} to ${fmtNum(available + topUp - afterGranted)} and existing holders are not diluted until a later round.` : '';
    const sched = o.vesting
      ? ` Vesting: ${fmtNum(o.vested)} vested and ${fmtNum(o.unvested)} unvested on ${o.vesting.asOf} (granted ${o.vesting.grantDate}, ${o.vesting.totalMonths}-month monthly vesting${o.vesting.cliffMonths > 0 ? ` with a ${o.vesting.cliffMonths}-month cliff` : ''}; ${o.vesting.vestedMonths} of ${o.vesting.totalMonths} months in)${o.vesting.priorExercised > 0 ? `; ${fmtNum(o.vesting.priorExercised)} exercised before it was carried into this round` : ''}.${o.unvested > 0 ? ` The unvested ${fmtNum(o.unvested)} are not exercisable and are not paid in an exit: the exit pays a spread on the ${fmtNum(o.vestedUnexercised)} vested unexercised options only.` : ''}`
      : '';
    if (o.exercised > 0) {
      insights.push(
        `Option exercise: ${o.holder} exercised ${fmtNum(o.exercised)} options at ${per}: ${fmtMoney(o.cashPaid, currency)} to the company and ${fmtNum(o.exercised)} new common shares. Issued shares go from ${fmtNum(issuedSharesBefore)} to ${fmtNum(issuedSharesAfterExercise)} (the other holders' share of the issued stock falls from 100% to ${fmtPct(pct(issuedSharesBefore, issuedSharesAfterExercise))}); fully diluted ownership is unchanged, because the shares were already counted as granted options: ${o.holder} ${fmtPct(o.pctAfter)}, options granted ${fmtNum(o.unexercised)} left.${money}${sched}${after}`,
      );
    } else if (o.unexercised > 0) {
      const worth = o.inTheMoney === null || price === null || !round ? '' : o.inTheMoney
        ? ` In the money at the ${round.name} price (${fmtSharePrice(price, currency)}): the vested unexercised options are worth ${fmtMoney(o.vestedUnexercised * (price - o.strikePrice), currency)} at that price (the spread; the strike is cash to the company on exercise).`
        : ` Out of the money at the ${round.name} price (${fmtSharePrice(price, currency)}): worth nothing at that price.`;
      insights.push(`Options: ${o.holder} holds ${fmtNum(o.unexercised)} unexercised options at ${per}; none exercised.${sched}${worth}${after}`);
    }
  }
  // Options granted after the round's close come out of the post-round pool (the round's unissued pool after any
  // top-up); they cannot exceed it.
  const poolAfterTopUp = available + topUp;
  if (afterGranted > poolAfterTopUp * (1 + 1e-9)) {
    throw new Error(
      `Option grants made after ${round!.name} closed total ${fmtNum(afterGranted)} shares, more than the ${fmtNum(poolAfterTopUp)} unissued pool the round leaves. Lower them, lower the target pool, or move some before the round (afterRound: false).`,
    );
  }
  const poolAfter = Math.max(0, poolAfterTopUp - afterGranted);
  if (poolAfterTopUp > 0) {
    rows.push({
      id: 'option-pool',
      name: 'Option pool (unissued)',
      kind: 'pool',
      sharesBefore: available,
      pctBefore: pct(available, sPre),
      sharesAfter: poolAfter,
      pctAfter: pct(poolAfter, totalAfter),
      invested: 0,
      value: valueOf(poolAfter),
    });
  }
  if (round) {
    for (const t of proRata) {
      rows.push({
        id: t.id,
        name: `${t.name} (pro rata, ${round.name})`,
        kind: 'pro-rata',
        sharesBefore: 0,
        pctBefore: 0,
        sharesAfter: t.shares,
        pctAfter: pct(t.shares, totalAfter),
        invested: t.amount,
        value: t.amount,
      });
    }
    rows.push({
      id: 'new-investors',
      name: `${round.investor} (${round.name})`,
      kind: 'new-investor',
      sharesBefore: 0,
      pctBefore: 0,
      sharesAfter: leadShares,
      pctAfter: pct(leadShares, totalAfter),
      invested: leadInvestment,
      value: leadInvestment,
    });
  }

  // Founders before the sale (today's shares into the round) and after it (a founder that sells, or a founder
  // that buys, moves the founder stake).
  const founderShares = sum(holders.map((h, i) => (h.kind === 'founder' ? adjustedHolderShares[i]! : 0)));
  const founderSharesAfter = sum(eff.filter((e) => e.kind === 'founder').map((e) => e.shares));
  const founderPctBefore = pct(founderShares, sPre);
  const founderPctAfter = pct(founderSharesAfter, totalAfter);
  const founderDilutionPct = founderPctBefore > 0 ? (1 - founderPctAfter / founderPctBefore) * 100 : 0;
  const safePctAfter = pct(sum(safeShares), totalAfter);
  const notePctAfter = pct(sum(noteShares), totalAfter);

  if (founderShares === 0) warnings.push('No holder is marked as a founder, so founder dilution is not tracked.');
  // Terms like these are priced, never refused (key_decisions/2026-12-11-safe-edge-cases.md,
  // question A), but SAFEs owning most of the company is almost always a typo. The small
  // margin keeps an exact 50% (which can come out as 50.0000000001) quiet.
  if (safePctAfter > SAFE_MAJORITY_PCT + 1e-9) {
    warnings.push(
      `SAFEs convert into ${fmtPct(safePctAfter)} of the company, more than half. That is rare; check the SAFE amounts and caps for a typo (an extra zero, say).`,
    );
  }
  if (notePctAfter > SAFE_MAJORITY_PCT + 1e-9) {
    warnings.push(
      `Convertible notes convert into ${fmtPct(notePctAfter)} of the company, more than half. That is rare; check the note principals, interest rates, dates (a wrong year adds years of interest) and caps for a typo.`,
    );
  }
  if (round && founderPctAfter > 0 && founderPctAfter < 50) {
    warnings.push('Founders hold less than 50% after this round.');
  }

  if (founderShares > 0) {
    // Nothing converts or is issued (no round, no SAFEs): "go from 100% to 100%" says nothing.
    insights.push(
      fmtPct(founderPctBefore) === fmtPct(founderPctAfter)
        ? `Founders hold ${fmtPct(founderPctAfter)} fully diluted.`
        : `Founders go from ${fmtPct(founderPctBefore)} to ${fmtPct(founderPctAfter)} fully diluted (${fmtPct(founderDilutionPct)} dilution).`,
    );
  }
  if (safes.length > 0 && safePctAfter > 0) {
    insights.push(
      `SAFEs totalling ${fmtMoney(sum(safes.map((s) => s.amount)), currency)} convert into ${fmtPct(safePctAfter)} of the company.`,
    );
  }
  if (notes.length > 0 && notePctAfter > 0) {
    const interest = sum(notes.map((n) => n.interest));
    insights.push(
      `Convertible notes of ${fmtMoney(sum(notes.map((n) => n.principal)), currency)}${interest > 0 ? ` plus ${fmtMoney(interest, currency)} interest` : ''} convert into ${fmtPct(notePctAfter)} of the company.`,
    );
  }
  if (round && price !== null) {
    insights.push(
      `${round.name}: ${fmtMoney(round.investment, currency)} at ${fmtMoney(round.preMoney, currency)} pre-money buys ${fmtPct(pct(newInvestorShares, totalAfter))}; post-money is ${fmtMoney(round.preMoney + round.investment, currency)}.`,
    );
    if (proRata.length) {
      insights.push(
        `Pro rata in ${round.name}: ${proRata.map((t) => `${t.name} ${fmtMoney(t.amount, currency)}`).join(', ')}; the new investors put in ${fmtMoney(leadInvestment, currency)}.`,
      );
    }
    if (topUp > 0) {
      // The new poolTopUp form says how the pool was sized and what the unissued pool is after the round; the older
      // targetPoolPct wording is kept as it was.
      const sized =
        raw.round?.poolTopUp !== undefined && raw.round?.poolTopUp !== null
          ? ` The new pool shares total ${fmtNum(topUp)}; the unissued option pool after the round is ${fmtNum(poolAfter)} shares (${fmtPct(pct(poolAfter, totalAfter))} of the post-round fully diluted cap table, from ${fmtNum(available)} before).`
          : '';
      insights.push(
        `The option pool top-up adds ${fmtPct(pct(topUp, totalAfter))} of dilution that lands on existing holders, not the new investor.${sized}`,
      );
    }
  }

  // Claims in a sale, in the order of the rows (the unissued pool is never paid).
  const common = normalizeTerms({ multiple: 0 });
  // Terms that are read a particular way get said out loud (review 2026-12-15, R8).
  const termsNote = (who: string, t: LiquidationTerms | undefined): void => {
    const cap = num(t?.participationCap);
    if (!(cap > 0)) return;
    const multiple = clamp(num(t?.multiple, 1), 0, 10);
    if (t?.participating !== true) {
      warnings.push(`${who}: a participation cap of ${cap}x has no effect on non-participating preferred.`);
    } else if (cap <= multiple) {
      warnings.push(`${who}: a participation cap of ${cap}x is not above the ${multiple}x preference (the cap includes it), so it takes its preference and no share of the rest: it pays as non-participating.`);
    }
  };
  for (const h of holders) if (h.preferred) termsNote(h.name, h.preferred);
  if (round) termsNote(round.name, raw.round?.liquidation);
  const exit: ExitClass[] = [];
  const exitClassOf = (e: Eff): ExitClass => {
    const p = e.preferred;
    if (p) {
      const terms = normalizeTerms(p);
      const invested = num(p.invested);
      return {
        id: e.id,
        name: e.name,
        kind: e.kind,
        shares: e.shares,
        invested,
        terms,
        series: seriesKey(`holder:${(p.series ?? '').trim().toLowerCase() || e.id}`, terms, invested / e.shares),
      };
    }
    return { id: e.id, name: e.name, kind: e.kind, shares: e.shares, invested: 0, terms: common, series: null };
  };
  // Holders and secondary buyers (the seller's shares and preferred terms as they stand after any sale; a
  // pay-to-play conversion is already in them).
  for (const e of eff) exit.push(exitClassOf(e));
  if (grants.length) {
    // Vested unexercised option grants: one class per grant, with its strike (paid its spread when in the money).
    // Unvested options are not exercisable, so they are not paid a spread at an exit (round 29).
    for (const g of grants) {
      const payable = g.vested === undefined ? g.shares - g.exercised : g.vested - g.exercised;
      if (payable > 0) {
        exit.push({
          id: g.id,
          name: `${g.holder} (options)`,
          kind: 'options',
          shares: payable,
          invested: 0,
          terms: common,
          series: null,
          ...(g.strikePrice > 0 ? { strike: g.strikePrice } : {}),
        });
      }
    }
  } else if (granted > 0) {
    exit.push({ id: 'options-granted', name: 'Options granted', kind: 'options', shares: granted, invested: 0, terms: common, series: null });
  }
  // A SAFE's Cash-Out Amount is "on par with payments for other Safes and/or Preferred Stock" (YC
  // safe, Liquidation Priority). Seniority only orders the preferred series among themselves, so
  // the SAFEs sit with the most junior preferred: with one level of preferred (any number) that is
  // on par with all of it. Before review R2 they sat at 0, below a lone series entered as
  // seniority 1. Where preferred is stacked the safe does not say which level; see ACCURACY.md.
  const preferredLevels = exit.filter((c) => c.series !== null).map((c) => c.terms.seniority);
  const safeLevel = preferredLevels.length ? Math.min(...preferredLevels) : 0;
  safes.forEach((s, i) => {
    const shares = safeShares[i]!;
    if (round) {
      // Safe Preferred Stock: the round's terms on the SAFE's own price (its purchase amount);
      // a SAFE that converts at the round price buys the round's own series.
      const price = s.amount / shares;
      const key = basis[i] === 'round' ? 'round' : seriesKey('safe', round.terms, price);
      exit.push({ id: s.id, name: s.investor, kind: 'safe', shares, invested: s.amount, terms: round.terms, series: key });
    } else {
      // A sale before a priced round (YC safe, Liquidity Event): the greater of the Purchase Amount
      // or the as-converted amount; on par with preferred, senior to common. An uncapped SAFE has no
      // conversion price before a round, so it takes its Purchase Amount.
      if (s.cap === 0 && s.discountPct > 0) {
        // YC discount-only safe: Liquidity Price = the sale's common price x the Discount Rate, so in a
        // large sale it takes more than its money back. How that price is read (before or after the
        // safe's own shares) changes the number; not modelled (review R3, ACCURACY.md limits).
        warnings.push(
          `${s.investor}: in a sale before a priced round this discount-only SAFE can take more than its ${fmtMoney(s.amount, currency)} (up to ${fmtMoney(s.amount / (1 - s.discountPct / 100), currency)}, the amount over its discount rate); the exit split shows only its money back, so other holders are shown too much.`,
        );
      }
      exit.push({
        id: s.id,
        name: s.investor,
        kind: 'safe',
        shares: 0,
        invested: s.amount,
        terms: normalizeTerms({ seniority: safeLevel }),
        series: `liquidity:${s.id}`,
        ...(s.cap > 0 ? { liquidity: { kind: s.kind, fraction: s.amount / s.cap } } : {}),
      });
    }
  });
  if (round) {
    // Converted notes: preferred of the round on the amount converted (principal + interest), at their own
    // price; a note converting at the round price buys the round's own series (as a SAFE does).
    notes.forEach((n, i) => {
      const shares = noteShares[i]!;
      const key = noteBasis[i] === 'round' ? 'round' : seriesKey('note', round.terms, n.amount / shares);
      exit.push({ id: n.id, name: n.investor, kind: 'note', shares, invested: n.amount, terms: round.terms, series: key });
    });
    for (const t of proRata) {
      exit.push({ id: t.id, name: `${t.name} (pro rata, ${round.name})`, kind: 'pro-rata', shares: t.shares, invested: t.amount, terms: round.terms, series: 'round' });
    }
    exit.push({
      id: 'new-investors',
      name: `${round.investor} (${round.name})`,
      kind: 'new-investor',
      shares: leadShares,
      invested: leadInvestment,
      terms: round.terms,
      series: 'round',
    });
  } else if (notes.length) {
    // A sale or dissolution before the round: a note is debt, repaid its principal plus interest accrued to the
    // exit date (principal only without one) ahead of every share and SAFE (the YC safe ranks "junior to ...
    // convertible promissory notes" not converted). It never converts here.
    const debtLevel = Math.max(safeLevel, ...preferredLevels) + 1;
    for (const n of notes) {
      exit.push({
        id: n.id,
        name: n.investor,
        kind: 'note',
        shares: 0,
        invested: n.amount,
        // Not through normalizeTerms: it clamps seniority to 100, which tied the debt with preferred at 100 (QA
        // 2026-12-19, B6). Debt is strictly above every preferred level.
        terms: { multiple: 1, participating: false, capMultiple: Infinity, seniority: debtLevel },
        series: `debt:${n.id}`,
      });
    }
  }

  return {
    exit,
    rows,
    safeConversions,
    noteConversions,
    antiDilution,
    noteProtections: protections.map((pr, k) => ({ id: pr.id, amount: pr.amount, conversionPrice: protPrices[k]!, antiDilution: pr.antiDilution })),
    payToPlay,
    secondarySales,
    optionGrants,
    optionsExercised: exercisedTotal,
    optionCash,
    optionsOutstanding: granted - exercisedTotal,
    optionsVested: sum(optionGrants.map((g) => g.vested)),
    optionsUnvested: sum(optionGrants.map((g) => g.unvested)),
    optionsVestedUnexercised: sum(optionGrants.map((g) => g.vestedUnexercised)),
    vestingAsOf: optionGrants.some((g) => g.vesting !== null) ? vestingDate : null,
    issuedSharesBefore,
    issuedSharesAfterExercise,
    proRata,
    hasRound: round !== null,
    roundName: round ? round.name : null,
    pricePerShare: price,
    preMoney: round ? round.preMoney : null,
    postMoney: round ? round.preMoney + round.investment : null,
    totalBefore: sPre,
    totalAfter,
    poolTopUp: topUp,
    newInvestorShares,
    founderPctBefore,
    founderPctAfter,
    founderDilutionPct,
    safePctAfter,
    notePctAfter,
    warnings,
    insights,
    currency,
  };
}

/** Most pre-money valuations `roundScenarios` (and the round_scenarios tool) compares at once. */
export const MAX_ROUND_SCENARIOS = 20;
/** Largest option pool target `roundScenarios` accepts, as a percent of post-money fully diluted. */
export const MAX_ROUND_SCENARIO_POOL_PCT = 30;

/** One holder's ownership before and after a round scenario, in percent of the fully diluted cap table. */
export interface RoundScenarioHolder {
  holder: string;
  /** Percent of the pre-round fully diluted cap table (granted options and the unissued pool included; SAFEs and notes not converted yet). */
  before: number;
  /** Percent of the post-round fully diluted cap table. */
  after: number;
}

/** What raising `raise` at one pre-money valuation does to ownership. */
export interface RoundScenario {
  preMoney: number;
  postMoney: number;
  /** Pre-money / fully diluted shares before the round (the same rule as `computeCapTable`). */
  pricePerShare: number;
  /** Every share the round issues (the new investors' and any pro rata purchases): investment / price per share. */
  newShares: number;
  /**
   * One entry per row of the round's cap table, in row order: existing holders, options granted, SAFEs and notes
   * converting, the unissued pool ("Option pool (unissued)", always present), pro rata purchases, and last the new
   * investor (named `investor`).
   */
  holders: RoundScenarioHolder[];
}

/** The round `roundScenarios` models: new money and the valuations to try it at. */
export interface RoundScenarioOptions {
  /** New money the round raises (more than 0). */
  raise: number;
  /** Pre-money valuations to compare, 1 to `MAX_ROUND_SCENARIOS` positive finite numbers. */
  preMoneys: readonly number[];
  /** Unissued option pool after the round, in percent of post-money fully diluted (0 to 30). Omitted: no pool top-up. */
  poolPct?: number;
  /** Name of the new money in the ownership table. Default "New investor". */
  investor?: string;
}

/**
 * What raising `raise` at several pre-money valuations does to ownership: for each valuation the same priced-round
 * model as `computeCapTable` (SAFEs and notes convert in it, the pool is topped up if `poolPct` is given), applied
 * to the cap table before the round — a saved `round` is replaced for the scenarios, and later rounds, offers and
 * secondary sales are left out. Nothing is saved.
 */
export function roundScenarios(input: CapTableInput, opts: RoundScenarioOptions): RoundScenario[] {
  const raise = opts?.raise;
  if (typeof raise !== 'number' || !Number.isFinite(raise) || !(raise > 0)) {
    throw new Error(`raise must be a positive number (more than 0 and finite); got ${String(raise)}.`);
  }
  const preMoneys = opts?.preMoneys;
  if (!Array.isArray(preMoneys) || preMoneys.length === 0) {
    throw new Error(`Pass at least one pre-money valuation (1 to ${MAX_ROUND_SCENARIOS} positive numbers).`);
  }
  if (preMoneys.length > MAX_ROUND_SCENARIOS) {
    throw new Error(`At most ${MAX_ROUND_SCENARIOS} pre-money valuations can be compared at once (got ${preMoneys.length}).`);
  }
  preMoneys.forEach((pm, i) => {
    if (typeof pm !== 'number' || !Number.isFinite(pm) || !(pm > 0)) {
      throw new Error(`preMoneys[${i}] must be a positive number (more than 0 and finite); got ${String(pm)}.`);
    }
  });
  const poolPct = opts.poolPct;
  if (poolPct !== undefined && (typeof poolPct !== 'number' || !Number.isFinite(poolPct) || poolPct < 0 || poolPct > MAX_ROUND_SCENARIO_POOL_PCT)) {
    throw new Error(`poolPct must be a number from 0 to ${MAX_ROUND_SCENARIO_POOL_PCT} (percent of post-money fully diluted); got ${String(poolPct)}.`);
  }
  const rawInvestor = opts.investor;
  if (rawInvestor !== undefined && (typeof rawInvestor !== 'string' || rawInvestor.trim() === '')) {
    throw new Error('investor must be a non-empty name when given.');
  }
  const investor = rawInvestor?.trim() || 'New investor';
  const { laterRounds: _later, offers: _offers, secondaries: _secondaries, ...rest } = input as CapTableInput & { offers?: unknown };
  return preMoneys.map((preMoney) => {
    const round: PricedRound = {
      name: 'New round',
      investor,
      preMoney,
      investment: raise,
      ...(poolPct !== undefined ? { targetPoolPct: poolPct } : {}),
      ...(input.round?.closeDate ? { closeDate: input.round.closeDate } : {}),
    };
    const r = computeCapTable({ ...rest, round });
    const holders: RoundScenarioHolder[] = r.rows.map((row) => ({
      holder: row.kind === 'new-investor' ? investor : row.name,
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
    return { preMoney, postMoney: r.postMoney!, pricePerShare: r.pricePerShare!, newShares: r.newInvestorShares, holders };
  });
}

/** One holder's ownership in one state of a cap table diff (shares held and percent of the fully diluted cap table). */
export interface CapTableDiffSideHolder {
  holder: string;
  shares: number;
  pct: number;
}

/** One side of a cap table diff: the fully diluted total, the round it is after (if any) and every row. */
export interface CapTableDiffSide {
  fullyDilutedShares: number;
  roundName: string | null;
  holders: CapTableDiffSideHolder[];
}

/**
 * One holder present in both states: its shares and ownership before and after, and the change (deltaShares is
 * after minus before; deltaPct is in percentage points, after minus before).
 */
export interface CapTableDiffHolder {
  holder: string;
  beforeShares: number;
  afterShares: number;
  beforePct: number;
  afterPct: number;
  deltaShares: number;
  deltaPct: number;
}

/** A holder only in one state: added in the after state, or removed from the before state. */
export interface CapTableDiffChange {
  holder: string;
  shares: number;
  pct: number;
}

/** Totals across the two states: fully diluted shares before and after, and the net new shares issued. */
export interface CapTableDiffTotals {
  fullyDilutedBefore: number;
  fullyDilutedAfter: number;
  newSharesIssued: number;
}

export interface CapTableDiff {
  before: CapTableDiffSide;
  after: CapTableDiffSide;
  holders: CapTableDiffHolder[];
  added: CapTableDiffChange[];
  removed: CapTableDiffChange[];
  totals: CapTableDiffTotals;
}

/**
 * The what-if of `capTableDiff`: the `cap_table_modeler` fields (no save). Omitted fields keep the saved values;
 * `holders`, `safes`, `notes`, `optionGrants` and `secondaries` replace the saved lists; `round` replaces the saved
 * round (`null` removes it). `exitValue` and `dissolution` are accepted for parity with the modeler and do not
 * change ownership. `asOf` and `exitDate` are measurement dates (option vesting, note debt before a round) and
 * apply to both sides of the diff.
 */
export interface CapTableDiffRequest {
  holders?: Holder[];
  optionsGranted?: number;
  optionPoolAvailable?: number;
  safes?: Safe[];
  notes?: ConvertibleNote[];
  secondaries?: SecondarySale[];
  optionGrants?: OptionGrant[];
  round?: PricedRound | null;
  laterRounds?: PricedRound[];
  exitValue?: number;
  dissolution?: boolean;
  exitDate?: string;
  asOf?: string;
}

/** Positional row ids a cap table gives rows that have no id of their own; they identify a slot, not a holder. */
const DIFF_SLOT_ID = /^(holder|safe|note|secondary)-\d+$/;
const isDiffSlotId = (id: string): boolean => id === 'new-investors' || DIFF_SLOT_ID.test(id);
/** Deltas that are only floating-point noise read as 0. */
const diffDelta = (after: number, before: number): number => {
  const d = after - before;
  return Math.abs(d) < 1e-9 ? 0 : d;
};
const diffName = (name: string): string => name.trim().toLowerCase();

function diffSide(r: CapTableResult): CapTableDiffSide {
  return {
    fullyDilutedShares: r.totalAfter,
    roundName: r.roundName,
    holders: r.rows.map((row) => ({ holder: row.name, shares: row.sharesAfter, pct: row.pctAfter })),
  };
}

/**
 * Compare the saved cap table with a what-if, using the same model as `computeCapTable` for both sides (no
 * separate math): `saved` as it stands is the before state, and `saved` with `whatIf` overlaid (omitted fields keep
 * the saved values; lists replace saved lists; `round` replaces the saved round) is the after state.
 *
 * Rows are matched by id first, then by name (trimmed, case-insensitive, first unmatched row): an id matches when
 * the names agree, or in a second pass when it is the holder's own id rather than a positional slot (a renamed
 * holder keeping its id); positional slot ids (`new-investors`, `holder-N`, `safe-N`, `note-N`, `secondary-N`) are
 * matched by name only, so a what-if round's new investor is a different holder from the saved round's. Unmatched
 * after rows are `added`; unmatched before rows are `removed`. `holders` keeps before order; a renamed holder is
 * listed under its after name. `deltaPct` is in percentage points. Nothing is saved and `saved` is not mutated.
 */
export function capTableDiff(saved: CapTableInput, whatIf: CapTableDiffRequest = {}): CapTableDiff {
  const { exitValue: _exitValue, dissolution: _dissolution, ...patch } = whatIf ?? {};
  // asOf and exitDate are measurement dates for the comparison: both sides use them.
  const asOf = whatIf?.asOf ?? saved.asOf;
  const exitDate = whatIf?.exitDate ?? saved.exitDate;
  const measure: CapTableInput = { ...saved, ...(asOf !== undefined ? { asOf } : {}), ...(exitDate !== undefined ? { exitDate } : {}) };
  const afterInput: CapTableInput = { ...measure };
  for (const key of Object.keys(patch) as Array<keyof typeof patch>) {
    if (patch[key] !== undefined) (afterInput as unknown as Record<string, unknown>)[key] = patch[key];
  }
  const before = computeCapTable(measure);
  const after = computeCapTable(afterInput);

  const bRows = before.rows;
  const aRows = after.rows;
  const usedB = new Set<number>();
  const usedA = new Set<number>();
  const pairs: Array<{ b: number; a: number }> = [];
  const pair = (b: number, a: number): void => {
    usedB.add(b);
    usedA.add(a);
    pairs.push({ b, a });
  };
  // 1. By id where the names agree (any id).
  for (let a = 0; a < aRows.length; a += 1) {
    if (usedA.has(a)) continue;
    const ar = aRows[a]!;
    const b = bRows.findIndex((br, i) => !usedB.has(i) && br.id === ar.id && diffName(br.name) === diffName(ar.name));
    if (b >= 0) pair(b, a);
  }
  // 2. By name among the rows left (a what-if row sent without its id, or a new id for the same name).
  for (let a = 0; a < aRows.length; a += 1) {
    if (usedA.has(a)) continue;
    const ar = aRows[a]!;
    const b = bRows.findIndex((br, i) => !usedB.has(i) && diffName(br.name) === diffName(ar.name));
    if (b >= 0) pair(b, a);
  }
  // 3. By id among the rows left, for ids that belong to a holder (a renamed holder): never a positional slot.
  for (let a = 0; a < aRows.length; a += 1) {
    if (usedA.has(a)) continue;
    const ar = aRows[a]!;
    if (isDiffSlotId(ar.id)) continue;
    const b = bRows.findIndex((br, i) => !usedB.has(i) && br.id === ar.id && !isDiffSlotId(br.id));
    if (b >= 0) pair(b, a);
  }
  pairs.sort((x, y) => x.b - y.b);

  const holders: CapTableDiffHolder[] = pairs.map(({ b, a }) => {
    const br = bRows[b]!;
    const ar = aRows[a]!;
    return {
      holder: ar.name,
      beforeShares: br.sharesAfter,
      afterShares: ar.sharesAfter,
      beforePct: br.pctAfter,
      afterPct: ar.pctAfter,
      deltaShares: diffDelta(ar.sharesAfter, br.sharesAfter),
      deltaPct: diffDelta(ar.pctAfter, br.pctAfter),
    };
  });
  const added: CapTableDiffChange[] = aRows
    .filter((_, i) => !usedA.has(i))
    .map((r) => ({ holder: r.name, shares: r.sharesAfter, pct: r.pctAfter }));
  const removed: CapTableDiffChange[] = bRows
    .filter((_, i) => !usedB.has(i))
    .map((r) => ({ holder: r.name, shares: r.sharesAfter, pct: r.pctAfter }));

  return {
    before: diffSide(before),
    after: diffSide(after),
    holders,
    added,
    removed,
    totals: {
      fullyDilutedBefore: before.totalAfter,
      fullyDilutedAfter: after.totalAfter,
      newSharesIssued: diffDelta(after.totalAfter, before.totalAfter),
    },
  };
}

export { COMMON_LABEL, MAX_EXIT_PRICES, exitPayoutFn, exitPayouts, exitScenarios, exitWaterfall, investorReturns, payingTerms } from './waterfall';
export type { CommonReturn, ExitOptions, ExitPayout, ExitScenario, ExitScenarioHolder, ExitSeries, ExitTake, ExitWaterfall, InvestorReturn, InvestorReturns } from './waterfall';
