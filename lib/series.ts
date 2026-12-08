// Daily price series per asset: our own recorded closes, bridged backwards with the best available long history.
// Fallback chains mean one blocked source (e.g. Nobitex from Vercel) no longer leaves an asset with "1 day of data".
import { cachedSource } from '@/lib/sources/cache';
import { fetchCgDaily } from '@/lib/sources/coingecko';
import { tehranDate } from '@/lib/num';
import { fetchWallexTetherHistory } from '@/lib/sources/wallex';
import { fetchNobitexDaily } from '@/lib/sources/nobitex';
import { TGJU_SLUGS, fetchTgjuHistory, fetchTseIndexHistory, pairsFromDated, type DatedPairs } from '@/lib/sources/history';
import { dailyMap, loadDaily, pairsToMap, productMap, spliceSeries, type DailyStore } from '@/lib/history';
import type { AssetKey, RiskAssetKey, SourceStatus } from '@/lib/types';

const H12 = 12 * 3600;
const D10 = 10 * 24 * 3600;
const MIN_USEFUL = 30;

export interface SeriesInputs {
  daily: DailyStore;
  maps: {
    tgjuUsd: Map<string, number>;
    tgjuCoin: Map<string, number>;
    tgjuNim: Map<string, number>;
    tgjuRob: Map<string, number>;
    tgjuG18: Map<string, number>;
    tgjuOns: Map<string, number>;
    tgjuSilver: Map<string, number>;
    tgjuSilverOns: Map<string, number>;
    usdtUdf: Map<string, number>;
    paxg: Map<string, number>;
    btc: Map<string, number>;
    eth: Map<string, number>;
    tseIdx: Map<string, number>;
  };
  tseVia: string | null;
  usdtVia?: string | null;
  statuses: SourceStatus[];
}

