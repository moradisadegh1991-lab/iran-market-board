// Smart Broker Assistant & Self-Optimizing Analyst Engine.
// Pure, deterministic, zero network calls:
//  • Produces actionable LONG & SHORT crypto/futures calls (entry, SL, TP1/TP2/TP3, leverage, liqPrice, USDT & toman sizing, exact Tehran session window).
//  • Produces actionable next-session TSE stock BUY & SELL/TRIM calls (entry, SL, TP1/TP2/TP3, toman sizing, next Sat–Wed session window).
//  • Evaluates virtual test trades against real snapshot prices after realistic fees & liquidation checks.
//  • Continuously optimizes signal weights, stop multiplier, target R:R, confidence threshold, and leverage cap based on closed virtual trade outcomes.

import { isoToJalaliLabel } from '@/lib/jalali';
import { clamp, isNum, tehranClock, tehranDate } from '@/lib/num';
import { VENUE_COSTS } from '@/lib/quant/fees';
import type { CryptoRow, Snapshot, StockOpportunity, StockRow } from '@/lib/types';
import { liqPrice, mmrOf, TAKER_FEE, type Side } from './futures';
import { emaSeries, ewmaVol, linreg, logReturns, rsi } from './stats';

export type AnalystWeights = {
  trend: number;
  momentum: number;
  rsi: number;
  volume: number;
  risk: number;
};

export interface MarketStats {
  totalEvaluated: number;
  wins: number;
  losses: number;
  winRatePct: number;
  avgRoePct: number;
  profitFactor: number | null;
  streak: number;
}

export interface OptimizationLog {
  at: string;
  fromVersion: number;
  toVersion: number;
  closedCount: number;
  winRatePct: number;
  summary: string;
}

export interface AnalystModel {
  version: number;
  updatedAt: string;
  weights: AnalystWeights;
  minConfidence: number;
  stopAtrMult: number;
  targetRR: number;
  maxLeverageCap: number;
  stats: MarketStats & { crypto: MarketStats; stock: MarketStats };
  journal: OptimizationLog[];
}

export interface BrokerCall {
  id: string;
  market: 'crypto' | 'stock';
  symbol: string;
  label: string;
  side: Side;
  actionLabel: string;
  sessionWindow: string;
  unit: 'USDT' | 'تومان';
  entry: number;
  entryZone: [number, number];
  stopLoss: number;
  targets: { tp1: number; tp2: number; tp3: number };
  leverage: number;
  liqPrice: number | null;
  suggestedMarginOrAmount: number;
  tomanEquivalent: number;
  riskAmount: number;
  rewardRisk: number;
  confidence: number;
  reasons: string[];
  components: AnalystWeights;
  asOf: string;
}

export interface BrokerDesk {
  generatedAt: string;
  marketRegime: 'risk-on' | 'risk-off' | 'mixed';
  regimeSummary: string;
  topPick: BrokerCall | null;
  cryptoCalls: BrokerCall[];
  stockCalls: BrokerCall[];
  modelVersion: number;
}

export type VirtualTradeStatus = 'open' | 'tp2' | 'tp3' | 'sl' | 'liquidated' | 'expired' | 'closed';

export interface VirtualTrade {
  id: string;
  callId: string;
  market: 'crypto' | 'stock';
  symbol: string;
  label: string;
  side: Side;
  unit: 'USDT' | 'تومان';
  entry: number;
  stopLoss: number;
  tp1: number;
  tp2: number;
  tp3: number;
  leverage: number;
  liqPrice: number | null;
  marginOrAmount: number;
  openedAt: number;
  openedAsOf: string;
  status: VirtualTradeStatus;
  currentPrice: number;
  exitPrice: number | null;
  exitAt: number | null;
  roePct: number;
  maxFavorablePct: number;
  maxAdversePct: number;
  components: AnalystWeights;
  auto: boolean;
}

const EMPTY_STATS = (): MarketStats => ({
  totalEvaluated: 0,
  wins: 0,
  losses: 0,
  winRatePct: 0,
  avgRoePct: 0,
  profitFactor: null,
  streak: 0,
});

export const DEFAULT_ANALYST_MODEL: AnalystModel = {
  version: 1,
  updatedAt: '2026-01-01T00:00:00.000Z',
  weights: { trend: 1, momentum: 1, rsi: 1, volume: 1, risk: 1 },
  minConfidence: 60,
  stopAtrMult: 1.5,
  targetRR: 2.0,
  maxLeverageCap: 3,
  stats: { ...EMPTY_STATS(), crypto: EMPTY_STATS(), stock: EMPTY_STATS() },
  journal: [],
};

const normStats = (raw: unknown): MarketStats => {
  const r = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  return {
    totalEvaluated: isNum(r.totalEvaluated) ? Math.max(0, Math.round(r.totalEvaluated)) : 0,
    wins: isNum(r.wins) ? Math.max(0, Math.round(r.wins)) : 0,
    losses: isNum(r.losses) ? Math.max(0, Math.round(r.losses)) : 0,
    winRatePct: isNum(r.winRatePct) ? clamp(r.winRatePct, 0, 100) : 0,
    avgRoePct: isNum(r.avgRoePct) ? r.avgRoePct : 0,
    profitFactor: isNum(r.profitFactor) ? r.profitFactor : null,
    streak: isNum(r.streak) ? Math.round(r.streak) : 0,
  };
};

