/** Reference prices in the chart's own unit. Stock closes are stored in tomans (one rial = 0.1 toman). */
export function growthLevels(close: number, ema20: number, stock: boolean) {
  if (!Number.isFinite(close) || !Number.isFinite(ema20) || ema20 <= 0 || close <= ema20) return null;
  // Crypto precision is for the daily report, independent of any exchange's order-size rules.
  const precision = stock ? 1 : 6 - Math.floor(Math.log10(close));
  const scale = 10 ** precision;
  const entry = Math.round(close * scale);
  const scaledStop = ema20 * scale;
  // A decimal exactly on the grid can land one floating-point ULP below its integer.
  const stop = Math.floor(scaledStop + Number.EPSILON * scaledStop);
  const risk = entry - stop;
  if (stop <= 0 || risk <= 0 || !Number.isSafeInteger(entry + 3 * risk)) return null;
  return { entry: entry / scale, stop: stop / scale, target1: (entry + risk) / scale,
    target2: (entry + 2 * risk) / scale, target3: (entry + 3 * risk) / scale };
}

export const LEVEL_LABELS = [
  ['entry', 'قیمت ورود مرجع'], ['stop', 'حد ضرر'], ['target1', 'هدف اول'],
  ['target2', 'هدف دوم'], ['target3', 'هدف سوم'],
] as const;

const price = new Intl.NumberFormat('fa-IR', { maximumSignificantDigits: 15 });
export const formatLevel = (value: number) => price.format(value);
