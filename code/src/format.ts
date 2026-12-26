/** Small formatting helpers shared by the server (text summaries) and the views. */

/** 10^18, the bound past which figures are shown as "over ..." (superscript, not an exponent). */
const HUGE = '10¹⁸';

/**
 * `x.toFixed(digits)` without the sign of a value that rounds to zero: -0.04 is "0.0",
 * not "-0.0", so no "-0%" or "-0.00x" reaches a founder.
 */
export function toFixedSigned(x: number, digits: number): string {
  // Far beyond any real figure, a bound in words rather than 19 digits or an exponent:
  // "4.6e+40%" reads as garbage to a founder, and `toFixed`'s own exponent form was once cut by
  // `trimZeros` ("4.5e+40" to "4.5e+4"). Percentages and ratios hit the 1,000 ceiling first
  // (fmtPct, fmtRatio, fmtMultiple); uncapped values like runway months still land here.
  if (Math.abs(x) >= 1e18) return x > 0 ? `over ${HUGE}` : `below -${HUGE}`;
  const s = x.toFixed(digits);
  return s.startsWith('-') && Number(s) === 0 ? s.slice(1) : s;
}

function trimZeros(x: number, digits: number): string {
  const s = toFixedSigned(x, digits);
  return s.includes('.') && !s.includes('e') ? s.replace(/0+$/, '').replace(/[.]$/, '') : s;
}

export function currencySymbol(currency = 'USD'): string {
  // The model passes the code as text: "usd" or " eur" are the same currency as "USD".
  const code = currency.trim().toUpperCase() || 'USD';
  switch (code) {
    case 'USD':
      return '$';
    case 'EUR':
      return '€';
    case 'GBP':
      return '£';
    case 'INR':
      return '₹';
    case 'JPY':
    case 'CNY':
      return '¥';
    default:
      return `${code} `;
  }
}

const UNITS = ['', 'K', 'M', 'B', 'T'] as const;

/** Compact money: $1.25M, $340K, $9,500, and $1M rather than $1000K. */
export function fmtMoney(n: number, currency = 'USD'): string {
  if (!Number.isFinite(n)) return '–';
  const sym = currencySymbol(currency);
  const a = Math.abs(n);
  // 9,999.6 rounds to 10,000, so it takes the compact form too ($10K, like 10,000 itself).
  if (Math.round(a) < 1e4) {
    const rounded = Math.round(a);
    return `${rounded === 0 ? '' : n < 0 ? '-' : ''}${sym}${rounded.toLocaleString('en-US')}`;
  }
  let e = a >= 1e12 ? 4 : a >= 1e9 ? 3 : a >= 1e6 ? 2 : 1;
  const divisor = 10 ** (e * 3);
  const digitsAt = (scaled: number): number => (scaled >= 100 ? 0 : scaled >= 10 ? 1 : 2);
  let scaled = a / divisor;
  let rounded = Number(scaled.toFixed(digitsAt(scaled)));
  // Rounding can push a value up a unit ($999,500 must read $1M, not $1000K).
  if (rounded >= 1000 && e < UNITS.length - 1) {
    e += 1;
    scaled = a / 10 ** (e * 3);
    rounded = Number(scaled.toFixed(digitsAt(scaled)));
  }
  const sign = n < 0 ? '-' : '';
  // Past the last unit: group the trillions ($1,250T) and, far beyond any real plan (runaway
  // growth over 120 months), a bound in words rather than 80 digits, "1e+80T" or an exponent.
  if (rounded >= 1000) {
    if (a < 1e18) return `${sign}${sym}${Math.round(scaled).toLocaleString('en-US')}T`;
    return n > 0 ? `over ${sym}1,000,000T` : `below -${sym}1,000,000T`;
  }
  return `${sign}${sym}${rounded}${UNITS[e]}`;
}

/**
 * An amount someone stated (a round target, a cheque) that must not read "$0" when it is not
 * 0: below one currency unit it shows cents ("$0.40") or "<$0.01". A target of $0.004, which
 * the schema allows, read "of the $0 target" (optimize call 10). From one unit up it is
 * `fmtMoney`. Computed figures keep `fmtMoney`, where float residue must stay "$0".
 * A currency without a minor unit (yen, won) shows "<¥1" instead: "¥0.40" is no amount.
 */
export function fmtAmount(n: number, currency = 'USD'): string {
  const a = Math.abs(n);
  if (!(a > 0 && a < 0.5)) return fmtMoney(n, currency);
  const sym = currencySymbol(currency);
  const digits = currencyDecimals(currency);
  const step = (10 ** -digits).toFixed(digits);
  if (a < 10 ** -digits / 2) return n > 0 ? `<${sym}${step}` : `>-${sym}${step}`;
  return `${n < 0 ? '-' : ''}${sym}${a.toFixed(digits)}`;
}

const decimalsByCode = new Map<string, number>();

/**
 * Decimals of the currency's minor unit, at most 2: 0 for yen, won and the other currencies
 * without one, 2 otherwise (three-decimal dinars show cents' precision, as before), and 2 for
 * a code the runtime does not know. From `Intl` (CLDR), which Node and browsers both carry.
 */
