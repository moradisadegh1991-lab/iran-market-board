import { analyzeCloses, type AnalystAsset } from './engine/chart-analyst';
import { WATCH_COINS } from './growth-universe';
import { CHART_ASSETS } from './chart';
import { stockArchive } from './sources/shakhesban';
import { loadTse, type TseStore } from './history';
import { lastExpectedClose, normSymbol, tehranDate } from './num';
import { coinSeries } from './series';
import { cachedSource } from './sources/cache';
import { longHistory } from './long-history';
import { TGJU_SLUGS, fetchTgjuHistory, fetchTseIndexHistory, type DatedPairs } from './sources/history';

export function validAnalystAsset(key: unknown): key is string {
  return typeof key === 'string' && (CHART_ASSETS.some(a => a.key === key) || WATCH_COINS.some(c => c.key === key) ||
    /^cg:[a-z0-9][a-z0-9-]{0,63}$/.test(key) ||
    /^stock:[\p{Script=Arabic}\p{N}\u200c ]{1,40}$/u.test(key));
}

export async function analystChart(key: string, options: { stocks?: TseStore; localOnly?: boolean; request?: { timeoutMs: number; retries: number } } = {}) {
  let asset: AnalystAsset;
  let rows: DatedPairs;
  const coin = WATCH_COINS.find(c => c.key === key);
  if (key.startsWith('stock:')) {
    const symbol = normSymbol(key.slice(6));
    const store = options.stocks ?? await loadTse();
    const closes = Object.hasOwn(store.sym, symbol) ? store.sym[symbol].c : [];
    rows = store.dates.flatMap((d, i) => typeof closes[i] === 'number' ? [[d, closes[i]! / 10] as [string, number]] : []);
    asset = { key, label: symbol, unit: 'تومان', source: 'پایانی ثبت‌شدهٔ نماد، بدون تأیید تعدیل' };
    const today = tehranDate();
    const local = analyzeCloses(rows, asset, today);
    if (options.localOnly || (local.technical && local.asOf === lastExpectedClose(today, true))) return local;
    const archive = analyzeCloses(await stockArchive(symbol), { ...asset, source: 'پایانی شاخص‌بان، بدون تأیید تعدیل' }, today);
    // Compare complete series, preserving each source's dates and price basis.
    if (archive.asOf && (!local.asOf || archive.asOf > local.asOf ||
        (archive.asOf === local.asOf && (archive.technical || archive.points.length > local.points.length)))) return archive;
    return local;
  } else if (coin) {
    rows = await longHistory(key, options.request) ?? [];
    asset = { key, label: coin.label, unit: 'تتر', source: 'کندل روزانهٔ جفت تتر (Binance / OKX)' };
  } else if (key.startsWith('cg:')) {
    const id = key.slice(3);
    const s = await coinSeries(id);
    rows = s.dates.map((d, i) => [d, s.prices[i]]);
    asset = { key, label: id, unit: 'دلار', source: 'CoinGecko' };
  } else {
    const meta = CHART_ASSETS.find(a => a.key === key)!;
    if (meta.key === 'tse') {
      const feed = await cachedSource('tseIndexHist', 43200, fetchTseIndexHistory, 864000,
        (old, next) => (old.pairs.at(-1)?.[0] ?? '') > (next.pairs.at(-1)?.[0] ?? ''));
      rows = feed.data?.pairs ?? [];
      asset = { key, label: meta.label, unit: 'واحد', source: feed.data?.via ?? 'شاخص کل' };
    } else {
      const name = meta.key[0].toUpperCase() + meta.key.slice(1);
      const slug = Object.entries(TGJU_SLUGS).find(([key]) => key === meta.key)?.[1];
      if (!slug) throw new Error('Unknown history source');
      const feed = await cachedSource('tgjuHist' + name, 43200, () => fetchTgjuHistory(slug), 864000);
      rows = (feed.data ?? []).map(([d, p]) => [d, meta.unit === 'toman' ? p / 10 : p]);
      asset = { key, label: meta.label, unit: meta.unit === 'toman' ? 'تومان' : 'دلار', source: 'TGJU' };
    }
  }
  const today = coin || key.startsWith('cg:') ? new Date().toISOString().slice(0, 10) : tehranDate();
  return analyzeCloses(rows, asset, today);
}