export async function loadSeriesInputs(daily?: DailyStore): Promise<SeriesInputs> {
  const [usd, coin, nim, rob, g18, ons, silver, silverOns, udf, wallex, tgjuUsdt, paxg, btc, eth, tse, store] = await Promise.all([
    cachedSource<DatedPairs>('tgjuHistUsd', H12, () => fetchTgjuHistory(TGJU_SLUGS.usd), D10),
    cachedSource<DatedPairs>('tgjuHistCoin', H12, () => fetchTgjuHistory(TGJU_SLUGS.coin), D10),
    cachedSource<DatedPairs>('tgjuHistNim', H12, () => fetchTgjuHistory(TGJU_SLUGS.nim), D10),
    cachedSource<DatedPairs>('tgjuHistRob', H12, () => fetchTgjuHistory(TGJU_SLUGS.rob), D10),
    cachedSource<DatedPairs>('tgjuHistG18', H12, () => fetchTgjuHistory(TGJU_SLUGS.g18), D10),
    cachedSource<DatedPairs>('tgjuHistOns', H12, () => fetchTgjuHistory(TGJU_SLUGS.ons), D10),
    cachedSource<DatedPairs>('tgjuHistSilver', H12, () => fetchTgjuHistory(TGJU_SLUGS.silver), D10),
    cachedSource<DatedPairs>('tgjuHistSilverOns', H12, () => fetchTgjuHistory(TGJU_SLUGS.silverOns), D10),
    cachedSource<[number, number][]>('histUsdt', H12, () => fetchNobitexDaily('USDTIRT'), D10),
    cachedSource<[number, number][]>('histWallexUsdt', H12, fetchWallexTetherHistory, D10),
    cachedSource<DatedPairs>('tgjuHistUsdt', H12, () => fetchTgjuHistory(TGJU_SLUGS.usdt), D10),
    cachedSource<[number, number][]>('histPaxg', H12, () => fetchCgDaily('pax-gold'), D10),
    cachedSource<[number, number][]>('histBtc', H12, () => fetchCgDaily('bitcoin'), D10),
    cachedSource<[number, number][]>('histEth', H12, () => fetchCgDaily('ethereum'), D10),
    cachedSource('tseIndexHist', H12, fetchTseIndexHistory, D10,
      (cached, received) => (cached.pairs.at(-1)?.[0] ?? '') > (received.pairs.at(-1)?.[0] ?? '')),
    daily ? Promise.resolve(daily) : loadDaily(),
  ]);
  const lastDate = (map: Map<string, number>) => [...map.keys()].sort().at(-1) ?? null;
  const today = Date.parse(tehranDate());
  const historyStatus = (status: SourceStatus, map: Map<string, number>, provider?: string | null): SourceStatus => {
    const dataAsOf = lastDate(map);
    return { ...status, provider: provider ?? undefined, dataAsOf, stale: status.stale ||
      (!!dataAsOf && today - Date.parse(dataAsOf) > 7 * 86_400_000) };
  };
  const tetherSources = [
    { map: pairsToMap(udf.data), label: 'نوبیتکس', status: udf.status },
    { map: pairsToMap(wallex.data), label: 'والکس', status: wallex.status },
    { map: pairsFromDated(tgjuUsdt.data), label: 'TGJU', status: tgjuUsdt.status },
  ];
  const tether = selectTetherHistory(tetherSources, today);
  const maps = {
    tgjuUsd: pairsFromDated(usd.data),
    tgjuCoin: pairsFromDated(coin.data),
    tgjuNim: pairsFromDated(nim.data),
    tgjuRob: pairsFromDated(rob.data),
    tgjuG18: pairsFromDated(g18.data),
    tgjuOns: pairsFromDated(ons.data),
    tgjuSilver: pairsFromDated(silver.data),
    tgjuSilverOns: pairsFromDated(silverOns.data),
    usdtUdf: tether?.map ?? new Map<string, number>(),
    paxg: pairsToMap(paxg.data),
    btc: pairsToMap(btc.data),
    eth: pairsToMap(eth.data),
    tseIdx: pairsFromDated(tse.data?.pairs),
  };
  return {
    daily: store, maps,
    tseVia: tse.data?.via ?? null,
    usdtVia: tether?.label ?? null,
    statuses: [
      historyStatus(usd.status, maps.tgjuUsd),
      historyStatus(coin.status, maps.tgjuCoin),
      historyStatus(nim.status, maps.tgjuNim),
      historyStatus(rob.status, maps.tgjuRob),
      historyStatus(g18.status, maps.tgjuG18),
      historyStatus(ons.status, maps.tgjuOns),
      historyStatus(silver.status, maps.tgjuSilver),
      historyStatus(silverOns.status, maps.tgjuSilverOns),
      ...tetherSources.map((r) => historyStatus(r.status, r.map)),
      historyStatus(paxg.status, maps.paxg),
      historyStatus(btc.status, maps.btc),
      historyStatus(eth.status, maps.eth),
      historyStatus(tse.status, maps.tseIdx, tse.data?.via),
    ],
  };
}

interface Candidate {
  map: Map<string, number>;
  label: string;
}

export function selectTetherHistory<T extends Candidate>(sources: T[], today: number): T | undefined {
  const usable = sources.filter(({ map }) => map.size >= MIN_USEFUL).map((source) => ({
    source, last: Date.parse([...source.map.keys()].sort().at(-1) ?? ''),
  })).filter(({ last }) => Number.isFinite(last) && last <= today);
  return (usable.find(({ last }) => today - last <= 2 * 86_400_000)
    ?? usable.sort((a, b) => b.last - a.last)[0])?.source;
}

const first = (cands: Candidate[]): Candidate => cands.find((c) => c.map.size >= MIN_USEFUL) ?? { map: new Map(), label: '' };

export interface AssetSeries {
  dates: string[];
  prices: number[];
  basis: string; // human label of the long-history source
  reconstructed: boolean; // levels derived from a different instrument (e.g. PAXG × USDT)
}

