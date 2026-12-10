import { analystChart, validAnalystAsset } from './analyst-data';
import { assessGrowth, type GrowthRow } from './engine/growth-watch';
import { WATCH_COINS, WATCH_STOCKS } from './growth-universe';
import { loadTse } from './history';
import { lastExpectedClose, tehranDate } from './num';
import { cacheKv } from './store';

export type GrowthReport = { date: string; stocks: GrowthRow[]; coins: GrowthRow[] };
const pending = new Map<string, Promise<GrowthReport>>();

async function build(date: string, utc: string, key: string): Promise<GrowthReport> {
  const cached = await cacheKv.get<GrowthReport>(key);
  if (cached) return cached;
  const store = await loadTse();
  async function group(keys: string[], stock: boolean) {
    const expected = lastExpectedClose(stock ? date : utc, stock);
    const results: GrowthRow[] = [];
    for (let i = 0; i < keys.length; i += 3) {
      results.push(...await Promise.all(keys.slice(i, i + 3).map(async key => {
        try {
          const chart = await analystChart(key, { stocks: store,
            localOnly: stock && !WATCH_STOCKS.includes(key.slice(6)), request: { timeoutMs: 5500, retries: 0 } });
          if (chart.asOf && chart.asOf !== expected) return { asset: chart.asset, asOf: chart.asOf,
            status: 'unavailable' as const, reason: 'پایانی جلسهٔ مورد انتظار در دسترس نیست.' };
          return assessGrowth(chart);
        } catch {
          const coin = WATCH_COINS.find(c => c.key === key);
          return { status: 'unavailable' as const, asOf: null, reason: 'تاریخچه دریافت نشد.',
            asset: { key, label: coin?.label ?? key.slice(6), unit: coin ? 'تتر' as const : 'تومان' as const, source: '' } };
        }
      })));
    }
    return results;
  }
  const symbols = [...new Set([...WATCH_STOCKS, ...Object.keys(store.sym)])].map(s => 'stock:' + s).filter(validAnalystAsset);
  const [stocks, coins] = await Promise.all([group(symbols, true), group(WATCH_COINS.map(c => c.key), false)]);
  const report = { date, stocks, coins };
  const partial = [...stocks, ...coins].some(r => r.status === 'unavailable');
  await cacheKv.set(key, report, partial ? 900 : 3600);
  return report;
}

export function dailyGrowth(now = new Date()): Promise<GrowthReport> {
  const date = tehranDate(now);
  // USDT daily candles close at UTC midnight, later than the Tehran date change.
  const utc = now.toISOString().slice(0, 10);
  const key = 'src:growth:v1:' + date + ':' + utc;
  let report = pending.get(key);
  if (!report) {
    report = build(date, utc, key).finally(() => pending.delete(key));
    pending.set(key, report);
  }
  return report;
}
