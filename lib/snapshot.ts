import { acquireLock } from '@/lib/lock';
import { cacheKv, storeMode } from '@/lib/store';
import { errMsg } from '@/lib/http';
import { clamp, fmtInt, fmtNum, fmtPct, fmtPrice, isNum, isTseSessionOpen, isTseTradingDay, rialToToman, tehranDate } from '@/lib/num';
import { buildMarketAnalysis, isRecentSource, metalValue, METALS, premiumPct, selectGoldOunce } from '@/lib/engine/market-analysis';
import { median } from '@/lib/engine/stats';
import { cachedSource } from '@/lib/sources/cache';
import { fetchTgjuSlim, parseTgju } from '@/lib/sources/tgju';
import { fetchGoldApi, fetchSilverOunce, hasRecentMetalTimestamp, parseGoldApi } from '@/lib/sources/goldapi';
import { fetchNobitexStats, fetchNobitexTradable, parseNobitex } from '@/lib/sources/nobitex';
import { fetchBrsGoldCurrency, fetchBrsIndex, fetchBrsSymbols, parseBrsIndex, parseBrsSymbols, parseBrsTetherRial, type TseSymbol } from '@/lib/sources/brsapi';
import { fetchDxyQuote } from '@/lib/sources/dxy';
import { fetchShakhesbanStocks } from '@/lib/sources/shakhesban';
import { fetchWallexMarkets } from '@/lib/sources/wallex';
import { fetchCgMarkets, type CgCoin } from '@/lib/sources/coingecko';
import { isoToJalaliLabel } from '@/lib/jalali';
import { ASSET_KEYS, dailyMap, lastClose, loadTse, saveDaily, saveTse, upsertDailyPoint, upsertTseDay } from '@/lib/history';
import { recordIntraday } from '@/lib/intraday';
import { buildSeries, coinSeries, loadSeriesInputs, type SeriesInputs } from '@/lib/series';
import { computeRisk } from '@/lib/engine/risk';
import { candidateSymbols, screenCrypto } from '@/lib/engine/crypto';
import { buildStockOpportunities, TSE_ADJUSTED_KEY, type AdjustedLevels } from '@/lib/engine/tse-opportunities';
import { screenTse } from '@/lib/engine/tse';
import { buildPortfolios } from '@/lib/engine/portfolio';
import { betaVs, buildScenario, returnCorrelation } from '@/lib/engine/scenario';
import type { AssetKey, AssetRisk, AssetScenario, BoardItem, CryptoRow, GoldRoute, Profile, RiskAssetKey, Snapshot, SourceStatus } from '@/lib/types';

const SNAP_KEY = 'snapshot:v2';
const LOCK_KEY = 'snapshot:lock';
// The last snapshot this server instance built or read (per warm instance): every client polls once a minute, and each
// poll used to read the 115 KB snapshot back from Redis. Redis now holds a copy for cold instances, written every 5 minutes.
const SNAP_SYNC_MS = 5 * 60_000;
const gs = globalThis as unknown as {
  __snapL1?: { snap: Snapshot; syncedAt: number };
  __snapInFlight?: Promise<Snapshot>;
};
const age = (s: Snapshot) => Date.now() - Date.parse(s.generatedAt);

export async function invalidateSnapshot() {
  gs.__snapL1 = undefined;
  await cacheKv.del(SNAP_KEY);
}

export async function getSnapshot(opts: { force?: boolean } = {}): Promise<Snapshot> {
  const ttl = Number(process.env.SNAPSHOT_TTL_SEC || 60) * 1000;
  const mem = gs.__snapL1?.snap ?? null;
  if (!opts.force && mem && age(mem) < ttl) return mem;
  // an instance that has nothing yet looks at the shared copy before building
  const shared = mem ? null : await cacheKv.get<Snapshot>(SNAP_KEY);
  const cached = [mem, shared].filter((x): x is Snapshot => !!x?.generatedAt).sort((a, b) => age(a) - age(b))[0] ?? null;
  if (!opts.force && cached && age(cached) < ttl) {
    gs.__snapL1 = { snap: cached, syncedAt: gs.__snapL1?.syncedAt ?? Date.now() };
    return cached;
  }
  // In-process singleflight: coalesce concurrent cold requests onto one buildSnapshot()
  if (!opts.force && gs.__snapInFlight) return gs.__snapInFlight;

  const lock = await acquireLock(cacheKv, LOCK_KEY, 45);
  if (!lock.acquired && cached) return cached;

  let run!: Promise<Snapshot>;
  run = (async (): Promise<Snapshot> => {
    try {
      const snap = await buildSnapshot();
      const syncedAt = gs.__snapL1?.syncedAt ?? 0;
      const sync = Date.now() - syncedAt >= SNAP_SYNC_MS;
      gs.__snapL1 = { snap, syncedAt: sync ? Date.now() : syncedAt };
      if (sync) await cacheKv.set(SNAP_KEY, snap, 7 * 24 * 3600);
      return snap;
    } catch (e) {
      if (cached) return cached;
      throw new Error(`snapshot build failed: ${errMsg(e)}`);
    } finally {
      await lock.release();
      if (gs.__snapInFlight === run) gs.__snapInFlight = undefined;
    }
  })();
  gs.__snapInFlight = run;
  return run;
}

