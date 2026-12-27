// Causal Auto-Journal & Performance Attribution Engine.
// Separates nominal Toman gains into:
//   1. Pure Asset Alpha (USD / intrinsic move)
//   2. FX / Rial Devaluation & Inflation Illusion (nominal gain purely from Rial falling)
//   3. Execution Friction (asymmetric TSE fees/tax, crypto spreads, gold making fee/coin bubble)
//   4. Behavioral Drag (overtrading, idle eroding cash, high-concentration FX bet)
// Pure, deterministic, on-device only (CLAUDE.md rule 7).

import { assetPerformance } from '@/lib/finance/performance';
import { netWorth, unitPrice, type PriceItem } from '@/lib/finance/calc';
import type { FinanceData, Iso, MarketKey } from '@/lib/finance/model';
import { VENUE_COSTS, type MarketVenue } from './fees';

export interface BehavioralSignal {
  readonly code: 'idle_cash_erosion' | 'fx_concentration' | 'high_fee_drag' | 'expense_spike' | 'debt_arbitrage_alert';
  readonly severity: 'info' | 'watch' | 'risk';
  readonly title: string;
  readonly detail: string;
}

export interface PortfolioAttributionReport {
  readonly pricedAssetsCount: number;
  readonly totalCostRial: number;
  readonly totalCurrentRial: number;
  /** Nominal P&L in Rial (current - cost) */
  readonly nominalPnlRial: number;
  /** Nominal gain explained purely by CPI inflation over the holding span (inflation illusion) */
  readonly inflationIllusionRial: number;
  /** True real purchasing-power gain/loss in Rial after deflating cost by CPI */
  readonly realWealthPnlRial: number;
  /** USD-denominated pure asset alpha translated to today's Rial */
  readonly pureAssetAlphaRial: number | null;
  /** Nominal gain explained purely by USD/Rial depreciation */
  readonly fxDevaluationRial: number | null;
  /** Estimated execution & exit friction (Iranian TSE tax/fees, spreads, coin bubble/making fee) */
  readonly estimatedFrictionRial: number;
  /** Net real P&L after estimated exit friction */
  readonly netRealAfterFrictionRial: number;
  readonly behavioralSignals: BehavioralSignal[];
}

function venueForKey(key?: MarketKey | null): MarketVenue {
  if (!key) return 'gold_melted';
  if (key === 'btc' || key === 'eth' || key === 'usdt') return 'iran_crypto';
  if (key === 'coin' || key === 'nim' || key === 'rob') return 'gold_coin';
  if (key === 'g18' || key === 'silver') return 'gold_melted';
  return 'gold_melted';
}