export function normalizeAnalystModel(raw: unknown): AnalystModel {
  const r = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const w = r.weights && typeof r.weights === 'object' ? (r.weights as Record<string, unknown>) : {};
  const st = r.stats && typeof r.stats === 'object' ? (r.stats as Record<string, unknown>) : {};
  const d = DEFAULT_ANALYST_MODEL;
  return {
    version: isNum(r.version) && r.version >= 1 ? Math.round(r.version) : d.version,
    updatedAt: typeof r.updatedAt === 'string' && r.updatedAt ? r.updatedAt : d.updatedAt,
    weights: {
      trend: isNum(w.trend) ? clamp(w.trend, 0.5, 1.8) : d.weights.trend,
      momentum: isNum(w.momentum) ? clamp(w.momentum, 0.5, 1.8) : d.weights.momentum,
      rsi: isNum(w.rsi) ? clamp(w.rsi, 0.5, 1.8) : d.weights.rsi,
      volume: isNum(w.volume) ? clamp(w.volume, 0.5, 1.8) : d.weights.volume,
      risk: isNum(w.risk) ? clamp(w.risk, 0.5, 1.8) : d.weights.risk,
    },
    minConfidence: isNum(r.minConfidence) ? clamp(r.minConfidence, 52, 78) : d.minConfidence,
    stopAtrMult: isNum(r.stopAtrMult) ? clamp(r.stopAtrMult, 1.0, 2.5) : d.stopAtrMult,
    targetRR: isNum(r.targetRR) ? clamp(r.targetRR, 1.5, 3.0) : d.targetRR,
    maxLeverageCap: isNum(r.maxLeverageCap) ? Math.round(clamp(r.maxLeverageCap, 1, 5)) : d.maxLeverageCap,
    stats: {
      ...normStats(st),
      crypto: normStats(st.crypto),
      stock: normStats(st.stock),
    },
    journal: Array.isArray(r.journal) ? (r.journal.slice(0, 30) as OptimizationLog[]) : [],
  };
}

// ── Session timing helpers (Asia/Tehran) ────────────────────────────────────

const DAY_MS = 86_400_000;
const roundPx = (v: number): number => {
  if (!Number.isFinite(v) || v <= 0) return 0;
  if (v >= 1000) return Math.round(v);
  if (v >= 10) return Math.round(v * 100) / 100;
  if (v >= 1) return Math.round(v * 1000) / 1000;
  return Number(v.toPrecision(4));
};

const tehranHour = (now: Date): number => {
  const { minutes } = tehranClock(now);
  return Math.floor(minutes / 60);
};

export function nextTseSessionWindow(now: Date = new Date()): string {
  const { weekday, minutes } = tehranClock(now);
  const isTradingDay = weekday === 6 || weekday <= 3; // Sat..Wed
  if (isTradingDay && minutes < 12 * 60 + 30) {
    const todayIso = tehranDate(now);
    const label = isoToJalaliLabel(todayIso);
    return `جلسه امروز ${label} · تا ۱۲:۳۰ به وقت تهران`;
  }
  let offset = 1;
  while (offset <= 7) {
    const cand = new Date(now.getTime() + offset * DAY_MS);
    const cWd = tehranClock(cand).weekday;
    if (cWd === 6 || cWd <= 3) {
      const iso = tehranDate(cand);
      const label = isoToJalaliLabel(iso);
      const prefix = offset === 1 ? 'جلسه فردا' : 'جلسه بعدی';
      return `${prefix} ${label} · ۰۹:۰۰ تا ۱۲:۳۰ به وقت تهران`;
    }
    offset++;
  }
  return 'جلسه بعدی بورس · ۰۹:۰۰ تا ۱۲:۳۰ به وقت تهران';
}

export function cryptoSessionWindow(now: Date = new Date()): string {
  const iso = tehranDate(now);
  const h = tehranHour(now);
  const next4h = Math.min(24, Math.floor(h / 4) * 4 + 4);
  const fa = (n: number) => n.toLocaleString('fa-IR', { minimumIntegerDigits: 2, useGrouping: false });
  return `امروز ${isoToJalaliLabel(iso)} · پنجره ${fa(h)} تا ${fa(next4h === 24 ? 0 : next4h)} به وقت تهران`;
}

// ── Signal builders ─────────────────────────────────────────────────────────