/** Attach a short trend line to each board row from the history already loaded for the risk engine. */
function withSpark(items: BoardItem[], seriesByKey: Map<RiskAssetKey, { prices: number[] }>): BoardItem[] {
  const POINTS = 30;
  return items.map((it) => {
    const s = seriesByKey.get(it.key as RiskAssetKey);
    if (!s || s.prices.length < 8) return it;
    const tail = s.prices.slice(-90);
    // even downsample so every row draws a similar number of points regardless of history length
    const step = Math.max(1, Math.floor(tail.length / POINTS));
    const spark: number[] = [];
    for (let i = 0; i < tail.length; i += step) spark.push(it.unit === 'toman' ? rialToToman(tail[i]) : tail[i]);
    if (spark.length < 2) return it;
    return { ...it, spark };
  });
}

async function buildSnapshot(): Promise<Snapshot> {
  const now = new Date();
  // BrsApi free tier (TSETMC_AllSymbols / TSETMC_Index) caps at 100 req/day each:
  // 240 s in-session + 3600 s off-session ≈ 80 req/day worst case.
  const tseTtl = isTseSessionOpen(now) ? Number(process.env.TSE_SESSION_TTL_SEC || 240) : Number(process.env.TSE_OFFHOURS_TTL_SEC || 3600);

  const [tgjuR, goldR, silverR, nobR, wallexR, idxR, symR, gcR, cgR, memeR, dxyR, shakhesbanR, inputs, adjusted] = await Promise.all([
    cachedSource('tgju', 60, fetchTgjuSlim),
    cachedSource('goldapi', 60, fetchGoldApi),
    cachedSource('goldapiSilver', 120, fetchSilverOunce),
    cachedSource('nobitex', 60, fetchNobitexStats),
    cachedSource('wallex', 120, fetchWallexMarkets),
    cachedSource('brsIndex', tseTtl, fetchBrsIndex, 4 * 24 * 3600),
    cachedSource('brsSymbols', tseTtl, fetchBrsSymbols, 4 * 24 * 3600),
    cachedSource('brsGoldCurrency', 120, fetchBrsGoldCurrency, 4 * 24 * 3600), // USDT fallback when Nobitex is blocked
    cachedSource<CgCoin[]>('cgMarkets', 300, () => fetchCgMarkets(undefined, 250), 6 * 3600),
    cachedSource<CgCoin[]>('cgMemes', 300, () => fetchCgMarkets('meme-token', 120), 6 * 3600),
    cachedSource('dxy', 300, fetchDxyQuote, 4 * 24 * 3600),
    cachedSource('shakhesbanStocks', tseTtl, fetchShakhesbanStocks, 4 * 24 * 3600),
    loadSeriesInputs(),
    cacheKv.get<Record<string, AdjustedLevels>>(TSE_ADJUSTED_KEY),
  ]);

  const daily = inputs.daily;

  // ── live board ──
  const tg = parseTgju(tgjuR.data);
  const tgjuRecent = isRecentSource(tgjuR.status);
  const goldRecent = isRecentSource(goldR.status) &&
    (goldR.data?.updatedAt == null || hasRecentMetalTimestamp(goldR.data.updatedAt));
  const nobitexRecent = isRecentSource(nobR.status);
  const goldOunce = selectGoldOunce(parseGoldApi(goldR.data), tg.ons?.price, goldRecent, tgjuRecent);
  const ons = goldOunce.price;
  const nb = parseNobitex(nobR.data);
  const wallexRecent = isRecentSource(wallexR.status);
  const localCrypto = nobitexRecent && nb.usdtRls && (nb.btcRls || nb.ethRls) ? nb
    : wallexRecent && wallexR.data?.usdtRls ? wallexR.data : nobitexRecent && nb.usdtRls ? nb : null;
  const cryptoStatus = localCrypto === nb ? nobR.status : wallexR.status;
  const cryptoVenue = localCrypto === nb ? 'نوبیتکس' : localCrypto ? 'والکس' : undefined;
  const brsIdx = isRecentSource(idxR.status, tseTtl * 3) ? parseBrsIndex(idxR.data) : null;
  const idx = brsIdx ?? (tgjuRecent && tg.tse ? { value: tg.tse.price, changePct: tg.tse.changePct } : null);
  const brsSymbols = symR.data ? parseBrsSymbols(symR.data) : null;
  const brsSymbolsFresh = isRecentSource(symR.status, tseTtl * 3) && !!brsSymbols?.length;
  const shakhesbanFresh = isRecentSource(shakhesbanR.status, tseTtl * 3) && !!shakhesbanR.data?.length;
  const symbols = brsSymbolsFresh
    ? brsSymbols
    : shakhesbanFresh
      ? shakhesbanR.data!
      : brsSymbols?.length
        ? brsSymbols
        : shakhesbanR.data?.length
          ? shakhesbanR.data
          : null;

  const usdR = tg.usd?.price ?? null; // rial
  const brsTether = isRecentSource(gcR.status) ? parseBrsTetherRial(gcR.data, usdR) : null;
  const tether = localCrypto?.usdtRls ?? brsTether;
  const tetherVenue = localCrypto ? cryptoVenue : brsTether ? 'BrsApi' : null;
  const usdtR = tether?.price ?? null;
  const usdtChangePct = tether?.changePct ?? null;
  const useGoldApiSilver = isRecentSource(silverR.status) && hasRecentMetalTimestamp(silverR.data?.updatedAt);
  const silverOns = useGoldApiSilver ? silverR.data!.price : tg.silverOns?.price ?? null;
  const silverRecent = useGoldApiSilver || tgjuRecent;
  const currentMetalQuotes = { coin: tg.coin, nim: tg.nim, rob: tg.rob, g18: tg.g18, silver: tg.silver };
  const metal = METALS.map((m) => {
    const intrinsic = metalValue(m.ounce === 'ons' ? ons : silverOns, usdR, m.grams);
    const referenceRecent = m.ounce === 'ons' ? goldOunce.fresh : silverRecent;
    return { ...m, intrinsic: tgjuRecent && referenceRecent ? intrinsic : null, q: currentMetalQuotes[m.key] };
  });
  const [coin, nim, rob, g18] = metal;
  const [coinIntrinsic, nimIntrinsic, robIntrinsic, g18Intrinsic, silverIntrinsic] = metal.map((m) => m.intrinsic);
  const [coinBubblePct, nimBubblePct, robBubblePct, g18BubblePct, silverBubblePct] =
    metal.map((m) => premiumPct(m.q?.price, m.intrinsic));
  const usdtPremiumPct = tgjuRecent && isNum(usdtR) && isNum(usdR) ? (usdtR / usdR - 1) * 100 : null;

  /**
   * The same question every gold buyer in Iran actually has: of the things on this board, which
   * one gets me a gram of gold for the least money? Prices alone cannot answer it — a quarter
   * coin is "cheaper" than a full one and usually the worse deal. Dividing each instrument by
   * the pure gold it contains puts them on one axis.
   */
  const goldRoutes: GoldRoute[] = [coin, nim, rob, g18]
    .flatMap(({ key, label, q, grams, intrinsic }) => q
      ? [{ key, label, tomanPerGram: rialToToman(q.price) / grams, premiumPct: premiumPct(q.price, intrinsic), vsBestPct: 0 }]
      : [])
    .sort((a, b) => a.tomanPerGram - b.tomanPerGram);
  if (goldRoutes.length) {
    const best = goldRoutes[0].tomanPerGram;
    for (const r of goldRoutes) r.vsBestPct = (r.tomanPerGram / best - 1) * 100;
  }
  const cgFind = (id: string) => cgR.data?.find((c) => c.id === id);
  const btcUsd = cgFind('bitcoin')?.current_price ?? localCrypto?.btcUsdt?.price ?? null;
  const ethUsd = cgFind('ethereum')?.current_price ?? localCrypto?.ethUsdt?.price ?? null;

  const items: BoardItem[] = [
    { key: 'usd', label: 'دلار آزاد', price: rialToToman(usdR) || null, unit: 'toman', changePct: tg.usd?.changePct ?? null },
    { key: 'usdt', label: 'تتر', price: rialToToman(usdtR) || null, unit: 'toman', changePct: usdtChangePct, note: tetherVenue ? [tetherVenue, isNum(usdtPremiumPct) ? `فاصله از دلار ${fmtPct(usdtPremiumPct)}` : null].filter(Boolean).join(' · ') : undefined },
    { key: 'coin', label: 'سکه امامی', price: rialToToman(tg.coin?.price) || null, unit: 'toman', changePct: tg.coin?.changePct ?? null, note: isNum(coinBubblePct) ? `حباب ${fmtPct(coinBubblePct, 1, false)}` : undefined },
    { key: 'nim', label: 'نیم سکه', price: rialToToman(tg.nim?.price) || null, unit: 'toman', changePct: tg.nim?.changePct ?? null, note: isNum(nimBubblePct) ? `حباب ${fmtPct(nimBubblePct, 1, false)}` : undefined },
    { key: 'rob', label: 'ربع سکه', price: rialToToman(tg.rob?.price) || null, unit: 'toman', changePct: tg.rob?.changePct ?? null, note: isNum(robBubblePct) ? `حباب ${fmtPct(robBubblePct, 1, false)}` : undefined },
    { key: 'g18', label: 'طلای ۱۸ عیار (گرم)', price: rialToToman(tg.g18?.price) || null, unit: 'toman', changePct: tg.g18?.changePct ?? null, note: isNum(g18BubblePct) ? `حباب ${fmtPct(g18BubblePct, 1, false)}` : undefined },
    { key: 'silver', label: 'نقره ۹۹۹ (گرم)', price: rialToToman(tg.silver?.price) || null, unit: 'toman', changePct: tg.silver?.changePct ?? null, note: isNum(silverBubblePct) ? `حباب ${fmtPct(silverBubblePct, 1, false)}` : undefined },
    { key: 'ons', label: 'انس جهانی طلا', price: ons, unit: 'usd', changePct: goldOunce.source === 'Gold API' ? null : (tg.ons?.changePct ?? null) },
    { key: 'silverOns', label: 'انس جهانی نقره', price: silverOns, unit: 'usd', changePct: useGoldApiSilver ? null : tg.silverOns?.changePct ?? null, note: useGoldApiSilver ? 'Gold API' : undefined },
    { key: 'btc', label: 'بیت‌کوین', price: btcUsd, unit: 'usd', changePct: cgFind('bitcoin')?.price_change_percentage_24h_in_currency ?? localCrypto?.btcUsdt?.changePct ?? null },
    { key: 'eth', label: 'اتریوم', price: ethUsd, unit: 'usd', changePct: cgFind('ethereum')?.price_change_percentage_24h_in_currency ?? localCrypto?.ethUsdt?.changePct ?? null },
    { key: 'tse', label: 'شاخص کل بورس', price: idx?.value ?? null, unit: 'point', changePct: idx?.changePct ?? null },
    { key: 'oilBrent', label: 'نفت برنت', price: tg.oilBrent?.price ?? null, unit: 'usd', changePct: tg.oilBrent?.changePct ?? null },
    { key: 'dxy', label: 'قدرت دلار (DXY)', price: tg.dxy?.price ?? dxyR.data?.price ?? null, unit: 'point', changePct: tg.dxy?.changePct ?? dxyR.data?.changePct ?? null },
  ];

  // ── rolling history (daily every 10 min at most, TSE symbols every 20 min, intraday every 10 min) ──
  const today = tehranDate(now);
  const livePoint = {
    usd: usdR, usdt: usdtR, g18: tg.g18?.price, coin: tg.coin?.price,
    nim: tg.nim?.price, rob: tg.rob?.price, silver: tg.silver?.price, silverOns,
    ons, btc: btcUsd, eth: ethUsd,
    tse: isTseTradingDay(now) ? idx?.value : null,
  };
  const capture = (label: string, status: SourceStatus, recent: boolean) => ({
    label, recent,
    receivedAt: isNum(status.ageSec) ? new Date(now.getTime() - status.ageSec * 1000).toISOString() : null,
  });
  const freshMetalPoint = {
    usd: tgjuRecent ? usdR : null,
    coin: tgjuRecent ? tg.coin?.price : null, nim: tgjuRecent ? tg.nim?.price : null,
    rob: tgjuRecent ? tg.rob?.price : null, g18: tgjuRecent ? tg.g18?.price : null,
    silver: tgjuRecent ? tg.silver?.price : null, silverOns: silverRecent ? silverOns : null,
    ons: goldOunce.fresh ? ons : null,
  };
  const analysis = buildMarketAnalysis(today, daily, {
    ...freshMetalPoint, usdt: localCrypto?.usdtRls?.price,
  }, [
    capture('TGJU', tgjuR.status, tgjuRecent),
    ...(goldOunce.source === 'Gold API' ? [capture('Gold API', goldR.status, goldRecent)] : []),
    ...(useGoldApiSilver ? [capture('Gold API (نقره)', silverR.status, true)] : []),
    ...(cryptoVenue ? [capture(cryptoVenue, cryptoStatus, true)] : []),
  ], [
    { key: 'btc', tomanPairRial: localCrypto?.btcRls?.price, usdtPair: localCrypto?.btcUsdt?.price },
    { key: 'eth', tomanPairRial: localCrypto?.ethRls?.price, usdtPair: localCrypto?.ethUsdt?.price },
  ]);
  if (cryptoVenue) analysis.cryptoVenue = cryptoVenue;
  upsertDailyPoint(daily, today, { ...livePoint, ...freshMetalPoint });
  // No live quote (Friday, a holiday, a source that is down): show the last close on record, dated,
  // instead of an empty row — the finance book values holdings with it too (lib/finance/prices.ts).
  for (const it of items) {
    if (isNum(it.price) && it.price > 0) continue;
    if (!(ASSET_KEYS as string[]).includes(it.key)) continue;
    const lc = lastClose(daily, it.key as AssetKey, today);
    if (!lc) continue;
    it.price = it.unit === 'toman' ? rialToToman(lc.value) : lc.value;
    it.changePct = null;
    it.asOf = lc.date;
    it.note = `آخرین قیمت ثبت‌شده، ${isoToJalaliLabel(lc.date)}`;
  }
  const lastDailyWrite = (await cacheKv.get<number>('hist:daily:lastWrite')) ?? 0;
  if (Date.now() - lastDailyWrite > 10 * 60 * 1000) {
    await saveDaily(daily);
    await cacheKv.set('hist:daily:lastWrite', Date.now());
  }
  const cgRecent = isRecentSource(cgR.status, 900);
  const freshIntraday = {
    ...freshMetalPoint,
    usdt: tether ? usdtR : null,
    btc: cgRecent || localCrypto ? btcUsd : null,
    eth: cgRecent || localCrypto ? ethUsd : null,
    tse: isTseSessionOpen(now) ? idx?.value : null,
  };
  await recordIntraday(now.getTime(), freshIntraday);

  const tseStore = await loadTse();
  if (symbols && isTseTradingDay(now)) {
    const lastTseWrite = (await cacheKv.get<number>('hist:tse:lastWrite')) ?? 0;
    if (Date.now() - lastTseWrite > 20 * 60 * 1000 && upsertTseDay(tseStore, today, symbols)) {
      await saveTse(tseStore);
      await cacheKv.set('hist:tse:lastWrite', Date.now());
    }
  }

  // ── long histories + risk ──
  const indexItem = items.find((item) => item.key === 'tse')!;
  const lastIndexDate = [...inputs.maps.tseIdx.keys()].sort().at(-1);
  if (!idx && lastIndexDate && (!indexItem.asOf || lastIndexDate >= indexItem.asOf)) {
    indexItem.price = inputs.maps.tseIdx.get(lastIndexDate) ?? null;
    indexItem.asOf = lastIndexDate;
    indexItem.note = `پایانی ${inputs.tseVia ?? ''}، ${isoToJalaliLabel(lastIndexDate)}`;
  }
  // Reuse already-normalized board prices (already converted to Toman with lastClose fallback) so
  // scenario anchors never fall back to raw Rial series (prevents 10x scenario target inflation).
  const itemPrice = (k: string) => items.find((x) => x.key === k)?.price ?? null;
  const defs: { key: RiskAssetKey; label: string; unit: AssetRisk['unit']; price: number | null; addOn?: number; hidden?: boolean }[] = [
    { key: 'usd', label: 'دلار آزاد', unit: 'toman', price: itemPrice('usd') },
    { key: 'usdt', label: 'تتر', unit: 'toman', price: itemPrice('usdt') },
    { key: 'g18', label: 'طلای ۱۸', unit: 'toman', price: itemPrice('g18'), addOn: isNum(g18BubblePct) ? clamp(g18BubblePct * 1.5, -8, 12) : 0 },
    { key: 'coin', label: 'سکه امامی', unit: 'toman', price: itemPrice('coin'), addOn: isNum(coinBubblePct) ? clamp(coinBubblePct * 1.5, -10, 15) : 0 },
    { key: 'nim', label: 'نیم سکه', unit: 'toman', price: itemPrice('nim'), addOn: isNum(nimBubblePct) ? clamp(nimBubblePct * 1.5, -10, 18) : 0 },
    { key: 'rob', label: 'ربع سکه', unit: 'toman', price: itemPrice('rob'), addOn: isNum(robBubblePct) ? clamp(robBubblePct * 1.5, -10, 22) : 0 },
    { key: 'silver', label: 'نقره ۹۹۹', unit: 'toman', price: itemPrice('silver'), addOn: isNum(silverBubblePct) ? clamp(silverBubblePct * 1.5, -8, 12) : 0 },
    { key: 'ons', label: 'انس جهانی طلا', unit: 'usd', price: itemPrice('ons') },
    { key: 'silverOns', label: 'انس جهانی نقره', unit: 'usd', price: itemPrice('silverOns') },
    { key: 'btc', label: 'بیت‌کوین', unit: 'usd', price: itemPrice('btc') },
    { key: 'eth', label: 'اتریوم', unit: 'usd', price: itemPrice('eth') },
    { key: 'tse', label: 'شاخص کل بورس', unit: 'point', price: itemPrice('tse') },
    { key: 'btc_irt', label: 'بیت‌کوین (تومانی)', unit: 'toman', price: null, hidden: true },
  ];
  const seriesByKey = new Map(defs.map((d) => [d.key, buildSeries(inputs, d.key)]));
  const risk: AssetRisk[] = defs.map((d) => {
    const { dates, prices, basis } = seriesByKey.get(d.key)!;
    const { horizons, annualVolPct } = computeRisk(dates, prices, d.addOn ?? 0);
    return { key: d.key, label: d.label, unit: d.unit, price: d.price, points: prices.length, firstDate: dates[0] ?? null, annualVolPct, horizons, hidden: d.hidden, basis };
  });

  // ── crypto screen ──
  const cands = candidateSymbols(cgR.data, memeR.data);
  const tradR = cands.length
    ? await cachedSource<string[]>('nobitexScreen', 1800, () => fetchNobitexTradable(cands), 3 * 24 * 3600)
    : { data: null, status: null };
  const crypto = screenCrypto(
    cgR.data, memeR.data,
    tradR.data && tradR.status?.ok && !tradR.status.stale ? new Set(tradR.data) : null,
    wallexRecent && wallexR.data ? new Set(wallexR.data.tradable) : null,
  );

  // ── TSE screen ──
  const tseSeries = seriesByKey.get('tse')!;
  const symAge = isRecentSource(symR.status) && brsSymbols?.length
    ? symR.status.ageSec
    : isRecentSource(shakhesbanR.status)
      ? shakhesbanR.status.ageSec
      : null;
  const stocks = {
    ...screenTse(symbols, tseStore, tseSeries.prices),
    opportunities: buildStockOpportunities(symbols, adjusted, now, symAge),
  };

  // ── scenarios ──
  const scenarios = await buildScenarios({
    inputs, seriesByKey, defs, crypto: crypto.coins, symbols, usdR, usdtPremiumPct,
    coinBubblePct, g18BubblePct, nimBubblePct, robBubblePct, silverBubblePct,
    g18Intrinsic, coinIntrinsic, nimIntrinsic, robIntrinsic, silverIntrinsic,
  });

  const defaultProfile = (['conservative', 'balanced', 'aggressive'].includes(process.env.DEFAULT_RISK_PROFILE ?? '')
    ? process.env.DEFAULT_RISK_PROFILE
    : 'balanced') as Profile;

  const sources: SourceStatus[] = [
    tgjuR.status,
    { ...goldR.status, stale: goldR.status.stale || !goldRecent },
    { ...silverR.status, stale: silverR.status.stale || !useGoldApiSilver },
    ...[nobR, wallexR, idxR, symR, gcR, shakhesbanR, dxyR, cgR, memeR].map((r) => r.status),
    ...inputs.statuses,
  ];
  if (tradR.status) sources.push(tradR.status);

  return {
    version: 2,
    generatedAt: now.toISOString(),
    storeMode,
    sources,
    live: { items: withSpark(items, seriesByKey), analysis, goldRoutes, coinBubblePct, g18BubblePct, nimBubblePct, robBubblePct, silverBubblePct, usdtPremiumPct },
    risk,
    crypto: {
      ...crypto,
      note: 'غربال مومنتوم و توجه بازار در ۷ روز اخیر، نه پیش‌بینی قیمت. قدرت پیش‌بینی چنین رتبه‌بندی‌هایی به‌ویژه برای میم‌کوین‌ها ضعیف و ناپایدار است.',
    },
    stocks,
    scenarios: {
      assets: scenarios,
      note: 'بدترین سناریو یعنی فقط در ۵٪ حالت‌ها قیمت از آن پایین‌تر می‌رود و بهترین سناریو یعنی فقط در ۵٪ حالت‌ها بالاتر. رویدادهای کاملاً پیش‌بینی‌نشده (جنگ، تغییر ناگهانی سیاست ارزی) می‌توانند قیمت را بیرون از این بازه ببرند.',
    },
    portfolios: buildPortfolios(
      risk,
      { items, goldRoutes, coinBubblePct, g18BubblePct, nimBubblePct, robBubblePct, silverBubblePct, usdtPremiumPct },
      crypto.coins,
      new Map([...seriesByKey].map(([k, s]) => [k, { dates: s.dates, prices: s.prices }])),
    ),

    defaultProfile,
  };
}

