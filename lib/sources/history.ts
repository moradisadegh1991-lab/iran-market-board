// Long daily histories that are reachable from Vercel (Nobitex UDF is blocked there).
//  • TGJU "summary-table-data": rows [open, low, high, close, change, change%, 'YYYY/MM/DD', jalali], newest first, rial (ons: USD)
//  • TSE total index: TSETMC CDN first, TGJU as a dated fallback
import { fetchJson } from '@/lib/http';
import { isNum, num, tehranDate } from '@/lib/num';

export type DatedPairs = [string, number][]; // ['YYYY-MM-DD', value] ascending

const KEEP_DAYS = 460;

const validDate = (d: string) => {
  const ms = /^20\d{2}-\d{2}-\d{2}$/.test(d) ? Date.parse(d) : NaN;
  return Number.isFinite(ms) && new Date(ms).toISOString().slice(0, 10) === d;
};

function tidy(pairs: DatedPairs, keep = KEEP_DAYS): DatedPairs {
  const today = tehranDate();
  const m = new Map<string, number>();
  for (const [d, v] of pairs) if (d <= today && validDate(d) && isNum(v) && v > 0) m.set(d, v);
  return [...m.entries()].sort((a, b) => (a[0] < b[0] ? -1 : 1)).slice(-keep);
}

export const TGJU_SLUGS = {
  usd: 'price_dollar_rl',
  usdt: 'crypto-tether-irr',
  tse: 'bourse',
  coin: 'sekee',
  nim: 'nim',
  rob: 'rob',
  g18: 'geram18',
  ons: 'ons',
  silver: 'silver_999', // rial per gram of 999 silver
  silverOns: 'silver', // USD per ounce
} as const;

export async function fetchTgjuHistory(slug: string, full = false, timeoutMs = 20_000, retries = 1): Promise<DatedPairs> {
  const json = await fetchJson(`https://api.tgju.org/v1/market/indicator/summary-table-data/${slug}`, { timeoutMs, retries });
  const rows: unknown[] = Array.isArray(json?.data) ? json.data : [];
  const out: DatedPairs = [];
  for (const row of rows) {
    if (!Array.isArray(row) || row.length < 7) continue;
    const close = num(String(row[3]).replace(/<[^>]+>/g, ''));
    const g = String(row[6]).replace(/<[^>]+>/g, '').trim(); // 2023/12/14
    const m = /^(\d{4})\/(\d{1,2})\/(\d{1,2})$/.exec(g);
    if (!m || !isNum(close)) continue;
    out.push([`${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}`, close]);
  }

  // `full`: every row TGJU has (since 2011 for the dollar) — for scoring a method on the past
  // (lib/engine/forecast.ts), not for the board, which keeps the last KEEP_DAYS
  const pairs = tidy(out, full ? Infinity : KEEP_DAYS);
  if (pairs.length < 10) throw new Error(`TGJU ${slug}: ${pairs.length} valid dates`);
  return pairs;
}

const dEvenToIso = (d: unknown) => {
  const s = String(d ?? '');
  return /^\d{8}$/.test(s) ? `${s.slice(0, 4)}-${s.slice(4, 6)}-${s.slice(6, 8)}` : '';
};

/** TEDPIX only. TGJU's «شاخص کل» is a dated fallback for the TSETMC series. */
export async function fetchTseIndexHistory(): Promise<{ pairs: DatedPairs; via: string }> {
  let primary: { pairs: DatedPairs; via: string } | null = null;
  let primaryError = '';
  try {
    const json = await fetchJson('https://cdn.tsetmc.com/api/Index/GetIndexB2History/32097828799138957', { timeoutMs: 7500, retries: 0 });
    const rows: any[] = Array.isArray(json?.indexB2) ? json.indexB2 : [];
    const pairs = tidy(rows.map((r) => [dEvenToIso(r.dEven), num(r.xNivInuClMresIbs)] as [string, number]));
    if (pairs.length >= 10) primary = { pairs, via: 'TSETMC' };
    else primaryError = 'TSETMC: insufficient index history';
  } catch (e) {
    primaryError = `TSETMC: ${e instanceof Error ? e.message : e}`;
  }
  const last = primary?.pairs.at(-1)?.[0];
  if (last && Date.parse(tehranDate()) - Date.parse(last) <= 7 * 86_400_000) return primary!;
  try {
    const pairs = await fetchTgjuHistory(TGJU_SLUGS.tse, false, 8500, 0);
    if (!last || pairs.at(-1)![0] > last) return { pairs, via: 'TGJU' };
  } catch (e) {
    if (!primary) throw new Error(`${primaryError} | TGJU: ${e instanceof Error ? e.message : e}`);
  }
  return primary!;
}

export function pairsFromDated(p: DatedPairs | null | undefined): Map<string, number> {
  return new Map((p ?? []).filter(([, v]) => isNum(v) && v > 0));
}