function buildCryptoCalls(
  snap: Snapshot,
  model: AnalystModel,
  capitalToman: number,
  riskPct: number,
  now: Date,
): BrokerCall[] {
  const usdtRate = snap.live.items.find((i) => i.key === 'usdt')?.price ?? null;
  const usdtToman = isNum(usdtRate) && usdtRate > 0 ? usdtRate : 100_000;
  const capitalUsdt = Math.max(20, capitalToman / usdtToman);
  const sessionWindow = cryptoSessionWindow(now);
  const asOf = tehranDate(now);

  // Merge BTC / ETH board items with top liquid coins (unique by uppercase symbol)
  const seen = new Set<string>();
  const candidates: {
    symbol: string;
    label: string;
    price: number;
    m24: number | null;
    m7: number | null;
    m30: number | null;
    spark: number[];
    weeklyVolPct: number | null;
    riskBuy: number | null;
    riskSell: number | null;
    reasons: string[];
  }[] = [];

  const pushBoardMajor = (key: 'btc' | 'eth', label: string) => {
    const it = snap.live.items.find((x) => x.key === key);
    if (!it || !isNum(it.price) || it.price <= 0) return;
    const cgMatch = snap.crypto.coins.find((c) => c.symbol.toUpperCase() === key.toUpperCase());
    const r = snap.risk.find((x) => x.key === key);
    const h = r?.horizons.w1 ?? r?.horizons.d1;
    seen.add(key.toUpperCase());
    candidates.push({
      symbol: key.toUpperCase(),
      label: `${key.toUpperCase()} (${label})`,
      price: it.price,
      m24: isNum(it.changePct) ? it.changePct : cgMatch?.m24 ?? null,
      m7: cgMatch?.m7 ?? null,
      m30: cgMatch?.m30 ?? null,
      spark: it.spark?.length ? it.spark : cgMatch?.spark ?? [],
      weeklyVolPct: cgMatch?.weeklyVolPct ?? (r?.annualVolPct ? r.annualVolPct / Math.sqrt(52) : null),
      riskBuy: h?.buy ?? null,
      riskSell: h?.sell ?? null,
      reasons: cgMatch?.reasons ?? [],
    });
  };

  pushBoardMajor('btc', 'بیت‌کوین');
  pushBoardMajor('eth', 'اتریوم');

  for (const c of snap.crypto.coins.slice(0, 12)) {
    const sym = c.symbol.toUpperCase();
    if (seen.has(sym) || !isNum(c.price) || c.price <= 0) continue;
    seen.add(sym);
    candidates.push({
      symbol: sym,
      label: `${sym} (${c.name})`,
      price: c.price,
      m24: c.m24,
      m7: c.m7,
      m30: c.m30,
      spark: c.spark ?? [],
      weeklyVolPct: c.weeklyVolPct,
      riskBuy: c.riskWeek,
      riskSell: c.riskWeek !== null ? 100 - c.riskWeek : null,
      reasons: c.reasons ?? [],
    });
    if (candidates.length >= 10) break;
  }

  const calls: BrokerCall[] = [];
  for (const c of candidates) {
    const sp = c.spark.filter((p) => isNum(p) && p > 0);
    const eFast = sp.length >= 12 ? emaSeries(sp, 7).at(-1) ?? c.price : c.price;
    const eSlow = sp.length >= 21 ? emaSeries(sp, 20).at(-1) ?? c.price : c.price;
    const slope = sp.length >= 10 ? linreg(sp.slice(-12).map((p) => Math.log(p))).slope : 0;
    const r = sp.length >= 15 ? rsi(sp, 14) ?? 50 : 50;
    const volDaily = sp.length >= 8 ? Math.max(0.012, ewmaVol(logReturns(sp)) || 0.025) : Math.max(0.015, ((c.weeklyVolPct ?? 7) / 100) / Math.sqrt(7));

    // Signed directional component scores (-1 .. +1; positive = bullish, negative = bearish)
    const trendSig = clamp(((c.price - eFast) / Math.max(1e-9, eFast)) * 18 + ((eFast - eSlow) / Math.max(1e-9, eSlow)) * 22 + slope * 40, -1, 1);
    const m7v = c.m7 ?? c.m24 ?? 0;
    const m30v = c.m30 ?? m7v;
    const momSig = clamp(m7v / 14 * 0.65 + m30v / 35 * 0.35, -1, 1);
    const rsiSig =
      r >= 72
        ? trendSig > 0.45
          ? 0.15
          : -clamp((r - 68) / 22, 0.2, 0.85)
        : r <= 32
          ? trendSig < -0.45
            ? -0.15
            : clamp((36 - r) / 22, 0.2, 0.85)
          : clamp((55 - r) / 35, -0.35, 0.45);
    const volSig = clamp(c.reasons.some((x) => /حجم|مومنتوم|نزدیک به سقف/.test(x)) ? 0.55 : m7v > 0 ? 0.25 : -0.25, -1, 1);
    const riskSig =
      c.riskBuy !== null && c.riskSell !== null
        ? clamp((c.riskSell - c.riskBuy) / 60, -1, 1)
        : clamp(-m7v / 25, -0.8, 0.8);

    const w = model.weights;
    const wSum = w.trend + w.momentum + w.rsi + w.volume + w.risk;
    const signedRaw =
      (trendSig * w.trend + momSig * w.momentum + rsiSig * w.rsi + volSig * w.volume + riskSig * w.risk) / Math.max(1e-6, wSum);

    const side: Side = signedRaw >= 0 ? 'long' : 'short';
    const align = (s: number) => (side === 'long' ? s : -s);
    const components: AnalystWeights = {
      trend: clamp(align(trendSig), -1, 1),
      momentum: clamp(align(momSig), -1, 1),
      rsi: clamp(align(rsiSig), -1, 1),
      volume: clamp(align(volSig), -1, 1),
      risk: clamp(align(riskSig), -1, 1),
    };

    const confidence = Math.round(clamp(50 + Math.abs(signedRaw) * 48, 45, 94));
    const entry = roundPx(c.price);
    const stopDist = Math.max(entry * 0.015, entry * volDaily * model.stopAtrMult);
    const stopLoss = roundPx(side === 'long' ? Math.max(entry * 0.65, entry - stopDist) : entry + stopDist);
    const actualRisk = Math.abs(entry - stopLoss);
    const tp1 = roundPx(side === 'long' ? entry + actualRisk : Math.max(entry * 0.2, entry - actualRisk));
    const tp2 = roundPx(side === 'long' ? entry + actualRisk * model.targetRR : Math.max(entry * 0.1, entry - actualRisk * model.targetRR));
    const tp3 = roundPx(side === 'long' ? entry + actualRisk * (model.targetRR + 1) : Math.max(entry * 0.05, entry - actualRisk * (model.targetRR + 1)));

    // Conservative volatility-scaled leverage capped by model.maxLeverageCap,
    // automatically stepped down so stopLoss ALWAYS triggers safely before liquidation price
    const rawLev = volDaily <= 0.022 ? model.maxLeverageCap : volDaily <= 0.038 ? Math.min(2, model.maxLeverageCap) : 1;
    let leverage = confidence >= 68 ? Math.max(1, rawLev) : Math.max(1, Math.min(2, rawLev));
    const mmr = mmrOf(c.symbol);
    let lp = liqPrice(side, entry, leverage, mmr);
    while (leverage > 1 && lp !== null) {
      const slSafe = side === 'long' ? stopLoss > lp * 1.005 : stopLoss < lp * 0.995;
      if (slSafe) break;
      leverage--;
      lp = liqPrice(side, entry, leverage, mmr);
    }

    // Position sizing: risk capitalUsdt * riskPct / 100, capped at 20% of capital
    const riskUsd = capitalUsdt * (clamp(riskPct, 0.25, 5) / 100);
    const stopPct = actualRisk / entry;
    const notionalUsd = stopPct > 0 ? Math.min(capitalUsdt * leverage * 0.25, riskUsd / stopPct) : capitalUsdt * 0.1;
    const marginUsd = Math.max(10, Math.round(notionalUsd / leverage));
    const tomanEquivalent = Math.round(marginUsd * usdtToman);

    const reasons: string[] = [];
    if (side === 'long') {
      reasons.push(trendSig > 0.15 ? 'ساختار روند کوتاه‌مدت بالای میانگین‌های متحرک و شیب صعودی است.' : 'مومنتوم و قدرت نسبی به نفع خریداران است.');
      if (r <= 40) reasons.push(`شاخص RSI (${Math.round(r).toLocaleString('fa-IR')}) در محدوده اشباع فروش و مستعد برگشت است.`);
    } else {
      reasons.push(trendSig < -0.1 ? 'روند کوتاه‌مدت نزولی و زیر میانگین‌های متحرک قرار دارد.' : 'فشار فروش و ریسک افت در افق پیش‌رو بر خرید غلبه دارد.');
      if (r >= 68) reasons.push(`شاخص RSI (${Math.round(r).toLocaleString('fa-IR')}) در ناحیه اشباع خرید است.`);
    }
    if (c.reasons.length) reasons.push(c.reasons[0]);
    reasons.push(`اهرم ${leverage.toLocaleString('fa-IR')}× با حد ضرر ${((actualRisk / entry) * 100).toLocaleString('fa-IR', { maximumFractionDigits: 1 })}٪ محافظت می‌شود.`);

    calls.push({
      id: `crypto-${c.symbol}-${side}`,
      market: 'crypto',
      symbol: c.symbol,
      label: c.label,
      side,
      actionLabel: side === 'long' ? `پیشنهاد خرید (لانگ) ${c.symbol}` : `پیشنهاد فروش تعهدی (شورت) ${c.symbol}`,
      sessionWindow,
      unit: 'USDT',
      entry,
      entryZone: [roundPx(entry * 0.992), roundPx(entry * 1.008)],
      stopLoss,
      targets: { tp1, tp2, tp3 },
      leverage,
      liqPrice: lp ? roundPx(lp) : null,
      suggestedMarginOrAmount: marginUsd,
      tomanEquivalent,
      riskAmount: Math.round(riskUsd),
      rewardRisk: Math.round((Math.abs(tp2 - entry) / Math.max(1e-9, actualRisk)) * 10) / 10,
      confidence,
      reasons: reasons.slice(0, 3),
      components,
      asOf,
    });
  }

  return calls.sort((a, b) => b.confidence - a.confidence);
}

