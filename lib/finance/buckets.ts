// Smart Capital Buckets & Inflation-Adjusted Monthly DCA Planner for Iran's Economy.
// Separates user wealth strictly into 4 disciplined buckets (isolated from business accounts):
//   1. Emergency & Liquidity (3–6 months living expenses + 60-day obligations → Fixed-Income Fund ~30%)
//   2. Monthly Cash-Flow & Obligations (30-day everyday + fixed obligations → Bank/Cash)
//   3. Core Inflation-Hedge Wealth (Gold, FX, Quality Equity — long-term purchasing-power shield)
//   4. Active Trading Budget (max 15% of investable surplus, LOCKED to 0 when emergency < 80% funded)
// Pure, deterministic, on-device only (CLAUDE.md rule 7).

import {
  accountBalances,
  bizAccountIds,
  daysBetween,
  health,
  netWorth,
  upcoming,
  type PriceItem,
} from './calc';
import { isMoneyAccount, type FinanceData, type Iso } from './model';
import type { AssetBucketClass } from '@/lib/quant/stress-test';

export type BucketId = 'obligations' | 'emergency' | 'core_hedge' | 'active_trading';

export interface CapitalBucket {
  readonly id: BucketId;
  readonly label: string;
  readonly venueHint: string;
  readonly currentRial: number;
  readonly targetRial: number;
  readonly gapRial: number; // positive = shortfall, 0 = funded
  readonly coveragePct: number; // 0..100+
  readonly status: 'funded' | 'partial' | 'deficit' | 'locked';
  readonly note: string;
}

export interface DcaStep {
  readonly bucketId: BucketId;
  readonly label: string;
  readonly amountRial: number;
  readonly sharePct: number;
  readonly reason: string;
}

export interface CapitalBucketsPlan {
  readonly totalPersonalWealthRial: number;
  readonly buckets: CapitalBucket[];
  /** Maximum capital strictly safe to deploy in active trading (BrokerDesk / Swing / Futures) */
  readonly safeActiveTradingBudgetRial: number;
  /** True when Emergency Bucket is < 80% funded (Risk Guardian locks active/leveraged trading) */
  readonly tradingLocked: boolean;
  readonly tradingLockReason: string | null;
  /** Monthly surplus available for Smart DCA */
  readonly monthlySurplusRial: number;
  readonly dcaPlan: DcaStep[];
  /** Asset-class breakdown in Rial for feeding directly into runPortfolioStressTest / MonteCarlo */
  readonly stressAllocation: Partial<Record<AssetBucketClass, number>>;
}

