import { isNum, normSymbol, num, tehranDate } from '../num';
import { cacheKv } from '../store';
import type { TseSymbol } from './brsapi';
import type { DatedPairs } from './history';

const EXCLUDE_SHAKHESBAN_NAME = /صندوق|اوراق|صکوک|اجاره|مرابحه|حق\s*تقدم|تسهیلات|گواهی|اختیار|آتی|سلف|منفعت|استصناع/;

function extractBalancedArray(text: string, openIdx: number): string | null {
  if (openIdx < 0 || text[openIdx] !== '[') return null;
  let depth = 0;
  let inStr = false;
  let esc = false;
  for (let i = openIdx; i < text.length; i++) {
    const ch = text[i];
    if (esc) {
      esc = false;
      continue;
    }
    if (ch === '\\' && inStr) {
      esc = true;
      continue;
    }
    if (ch === '"') {
      inStr = !inStr;
      continue;
    }
    if (inStr) continue;
    if (ch === '[') depth++;
    else if (ch === ']') {
      depth--;
      if (depth === 0) return text.slice(openIdx, i + 1);
    }
  }
  return null;
}

export function parseShakhesbanStocks(html: string): TseSymbol[] {
  const chunks: string[] = [];
  for (const match of html.matchAll(/<script>self\.__next_f\.push\(([^<]+?)\)<\/script>/g)) {
    try {
      const item = JSON.parse(match[1]);
      if (item[0] === 1 && typeof item[1] === 'string') chunks.push(item[1]);
    } catch {
      // skip non-JSON flight chunks
    }
  }
  const joined = chunks.join('');
  let arr: unknown[] = [];
  let cursor = 0;
  while (cursor < joined.length) {
    const qPos = joined.indexOf('[{"quote":{', cursor);
    if (qPos < 0) break;
    const rawArr = extractBalancedArray(joined, qPos);
    if (!rawArr) break;
    try {
      const parsed = JSON.parse(rawArr);
      if (Array.isArray(parsed) && parsed.length > arr.length) arr = parsed;
    } catch {
      // try next array occurrence
    }
    cursor = qPos + 10;
  }
  if (!arr.length) throw new Error('Shakhesban stocks payload missing');

  const rawQuotes = arr
    .map((x) => ((x && typeof x === 'object' && 'quote' in x ? (x as { quote?: unknown }).quote : x) as Record<string, unknown>))
    .filter((q) => q && typeof q === 'object');

  const bySymbol = new Set<string>();
  for (const q of rawQuotes) {
    const sym = normSymbol(q.symbol);
    if (sym) bySymbol.add(sym);
  }

  const out: TseSymbol[] = [];
  const seen = new Set<string>();
  for (const q of rawQuotes) {
    const symbol = normSymbol(q.symbol);
    const name = String(q.name ?? '').trim();
    if (!symbol || seen.has(symbol) || /[0-9۰-۹]/.test(symbol)) continue;
    if (EXCLUDE_SHAKHESBAN_NAME.test(name)) continue;
    if (symbol.endsWith('ح') && bySymbol.has(symbol.slice(0, -1))) continue;
    const last = num(q.last_price);
    const close = num(q.final_price ?? q.close_price);
    if (!isNum(last) && !isNum(close)) continue;
    seen.add(symbol);
    const finalChg = num(q.final_change_pct);
    const lastChg = num(q.change_pct);
    const shares = num(q.share_count);
    const tvalRaw = num(q.value);
    const tval = isNum(tvalRaw) ? tvalRaw : 0;
    const refPrice = isNum(close) ? close : last;
    const mv = isNum(shares) && shares > 0 && isNum(refPrice) ? shares * refPrice : null;
    const pe = num(q.tsetmc_pe);
    const eps = num(q.tsetmc_eps);
    const maxAllowed = num(q.price_max_allowed);
    out.push({
      symbol,
      name: name || symbol,
      last: isNum(last) && last > 0 ? last : null,
      close: isNum(close) && close > 0 ? close : null,
      chgPct: isNum(finalChg) ? finalChg * 100 : null,
      lastChgPct: isNum(lastChg) ? lastChg * 100 : null,
      tno: num(q.trade_count) || 0,
      tvol: num(q.volume) || 0,
      tval,
      mv,
      pe: isNum(pe) ? pe : null,
      eps: isNum(eps) ? eps : null,
      maxAllowed: isNum(maxAllowed) && maxAllowed > 0 ? maxAllowed : null,
      netRealFlow: null,
      sector: typeof q.sector_name === 'string' && q.sector_name.trim() ? q.sector_name.trim() : null,
    });
  }
  if (out.length < 10) throw new Error(`Shakhesban stocks insufficient (${out.length})`);
  return out;
}

export async function fetchShakhesbanStocks(): Promise<TseSymbol[]> {
  const response = await fetch('https://www.shakhesban.com/markets/stock', {
    cache: 'no-store',
    signal: AbortSignal.timeout(10_000),
    headers: { 'User-Agent': 'Mozilla/5.0 (compatible; IranMarketBoard/1.0)' },
  });
  if (!response.ok) throw new Error(`Shakhesban stocks HTTP ${response.status}`);
  return parseShakhesbanStocks(await response.text());
}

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
    try {
      const item = JSON.parse(match[1]);
      if (item[0] === 1 && typeof item[1] === 'string') chunks.push(item[1]);
    } catch {
      // skip non-JSON flight chunks
    }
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
