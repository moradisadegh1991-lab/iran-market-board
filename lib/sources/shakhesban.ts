import { tehranDate } from '../num';
import { cacheKv } from '../store';
import type { DatedPairs } from './history';

function archiveUrl(symbol: string) {
  return 'https://www.shakhesban.com/markets/stock/' + encodeURIComponent(symbol) + '/history';
}

// The archive page embeds its trading-history table as JSON in Next's page stream.
// Check the symbol's canonical URL before reading its rows. Never execute page scripts.
export function readStockArchive(html: string, symbol: string, today = tehranDate()): DatedPairs {
  const canonical = html.match(/<link\b[^>]*\brel="canonical"[^>]*\bhref="([^"]+)"/i)?.[1];
  if (canonical !== archiveUrl(symbol)) throw new Error('Stock archive symbol mismatch');
  const chunks: string[] = [];
  for (const match of html.matchAll(/<script>self\.__next_f\.push\(([^<]+?)\)<\/script>/g)) {
    const item = JSON.parse(match[1]);
    if (item[0] === 1 && typeof item[1] === 'string') chunks.push(item[1]);
  }
  const table = /"rows":\s*(\[\s*\{\s*"trade_date":[^\]]+\])/.exec(chunks.join(''));
  if (!table) throw new Error('Stock archive table missing');
  const closes = new Map<string, number>();
  for (const row of JSON.parse(table[1])) {
    const date = row?.trade_date;
    if (typeof date !== 'string' || date > today || !/^20\d\d-\d\d-\d\d$/.test(date)) continue;
    const ms = Date.parse(date);
    if (!Number.isFinite(ms) || new Date(ms).toISOString().slice(0, 10) !== date) continue;
    if (Number.isFinite(row.close_price) && row.close_price > 0 && Number.isFinite(row.trade_count) && row.trade_count > 0)
      closes.set(date, row.close_price / 10); // published closing price in rials, chart in tomans
  }
  if (!closes.size) throw new Error('No traded closes in archive');
  return [...closes].sort(([a], [b]) => a.localeCompare(b)).slice(-261);
}

export async function stockArchive(symbol: string): Promise<DatedPairs> {
  const key = 'src:shakhesban:stock:' + symbol;
  const previous = await cacheKv.read<{ retryAt: number; rows: DatedPairs }>(key);
  const old = previous.value?.rows ?? [];
  if (previous.value && Date.now() < previous.value.retryAt) return old;
  let rows = old;
  let retryMs = 15 * 60_000;
  try {
    const response = await fetch(archiveUrl(symbol), { redirect: 'error', cache: 'no-store', signal: AbortSignal.timeout(8000) });
    if (!response.ok) throw new Error('Stock archive unavailable');
    const incoming = readStockArchive(await response.text(), symbol);
    if ((incoming.at(-1)?.[0] ?? '') >= (old.at(-1)?.[0] ?? '')) {
      // A partial response may contain corrections or newer sessions. Keep earlier closes.
      rows = [...new Map([...old, ...incoming])].sort(([a], [b]) => a.localeCompare(b)).slice(-261);
      retryMs = 4 * 3600_000;
    }
  } catch { /* use the last dated observations during provider outages */ }
  if (previous.ok) await cacheKv.set(key, { rows, retryAt: Date.now() + retryMs }, rows.length ? 7 * 86400 : 900);
  return rows;
}