function buildStockCalls(
  snap: Snapshot,
  model: AnalystModel,
  capitalToman: number,
  riskPct: number,
  now: Date,
): BrokerCall[] {
  const sessionWindow = nextTseSessionWindow(now);
  const asOf = tehranDate(now);
  const opps = new Map<string, StockOpportunity>((snap.stocks.opportunities ?? []).map((o) => [o.symbol, o]));
  const rows: StockRow[] = snap.stocks.rows ?? [];
  const calls: BrokerCall[] = [];

  for (const r of rows) {
    if (!isNum(r.price) || r.price <= 0) continue;
    const entry = Math.round(r.price / 10); // Rial → Toman
    if (entry <= 0) continue;
    const opp = opps.get(r.symbol);
    const hasBuyQueueTrap = r.flags.some((f) => /صف خرید|اشباع/.test(f));
    const hasLossFlag = r.flags.some((f) => /زیان/.test(f));

    const trendSig = clamp(((r.r20 ?? r.chgToday ?? 0) / 18) * 0.7 + ((r.r60 ?? 0) / 35) * 0.3, -1, 1);
    const momSig = clamp(((r.chgToday ?? 0) / 4) * 0.5 + ((r.score - 55) / 40) * 0.5, -1, 1);
    const rsiSig = hasBuyQueueTrap ? -0.45 : opp?.yearLowPct !== null && opp?.yearLowPct !== undefined && opp.yearLowPct <= 10 ? 0.55 : 0.15;
    const volSig = clamp(((r.volSurge ?? 1) - 1) / 2, -0.5, 1);
    const riskSig = isNum(r.riskMonth) ? clamp((50 - r.riskMonth) / 45, -1, 1) : 0;

    const w = model.weights;
    const wSum = w.trend + w.momentum + w.rsi + w.volume + w.risk;
    const signedRaw =
      (trendSig * w.trend + momSig * w.momentum + rsiSig * w.rsi + volSig * w.volume + riskSig * w.risk) / Math.max(1e-6, wSum);

    // For stocks: clear buy vs sell/trim recommendation
    const isSell = (isNum(r.riskMonth) && r.riskMonth >= 65) || ((r.r20 ?? 0) < -4 && r.score < 55) || (hasLossFlag && r.score < 60);
    const side: Side = isSell || signedRaw < -0.05 ? 'short' : 'long';
    if (side === 'long' && opp?.sellQueue === true) continue; // avoid buying straight into a lock-limit sell queue

    const align = (s: number) => (side === 'long' ? s : -s);
    const components: AnalystWeights = {
      trend: clamp(align(trendSig), -1, 1),
      momentum: clamp(align(momSig), -1, 1),
      rsi: clamp(align(rsiSig), -1, 1),
      volume: clamp(align(volSig), -1, 1),
      risk: clamp(align(riskSig), -1, 1),
    };

    const confidence = Math.round(clamp(52 + Math.abs(signedRaw) * 44 + (r.score >= 70 && side === 'long' ? 6 : 0), 48, 92));
    const stopPct = clamp(0.035 * model.stopAtrMult, 0.03, 0.09);
    const stopLoss = Math.round(side === 'long' ? entry * (1 - stopPct) : entry * (1 + stopPct));
    const riskDist = Math.abs(entry - stopLoss);
    const tp1 = Math.round(side === 'long' ? entry + riskDist : Math.max(1, entry - riskDist));
    const tp2 = Math.round(side === 'long' ? entry + riskDist * model.targetRR : Math.max(1, entry - riskDist * model.targetRR));
    const tp3 = Math.round(side === 'long' ? entry + riskDist * (model.targetRR + 1) : Math.max(1, entry - riskDist * (model.targetRR + 1)));

    const riskToman = Math.round(capitalToman * (clamp(riskPct, 0.25, 5) / 100));
    const suggestedToman = Math.round(Math.min(capitalToman * 0.25, riskToman / Math.max(0.01, stopPct)));

    const reasons: string[] = [];
    if (side === 'long') {
      reasons.push(`امتیاز غربال ${r.score.toLocaleString('fa-IR')} از ۱۰۰${isNum(r.r20) ? ` و بازده ۲۰ روزه ${r.r20.toLocaleString('fa-IR', { maximumFractionDigits: 1 })}٪` : ''}.`);
      if (isNum(r.pe) && r.pe > 0) reasons.push(`نسبت P/E برابر ${r.pe.toLocaleString('fa-IR', { maximumFractionDigits: 1 })} در محدوده منطقی است.`);
    } else {
      reasons.push(isNum(r.riskMonth) && r.riskMonth >= 65 ? `ریسک ماهانه نماد بالا (${Math.round(r.riskMonth).toLocaleString('fa-IR')}) است؛ کاهش وزن یا خروج منطقی‌تر است.` : 'مومنتوم منفی و ضعف نسبی به شاخص؛ پیشنهاد فروش در جلسه بعدی بورس.');
      if (r.flags.length) reasons.push(`هشدار تابلو: ${r.flags[0]}.`);
    }
    if (r.reasons.length) reasons.push(r.reasons[0]);

    calls.push({
      id: `stock-${r.symbol}-${side}`,
      market: 'stock',
      symbol: r.symbol,
      label: `${r.symbol} (${r.name})`,
      side,
      actionLabel: side === 'long' ? `خرید ${r.symbol} در جلسه بعدی بورس` : `فروش / کاهش وزن ${r.symbol} در جلسه بعدی`,
      sessionWindow,
      unit: 'تومان',
      entry,
      entryZone: [Math.round(entry * 0.985), Math.round(entry * 1.015)],
      stopLoss,
      targets: { tp1, tp2, tp3 },
      leverage: 1,
      liqPrice: null,
      suggestedMarginOrAmount: suggestedToman,
      tomanEquivalent: suggestedToman,
      riskAmount: riskToman,
      rewardRisk: Math.round((Math.abs(tp2 - entry) / Math.max(1, riskDist)) * 10) / 10,
      confidence,
      reasons: reasons.slice(0, 3),
      components,
      asOf,
    });
  }

  return calls.sort((a, b) => b.confidence - a.confidence);
}

