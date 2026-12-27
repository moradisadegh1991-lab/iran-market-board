// Strictly typed, currency-explicit arithmetic for the Deterministic Financial & Risk Engine.
// Eliminates silent Rial / Toman / USD mixing and floating-point drift on monetary amounts.

export type CurrencyUnit = 'rial' | 'toman' | 'usd';

export interface Money {
  readonly amount: number;
  readonly unit: CurrencyUnit;
}

export interface FxRates {
  /** Free-market USD rate in Rial (e.g. 1_000_000 Rial = 100_000 Toman) */
  readonly usdRial: number | null;
  /** Tether (USDT) rate in Rial (preferred for crypto valuation) */
  readonly usdtRial: number | null;
}

const finite = (x: number): boolean => typeof x === 'number' && Number.isFinite(x);

/** Round Rial to exact integer (smallest legal unit; safe integer up to 9e15 Rial = 900,000B Toman). */
export function roundRial(rial: number): number {
  if (!finite(rial)) return 0;
  return Math.round(rial);
}

/** Round Toman to 1 decimal place (1 Rial precision) or integer when whole. */
export function roundToman(toman: number): number {
  if (!finite(toman)) return 0;
  return Math.round(toman * 10) / 10;
}

/** Round USD to exact cents (or 6 decimals for micro-priced crypto units). */
export function roundUsd(usd: number, decimals = 2): number {
  if (!finite(usd)) return 0;
  const f = 10 ** Math.max(0, Math.min(8, Math.round(decimals)));
  return Math.round((usd + Number.EPSILON) * f) / f;
}

export const rial = (amount: number): Money => ({ amount: roundRial(amount), unit: 'rial' });
export const toman = (amount: number): Money => ({ amount: roundToman(amount), unit: 'toman' });
export const usd = (amount: number, decimals = 6): Money => ({ amount: roundUsd(amount, decimals), unit: 'usd' });

export function safeDiv(num: number, den: number, fallback = 0): number {
  if (!finite(num) || !finite(den) || den === 0) return fallback;
  const res = num / den;
  return finite(res) ? res : fallback;
}

/** Convert between Rial, Toman, and USD with explicit FX policy ('crypto' uses USDT, 'fx' uses free USD). */
export function convertMoney(
  m: Money,
  to: CurrencyUnit,
  fx: FxRates,
  basis: 'fx' | 'crypto' = 'fx',
): Money | null {
  if (!finite(m.amount)) return null;
  if (m.unit === to) return m;

  // Rial <-> Toman is exact 10:1
  if (m.unit === 'rial' && to === 'toman') return toman(m.amount / 10);
  if (m.unit === 'toman' && to === 'rial') return rial(m.amount * 10);

  const rateRial = basis === 'crypto' ? (fx.usdtRial ?? fx.usdRial) : (fx.usdRial ?? fx.usdtRial);
  if (rateRial === null || !finite(rateRial) || rateRial <= 0) return null;

  const inRial = m.unit === 'rial' ? m.amount : m.unit === 'toman' ? m.amount * 10 : m.amount * rateRial;
  if (to === 'rial') return rial(inRial);
  if (to === 'toman') return toman(inRial / 10);
  return usd(inRial / rateRial, 6);
}

/** Add two Money values ONLY after verifying identical units (throws on unit mismatch). */
export function addMoney(a: Money, b: Money): Money {
  if (a.unit !== b.unit) {
    throw new Error(`Unit mismatch: cannot add ${a.unit} and ${b.unit} without explicit conversion`);
  }
  const sum = a.amount + b.amount;
  if (a.unit === 'rial') return rial(sum);
  if (a.unit === 'toman') return toman(sum);
  return usd(sum, 6);
}

/** Multiply quantity by unit price safely without NaN/Infinity drift. */
export function notionalMoney(qty: number, unitPrice: Money): Money {
  if (!finite(qty) || !finite(unitPrice.amount) || qty < 0 || unitPrice.amount < 0) {
    return { amount: 0, unit: unitPrice.unit };
  }
  const prod = qty * unitPrice.amount;
  if (unitPrice.unit === 'rial') return rial(prod);
  if (unitPrice.unit === 'toman') return toman(prod);
  return usd(prod, 6);
}