interface ScenarioCtx {
  inputs: SeriesInputs;
  seriesByKey: Map<RiskAssetKey, ReturnType<typeof buildSeries>>;
  defs: { key: RiskAssetKey; label: string; unit: AssetRisk['unit']; price: number | null }[];
  crypto: CryptoRow[];
  symbols: TseSymbol[] | null;
  usdR: number | null;
  usdtPremiumPct: number | null;
  coinBubblePct: number | null;
  g18BubblePct: number | null;
  nimBubblePct: number | null;
  robBubblePct: number | null;
  silverBubblePct: number | null;
  g18Intrinsic: number | null;
  coinIntrinsic: number | null;
  nimIntrinsic: number | null;
  robIntrinsic: number | null;
  silverIntrinsic: number | null;
}

const mapOf = (s: { dates: string[]; prices: number[] }) => new Map(s.dates.map((d, i) => [d, s.prices[i]]));

async function buildScenarios(c: ScenarioCtx): Promise<AssetScenario[]> {
  const S = (k: RiskAssetKey) => c.seriesByKey.get(k)!;
  const def = (k: RiskAssetKey) => c.defs.find((d) => d.key === k)!;
  const corr = (a: RiskAssetKey, b: RiskAssetKey) => returnCorrelation(mapOf(S(a)), mapOf(S(b)), 20);
  const corrTxt = (r: number | null, what: string) =>
    isNum(r) ? `همبستگی بازده ماهانه با ${what}: ${fmtPct(r * 100, 0)} (۱۰۰٪ یعنی کاملاً هم‌جهت، صفر یعنی بی‌ارتباط).` : null;
  const lines = (...xs: (string | null | false | undefined)[]) => xs.filter((x): x is string => !!x);

  const out: AssetScenario[] = [];
  const core = (key: RiskAssetKey, group: AssetScenario['group'], context: string[], bubblePct?: number | null) => {
    const s = S(key);
    const d = def(key);
    out.push(buildScenario({ key, label: d.label, unit: d.unit, group, price: d.price, dates: s.dates, prices: s.prices, basis: s.basis, reconstructed: s.reconstructed, bubblePct, context }));
  };

  core('usd', 'fx', lines(
    'دلار آزاد به اخبار سیاسی، مذاکرات و انتظار تورمی حساس است و معمولاً «پله‌ای» جهش می‌کند؛ اصلاح دُم پهن برای همین است.',
    isNum(c.usdtPremiumPct) && `فاصله تتر با دلار آزاد ${fmtPct(c.usdtPremiumPct)} است؛ پرمیوم مثبت معمولاً نشانه تقاضای بیشتر برای ارز است.`,
  ));
  core('g18', 'gold', lines(
    'قیمت طلای ۱۸ عیار ≈ انس جهانی × دلار آزاد × ۰٫۷۵ ÷ ۳۱٫۱؛ پس سناریوی آن ترکیبی از سناریوی انس و دلار است.',
    isNum(c.g18Intrinsic) && `ارزش ذاتی امروز بر همین پایه: ${fmtPrice(rialToToman(c.g18Intrinsic))} تومان (حباب ${fmtPct(c.g18BubblePct, 1)}).`,
    corrTxt(corr('g18', 'usd'), 'دلار'),
  ), c.g18BubblePct);
  core('coin', 'gold', lines(
    isNum(c.coinIntrinsic) && `ارزش ذاتی سکه (۷٫۳۲ گرم طلای خالص): ${fmtPrice(rialToToman(c.coinIntrinsic))} تومان؛ حباب ${fmtPct(c.coinBubblePct, 1)}. حباب بالا در بازار آرام معمولاً کم می‌شود.`,
  ), c.coinBubblePct);

  // The fractional coins are the same metal with a different premium. Saying so explicitly is the
  // useful part: their bubble is almost always the larger one, so the "cheap" small coin is the
  // expensive way to buy gold — and the gap is the thing to compare, not the price.
  const smallCoin = (key: RiskAssetKey, label: string, grams: string, intrinsic: number | null, bub: number | null) =>
    core(key, 'gold', lines(
      isNum(intrinsic) && `ارزش ذاتی ${label} (${grams} گرم طلای خالص): ${fmtPrice(rialToToman(intrinsic))} تومان؛ حباب ${fmtPct(bub, 1)}.`,
      isNum(bub) && isNum(c.coinBubblePct) && Math.abs(bub - c.coinBubblePct) > 1
        ? bub > c.coinBubblePct
          ? `حباب این سکه ${fmtPct(bub - c.coinBubblePct, 1, false)} واحد درصد بیشتر از سکه امامی است؛ یعنی برای همان مقدار طلا گران‌تر تمام می‌شود. سکه‌های خرد معمولاً همین‌طورند چون تقاضای خرد و هدیه دارند.`
          : `حباب این سکه ${fmtPct(c.coinBubblePct - bub, 1, false)} واحد درصد کمتر از سکه امامی است — وضعیت غیرمعمولی که معمولاً دوام نمی‌آورد.`
        : null,
      'نقدشوندگی سکه خرد از سکه تمام کمتر است و موقع فروش، فاصله خرید و فروش بیشتری می‌پردازید.',
    ), bub);
  smallCoin('nim', 'نیم سکه', '۳٫۶۶', c.nimIntrinsic, c.nimBubblePct);
  smallCoin('rob', 'ربع سکه', '۱٫۸۳', c.robIntrinsic, c.robBubblePct);

  core('ons', 'gold', lines(
    'انس جهانی دلاری است و به نرخ بهره آمریکا، قدرت دلار جهانی و خرید بانک‌های مرکزی حساس است؛ نوسانش معمولاً از دارایی‌های ریالی و کریپتو کمتر است.',
  ));
  core('silver', 'gold', lines(
    isNum(c.silverIntrinsic) && `ارزش ذاتی هر گرم نقره ۹۹۹ بر پایه انس جهانی و دلار آزاد: ${fmtPrice(rialToToman(c.silverIntrinsic))} تومان؛ حباب ${fmtPct(c.silverBubblePct, 1)}.`,
    'نقره هم فلز گران‌بهاست و هم کالای صنعتی، پس علاوه بر تقاضای سرمایه‌ای به چرخه صنعت هم وابسته است؛ به همین دلیل نوسانش معمولاً از طلا بیشتر است.',
    corrTxt(corr('silver', 'g18'), 'طلای ۱۸'),
  ), c.silverBubblePct);
  core('silverOns', 'gold', lines(
    'انس جهانی نقره دلاری است. نسبت طلا به نقره (اونس طلا ÷ اونس نقره) شاخصی است که معامله‌گران فلزات برای سنجش ارزانی نسبی نقره به کار می‌برند.',
  ));

  const btcS = S('btc');
  const btcRet = btcS.prices.slice(-366);
  let bigDays = 0;
  for (let i = 1; i < btcRet.length; i++) if (Math.abs(btcRet[i] / btcRet[i - 1] - 1) > 0.05) bigDays++;
  core('btc', 'crypto', lines(
    btcRet.length > 100 && `در سال گذشته ${fmtInt(bigDays)} روز حرکت روزانه بیش از ۵٪ داشته؛ کریپتو ۲۴ ساعته و بدون دامنه نوسان معامله می‌شود.`,
    'بیت‌کوین با اشتهای ریسک جهانی و ورود/خروج صندوق‌های ETF هم‌جهت است.',
  ));

  // TSE — breadth, flows, valuation and sectors from today's full symbol list
  const liquid = (c.symbols ?? []).filter((s) => s.tno > 0 && s.tval >= Number(process.env.TSE_MIN_TVAL || 5e9));
  const breadth = liquid.length ? (liquid.filter((s) => (s.lastChgPct ?? s.chgPct ?? 0) > 0).length / liquid.length) * 100 : null;
  const flowToman = liquid.some((s) => s.netRealFlow !== null) ? liquid.reduce((a, s) => a + (s.netRealFlow ?? 0), 0) / 10 : null;
  const pes = liquid.map((s) => s.pe).filter((p): p is number => isNum(p) && p > 0 && p < 200);
  const sectorVal = new Map<string, number>();
  for (const s of liquid) if (s.sector) sectorVal.set(s.sector, (sectorVal.get(s.sector) ?? 0) + s.tval);
  const topSectors = [...sectorVal.entries()].sort((a, b) => b[1] - a[1]).slice(0, 3).map(([n]) => n);
  core('tse', 'tse', lines(
    isNum(breadth) && `عرض بازار: در آخرین جلسه ${fmtPct(breadth, 0, false)} نمادهای پرمعامله مثبت بودند (بالای ۶۰٪ = بازار همه‌جانبه صعودی، زیر ۴۰٪ = فشار فروش گسترده).`,
    isNum(flowToman) && `برآیند پول حقیقی: ${flowToman >= 0 ? 'ورود' : 'خروج'} ${fmtPrice(Math.abs(flowToman) / 1e9)} میلیارد تومان؛ خروج پایدار پول حقیقی معمولاً پیش‌درآمد ضعف شاخص است.`,
    pes.length >= 20 && `میانه P/E نمادهای پرمعامله ${fmtNum(median(pes), 1)} است؛ P/E پایین‌تر یعنی سهام نسبت به سودشان ارزان‌ترند و فضای افت محدودتر است.`,
    topSectors.length > 0 && `بیشترین ارزش معاملات در صنایع: ${topSectors.join('، ')}.`,
    corrTxt(corr('tse', 'usd'), 'دلار آزاد'),
    'بورس تهران دامنه نوسان روزانه و صف خرید/فروش دارد؛ به همین دلیل حرکت‌ها چندروزه ادامه پیدا می‌کند و در افق‌های بلند نوسان بزرگ‌تر محاسبه شده.',
  ));

  // three strongest altcoins from the weekly screen
  const btcMap = mapOf(btcS);
  const alts = c.crypto.filter((x) => !['BTC', 'ETH', 'WBTC', 'STETH'].includes(x.symbol) && x.mcap >= 1e9).slice(0, 3);
  const altSeries = await Promise.all(alts.map((a) => coinSeries(a.id).catch(() => null)));
  alts.forEach((a, i) => {
    const s = altSeries[i];
    const bv = s ? betaVs(new Map(s.dates.map((d, j) => [d, s.prices[j]])), btcMap) : null;
    out.push(
      buildScenario({
        key: `alt:${a.id}`,
        label: a.name,
        symbol: a.symbol,
        unit: 'usd',
        group: 'alt',
        price: a.price,
        dates: s?.dates ?? [],
        prices: s?.prices ?? [],
        basis: 'CoinGecko',
        context: lines(
          `رتبه ${fmtInt(a.rank)} در غربال هفتگی کوین‌ها با امتیاز ${fmtInt(a.score)}: ${a.reasons.join('؛ ')}.`,
          bv && `بتای روزانه نسبت به بیت‌کوین ${fmtPrice(bv.beta)} و نوسانش ${fmtPrice(bv.volRatio)} برابر بیت‌کوین است؛ یعنی اگر بیت‌کوین ۱۰٪ افت کند، این کوین به‌طور میانگین حدود ${fmtPct(bv.beta * 10, 0, false)} افت می‌کند.`,
          'آلت‌کوین‌ها در بازار نزولی معمولاً سریع‌تر و عمیق‌تر از بیت‌کوین افت می‌کنند؛ حجم این بخش را کوچک نگه دارید.',
        ),
      }),
    );
  });
  return out;
}
