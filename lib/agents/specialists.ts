// Guardrailed Specialist Agents (Deterministic Core — cannot be bypassed by LLM prompt injection):
//   1. RiskGuardianAgent (with Veto Power)
//   2. MarketIntelligenceAgent (source-grounded, filtered to user's portfolio & Iranian macro regime)
//   3. PortfolioRebalancerAgent (threshold-based rebalancing above 30% Rial hurdle & friction)
//   4. BehavioralFinanceCoachAgent (FOMO, idle-cash paralysis, debt-trap, over-budget friction)

import { isNum } from '@/lib/num';
import type { Snapshot } from '@/lib/types';
import { fisherRealReturnPct } from '@/lib/quant/risk-engine';

export interface RiskGuardianVerdict {
  readonly approved: boolean;
  readonly vetoReasons: string[];
  readonly warnings: string[];
  readonly maxSafeDeployableToman: number;
  readonly maxSafeLeverage: number;
  readonly emergencyCoveredPct: number | null;
  readonly chequeShortfallRisk: boolean;
}

export interface GroundedMarketBrief {
  readonly available: boolean;
  readonly asOf: string | null;
  readonly staleWarning: string | null;
  readonly regime: string;
  readonly bubbleAlerts: string[];
  readonly relevantQuotes: { key: string; label: string; price: number; unit: string; changePct: number | null; stale: boolean }[];
}

export interface RebalanceBrief {
  readonly fixedIncomeRealPct: number;
  readonly shieldPct: number | null;
  readonly idleCashToman: number;
  readonly actionNeeded: boolean;
  readonly recommendations: string[];
}

export interface BehavioralBrief {
  readonly frictionLevel: 'none' | 'gentle' | 'firm';
  readonly flags: { code: string; message: string }[];
}

const numOrNull = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);

/**
 * 1. Risk Guardian Agent (Deterministic Veto Power).
 * Inspects scrubbed financial summary + market bubbles and enforces hard household survival rules.
 */
export function evaluateRiskGuardian(
  summary: Record<string, unknown>,
  snap: Snapshot | null,
): RiskGuardianVerdict {
  const s = summary as Record<string, any>;
  const vetoReasons: string[] = [];
  const warnings: string[] = [];

  const emMonths = numOrNull(s?.health?.emergencyMonthsCovered);
  const emTarget = numOrNull(s?.settings?.emergencyTargetMonths) ?? 4;
  const lowest30 = numOrNull(s?.next30Days?.lowestCashToman);
  const debtServicePct = numOrNull(s?.health?.debtServicePct);
  const deployable = Math.max(0, numOrNull(s?.inflationStrategy?.deployableSurplusToman) ?? 0);

  const emergencyCoveredPct = emMonths !== null && emTarget > 0 ? Math.round((emMonths / emTarget) * 100) : null;
  const chequeShortfallRisk = lowest30 !== null && lowest30 < 0;

  if (chequeShortfallRisk) {
    vetoReasons.push(
      `خطر کسری نقدینگی و چک برگشتی (صیاد) در ۳۰ روز آینده: کف موجودی پیش‌بینی‌شده ${Math.round(lowest30!).toLocaleString('fa-IR')} تومان منفی است.`,
    );
  }
  if (emergencyCoveredPct !== null && emergencyCoveredPct < 80) {
    vetoReasons.push(
      `صندوق اضطراری فقط ${emergencyCoveredPct.toLocaleString('fa-IR')}٪ تکمیل است (${emMonths?.toFixed(1)} ماه از ${emTarget} ماه هدف)؛ ورود به دارایی پرریسک یا اهرمی وتو شد.`,
    );
  }
  if (debtServicePct !== null && debtServicePct > 45) {
    warnings.push(`نسبت اقساط به درآمد (${Math.round(debtServicePct).toLocaleString('fa-IR')}٪) در ناحیه فشار نقدینگی است؛ از تعهد بدهی جدید پرهیز کنید.`);
  }
  if (snap?.live.coinBubblePct != null && snap.live.coinBubblePct > 18) {
    warnings.push(`حباب سکه امامی بالاست (${snap.live.coinBubblePct.toFixed(1)}٪)؛ برای خرید جدید، طلای ۱۸/صندوق طلا کم‌ریسک‌تر است.`);
  }
  if (snap?.live.usdtPremiumPct != null && snap.live.usdtPremiumPct > 4.5) {
    warnings.push(`پرمیوم تتر نسبت به دلار آزاد بالاست (${snap.live.usdtPremiumPct.toFixed(1)}٪).`);
  }

  const approved = vetoReasons.length === 0;
  const maxSafeDeployableToman = approved ? deployable : 0;
  const maxSafeLeverage = !approved ? 1 : (debtServicePct !== null && debtServicePct > 35) ? 1 : 3;

  return {
    approved,
    vetoReasons,
    warnings,
    maxSafeDeployableToman,
    maxSafeLeverage,
    emergencyCoveredPct,
    chequeShortfallRisk,
  };
}

