// Deterministic Iranian & Global Market Microstructure Fee, Tax, Slippage & Bubble Engine.
// Every trading / valuation / AI tool must source execution costs from here rather than hardcoding.

export type MarketVenue =
  | 'tse_spot'        // Tehran Stock Exchange / FaraBourse spot equity
  | 'tse_gold_etf'    // TSE Gold ETF (e.g. Ayar, Lotous, Kahroba — lower fee, 0% transfer tax)
  | 'gold_melted'     // Iranian physical melted gold (آب‌شده)
  | 'gold_coin'       // Emami / Nim / Rob coin (includes bubble risk)
  | 'gold_jewelry'    // 18k jewelry (making fee اجرت + 9% VAT on making fee + profit)
  | 'iran_crypto'     // Nobitex / AbanTether / Wallex spot
  | 'global_perp';    // Binance / OKX USDT-M perpetual futures

export interface VenueCostSchedule {
  readonly venue: MarketVenue;
  readonly buyFeeRate: number;      // e.g. 0.003712 for TSE buy
  readonly sellFeeRate: number;     // e.g. 0.008800 for TSE sell (incl. 0.5% transfer tax)
  readonly slippageRate: number;    // expected one-way execution slippage
  readonly funding8hRate: number;   // default 8h perpetual funding rate (0 for spot)
  readonly allowRetailShort: boolean;
}

export const VENUE_COSTS: Record<MarketVenue, VenueCostSchedule> = {
  // Real Iranian TSE equity schedule: ~0.3712% buy + ~0.88% sell (0.38% commission + 0.50% tax) = ~1.2512% RT
  tse_spot: {
    venue: 'tse_spot',
    buyFeeRate: 0.003712,
    sellFeeRate: 0.0088,
    slippageRate: 0.0015,
    funding8hRate: 0,
    allowRetailShort: false,
  },
  tse_gold_etf: {
    venue: 'tse_gold_etf',
    buyFeeRate: 0.0012,
    sellFeeRate: 0.0012,
    slippageRate: 0.001,
    funding8hRate: 0,
    allowRetailShort: false,
  },
  gold_melted: {
    venue: 'gold_melted',
    buyFeeRate: 0.005,
    sellFeeRate: 0.005,
    slippageRate: 0.002,
    funding8hRate: 0,
    allowRetailShort: false,
  },
  gold_coin: {
    venue: 'gold_coin',
    buyFeeRate: 0.01,
    sellFeeRate: 0.01,
    slippageRate: 0.003,
    funding8hRate: 0,
    allowRetailShort: false,
  },
  gold_jewelry: {
    venue: 'gold_jewelry',
    buyFeeRate: 0.14, // ~12-16% making fee + 7% profit + VAT on labor
    sellFeeRate: 0.02,
    slippageRate: 0.005,
    funding8hRate: 0,
    allowRetailShort: false,
  },
  iran_crypto: {
    venue: 'iran_crypto',
    buyFeeRate: 0.0035,
    sellFeeRate: 0.0035,
    slippageRate: 0.002,
    funding8hRate: 0,
    allowRetailShort: false,
  },
  global_perp: {
    venue: 'global_perp',
    buyFeeRate: 0.0005,
    sellFeeRate: 0.0005,
    slippageRate: 0.0008,
    funding8hRate: 0.0001,
    allowRetailShort: true,
  },
};

export interface RoundTripCostInput {
  readonly venue: MarketVenue;
  readonly side: 'long' | 'short';
  readonly entryPrice: number;
  readonly exitPrice: number;
  readonly leverage?: number;
  readonly holdHours?: number;
  readonly funding8hRate?: number;
  readonly customSlippageRate?: number;
}

export interface RoundTripCostResult {
  readonly grossReturnPct: number;
  readonly totalCostPct: number;
  readonly fundingCostPct: number;
  readonly netReturnPct: number;
  readonly breakevenMovePct: number;
  readonly executable: boolean;
  readonly warning: string | null;
}

