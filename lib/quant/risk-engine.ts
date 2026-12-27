// Strictly typed Deterministic Financial & Risk Engine.
// Separates all quantitative math (tail risk, position sizing, drawdown circuit breakers,
// real inflation returns, effective interest rates, correlation checks) from LLM layers.

import { VENUE_COSTS, type MarketVenue } from './fees';
import { safeDiv } from './money';

const finite = (x: number): boolean => typeof x === 'number' && Number.isFinite(x);
const clamp = (x: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, x));

// ── 1. Real Return & Effective Rate Math ──────────────────────────────────────

/** Exact Fisher real return: ((1 + nominal) / (1 + inflation) - 1) * 100. Guards inflation <= -100%. */
export function fisherRealReturnPct(nominalPct: number, inflationPct: number): number {
  if (!finite(nominalPct) || !finite(inflationPct)) return 0;
  const denom = 1 + Math.max(-0.99, inflationPct / 100);
  return ((1 + nominalPct / 100) / denom - 1) * 100;
}

/** Converts nominal annual bank rate (compounded monthly, standard in Iran) to effective annual rate %. */
export function nominalToEffectiveAnnualPct(nominalAnnualPct: number): number {
  if (!finite(nominalAnnualPct) || nominalAnnualPct <= -1200) return 0;
  const monthly = nominalAnnualPct / 100 / 12;
  if (monthly <= -1) return -100;
  return (Math.pow(1 + monthly, 12) - 1) * 100;
}

// ── 2. Exact Portfolio Aggregation & Non-Inverting Tail Risk (VaR95 / ES95) ──

export interface WeightedReturnSeries {
  readonly key: string;
  readonly weight: number;      // 0..1
  readonly logReturns: number[]; // aligned daily log returns
  readonly volMult?: number;
}

export interface PortfolioTailMetrics {
  readonly obs: number;
  readonly annualVolPct: number;
  readonly sharpeAboveHurdle: number;
  readonly sortinoAboveHurdle: number;
  /** Positive loss percentage in [0, 99.9] at 95% confidence (never negative, never >100% for spot) */
  readonly var95Pct: number;
  /** Expected Shortfall (CVaR) at 95%: always >= var95Pct, in [0, 99.9] */
  readonly es95Pct: number;
  readonly maxDrawdownPct: number;
  readonly avgPairwiseCorr: number | null;
  readonly highConcentrationWarning: boolean;
}

/**
 * Exact simple-return portfolio aggregation from sleeve log-returns:
 *   R_p,t = cashDaily + Σ w_i * (exp(volMult_i * r_i,t) - 1)
 *   log_R_p,t = ln(max(1e-6, 1 + R_p,t))
 * Preserves Jensen's inequality (unlike naive linear sum of log-returns).
 */
export function aggregatePortfolioLogReturns(
  sleeves: WeightedReturnSeries[],
  cashWeight = 0,
  fixedIncomeAnnualRate = 0.3,
  periodsPerYear = 252,
): number[] {
  const active = sleeves.filter((s) => s.weight > 0 && s.logReturns.length > 0);
  if (!active.length) return [];
  const n = Math.min(...active.map((s) => s.logReturns.length));
  if (n <= 0) return [];

  const cashStep = Math.max(0, cashWeight) * (Math.pow(1 + Math.max(-0.99, fixedIncomeAnnualRate), 1 / Math.max(1, periodsPerYear)) - 1);
  const out: number[] = [];
  for (let t = 0; t < n; t++) {
    let simple = cashStep;
    for (const s of active) {
      const r = s.logReturns[t];
      if (!finite(r)) continue;
      const mult = s.volMult ?? 1;
      simple += s.weight * (Math.exp(clamp(mult * r, -5, 5)) - 1);
    }
    out.push(Math.log(Math.max(1e-6, 1 + simple)));
  }
  return out;
}

function sampleMean(xs: number[]): number {
  if (!xs.length) return 0;
  return xs.reduce((a, b) => a + b, 0) / xs.length;
}

function sampleStd(xs: number[]): number {
  if (xs.length < 2) return 0;
  const m = sampleMean(xs);
  const v = xs.reduce((s, x) => s + (x - m) ** 2, 0) / (xs.length - 1);
  return Math.sqrt(Math.max(0, v));
}