export function buildBrokerDesk(
  snap: Snapshot,
  model: AnalystModel,
  opts: { capitalToman?: number; riskPct?: number; now?: Date } = {},
): BrokerDesk {
  const capitalToman = isNum(opts.capitalToman) && opts.capitalToman > 0 ? opts.capitalToman : 50_000_000;
  const riskPct = isNum(opts.riskPct) && opts.riskPct > 0 ? clamp(opts.riskPct, 0.25, 5) : 2;
  const now = opts.now ?? new Date();

  const cryptoCalls = buildCryptoCalls(snap, model, capitalToman, riskPct, now).slice(0, 8);
  const stockCalls = buildStockCalls(snap, model, capitalToman, riskPct, now).slice(0, 8);
  const all = [...cryptoCalls, ...stockCalls].sort((a, b) => b.confidence - a.confidence);

  const longs = all.filter((c) => c.side === 'long').length;
  const shorts = all.filter((c) => c.side === 'short').length;
  const marketRegime: BrokerDesk['marketRegime'] = longs > shorts * 1.5 ? 'risk-on' : shorts > longs * 1.5 ? 'risk-off' : 'mixed';
  const regimeSummary =
    marketRegime === 'risk-on'
      ? `غلبه روندهای صعودی (${longs.toLocaleString('fa-IR')} فرصت خرید در برابر ${shorts.toLocaleString('fa-IR')} سیگنال فروش)؛ اولویت با ورود پله‌ای روی حمایت‌ها.`
      : marketRegime === 'risk-off'
        ? `فشار فروش و احتیاط در بازار (${shorts.toLocaleString('fa-IR')} موقعیت فروش/شورت)؛ مدیریت ریسک و حد ضرر سخت‌گیرانه توصیه می‌شود.`
        : `بازار دوگانه (${longs.toLocaleString('fa-IR')} موقعیت خرید و ${shorts.toLocaleString('fa-IR')} موقعیت فروش)؛ انتخاب گزینشی با اهرم محدود بهترین عملکرد را دارد.`;

  return {
    generatedAt: snap.generatedAt,
    marketRegime,
    regimeSummary,
    topPick: all[0] ?? null,
    cryptoCalls,
    stockCalls,
    modelVersion: model.version,
  };
}

