import { fetchJson } from '@/lib/http';
import { isNum, num } from '@/lib/num';
import type { Quote } from './tgju';

const BASE = 'https://api.wallex.ir/v1';

export function parseWallexMarkets(json: any) {
  const markets = json?.result?.symbols;
  if (json?.success !== true || !markets || Array.isArray(markets) || typeof markets !== 'object') {
    throw new Error('Wallex: invalid markets response');
  }
  const quote = (base: string, currency: 'TMN' | 'USDT'): Quote | null => {
    const market = markets[base + currency];
    if (market?.baseAsset !== base || market.quoteAsset !== currency) return null;
    const value = num(market.stats?.lastPrice);
    if (!isNum(value) || value <= 0) return null;
    const change = num(market.stats?.['24h_ch']);
    return { price: value * (currency === 'TMN' ? 10 : 1), changePct: isNum(change) ? change : null };
  };
  const tradable = [...new Set(Object.values(markets).flatMap((market: any) => (
    market?.quoteAsset === 'TMN' && typeof market.baseAsset === 'string' &&
    market.symbol === market.baseAsset + 'TMN' && /^[A-Z0-9]+$/.test(market.baseAsset)
      ? [market.baseAsset.toLowerCase()] : []
  )))];
  if (!tradable.length) throw new Error('Wallex: no toman markets');
  return {
    tradable, usdtRls: quote('USDT', 'TMN'),
    btcRls: quote('BTC', 'TMN'), ethRls: quote('ETH', 'TMN'),
    btcUsdt: quote('BTC', 'USDT'), ethUsdt: quote('ETH', 'USDT'),
  };
}

export const fetchWallexMarkets = () => fetchJson(`${BASE}/markets`, { timeoutMs: 6500, retries: 0 }).then(parseWallexMarkets);

export function parseWallexTetherHistory(json: any, through: number): [number, number][] {
  if (json?.s !== 'ok' || !Array.isArray(json.t) || !Array.isArray(json.c) || json.t.length !== json.c.length) {
    throw new Error('Wallex: invalid tether history');
  }
  const points = new Map<number, number>();
  for (let i = 0; i < json.t.length; i++) {
    const sec = num(json.t[i]), toman = num(json.c[i]);
    if (Number.isSafeInteger(sec) && sec > 0 && sec <= through && isNum(toman) && toman > 0) {
      points.set(sec * 1000, toman * 10);
    }
  }
  if (!points.size) throw new Error('Wallex: empty tether history');
  return [...points].sort(([a], [b]) => a - b);
}

export async function fetchWallexTetherHistory(days = 420): Promise<[number, number][]> {
  const to = Math.floor(Date.now() / 1000);
  const from = to - days * 86_400;
  const json = await fetchJson(`${BASE}/udf/history?symbol=USDTTMN&resolution=D&from=${from}&to=${to}`, { timeoutMs: 9000, retries: 0 });
  return parseWallexTetherHistory(json, to);
}