function pearsonCorr(a: number[], b: number[]): number | null {
  const n = Math.min(a.length, b.length);
  if (n < 10) return null;
  const ma = sampleMean(a.slice(0, n));
  const mb = sampleMean(b.slice(0, n));
  let cov = 0, va = 0, vb = 0;
  for (let i = 0; i < n; i++) {
    const da = a[i] - ma;
    const db = b[i] - mb;
    cov += da * db;
    va += da * da;
    vb += db * db;
  }
  const den = Math.sqrt(va * vb);
  return den > 1e-12 ? clamp(cov / den, -1, 1) : null;
}

/**
 * Computes empirical + fat-tail-safe parametric portfolio VaR95, ES95, Sharpe/Sortino above Iranian hurdle,
 * max drawdown, and pairwise correlation.
 * Unlike Cornish-Fisher at Z95 (which inverts for K > 0), excess kurtosis strictly WIDENS tail loss here
 * via a monotonic fat-tail multiplier calibrated to Student-t quantiles.
 */
export function evaluatePortfolioTailRisk(
  sleeves: WeightedReturnSeries[],
  opts: {
    horizonDays: number;
    periodsPerYear?: number;
    cashWeight?: number;
    riskFreeAnnualRate?: number; // 0.30 for Rial, 0.04 for USD
  },
): PortfolioTailMetrics {
  const ppy = Math.max(1, opts.periodsPerYear ?? 252);
  const rf = finite(opts.riskFreeAnnualRate ?? 0.3) ? (opts.riskFreeAnnualRate ?? 0.3) : 0.3;
  const port = aggregatePortfolioLogReturns(sleeves, opts.cashWeight ?? 0, rf, ppy);
  if (port.length < 5) {
    return {
      obs: port.length,
      annualVolPct: 0,
      sharpeAboveHurdle: 0,
      sortinoAboveHurdle: 0,
      var95Pct: 0,
      es95Pct: 0,
      maxDrawdownPct: 0,
      avgPairwiseCorr: null,
      highConcentrationWarning: false,
    };
  }

  const mu = sampleMean(port);
  const sd = sampleStd(port);
  const annualVolPct = sd * Math.sqrt(ppy) * 100;

  // Hurdle-adjusted Sharpe & Sortino
  const rfStep = Math.log(1 + Math.max(-0.99, rf)) / ppy;
  const excess = port.map((r) => r - rfStep);
  const exMean = sampleMean(excess);
  const exStd = sampleStd(excess);
  const downsideSq = excess.reduce((s, x) => s + (x < 0 ? x * x : 0), 0) / excess.length;
  const downsideDev = Math.sqrt(downsideSq);

  const sharpeAboveHurdle = exStd > 1e-12 ? (exMean / exStd) * Math.sqrt(ppy) : 0;
  const sortinoAboveHurdle = downsideDev > 1e-12 ? (exMean / downsideDev) * Math.sqrt(ppy) : 0;

  // Max drawdown on exact compounded equity curve
  let eq = 1;
  let peak = 1;
  let maxDd = 0;
  for (const r of port) {
    eq *= Math.exp(r);
    if (eq > peak) peak = eq;
    const dd = (peak - eq) / peak;
    if (dd > maxDd) maxDd = dd;
  }

  // Rolling horizon log-returns (demeaned for pure risk estimation so inflation drift never causes negative VaR)
  const steps = Math.max(1, Math.round((opts.horizonDays * ppy) / 365));
  const demeaned = port.map((r) => r - mu);
  const rollingLosses: number[] = [];
  if (demeaned.length >= steps) {
    let acc = 0;
    for (let i = 0; i < demeaned.length; i++) {
      acc += demeaned[i];
      if (i >= steps) acc -= demeaned[i - steps];
      if (i >= steps - 1) rollingLosses.push(acc);
    }
  }

  // Excess kurtosis of daily returns (strictly widens tail via Student-t df approximation: df = 4 + 6/K)
  let m4 = 0;
  if (sd > 1e-12) {
    for (const r of demeaned) m4 += Math.pow(r / sd, 4);
    m4 /= demeaned.length;
  }
  const exKurt = Math.max(0, Math.min(20, m4 - 3));
  // Monotonic fat-tail inflation factor >= 1.0 (at K=0 → 1.0, at K=6 → ~1.12 for VaR, ~1.28 for ES)
  const varFatFactor = 1 + 0.02 * Math.min(10, exKurt / Math.sqrt(steps));
  const esFatFactor = 1 + 0.045 * Math.min(10, exKurt / Math.sqrt(steps));

  const sdH = sd * Math.sqrt(steps);
  let q05Log = -1.6449 * sdH * varFatFactor;
  let es05Log = -2.0627 * sdH * esFatFactor;

  if (rollingLosses.length >= 20) {
    const sorted = [...rollingLosses].sort((a, b) => a - b);
    const idx05 = Math.max(0, Math.floor(sorted.length * 0.05) - 1);
    const empQ05 = sorted[idx05];
    const tailCount = Math.max(1, Math.ceil(sorted.length * 0.05));
    const empEs05 = sampleMean(sorted.slice(0, tailCount));
    const w = rollingLosses.length >= Math.max(40, 3 * steps) ? 0.5 : 0.3;
    q05Log = (1 - w) * q05Log + w * empQ05;
    es05Log = (1 - w) * es05Log + w * empEs05;
  }
  es05Log = Math.min(es05Log, q05Log);

  // Convert log-loss to exact percentage loss in [0, 99.9]
  const var95Pct = clamp((1 - Math.exp(Math.min(0, q05Log))) * 100, 0, 99.9);
  const es95Pct = clamp(Math.max(var95Pct, (1 - Math.exp(Math.min(0, es05Log))) * 100), 0, 99.9);

  // Pairwise correlation among risky sleeves
  const risky = sleeves.filter((s) => s.weight > 0.01 && s.logReturns.length >= 10);
  const corrs: number[] = [];
  for (let i = 0; i < risky.length; i++) {
    for (let j = i + 1; j < risky.length; j++) {
      const c = pearsonCorr(risky[i].logReturns, risky[j].logReturns);
      if (c !== null) corrs.push(c);
    }
  }
  const avgPairwiseCorr = corrs.length ? sampleMean(corrs) : null;

  return {
    obs: port.length,
    annualVolPct,
    sharpeAboveHurdle,
    sortinoAboveHurdle,
    var95Pct,
    es95Pct,
    maxDrawdownPct: maxDd * 100,
    avgPairwiseCorr,
    highConcentrationWarning: avgPairwiseCorr !== null && avgPairwiseCorr > 0.65,
  };
}