// ── Real-price evaluation & self-optimization loop ──────────────────────────

export function livePriceMapFromSnapshot(snap: Snapshot): Record<string, number> {
  const map: Record<string, number> = {};
  for (const k of ['btc', 'eth'] as const) {
    const p = snap.live.items.find((i) => i.key === k)?.price;
    if (isNum(p) && p > 0) map[`crypto:${k.toUpperCase()}`] = p;
  }
  for (const c of [...snap.crypto.coins, ...snap.crypto.memes]) {
    if (isNum(c.price) && c.price > 0) map[`crypto:${c.symbol.toUpperCase()}`] ??= c.price;
  }
  for (const s of snap.stocks.rows) {
    if (isNum(s.price) && s.price > 0) map[`stock:${s.symbol}`] = s.price / 10; // toman
  }
  return map;
}

export function tradePriceKey(t: Pick<VirtualTrade, 'market' | 'symbol'>): string {
  return t.market === 'crypto' ? `crypto:${t.symbol.toUpperCase()}` : `stock:${t.symbol}`;
}

export function openVirtualTradeFromCall(call: BrokerCall, nowMs: number, auto: boolean): VirtualTrade {
  return {
    id: `vt-${call.market}-${call.symbol}-${nowMs.toString(36)}`,
    callId: call.id,
    market: call.market,
    symbol: call.symbol,
    label: call.label,
    side: call.side,
    unit: call.unit,
    entry: call.entry,
    stopLoss: call.stopLoss,
    tp1: call.targets.tp1,
    tp2: call.targets.tp2,
    tp3: call.targets.tp3,
    leverage: call.leverage,
    liqPrice: call.liqPrice,
    marginOrAmount: call.suggestedMarginOrAmount,
    openedAt: nowMs,
    openedAsOf: call.asOf,
    status: 'open',
    currentPrice: call.entry,
    exitPrice: null,
    exitAt: null,
    roePct: 0,
    maxFavorablePct: 0,
    maxAdversePct: 0,
    components: call.components,
    auto,
  };
}

