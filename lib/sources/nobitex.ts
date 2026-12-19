import { fetchJson } from '@/lib/http';
import { num, isNum } from '@/lib/num';
import { fetchWallexTetherHistory } from './wallex';

const BASE = 'https://apiv2.nobitex.ir';

export async function fetchNobitexStats() {
  const json = await fetchJson(`${BASE}/market/stats?srcCurrency=usdt,btc,eth&dstCurrency=rls,usdt`, { timeoutMs: 7000, retries: 0 });
  if (!Object.values(parseNobitex(json)).some(Boolean)) throw new Error('Nobitex: no valid market stats');
  return json;
}

export function parseNobitex(json: any) {
  const s = json?.stats ?? {};
  const q = (k: string) => {
    const it = s[k];
    if (!it || it.isClosed) return null;
    const latest = num(it.latest);
    const dc = num(it.dayChange);
    return isNum(latest) && latest > 0 ? { price: latest, changePct: isNum(dc) ? dc : null } : null;
  };
  return {
    usdtRls: q('usdt-rls'),
    btcUsdt: q('btc-usdt'), ethUsdt: q('eth-usdt'),
    btcRls: q('btc-rls'), ethRls: q('eth-rls'),
  };
}

/** Which symbols have an open RLS market (for the screener's "tradable in Iran" flag) */
export async function fetchNobitexTradable(symbols: string[]): Promise<string[]> {
  const wanted = new Set(symbols.map((s) => s.toLowerCase()).filter((s) => /^[a-z0-9]+$/.test(s)));
  if (!wanted.size) return [];
  const json = await fetchJson(`${BASE}/market/stats`, { timeoutMs: 8000, retries: 0 });
  if (!json?.stats || !Object.keys(json.stats).length) throw new Error('Nobitex: no market listings');
  const stats = json.stats;
  return Object.entries(stats)
    .filter(([k, v]: [string, any]) => {
      if (!k.endsWith('-rls') || !v || v.isClosed || !isNum(num(v.latest))) return false;
      return wanted.has(k.slice(0, -4).toLowerCase());
    })
    .map(([k]) => k.slice(0, -4).toLowerCase());
}

/** Daily closes; Nobitex UDF returns { s, t[], c[] } — falls back to Wallex for USDTIRT when UDF is WAF-blocked */
export async function fetchNobitexDaily(symbol: string, days = 420): Promise<[number, number][]> {
  const to = Math.floor(Date.now() / 1000);
  const from = to - days * 86400;
  try {
    const json = await fetchJson(`${BASE}/market/udf/history?symbol=${symbol}&resolution=D&from=${from}&to=${to}`, {
      timeoutMs: 8500, retries: 0,
    });
    if (json?.s !== 'ok' || !Array.isArray(json.t) || !Array.isArray(json.c) || json.t.length !== json.c.length) {
      throw new Error(`UDF ${symbol}: ${json?.s ?? 'bad response'}`);
    }
    const points = json.t.map((t: number, i: number) => [num(t) * 1000, num(json.c[i])] as [number, number])
      .filter(([ms, c]: [number, number]) => isNum(ms) && ms > 0 && ms <= to * 1000 && isNum(c) && c > 0);
    if (!points.length) throw new Error('Nobitex: empty price history');
    return points;
  } catch (e) {
    if (symbol.toUpperCase() === 'USDTIRT') return fetchWallexTetherHistory(days);
    throw e;
  }
}