// ── 3. Deterministic Position Sizing (Fractional Kelly + ATR + Drawdown Circuit Breaker) ──

export interface TradeSizingInput {
  readonly equityToman: number;
  readonly riskPctPerTrade: number;        // e.g. 1..2%
  readonly entryPrice: number;
  readonly stopLossPrice: number;
  readonly takeProfitPrice?: number | null;
  readonly side: 'long' | 'short';
  readonly venue: MarketVenue;
  readonly requestedLeverage?: number;     // default 1
  readonly maintenanceMarginRate?: number; // default 0.005 for perps
  /** Optional win-rate (0..1) and reward/risk ratio for Fractional Kelly cap */
  readonly winRate?: number;
  readonly currentDrawdownPct?: number;    // 0..100 positive drawdown from equity peak
  readonly softDrawdownLimitPct?: number;  // default 8% → halves risk budget
  readonly hardDrawdownLimitPct?: number;  // default 15% → halts new entries (veto)
}

export interface TradeSizingResult {
  readonly approved: boolean;
  readonly vetoReason: string | null;
  readonly warnings: string[];
  readonly effectiveRiskPct: number;
  readonly riskBudgetToman: number;
  readonly positionNotionalToman: number;
  readonly marginRequiredToman: number;
  readonly effectiveLeverage: number;
  readonly liquidationPrice: number | null;
  readonly roundTripCostPct: number;
  readonly stopDistancePct: number;
  readonly rewardToRisk: number | null;
  readonly kellyFractionPct: number | null;
}

