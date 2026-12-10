import { analyzeCloses, type AnalystAsset } from './engine/chart-analyst';
import { CHART_ASSETS } from './chart';
import { stockArchive } from './sources/shakhesban';
import { loadTse } from './history';
import { normSymbol, tehranDate } from './num';
import { coinSeries } from './series';
import { cachedSource } from './sources/cache';
import { longHistory } from './long-history';
import { TGJU_SLUGS, fetchTgjuHistory, fetchTseIndexHistory, type DatedPairs } from './sources/history';

export function validAnalystAsset(key: unknown): key is string {
  return typeof key === 'string' && (CHART_ASSETS.some(a => a.key === key) ||
    /^cg:[a-z0-9][a-z0-9-]{0,63}$/.test(key) ||
    /^stock:[\p{Script=Arabic}\p{N}\u200c ]{1,40}$/u.test(key));
}

export async function analystChart(key: string) {
  let asset: AnalystAsset;
  let rows: DatedPairs;
  if (key.startsWith('stock:')) {
    const symbol = normSymbol(key.slice(6));
    const store = await loadTse();
    const closes = Object.hasOwn(store.sym, symbol) ? store.sym[symbol].c : [];
    rows = store.dates.flatMap((d, i) => typeof closes[i] === 'number' ? [[d, closes[i]! / 10] as [string, number]] : []);
    asset = { key, label: symbol, unit: 'تومان', source: 'پایانی ثبت‌شدهٔ نماد، بدون تأیید تعدیل' };
    const today = tehranDate();
    const local = analyzeCloses(rows, asset, today);
    if (local.technical) return local;
    const archive = analyzeCloses(await stockArchive(symbol), { ...asset, source: 'پایانی شاخص‌بان، بدون تأیید تعدیل' }, today);
    // Compare complete series, preserving each source's dates and price basis.
    if (archive.asOf && (!local.asOf || archive.asOf > local.asOf ||
        (archive.asOf === local.asOf && (archive.technical || archive.points.length > local.points.length)))) return archive;
    return local;
  } else if (key.startsWith('cg:')) {
    const id = key.slice(3);
    const s = await coinSeries(id);
    rows = s.dates.map((d, i) => [d, s.prices[i]]);
    asset = { key, label: id, unit: 'دلار', source: 'CoinGecko' };
  } else {
    const meta = CHART_ASSETS.find(a => a.key === key)!;
    if (meta.key === 'btc' || meta.key === 'eth') {
      rows = await longHistory(key) ?? [];
      asset = { key, label: meta.label, unit: 'تتر', source: 'کندل روزانهٔ جفت تتر (Binance / OKX)' };
    } else if (meta.key === 'tse') {
      const feed = await cachedSource('tseIndexHist', 43200, fetchTseIndexHistory, 864000,
        (old, next) => (old.pairs.at(-1)?.[0] ?? '') > (next.pairs.at(-1)?.[0] ?? ''));
      rows = feed.data?.pairs ?? [];
      asset = { key, label: meta.label, unit: 'واحد', source: feed.data?.via ?? 'شاخص کل' };
    } else {
      const name = meta.key[0].toUpperCase() + meta.key.slice(1);
      const slug = TGJU_SLUGS[meta.key];
      const feed = await cachedSource('tgjuHist' + name, 43200, () => fetchTgjuHistory(slug), 864000);
      rows = (feed.data ?? []).map(([d, p]) => [d, meta.unit === 'toman' ? p / 10 : p]);
      asset = { key, label: meta.label, unit: meta.unit === 'toman' ? 'تومان' : 'دلار', source: 'TGJU' };
    }
  }
  const today = /^(btc$|eth$|cg:)/.test(key) ? new Date().toISOString().slice(0, 10) : tehranDate();
  return analyzeCloses(rows, asset, today);
}