/**
 * 2. Market Intelligence Agent (Source-Grounded & Filtered).
 * Only pulls quotes relevant to Iranian household wealth & user holdings, flagging any staleness explicitly.
 */
export function buildGroundedMarketBrief(snap: Snapshot | null): GroundedMarketBrief {
  if (!snap) {
    return {
      available: false,
      asOf: null,
      staleWarning: 'داده‌های زنده بازار در لحظه پاسخ‌گویی در دسترس نبود؛ از ارائه قیمت لحظه‌ای خودداری کن.',
      regime: 'نامشخص (آفلاین)',
      bubbleAlerts: [],
      relevantQuotes: [],
    };
  }

  const keys = ['usd', 'usdt', 'g18', 'coin', 'nim', 'rob', 'btc', 'eth', 'tse'];
  const relevantQuotes = keys
    .map((k) => snap.live.items.find((i) => i.key === k))
    .filter((it): it is NonNullable<typeof it> => !!it && isNum(it.price))
    .map((it) => ({
      key: it.key,
      label: it.label,
      price: Math.round(it.price!),
      unit: it.unit === 'toman' ? 'تومان' : it.unit === 'usd' ? 'دلار' : 'واحد',
      changePct: isNum(it.changePct) ? Math.round(it.changePct * 10) / 10 : null,
      stale: !!it.asOf,
    }));

  const staleCount = relevantQuotes.filter((q) => q.stale).length;
  const staleWarning = staleCount > 0 ? `${staleCount} دارایی از آخرین قیمت بسته‌شده (بازار تعطیل یا منبع غیرفعال) استفاده می‌کند.` : null;

  const bubbleAlerts: string[] = [];
  if (isNum(snap.live.coinBubblePct) && snap.live.coinBubblePct > 15) bubbleAlerts.push(`حباب سکه امامی: ${snap.live.coinBubblePct.toFixed(1)}٪`);
  if (isNum(snap.live.g18BubblePct) && snap.live.g18BubblePct > 5) bubbleAlerts.push(`حباب طلای ۱۸ عیار: ${snap.live.g18BubblePct.toFixed(1)}٪`);
  if (isNum(snap.live.usdtPremiumPct) && snap.live.usdtPremiumPct > 4) bubbleAlerts.push(`پرمیوم تتر بر دلار: ${snap.live.usdtPremiumPct.toFixed(1)}٪`);

  const usdChg = relevantQuotes.find((q) => q.key === 'usd')?.changePct ?? 0;
  const btcChg = relevantQuotes.find((q) => q.key === 'btc')?.changePct ?? 0;
  const regime =
    usdChg >= 2.5
      ? 'فشار ارزی صعودی (اولویت حفظ قدرت خرید و پرهیز از خرید در سقف حباب)'
      : usdChg <= -2
        ? 'اصلاح کوتاه‌مدت ارزی (فرصت خرید پله‌ای DCA بدون شتاب)'
        : btcChg <= -5
          ? 'نوسان نزولی رمزارز (کنترل اهرم و پرهیز از خرید انتقام‌جویانه)'
          : 'رژیم متعادل بازار';

  return {
    available: true,
    asOf: snap.generatedAt,
    staleWarning,
    regime,
    bubbleAlerts,
    relevantQuotes,
  };
}

/**
 * 3. Portfolio & Rebalancing Agent (Real-Return & Threshold-Based).
 */