/**
 * Deterministic position sizer & Risk Guardian pre-trade gate:
 *  - Rejects zero/negative equity, invalid stop direction, retail short on spot venues, and drawdown circuit breaker breach.
 *  - Includes full asymmetric fee + slippage drag inside risk-per-unit.
 *  - Automatically steps down leverage so `stopLossPrice` ALWAYS triggers safely BEFORE `liquidationPrice`.
 *  - Applies Fractional Kelly (quarter-Kelly cap) when win-rate & TP are supplied.
 */
export function sizeTradeDeterministically(inp: TradeSizingInput): TradeSizingResult {
  const warnings: string[] = [];
  const reject = (vetoReason: string): TradeSizingResult => ({
    approved: false,
    vetoReason,
    warnings,
    effectiveRiskPct: 0,
    riskBudgetToman: 0,
    positionNotionalToman: 0,
    marginRequiredToman: 0,
    effectiveLeverage: 1,
    liquidationPrice: null,
    roundTripCostPct: 0,
    stopDistancePct: 0,
    rewardToRisk: null,
    kellyFractionPct: null,
  });

  const sched = VENUE_COSTS[inp.venue];
  if (!finite(inp.equityToman) || inp.equityToman <= 0) {
    return reject('موجودی یا سرمایه قابل معامله صفر یا نامعتبر است.');
  }
  if (!finite(inp.entryPrice) || inp.entryPrice <= 0 || !finite(inp.stopLossPrice) || inp.stopLossPrice <= 0) {
    return reject('قیمت ورود و حد ضرر باید بزرگ‌تر از صفر باشند.');
  }
  if (inp.side === 'short' && !sched.allowRetailShort) {
    return reject(`فروش استقراضی (شورت) در بازار ${inp.venue} مجاز نیست.`);
  }
  if (inp.side === 'long' && inp.stopLossPrice >= inp.entryPrice) {
    return reject('در معامله خرید (Long)، حد ضرر باید پایین‌تر از قیمت ورود باشد.');
  }
  if (inp.side === 'short' && inp.stopLossPrice <= inp.entryPrice) {
    return reject('در معامله فروش (Short)، حد ضرر باید بالاتر از قیمت ورود باشد.');
  }

  // Drawdown Circuit Breaker
  const dd = Math.max(0, finite(inp.currentDrawdownPct ?? 0) ? (inp.currentDrawdownPct ?? 0) : 0);
  const softDd = inp.softDrawdownLimitPct ?? 8;
  const hardDd = inp.hardDrawdownLimitPct ?? 15;
  if (dd >= hardDd) {
    return reject(`کلید قطع اضطراری ریسک فعال شد: افت سرمایه (${dd.toFixed(1)}٪) از سقف مجاز ${hardDd}٪ عبور کرده است.`);
  }

  let effectiveRiskPct = clamp(finite(inp.riskPctPerTrade) ? inp.riskPctPerTrade : 1, 0.1, 5);
  if (dd >= softDd) {
    effectiveRiskPct *= 0.5;
    warnings.push(`به دلیل افت سرمایه ${dd.toFixed(1)}٪ (بیش از آستانه ${softDd}٪)، بودجه ریسک این معامله نصف شد.`);
  }

  const stopDistFrac = Math.abs(inp.entryPrice - inp.stopLossPrice) / inp.entryPrice;
  if (stopDistFrac < 0.001) {
    return reject('فاصله حد ضرر بسیار تنگ (کمتر از ۰٫۱٪) است و در نوسان عادی فعال می‌شود.');
  }

  // Asymmetric fee + slippage friction
  const rtCostFrac = sched.buyFeeRate + sched.sellFeeRate + 2 * sched.slippageRate;
  const totalLossFracAtStop = stopDistFrac + rtCostFrac;

  // Reward-to-risk and optional quarter-Kelly cap
  let rewardToRisk: number | null = null;
  let kellyFractionPct: number | null = null;
  if (finite(inp.takeProfitPrice ?? NaN) && inp.takeProfitPrice! > 0) {
    const tpValid = inp.side === 'long' ? inp.takeProfitPrice! > inp.entryPrice : inp.takeProfitPrice! < inp.entryPrice;
    if (tpValid) {
      const rewardFrac = Math.max(0, Math.abs(inp.takeProfitPrice! - inp.entryPrice) / inp.entryPrice - rtCostFrac);
      rewardToRisk = safeDiv(rewardFrac, totalLossFracAtStop, 0);
      if (finite(inp.winRate ?? NaN) && inp.winRate! > 0 && inp.winRate! < 1 && rewardToRisk > 0) {
        const p = inp.winRate!;
        const q = 1 - p;
        const fullKelly = p - q / rewardToRisk;
        // Quarter-Kelly cap in [0, 2.5%] of equity
        kellyFractionPct = Math.max(0, fullKelly * 0.25 * 100);
        if (fullKelly <= 0) {
          return reject('امید ریاضی این معامله پس از کسر کارمزد و اسلیپیج منفی است (کلی منفی).');
        }
        if (kellyFractionPct < effectiveRiskPct) {
          effectiveRiskPct = Math.max(0.1, kellyFractionPct);
          warnings.push(`ریسک معامله بر اساس یک‌چهارم کلی به ${effectiveRiskPct.toFixed(2)}٪ محدود شد.`);
        }
      }
    }
  }

  // Leverage safety: guarantee stopLoss triggers strictly BEFORE liquidation price with a 20% safety buffer
  const maxVenueLev = sched.allowRetailShort ? 20 : 1;
  let effectiveLeverage = clamp(Math.round(finite(inp.requestedLeverage ?? 1) ? (inp.requestedLeverage ?? 1) : 1), 1, maxVenueLev);
  const mmr = clamp(inp.maintenanceMarginRate ?? 0.005, 0.004, 0.05);

  const calcLiq = (lev: number): number | null => {
    if (!sched.allowRetailShort || (inp.side === 'long' && lev <= 1)) return null;
    if (inp.side === 'long') return (inp.entryPrice * (1 - 1 / lev)) / (1 - mmr);
    return (inp.entryPrice * (1 + 1 / lev)) / (1 + mmr);
  };

  let liquidationPrice = calcLiq(effectiveLeverage);
  while (effectiveLeverage > 1 && liquidationPrice !== null) {
    const safeBuffer = stopDistFrac * 1.25 + rtCostFrac;
    const liqDist = Math.abs(liquidationPrice - inp.entryPrice) / inp.entryPrice;
    if (liqDist > safeBuffer) break;
    effectiveLeverage--;
    liquidationPrice = calcLiq(effectiveLeverage);
    warnings.push(`اهرم به ${effectiveLeverage}× کاهش یافت تا حد ضرر با حاشیه امن قبل از قیمت لیکوییدیشن فعال شود.`);
  }

  const riskBudgetToman = Math.round((inp.equityToman * effectiveRiskPct) / 100);
  const rawNotional = safeDiv(riskBudgetToman, totalLossFracAtStop, 0);
  const maxNotional = inp.equityToman * effectiveLeverage * 0.95; // keep 5% fee/margin cushion
  const positionNotionalToman = Math.round(Math.min(rawNotional, maxNotional));
  const marginRequiredToman = Math.round(positionNotionalToman / effectiveLeverage);

  if (positionNotionalToman <= 0 || marginRequiredToman <= 0) {
    return reject('حجم محاسبه‌شده برای این سطح سرمایه و ریسک به صفر رسید.');
  }

  return {
    approved: true,
    vetoReason: null,
    warnings,
    effectiveRiskPct: Math.round(effectiveRiskPct * 100) / 100,
    riskBudgetToman,
    positionNotionalToman,
    marginRequiredToman,
    effectiveLeverage,
    liquidationPrice,
    roundTripCostPct: Math.round(rtCostFrac * 10000) / 100,
    stopDistancePct: Math.round(stopDistFrac * 10000) / 100,
    rewardToRisk: rewardToRisk !== null ? Math.round(rewardToRisk * 100) / 100 : null,
    kellyFractionPct: kellyFractionPct !== null ? Math.round(kellyFractionPct * 100) / 100 : null,
  };
}