/**
 * Deterministic round-trip P&L and breakeven calculation with asymmetric fees, slippage, and funding.
 * Never understates Iranian TSE transfer tax or perpetual funding drag.
 */
export function evaluateRoundTrip(inp: RoundTripCostInput): RoundTripCostResult {
  const sched = VENUE_COSTS[inp.venue];
  const lev = Math.max(1, Number.isFinite(inp.leverage) ? inp.leverage! : 1);
  if (!(inp.entryPrice > 0) || !(inp.exitPrice > 0)) {
    return {
      grossReturnPct: 0,
      totalCostPct: 0,
      fundingCostPct: 0,
      netReturnPct: 0,
      breakevenMovePct: 0,
      executable: false,
      warning: 'قیمت ورود و خروج باید مثبت باشند.',
    };
  }

  const executable = inp.side === 'long' || sched.allowRetailShort;
  const warning = !executable ? `فروش استقراضی (شورت) خُرد در بازار ${inp.venue} امکان‌پذیر نیست.` : null;

  const slip = Math.max(0, inp.customSlippageRate ?? sched.slippageRate);
  const dir = inp.side === 'long' ? 1 : -1;

  // Apply adverse slippage to entry and exit prices
  const effEntry = inp.entryPrice * (1 + dir * slip);
  const effExit = Math.max(1e-12, inp.exitPrice * (1 - dir * slip));

  const grossMove = dir * ((inp.exitPrice - inp.entryPrice) / inp.entryPrice);
  const slippedMove = dir * ((effExit - effEntry) / effEntry);

  const entryFee = inp.side === 'long' ? sched.buyFeeRate : sched.sellFeeRate;
  const exitFee = inp.side === 'long' ? sched.sellFeeRate : sched.buyFeeRate;
  const feeRate = entryFee + exitFee;

  const holdHours = Math.max(0, Number.isFinite(inp.holdHours) ? inp.holdHours! : 0);
  const settlements = Math.floor(holdHours / 8);
  const fRate = Number.isFinite(inp.funding8hRate) ? inp.funding8hRate! : sched.funding8hRate;
  // Positive funding: longs pay, shorts receive
  const fundingDrag = dir * settlements * fRate;

  const netMove = slippedMove - feeRate - fundingDrag;
  const rawNetRoePct = netMove * lev * 100;
  // Isolated margin cannot lose more than 100% of posted margin + opening fees
  const netReturnPct = Math.max(-100, rawNetRoePct);
  const totalCostPct = (Math.abs(grossMove - slippedMove) + feeRate + Math.max(0, fundingDrag)) * lev * 100;
  const breakevenMovePct = (feeRate + 2 * slip + Math.max(0, fundingDrag)) * 100;

  return {
    grossReturnPct: grossMove * lev * 100,
    totalCostPct,
    fundingCostPct: fundingDrag * lev * 100,
    netReturnPct,
    breakevenMovePct,
    executable,
    warning,
  };
}

/**
 * Exact log-return impact of Iranian coin/gold bubble partially deflating by fraction `deflateFraction` (e.g. 0.5).
 * For market price P = V * (1 + b), moving to V * (1 + (1 - f) * b) gives exact ratio (1 + (1 - f)*b) / (1 + b).
 * Always stays strictly > 0 and finite even for extreme bubbles (bubblePct >= 200%).
 */
export function bubbleDeflationLogReturn(bubblePct: number, deflateFraction: number): number {
  if (!Number.isFinite(bubblePct) || bubblePct <= 0) return 0;
  const b = bubblePct / 100;
  const f = Math.max(0, Math.min(1, Number.isFinite(deflateFraction) ? deflateFraction : 0));
  const ratio = (1 + (1 - f) * b) / (1 + b);
  return Math.log(Math.max(1e-6, ratio));
}
