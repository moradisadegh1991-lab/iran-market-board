import { isNum, rialToToman } from '../num';
import type { AssetKey, MarketAnalysis, SourceStatus } from '../types';

type Quote = number | null | undefined;
type History = { dates: string[]; series: Partial<Record<AssetKey, Quote[]>> };

export const TROY_OUNCE_GRAMS = 31.1035;
export const METALS = [
  { key: 'coin', label: 'سکه امامی', grams: 7.3224, ounce: 'ons' },
  { key: 'nim', label: 'نیم‌سکه', grams: 3.6612, ounce: 'ons' },
  { key: 'rob', label: 'ربع‌سکه', grams: 1.8306, ounce: 'ons' },
  { key: 'g18', label: 'طلای ۱۸ عیار (گرم)', grams: 0.75, ounce: 'ons' },
  { key: 'silver', label: 'نقرهٔ ۹۹۹ (گرم)', grams: 0.999, ounce: 'silverOns' },
] as const;

const positive = (x: Quote): x is number => isNum(x) && x > 0;
export function metalValue(ounce: Quote, usd: Quote, grams: number): number | null {
  return positive(ounce) && positive(usd) ? (ounce / TROY_OUNCE_GRAMS) * usd * grams : null;
}

export const premiumPct = (market: Quote, reference: Quote) =>
  positive(market) && positive(reference) ? (market / reference - 1) * 100 : null;

export function isRecentSource(source: SourceStatus, maxAgeSec = 300): boolean {
  return !source.stale && source.ok && isNum(source.ageSec) && source.ageSec >= 0 && source.ageSec <= maxAgeSec;
}

export function selectGoldOunce(goldApi: Quote, tgju: Quote, goldFresh: boolean, tgjuFresh: boolean) {
  if (goldFresh && positive(goldApi)) return { price: goldApi, source: 'Gold API', fresh: true };
  if (tgjuFresh && positive(tgju)) return { price: tgju, source: 'TGJU', fresh: true };
  return { price: goldApi ?? tgju ?? null, source: positive(goldApi) ? 'Gold API' : 'TGJU', fresh: false };
}

export function buildMarketAnalysis(
  today: string,
  history: History,
  current: Partial<Record<AssetKey, Quote>>,
  sources: MarketAnalysis['sources'],
  crypto: { key: 'btc' | 'eth'; tomanPairRial: Quote; usdtPair: Quote }[],
): MarketAnalysis {
  const metals = METALS.map(({ key, label, grams, ounce }) => {
    const market = current[key];
    const dollar = current.usd;
    const world = current[ounce];
    const intrinsic = metalValue(world, dollar, grams);
    const valuePct = premiumPct(market, intrinsic);
    let drivers: MarketAnalysis['metals'][number]['drivers'] = null;

    if (positive(market) && positive(dollar) && positive(world)) {
      for (let i = history.dates.length - 1; i >= 0; i--) {
        if (history.dates[i] >= today) continue;
        const pastMarket = history.series[key]?.[i];
        const pastDollar = history.series.usd?.[i];
        const pastWorld = history.series[ounce]?.[i];
        if (!positive(pastMarket) || !positive(pastDollar) || !positive(pastWorld)) continue;
        // Split the multiplicative market move into additive log returns.
        const marketLogPct = 100 * Math.log(market / pastMarket);
        const dollarLogPct = 100 * Math.log(dollar / pastDollar);
        const ounceLogPct = 100 * Math.log(world / pastWorld);
        drivers = {
          date: history.dates[i], marketLogPct, dollarLogPct, ounceLogPct,
          premiumLogPct: marketLogPct - dollarLogPct - ounceLogPct,
        };
        break;
      }
    }
    return {
      key, label,
      marketToman: positive(market) ? rialToToman(market) : null,
      intrinsicToman: positive(intrinsic) ? rialToToman(intrinsic) : null,
      premiumPct: valuePct, drivers,
    };
  });

  return {
    sources, metals,
    crypto: crypto.map(({ key, tomanPairRial, usdtPair }) => {
      const reference = positive(usdtPair) && positive(current.usdt) ? usdtPair * current.usdt : null;
      return {
        key, marketToman: positive(tomanPairRial) ? rialToToman(tomanPairRial) : null,
        referenceToman: positive(reference) ? rialToToman(reference) : null,
        premiumPct: premiumPct(tomanPairRial, reference),
      };
    }),
  };
}