export function currencyDecimals(currency = 'USD'): number {
  const code = currency.trim().toUpperCase() || 'USD';
  let digits = decimalsByCode.get(code);
  if (digits === undefined) {
    try {
      digits = new Intl.NumberFormat('en-US', { style: 'currency', currency: code }).resolvedOptions().maximumFractionDigits ?? 2;
    } catch {
      digits = 2; // Not a currency code ("XYZ12"): keep the default.
    }
    digits = Math.min(2, Math.max(0, digits));
    decimalsByCode.set(code, digits);
  }
  return digits;
}

/** Past this a percentage, multiple or payback reads "over 1,000<unit>", not 16 digits. */
export const RATIO_CEILING = 1000;

/**
 * A percentage: "4.3%", "-0.1%". Past 1,000% (or below -1,000%) it reads "over 1,000%" /
 * "below -1,000%", the same ceiling as pipeline coverage (fmtProgressPct): nonsense inputs
 * (a sub-cent CAC against trillions) printed "10000009536652.3%" below the 10^18 bound.
 */
export function fmtPct(n: number, digits = 1): string {
  if (!Number.isFinite(n)) return '–';
  if (n > RATIO_CEILING) return 'over 1,000%';
  if (n < -RATIO_CEILING) return 'below -1,000%';
  return `${trimZeros(n, digits)}%`;
}

/**
 * A ratio in its own unit ("7.5 mo", "3.07x", "+2.0 points") with the same 1,000 ceiling as
 * fmtPct: "over 1,000x", "over 1,000 mo". Below it, toFixedSigned plus the suffix (" mo", "x").
 */
export function fmtRatio(n: number, suffix: string, digits = 2): string {
  if (!Number.isFinite(n)) return '–';
  if (n > RATIO_CEILING) return `over 1,000${suffix}`;
  if (n < -RATIO_CEILING) return `below -1,000${suffix}`;
  return `${toFixedSigned(n, digits)}${suffix}`;
}

/**
 * A multiple of invested capital (proceeds / invested) as the reports write it: 1x, 1.1x,
 * 3.18x (2 decimals, trailing zeros dropped), past 1,000 "over 1,000x".
 */
export function fmtMultiple(m: number): string {
  if (!Number.isFinite(m)) return '–';
  if (m > RATIO_CEILING) return 'over 1,000x';
  if (m < -RATIO_CEILING) return 'below -1,000x';
  return `${Number(toFixedSigned(m, 2))}x`;
}

export function fmtNum(n: number): string {
  if (!Number.isFinite(n)) return '–';
  // Math.round(-0.4) is -0, which toLocaleString prints as "-0".
  return (Math.round(n) || 0).toLocaleString('en-US');
}

/**
 * Progress toward a goal as a whole percent ("62%"), for pipeline coverage. Never "100%"
 * short of the goal (99.6% read "covers 100%" next to "does not cover the target yet"), and
 * past 1,000% just "over 1,000%": a target of a few cents made "7.07e+21%" and "Infinity%".
 */
export function fmtProgressPct(n: number): string {
  if (Number.isNaN(n)) return '–';
  if (n > RATIO_CEILING) return 'over 1,000%';
  const r = n < 100 ? Math.min(99, Math.round(n)) : Math.round(n);
  return `${(r || 0).toLocaleString('en-US')}%`;
}

/**
 * A price per share: "USD 1.2345". Prices below 0.0001 are "under USD 0.0001" rather than
 * "USD 0.0000", and large ones are grouped whole numbers rather than `toFixed`'s 21 digits
 * or exponent ("USD 1e+23" from fractional share counts); past 10^18, "over USD 10¹⁸".
 */
export function fmtSharePrice(p: number, currency = 'USD'): string {
  if (!Number.isFinite(p) || p <= 0) return '–';
  if (p < 0.0001) return `under ${currency} 0.0001`;
  if (p < 1e4) return `${currency} ${p.toFixed(4)}`;
  if (p < 1e18) return `${currency} ${Math.round(p).toLocaleString('en-US')}`;
  return `over ${currency} ${HUGE}`;
}

/** An ownership share: a stake that rounds to 0% but is not zero reads "<0.1%", not "0%". */
export function fmtStakePct(n: number): string {
  const s = fmtPct(n);
  return n > 0 && s === '0%' ? '<0.1%' : s;
}

/**
 * Rounds parts of a whole to `digits` decimals so the rounded parts add up to the rounded
 * whole (largest remainder): an ownership column then shows 100% in total, not 99.9% or
 * 100.1% as row-by-row rounding did for about half of real cap tables. Each part moves by
 * less than one step (0.1 at one decimal). Non-finite or negative parts count as 0.
 */
export function apportion(parts: number[], digits = 1): number[] {
  const unit = 10 ** digits;
  const xs = parts.map((p) => (Number.isFinite(p) && p > 0 ? p * unit : 0));
  const floors = xs.map((x) => Math.floor(x));
  let left = Math.round(xs.reduce((a, b) => a + b, 0)) - floors.reduce((a, b) => a + b, 0);
  const order = xs.map((x, i) => i).sort((a, b) => xs[b]! - floors[b]! - (xs[a]! - floors[a]!) || a - b);
  for (const i of order) {
    if (left <= 0) break;
    floors[i] = floors[i]! + 1;
    left -= 1;
  }
  return floors.map((f) => f / unit);
}