export function attributePortfolioPerformance(
  d: FinanceData,
  items: PriceItem[],
  today: Iso,
): PortfolioAttributionReport {
  const nw = netWorth(d, items, today);
  const infPct = d.settings.inflationPct;
  const usdNowRial = unitPrice('usd', items)?.rial ?? unitPrice('usdt', items)?.rial ?? null;

  let pricedAssetsCount = 0;
  let totalCostRial = 0;
  let totalCurrentRial = 0;
  let inflationAdjustedCostRial = 0;
  let estimatedFrictionRial = 0;
  let pureAlphaAcc = 0;
  let fxAcc = 0;
  let hasUsdBasis = false;

  for (const a of d.assets) {
    const valRow = nw.byAsset.find((x) => x.id === a.id);
    const nowRial = valRow?.rial ?? null;
    if (nowRial === null || !(a.costRial && a.costRial > 0)) continue;

    const perf = assetPerformance(a, nowRial, usdNowRial, today, infPct);
    if (!perf) continue;

    pricedAssetsCount++;
    totalCostRial += perf.costRial;
    totalCurrentRial += perf.valueRial;

    const cpiMult = 1 + (perf.inflation?.pct ?? 0) / 100;
    inflationAdjustedCostRial += perf.costRial * cpiMult;

    const sched = VENUE_COSTS[venueForKey(a.kind === 'market' ? a.key : null)];
    // Round-trip friction on this lot (buy + sell + 2*slippage)
    const lotFrictionRate = sched.buyFeeRate + sched.sellFeeRate + 2 * sched.slippageRate;
    estimatedFrictionRial += perf.valueRial * lotFrictionRate;

    if (perf.costUsd !== null && perf.valueUsd !== null && usdNowRial && usdNowRial > 0) {
      hasUsdBasis = true;
      // Exact causal decomposition:
      //   Nominal PnL = (Val_USD - Cost_USD) * FX_now   [Pure Asset Alpha]
      //               + Cost_USD * (FX_now - FX_buy)    [FX Devaluation Illusion]
      const pureAlphaR = (perf.valueUsd - perf.costUsd) * usdNowRial;
      const fxR = (perf.valueRial - perf.costRial) - pureAlphaR;
      pureAlphaAcc += pureAlphaR;
      fxAcc += fxR;
    }
  }

  const nominalPnlRial = Math.round(totalCurrentRial - totalCostRial);
  const inflationIllusionRial = Math.round(inflationAdjustedCostRial - totalCostRial);
  const realWealthPnlRial = Math.round(totalCurrentRial - inflationAdjustedCostRial);
  const roundedFriction = Math.round(estimatedFrictionRial);
  const netRealAfterFrictionRial = realWealthPnlRial - roundedFriction;

  const behavioralSignals: BehavioralSignal[] = [];

  // 1. High friction drag relative to real wealth gain
  if (pricedAssetsCount > 0 && roundedFriction > 0 && (realWealthPnlRial <= 0 || roundedFriction > realWealthPnlRial * 0.35)) {
    behavioralSignals.push({
      code: 'high_fee_drag',
      severity: 'watch',
      title: 'اصطکاک معاملاتی بالا نسبت به سود واقعی',
      detail: `هزینه تخمینی کارمزد و اسپرد خروج حدود ${Math.round(roundedFriction / 10).toLocaleString('fa-IR')} تومان است؛ جابه‌جایی‌های کوتاه‌مدت بازده واقعی را می‌بلعد.`,
    });
  }

  // 2. FX Illusion warning: nominal looks big, real is negative or flat
  if (nominalPnlRial > 10_000_000 && realWealthPnlRial < 0) {
    behavioralSignals.push({
      code: 'fx_concentration',
      severity: 'risk',
      title: 'توهم سود اسمی در برابر تورم',
      detail: `هرچند سود اسمی ${Math.round(nominalPnlRial / 10).toLocaleString('fa-IR')} تومان است، اما پس از کسر تورم قدرت خرید واقعی ${Math.round(Math.abs(realWealthPnlRial) / 10).toLocaleString('fa-IR')} تومان افت کرده است.`,
    });
  }

  // 3. Idle eroding cash warning
  const totalGross = nw.cashRial + nw.marketRial + nw.manualRial;
  if (totalGross > 0 && nw.cashRial / totalGross > 0.45 && nw.cashRial > 100_000_000) {
    behavioralSignals.push({
      code: 'idle_cash_erosion',
      severity: 'watch',
      title: 'سهم بالای نقدینگی در معرض فرسایش تورمی',
      detail: `${Math.round((nw.cashRial / totalGross) * 100).toLocaleString('fa-IR')}٪ کل دارایی در حساب نقد/بانکی است؛ مازاد بر صندوق اضطراری را به صندوق درآمد ثابت یا دارایی پوششی منتقل کنید.`,
    });
  }

  return {
    pricedAssetsCount,
    totalCostRial: Math.round(totalCostRial),
    totalCurrentRial: Math.round(totalCurrentRial),
    nominalPnlRial,
    inflationIllusionRial,
    realWealthPnlRial,
    pureAssetAlphaRial: hasUsdBasis ? Math.round(pureAlphaAcc) : null,
    fxDevaluationRial: hasUsdBasis ? Math.round(fxAcc) : null,
    estimatedFrictionRial: roundedFriction,
    netRealAfterFrictionRial,
    behavioralSignals,
  };
}