export function computeTradeRoePct(t: Pick<VirtualTrade, 'market' | 'side' | 'entry' | 'leverage'>, mark: number): number {
  if (!(t.entry > 0) || !(mark > 0)) return 0;
  const dir = t.side === 'long' ? 1 : -1;
  const rawMove = dir * ((mark - t.entry) / t.entry);
  // Real Iranian TSE round-trip fee (~1.2512% incl. 0.5% sell tax) vs crypto taker RT
  const tseRt = VENUE_COSTS.tse_spot.buyFeeRate + VENUE_COSTS.tse_spot.sellFeeRate;
  const feeRoundTrip = t.market === 'crypto' ? TAKER_FEE * 2 : tseRt;
  return Math.max(-100, (rawMove - feeRoundTrip) * Math.max(1, t.leverage) * 100);
}

export function evaluateVirtualTrades(
  trades: VirtualTrade[],
  prices: Record<string, number>,
  nowMs: number,
): { trades: VirtualTrade[]; newlyClosed: VirtualTrade[] } {
  const newlyClosed: VirtualTrade[] = [];
  const next = trades.map((orig) => {
    if (orig.status !== 'open') return orig;
    const t = { ...orig };
    const mark = prices[tradePriceKey(t)];
    const ageDays = (nowMs - t.openedAt) / DAY_MS;
    const maxDays = t.market === 'crypto' ? 5 : 10;

    if (isNum(mark) && mark > 0) {
      t.currentPrice = mark;
      t.roePct = Math.round(computeTradeRoePct(t, mark) * 100) / 100;
      t.maxFavorablePct = Math.max(t.maxFavorablePct, t.roePct);
      t.maxAdversePct = Math.min(t.maxAdversePct, t.roePct);

      const hitLiq = t.liqPrice !== null && (t.side === 'long' ? mark <= t.liqPrice : mark >= t.liqPrice);
      const hitSl = t.side === 'long' ? mark <= t.stopLoss : mark >= t.stopLoss;
      const hitTp3 = t.side === 'long' ? mark >= t.tp3 : mark <= t.tp3;
      const hitTp2 = t.side === 'long' ? mark >= t.tp2 : mark <= t.tp2;

      if (hitLiq) {
        t.status = 'liquidated';
        t.roePct = -100;
        t.exitPrice = t.liqPrice!;
        t.exitAt = nowMs;
      } else if (hitSl) {
        t.status = 'sl';
        t.exitPrice = t.stopLoss;
        t.roePct = Math.round(computeTradeRoePct(t, t.stopLoss) * 100) / 100;
        t.exitAt = nowMs;
      } else if (hitTp3) {
        t.status = 'tp3';
        t.exitPrice = t.tp3;
        t.roePct = Math.round(computeTradeRoePct(t, t.tp3) * 100) / 100;
        t.exitAt = nowMs;
      } else if (hitTp2) {
        t.status = 'tp2';
        t.exitPrice = t.tp2;
        t.roePct = Math.round(computeTradeRoePct(t, t.tp2) * 100) / 100;
        t.exitAt = nowMs;
      } else if (ageDays >= maxDays) {
        t.status = 'expired';
        t.exitPrice = mark;
        t.exitAt = nowMs;
      }
    } else if (ageDays >= maxDays * 2) {
      t.status = 'expired';
      t.exitPrice = t.currentPrice;
      t.exitAt = nowMs;
    }

    if (t.status !== 'open') newlyClosed.push(t);
    return t;
  });

  return { trades: next, newlyClosed };
}

function summarizeStats(closed: VirtualTrade[]): MarketStats {
  if (!closed.length) return EMPTY_STATS();
  const wins = closed.filter((t) => t.roePct > 0);
  const losses = closed.filter((t) => t.roePct <= 0);
  const grossWin = wins.reduce((s, t) => s + t.roePct, 0);
  const grossLoss = losses.reduce((s, t) => s + Math.abs(t.roePct), 0);
  const ordered = [...closed].sort((a, b) => (a.exitAt ?? a.openedAt) - (b.exitAt ?? b.openedAt));
  let streak = 0;
  for (let i = ordered.length - 1; i >= 0; i--) {
    const win = ordered[i].roePct > 0;
    if (i === ordered.length - 1) streak = win ? 1 : -1;
    else if ((streak > 0 && win) || (streak < 0 && !win)) streak += win ? 1 : -1;
    else break;
  }
  return {
    totalEvaluated: closed.length,
    wins: wins.length,
    losses: losses.length,
    winRatePct: Math.round((wins.length / closed.length) * 1000) / 10,
    avgRoePct: Math.round((closed.reduce((s, t) => s + t.roePct, 0) / closed.length) * 100) / 100,
    profitFactor: grossLoss > 0 ? Math.round((grossWin / grossLoss) * 100) / 100 : grossWin > 0 ? 9.99 : null,
    streak,
  };
}