export function buildSeries(inp: SeriesInputs, key: RiskAssetKey): AssetSeries {
  const m = inp.maps;
  const own = (k: AssetKey) => dailyMap(inp.daily, k);
  const usdLong = first([
    { map: m.tgjuUsd, label: 'TGJU' },
    { map: m.usdtUdf, label: `تتر ${inp.usdtVia ?? 'نوبیتکس'}` },
  ]);
  const goldIrr = first([
    { map: productMap(m.paxg, m.tgjuUsd), label: 'PAXG × دلار TGJU' },
    { map: productMap(m.paxg, m.usdtUdf), label: 'PAXG × تتر' },
  ]);
  let actual: Map<string, number>;
  let proxy: Candidate;
  let reconstructed = false;
  switch (key) {
    case 'usd':
      actual = own('usd');
      proxy = usdLong;
      reconstructed = proxy.label !== 'TGJU';
      break;
    case 'usdt':
      actual = own('usdt');
      proxy = first([
        { map: m.usdtUdf, label: inp.usdtVia ?? 'نوبیتکس' },
        { map: m.tgjuUsd, label: 'دلار TGJU' },
      ]);
      reconstructed = proxy.map === m.tgjuUsd;
      break;
    case 'g18':
      actual = own('g18');
      proxy = first([{ map: m.tgjuG18, label: 'TGJU' }, goldIrr]);
      reconstructed = proxy.label !== 'TGJU';
      break;
    case 'coin':
      actual = own('coin');
      proxy = first([{ map: m.tgjuCoin, label: 'TGJU' }, goldIrr]);
      reconstructed = proxy.label !== 'TGJU';
      break;
    // The fractional coins have their own TGJU history. Gold is only the fallback, and a poor one:
    // their premium over melt moves on its own (small coins carry the biggest and most variable
    // bubble in this market), so a gold-derived series would hide exactly what matters about them.
    case 'nim':
      actual = own('nim');
      proxy = first([{ map: m.tgjuNim, label: 'TGJU' }, goldIrr]);
      reconstructed = proxy.label !== 'TGJU';
      break;
    case 'rob':
      actual = own('rob');
      proxy = first([{ map: m.tgjuRob, label: 'TGJU' }, goldIrr]);
      reconstructed = proxy.label !== 'TGJU';
      break;
    case 'silver':
      actual = own('silver');
      proxy = first([
        { map: m.tgjuSilver, label: 'TGJU' },
        { map: productMap(m.tgjuSilverOns, usdLong.map), label: `انس نقره × ${usdLong.label}` },
      ]);
      reconstructed = proxy.label !== 'TGJU';
      break;
    case 'silverOns':
      actual = own('silverOns');
      proxy = { map: m.tgjuSilverOns, label: 'TGJU' };
      break;
    case 'ons':
      actual = own('ons');
      proxy = first([
        { map: m.tgjuOns, label: 'TGJU' },
        { map: m.paxg, label: 'PAXG' },
      ]);
      break;
    case 'btc':
      actual = own('btc');
      proxy = { map: m.btc, label: 'CoinGecko' };
      break;
    case 'eth':
      actual = own('eth');
      proxy = { map: m.eth, label: 'CoinGecko' };
      break;
    case 'tse':
      actual = own('tse');
      proxy = { map: m.tseIdx, label: inp.tseVia ?? '' };
      break;
    case 'btc_irt':
    default:
      actual = productMap(own('btc'), own('usdt'));
      proxy = { map: productMap(m.btc, usdLong.map), label: `BTC × ${usdLong.label}` };
      reconstructed = true;
  }
  const { dates, prices } = spliceSeries(actual, proxy.map);
  return { dates, prices, basis: proxy.map.size ? proxy.label : 'فقط داده ثبت‌شده در همین سایت', reconstructed };
}

/** Plain [date, price] series for an arbitrary CoinGecko id (altcoins). */
export async function coinSeries(id: string): Promise<{ dates: string[]; prices: number[]; status: SourceStatus }> {
  const r = await cachedSource<[number, number][]>(`histCg_${id}`, H12, () => fetchCgDaily(id), D10);
  const map = pairsToMap(r.data);
  const dates = [...map.keys()].sort();
  return { dates, prices: dates.map((d) => map.get(d)!), status: r.status };
}
