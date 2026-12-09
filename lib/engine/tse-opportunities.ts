import { tradeEvidence, tradeReading } from './trade-evidence';
import { isNum, normSymbol, tehranClock, tehranDate } from '../num';
import type { TseSymbol } from '../sources/brsapi';
import type { StockOpportunity } from '../types';

export const TSE_ADJUSTED_KEY = 'hist:tse:adjusted:v1';
const MAX_SYMBOLS = 450;
const DAY = 86_400_000;

export interface AdjustedLevels {
  weekly?: { asOf: string; action: 'entry' | 'exit' | 'wait' };
  asOf: string;
  weekPct: number | null;
  yearLowPct: number | null;
}

function dateMs(date: string): number {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return NaN;
  const ms = Date.parse(date + 'T00:00:00Z');
  return Number.isFinite(ms) && new Date(ms).toISOString().slice(0, 10) === date ? ms : NaN;
}

/** Accept a complete archive of explicitly adjusted closing prices. */
export function summarizeAdjusted(input: unknown, today: string): Record<string, AdjustedLevels> | null {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return null;
  const entries = Object.entries(input);
  if (!entries.length || entries.length > MAX_SYMBOLS) return null;
  const summaries = new Map<string, AdjustedLevels>();
  for (const [name, rows] of entries) {
    const symbol = normSymbol(name);
    if (!symbol || symbol.length > 40 || summaries.has(symbol) || !Array.isArray(rows) || !rows.length || rows.length > 400) return null;
    const byDate = new Map<string, number>();
    for (const row of rows) {
      if (typeof row?.date !== 'string' || !Number.isFinite(dateMs(row.date)) || row.date > today ||
          byDate.has(row.date) || !isNum(row.adjustedClose) || row.adjustedClose <= 0) return null;
      byDate.set(row.date, row.adjustedClose);
    }
    const ordered = [...byDate].sort(([a], [b]) => a.localeCompare(b));
    const [asOf, last] = ordered[ordered.length - 1];
    const week = ordered[ordered.length - 6];
    const cutoff = dateMs(asOf) - 365 * DAY;
    const withinYear = ordered.filter(([date]) => dateMs(date) >= cutoff);
    const coversYear = withinYear.length >= 200 && dateMs(ordered[0][0]) <= cutoff + 7 * DAY;
    const evidence = tradeEvidence(ordered, 7, today, 4);
    const weekly = tradeReading(evidence, 0.6);
    summaries.set(symbol, {
      weekly: weekly && evidence.asOf ? { asOf: evidence.asOf, action: weekly.action } : undefined,
      asOf,
      weekPct: week && dateMs(asOf) - dateMs(week[0]) <= 14 * DAY ? (last / week[1] - 1) * 100 : null,
      yearLowPct: coversYear ? (last / Math.min(...withinYear.map(([, close]) => close)) - 1) * 100 : null,
    });
  }
  return Object.fromEntries(summaries);
}

export function sellQueue(symbol: TseSymbol, now: Date, feedAgeSec: number | null): boolean | null {
  const book = symbol.book;
  if (!book || !isNum(feedAgeSec) || feedAgeSec < 0 || feedAgeSec > 300) return null;
  const { minutes, weekday } = tehranClock(now);
  if ((weekday !== 6 && weekday > 3) || minutes < 9 * 60 || minutes >= 12 * 60 + 30) return null;
  const bookAgeMinutes = minutes - book.minute;
  if (bookAgeMinutes < 0 || bookAgeMinutes >= 5) return null;
  return book.askQty > 0 && book.askPrice === book.floor && book.bidQty === 0;
}

export function buildStockOpportunities(
  symbols: TseSymbol[] | null,
  adjusted: Record<string, AdjustedLevels> | null,
  now: Date,
  bookAgeSec: number | null,
): StockOpportunity[] {
  const today = dateMs(tehranDate(now));
  return (symbols ?? []).slice(0, MAX_SYMBOLS).map((symbol) => {
    const levels = adjusted && Object.hasOwn(adjusted, symbol.symbol) ? adjusted[symbol.symbol] : null;
    const dataAge = levels ? today - dateMs(levels.asOf) : NaN;
    const recent = dataAge >= 0 && dataAge <= 7 * DAY;
    const queue = sellQueue(symbol, now, bookAgeSec);
    const evidence = levels?.weekly;
    const evidenceAge = evidence?.asOf ? today - dateMs(evidence.asOf) : NaN;
    const twoSided = queue === false && symbol.tno > 0 && symbol.book!.bidQty > 0 && symbol.book!.askQty > 0;
    return {
      weeklyAction: twoSided && evidenceAge >= 0 && evidenceAge <= 4 * DAY ? evidence?.action : null,
      symbol: symbol.symbol, name: symbol.name,
      sellQueue: queue,
      weekPct: recent ? levels?.weekPct ?? null : null,
      yearLowPct: recent ? levels?.yearLowPct ?? null : null,
      adjustedAsOf: levels?.asOf ?? null,
    };
  });
}
