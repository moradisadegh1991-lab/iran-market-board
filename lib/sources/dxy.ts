import { fetchJson } from '@/lib/http';
import { isNum, num } from '@/lib/num';
import type { Quote } from './tgju';

const YAHOO_DXY_URL = 'https://query1.finance.yahoo.com/v8/finance/chart/DX-Y.NYB?range=5d&interval=1d';

export function parseDxyYahoo(json: unknown): Quote | null {
  const res = (json as { chart?: { result?: Array<{ meta?: Record<string, unknown>; indicators?: { quote?: Array<{ close?: unknown[] }> } }> } })?.chart?.result?.[0];
  if (!res) return null;
  const meta = res.meta ?? {};
  const closes = (res.indicators?.quote?.[0]?.close ?? [])
    .map((v) => num(v))
    .filter((v): v is number => isNum(v) && v > 50 && v < 200);
  const rmp = num(meta.regularMarketPrice);
  const price = isNum(rmp) ? rmp : (closes.at(-1) ?? null);
  if (!isNum(price) || price <= 50 || price >= 200) return null;
  const cpc = num(meta.chartPreviousClose);
  const pc = num(meta.previousClose);
  const prev = isNum(cpc) ? cpc : isNum(pc) ? pc : (closes.length >= 2 ? closes[closes.length - 2] : null);
  const changePct = isNum(prev) && prev > 0 ? ((price / prev) - 1) * 100 : null;
  return { price, changePct };
}

export async function fetchDxyQuote(): Promise<Quote> {
  const json = await fetchJson(YAHOO_DXY_URL, {
    timeoutMs: 8_000,
    retries: 1,
    headers: { 'User-Agent': 'Mozilla/5.0 (compatible; IranMarketBoard/1.0)', Accept: 'application/json' },
  });
  const q = parseDxyYahoo(json);
  if (!q) throw new Error('DXY: invalid quote payload');
  return q;
}