export function optimizeAnalystModel(
  current: AnalystModel,
  newlyClosed: VirtualTrade[],
  allTrades: VirtualTrade[],
  nowIso: string = new Date().toISOString(),
): AnalystModel {
  const m = normalizeAnalystModel(current);
  const closedAll = allTrades.filter((t) => t.status !== 'open');
  const nextStats = {
    ...summarizeStats(closedAll),
    crypto: summarizeStats(closedAll.filter((t) => t.market === 'crypto')),
    stock: summarizeStats(closedAll.filter((t) => t.market === 'stock')),
  };
  if (!newlyClosed.length) {
    return { ...m, stats: nextStats };
  }

  // Mild shrinkage (0.03) toward DEFAULT_ANALYST_MODEL to avoid overfitting
  const shrink = 0.03;
  const toward = (v: number, d: number) => d + (v - d) * (1 - shrink);
  const nextW: AnalystWeights = {
    trend: toward(m.weights.trend, DEFAULT_ANALYST_MODEL.weights.trend),
    momentum: toward(m.weights.momentum, DEFAULT_ANALYST_MODEL.weights.momentum),
    rsi: toward(m.weights.rsi, DEFAULT_ANALYST_MODEL.weights.rsi),
    volume: toward(m.weights.volume, DEFAULT_ANALYST_MODEL.weights.volume),
    risk: toward(m.weights.risk, DEFAULT_ANALYST_MODEL.weights.risk),
  };

  // Update each factor weight based on difference between win and loss contributions
  const keys: (keyof AnalystWeights)[] = ['trend', 'momentum', 'rsi', 'volume', 'risk'];
  const lr = clamp(newlyClosed.length / 8, 0.08, 0.25);
  const notes: string[] = [];

  for (const k of keys) {
    const winScores = newlyClosed.filter((t) => t.roePct > 0).map((t) => t.components[k]);
    const lossScores = newlyClosed.filter((t) => t.roePct <= 0).map((t) => t.components[k]);
    const avgW = winScores.length ? winScores.reduce((a, b) => a + b, 0) / winScores.length : 0;
    const avgL = lossScores.length ? lossScores.reduce((a, b) => a + b, 0) / lossScores.length : 0;
    const delta = (avgW - avgL) * lr;
    nextW[k] = Math.round(clamp(nextW[k] + delta, 0.5, 1.8) * 100) / 100;
  }

  // Stop & target calibration
  let stopAtrMult = toward(m.stopAtrMult, DEFAULT_ANALYST_MODEL.stopAtrMult);
  let targetRR = toward(m.targetRR, DEFAULT_ANALYST_MODEL.targetRR);
  let minConfidence = toward(m.minConfidence, DEFAULT_ANALYST_MODEL.minConfidence);
  let maxLeverageCap = m.maxLeverageCap;

  const stopReversals = newlyClosed.filter((t) => t.status === 'sl' && t.maxFavorablePct >= 1.5).length;
  if (stopReversals > newlyClosed.length * 0.35) {
    stopAtrMult = Math.round(clamp(stopAtrMult + 0.12, 1.0, 2.5) * 100) / 100;
    notes.push('فاصله حد ضرر کمی بازتر شد تا نوسان‌های کاذب باعث خروج زودهنگام نشوند');
  } else if (newlyClosed.filter((t) => t.roePct < -8).length > newlyClosed.length * 0.3) {
    stopAtrMult = Math.round(clamp(stopAtrMult - 0.1, 1.0, 2.5) * 100) / 100;
    notes.push('حد ضرر برای مهار زیان هر معامله تنگ‌تر شد');
  }

  const wins = newlyClosed.filter((t) => t.roePct > 0);
  if (wins.length >= 2) {
    const avgMfe = wins.reduce((s, t) => s + t.maxFavorablePct, 0) / wins.length;
    if (avgMfe > 8) {
      targetRR = Math.round(clamp(targetRR + 0.1, 1.5, 3.0) * 100) / 100;
      notes.push('نسبت حد سود به ضرر افزایش یافت');
    }
  }

  const batchWinRate = (wins.length / newlyClosed.length) * 100;
  if (batchWinRate < 45 || newlyClosed.some((t) => t.status === 'liquidated')) {
    minConfidence = Math.round(clamp(minConfidence + 2, 52, 78));
    maxLeverageCap = Math.max(1, maxLeverageCap - 1);
    notes.push('آستانه اطمینان بالاتر رفت و سقف اهرم محافظه‌کارانه‌تر شد');
  } else if (batchWinRate >= 65 && (nextStats.profitFactor ?? 0) >= 1.5 && closedAll.length >= 4) {
    minConfidence = Math.round(clamp(minConfidence - 1, 52, 78));
    maxLeverageCap = Math.min(5, maxLeverageCap + 1);
    notes.push('به دلیل نرخ برد بالا، انعطاف فیلتر ورود و سقف اهرم کمی بهبود یافت');
  }

  const fromVersion = m.version;
  const toVersion = m.version + 1;
  const summary =
    notes.length > 0
      ? `ارزیابی ${newlyClosed.length.toLocaleString('fa-IR')} معامله مجازی (نرخ برد ${Math.round(batchWinRate).toLocaleString('fa-IR')}٪): ${notes.join('؛ ')}.`
      : `ارزیابی ${newlyClosed.length.toLocaleString('fa-IR')} معامله مجازی روی قیمت واقعی انجام و وزن عامل‌ها به‌روز شد.`;

  return {
    version: toVersion,
    updatedAt: nowIso,
    weights: nextW,
    minConfidence,
    stopAtrMult,
    targetRR,
    maxLeverageCap,
    stats: nextStats,
    journal: [{ at: nowIso, fromVersion, toVersion, closedCount: newlyClosed.length, winRatePct: Math.round(batchWinRate), summary }, ...m.journal].slice(0, 30),
  };
}