export function computeCapitalBuckets(
  d: FinanceData,
  items: PriceItem[],
  today: Iso,
): CapitalBucketsPlan {
  const biz = bizAccountIds(d);
  const bal = accountBalances(d);
  const nw = netWorth(d, items, today);
  const h = health(d, items, today);

  // Strict personal-only liquid balances (never mix business till/card into personal emergency!)
  let personalBankCashRial = 0;
  let personalFundRial = 0;
  for (const a of d.accounts) {
    if (!isMoneyAccount(a) || biz.has(a.id)) continue;
    const b = Math.max(0, bal[a.id] ?? 0);
    if (a.kind === 'fund') personalFundRial += b;
    else personalBankCashRial += b;
  }

  // Classify market & manual assets for both buckets and stress-test allocation
  let coreHedgeRial = 0;
  let activeCryptoRial = 0;
  const stressAllocation: Partial<Record<AssetBucketClass, number>> = {
    cash_rial: personalBankCashRial,
    fixed_income: personalFundRial,
    usd_usdt: 0,
    gold: 0,
    coin: 0,
    tse: 0,
    crypto: 0,
  };

  for (const a of d.assets) {
    const val = Math.max(0, nw.byAsset.find((x) => x.id === a.id)?.rial ?? 0);
    if (val <= 0) continue;
    if (a.kind === 'market') {
      if (a.key === 'btc' || a.key === 'eth') {
        activeCryptoRial += val;
        stressAllocation.crypto = (stressAllocation.crypto ?? 0) + val;
      } else if (a.key === 'usd' || a.key === 'usdt') {
        coreHedgeRial += val;
        stressAllocation.usd_usdt = (stressAllocation.usd_usdt ?? 0) + val;
      } else if (a.key === 'coin' || a.key === 'nim' || a.key === 'rob') {
        coreHedgeRial += val;
        stressAllocation.coin = (stressAllocation.coin ?? 0) + val;
      } else {
        coreHedgeRial += val;
        stressAllocation.gold = (stressAllocation.gold ?? 0) + val;
      }
    } else {
      coreHedgeRial += val;
      // Treat manual equity/property conservatively in core hedge (gold/tse mix)
      stressAllocation.tse = (stressAllocation.tse ?? 0) + val;
    }
  }

  // Upcoming 30-day & 60-day personal obligations (loans, cheques, bills)
  const dues60 = upcoming(d, today, 60).filter((x) => x.rial < 0 && x.type !== 'lend');
  const obs30Rial = -dues60.filter((x) => daysBetween(today, x.date) <= 30).reduce((s, x) => s + x.rial, 0);
  const obs60Rial = -dues60.reduce((s, x) => s + x.rial, 0);

  const avgExp = Math.max(h.avgExpenseRial, h.monthlyInstallmentsRial + h.monthlyBillsRial);
  const emergencyMonths = Math.max(3, Math.min(12, d.settings.emergencyMonths || 4));

  // Bucket targets (in Rial)
  const obligationsTarget = Math.round(Math.max(obs30Rial, avgExp));
  const emergencyTarget = Math.round(avgExp * emergencyMonths + Math.max(0, obs60Rial - obs30Rial));

  // Allocate personal cash + fixed income across Bucket 1 (obligations) then Bucket 2 (emergency)
  const obligationsCurrent = Math.min(personalBankCashRial, obligationsTarget);
  const excessBankCash = Math.max(0, personalBankCashRial - obligationsTarget);
  const emergencyCurrent = personalFundRial + excessBankCash;

  const totalPersonalWealthRial = Math.round(personalBankCashRial + personalFundRial + coreHedgeRial + activeCryptoRial);
  const investableWealth = Math.max(0, totalPersonalWealthRial - obligationsTarget - emergencyTarget);

  const emergencyCovPct = emergencyTarget > 0 ? Math.round((emergencyCurrent / emergencyTarget) * 100) : 100;
  const tradingLocked = emergencyTarget > 0 && emergencyCovPct < 80;
  const tradingLockReason = tradingLocked
    ? `صندوق اضطراری فقط ${emergencyCovPct.toLocaleString('fa-IR')}٪ تکمیل است؛ تا رسیدن به ۸۰٪ پوشش، بودجه معامله اهرمی و پرریسک قفل می‌ماند.`
    : null;

  // Active trading budget: max 15% of investable surplus (0 when emergency is below 80%)
  const activeTarget = tradingLocked ? 0 : Math.round(investableWealth * 0.15);
  const coreTarget = Math.max(0, Math.round(investableWealth - activeTarget));
  const safeActiveTradingBudgetRial = tradingLocked ? 0 : Math.max(0, Math.round(Math.min(activeTarget, Math.max(0, emergencyCurrent - emergencyTarget) + activeCryptoRial)));

  const statusOf = (cur: number, tgt: number, locked = false): CapitalBucket['status'] => {
    if (locked) return 'locked';
    if (tgt <= 0 || cur >= tgt) return 'funded';
    if (cur >= tgt * 0.6) return 'partial';
    return 'deficit';
  };

  const buckets: CapitalBucket[] = [
    {
      id: 'obligations',
      label: 'باکت جریان نقد و تعهدات ۳۰روزه',
      venueHint: 'حساب بانکی جاری (جدا از حساب کسب‌وکار)',
      currentRial: Math.round(obligationsCurrent),
      targetRial: obligationsTarget,
      gapRial: Math.max(0, Math.round(obligationsTarget - obligationsCurrent)),
      coveragePct: obligationsTarget > 0 ? Math.round((obligationsCurrent / obligationsTarget) * 100) : 100,
      status: statusOf(obligationsCurrent, obligationsTarget),
      note: 'پوشش مخارج روزمره و اقساط/چک‌های ۳۰ روز آینده برای جلوگیری از چک برگشتی.',
    },
    {
      id: 'emergency',
      label: `باکت اضطراری (${emergencyMonths.toLocaleString('fa-IR')} ماه هزینه)`,
      venueHint: `صندوق درآمد ثابت (~${Math.round(d.settings.safeYieldPct).toLocaleString('fa-IR')}٪ با نقدشوندگی آنی)`,
      currentRial: Math.round(emergencyCurrent),
      targetRial: emergencyTarget,
      gapRial: Math.max(0, Math.round(emergencyTarget - emergencyCurrent)),
      coveragePct: emergencyCovPct,
      status: statusOf(emergencyCurrent, emergencyTarget),
      note: 'سپر حیاتی در برابر قطع درآمد یا شوک بازار؛ ورود این پول به بازارهای پرنوسان ممنوع است.',
    },
    {
      id: 'core_hedge',
      label: 'باکت هسته ثروت ضدتورم',
      venueHint: 'طلای ۱۸/صندوق طلا، دلار/تتر و سهام بنیادی',
      currentRial: Math.round(coreHedgeRial),
      targetRial: coreTarget,
      gapRial: Math.max(0, Math.round(coreTarget - coreHedgeRial)),
      coveragePct: coreTarget > 0 ? Math.round((coreHedgeRial / coreTarget) * 100) : (coreHedgeRial > 0 ? 100 : 0),
      status: statusOf(coreHedgeRial, coreTarget),
      note: 'حفظ و رشد قدرت خرید بلندمدت بالاتر از تورم ساختاری ایران.',
    },
    {
      id: 'active_trading',
      label: 'باکت بودجه معامله فعال',
      venueHint: 'سقف حداکثر ۱۵٪ از مازاد سرمایه‌گذاری (میز کارگزار / نوسان‌گیری)',
      currentRial: Math.round(activeCryptoRial),
      targetRial: activeTarget,
      gapRial: Math.max(0, Math.round(activeTarget - activeCryptoRial)),
      coveragePct: activeTarget > 0 ? Math.round((activeCryptoRial / activeTarget) * 100) : 0,
      status: statusOf(activeCryptoRial, activeTarget, tradingLocked),
      note: tradingLockReason ?? 'بودجه ایزوله‌شده برای معاملات فعال با کنترل افت سرمایه.',
    },
  ];

  // Smart Monthly DCA Allocation (strict Iranian priority order)
  const monthlySurplusRial = Math.max(0, Math.round(h.avgIncomeRial - h.avgExpenseRial));
  const dcaPlan: DcaStep[] = [];
  if (monthlySurplusRial > 0) {
    let rem = monthlySurplusRial;
    const obsGap = buckets[0].gapRial;
    const emGap = buckets[1].gapRial;

    if (obsGap > 0 && rem > 0) {
      const alloc = Math.min(rem, obsGap);
      dcaPlan.push({
        bucketId: 'obligations',
        label: 'تکمیل سپر تعهدات ۳۰روزه',
        amountRial: alloc,
        sharePct: Math.round((alloc / monthlySurplusRial) * 100),
        reason: 'اولویت اول: پوشش کامل چک‌ها و اقساط ماه جاری.',
      });
      rem -= alloc;
    }

    if (emGap > 0 && rem > 0) {
      // Direct 60% of remaining surplus (or exact gap) to Emergency Fund, 40% to inflation hedge so user doesn't lose ground while building buffer
      const alloc = Math.min(rem, emGap <= rem ? emGap : Math.round(rem * 0.6));
      dcaPlan.push({
        bucketId: 'emergency',
        label: 'تکمیل صندوق اضطراری (درآمد ثابت)',
        amountRial: alloc,
        sharePct: Math.round((alloc / monthlySurplusRial) * 100),
        reason: 'ایجاد نقدشوندگی امن با سود روزشمار ~۳۰٪.',
      });
      rem -= alloc;
    }

    if (rem > 0) {
      const tradingShare = tradingLocked ? 0 : Math.round(rem * 0.15);
      const coreShare = rem - tradingShare;
      if (coreShare > 0) {
        dcaPlan.push({
          bucketId: 'core_hedge',
          label: 'خرید پله‌ای (DCA) هسته ضدتورم',
          amountRial: coreShare,
          sharePct: Math.round((coreShare / monthlySurplusRial) * 100),
          reason: 'خرید منظم ماهانه طلا/ارز/سهام برای حذف ریسک زمان‌بندی.',
        });
      }
      if (tradingShare > 0) {
        dcaPlan.push({
          bucketId: 'active_trading',
          label: 'شارژ بودجه معامله فعال',
          amountRial: tradingShare,
          sharePct: Math.round((tradingShare / monthlySurplusRial) * 100),
          reason: 'سهم محدود ۱۵٪ برای فرصت‌های فعال بدون تهدید اصل ثروت.',
        });
      }
    }
  }

  return {
    totalPersonalWealthRial,
    buckets,
    safeActiveTradingBudgetRial,
    tradingLocked,
    tradingLockReason,
    monthlySurplusRial,
    dcaPlan,
    stressAllocation,
  };
}