export function buildRebalanceBrief(summary: Record<string, unknown>, fixedIncomeYieldPct: number): RebalanceBrief {
  const s = summary as Record<string, any>;
  const infPct = numOrNull(s?.settings?.expectedInflationPct) ?? 40;
  const fixedIncomeRealPct = Math.round(fisherRealReturnPct(fixedIncomeYieldPct, infPct) * 10) / 10;
  const shieldPct = numOrNull(s?.inflationStrategy?.shieldPct);
  const idleCashToman = Math.max(0, numOrNull(s?.inflationStrategy?.idleCashToman) ?? 0);
  const recommendations: string[] = [];

  if (idleCashToman > 15_000_000) {
    recommendations.push(
      `نقد راکد (${idleCashToman.toLocaleString('fa-IR')} تومان) بالاتر از سپر ایمن است؛ انتقال پله‌ای به صندوق درآمد ثابت یا هسته ضدتورم پیشنهاد می‌شود.`,
    );
  }
  if (shieldPct !== null && shieldPct < 45) {
    recommendations.push(`سهم سپر تورمی (${Math.round(shieldPct).toLocaleString('fa-IR')}٪) کمتر از آستانه ۴۵٪ است؛ بازتوازن پله‌ای (فقط اگر سود جابه‌جایی از کارمزد بیشتر باشد).`);
  }
  if (fixedIncomeRealPct < -5) {
    recommendations.push(`بازده واقعی صندوق درآمد ثابت (${fixedIncomeRealPct.toLocaleString('fa-IR')}٪) منفی است؛ فقط برای باکت اضطراری و نقدینگی استفاده شود.`);
  }

  return {
    fixedIncomeRealPct,
    shieldPct,
    idleCashToman,
    actionNeeded: recommendations.length > 0,
    recommendations,
  };
}

/**
 * 4. Behavioral Finance Coach Agent.
 * Detects behavioral traps in user summary & inserts smart friction warnings.
 */
export function detectBehavioralPatterns(
  summary: Record<string, unknown>,
  snap: Snapshot | null,
): BehavioralBrief {
  const s = summary as Record<string, any>;
  const flags: { code: string; message: string }[] = [];

  const idleCash = numOrNull(s?.inflationStrategy?.idleCashToman) ?? 0;
  const monthlyErosion = numOrNull(s?.inflationStrategy?.monthlyErosionToman) ?? 0;
  const overBudget = numOrNull(s?.budgets?.overBudgetCount) ?? 0;
  const hotBudget = numOrNull(s?.budgets?.hotBudgetCount) ?? 0;
  const debtService = numOrNull(s?.health?.debtServicePct);

  if (idleCash > 30_000_000 && monthlyErosion > 800_000) {
    flags.push({
      code: 'idle_cash_paralysis',
      message: `تعلل در تبدیل نقد راکد: ماهانه حدود ${Math.round(monthlyErosion).toLocaleString('fa-IR')} تومان از قدرت خرید پول نقد بدون بازده شما فرسایش می‌یابد.`,
    });
  }
  if (overBudget >= 2 || hotBudget >= 3) {
    flags.push({
      code: 'budget_creep',
      message: `الگوی نشت هزینه: ${overBudget.toLocaleString('fa-IR')} دسته بودجه رد شده و ${hotBudget.toLocaleString('fa-IR')} دسته در آستانه هشدار است.`,
    });
  }
  if (debtService !== null && debtService > 42) {
    flags.push({
      code: 'debt_stress',
      message: `فشار بالای اقساط (${Math.round(debtService).toLocaleString('fa-IR')}٪ درآمد): پیش از هر خرید قسطی جدید، ۲۴ ساعت مکث و بررسی با ابزار محاسبه وام الزامی است.`,
    });
  }
  if (snap?.live.coinBubblePct != null && snap.live.coinBubblePct > 20) {
    flags.push({
      code: 'fomo_bubble_risk',
      message: `ریسک FOMO در حباب سکه (${snap.live.coinBubblePct.toFixed(1)}٪): از خرید هیجانی در اوج حباب خودداری و خرید پله‌ای (DCA) جایگزین شود.`,
    });
  }

  const frictionLevel: BehavioralBrief['frictionLevel'] =
    flags.length >= 2 ? 'firm' : flags.length === 1 ? 'gentle' : 'none';

  return { frictionLevel, flags };
}
