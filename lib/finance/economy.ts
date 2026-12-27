// Inflation-economy strategy & fast-logging habit engine for Iranian personal finance.
// Pure, deterministic, on-device only (zero network calls; CLAUDE.md rule 7).
// All internal monetary values are in RIAL; display formatting converts to toman (÷ 10).

import { dailyProfit, sumRows } from '../biz/reports';
import { isoToJalali, JALALI_MONTHS } from '../jalali';
import { nominalToEffectiveAnnualPct } from '../quant/risk-engine';
import { openChecks } from './balance';
import {
  accountBalances,
  addDays,
  bizAccountIds,
  budgetStatus,
  health,
  loanState,
  monthOf,
  monthTotals,
  netWorth,
  personalSide,
  realReturnPct,
  unitPrice,
  type PriceItem,
} from './calc';
import type { FinanceData, Iso, TxnKind } from './model';
import { assetPerformance, portfolioPerformance } from './performance';
import { liquidityPlan } from './planning';

export type PillarStatus = 'strong' | 'watch' | 'risk';

export interface PillarAction {
  text: string;
  href: string;
  label: string;
}

export interface PreservationPillar {
  netUsd: number | null;
  netGoldGrams: number | null;
  hedgeRial: number;
  fixedIncomeRial: number;
  erodingCashRial: number;
  grossAssetRial: number;
  shieldPct: number | null;
  safeBufferRial: number;
  idleCashRial: number;
  monthlyErosionRial: number;
  annualErosionRial: number;
  fixedIncomeRealPct: number;
  portfolioRealPct: number | null;
  portfolioUsdPct: number | null;
  bubbleWarn: string | null;
  status: PillarStatus;
  headline: string;
  action: PillarAction;
}

export interface IncomePillar {
  monthIncomeRial: number;
  avgIncomeRial: number;
  monthSavingsRial: number;
  savingsRatePct: number | null;
  deployableSurplusRial: number;
  incomeStreams: number;
  cheapDebtRial: number;
  expensiveDebtRial: number;
  bizProfit30Rial: number | null;
  status: PillarStatus;
  headline: string;
  action: PillarAction;
}

export interface ExpenseCategoryShare {
  categoryId: string | null;
  name: string;
  rial: number;
  sharePct: number;
}

export interface ExpensePillar {
  monthExpenseRial: number;
  avgExpenseRial: number;
  expenseVsAvgPct: number | null;
  fixedCommitmentsPct: number | null;
  hotBudgetCount: number;
  overBudgetCount: number;
  firstShortfallDate: Iso | null;
  topCategories: ExpenseCategoryShare[];
  status: PillarStatus;
  headline: string;
  action: PillarAction;
}

export interface EconomyStrategy {
  today: Iso;
  inflationPct: number;
  safeYieldPct: number;
  preservation: PreservationPillar;
  income: IncomePillar;
  expenses: ExpensePillar;
}

export interface MarketBubbles {
  coinBubblePct?: number | null;
  g18BubblePct?: number | null;
  usdtPremiumPct?: number | null;
}

const tomanFa = (rial: number) => `${Math.round(rial / 10).toLocaleString('fa-IR')} تومان`;

export function economyStrategy(d: FinanceData, items: PriceItem[], today: Iso, market?: MarketBubbles): EconomyStrategy {
  const nw = netWorth(d, items, today);
  const h = health(d, items, today);
  const m = monthOf(today);
  const mt = monthTotals(d, m);
  const lp = liquidityPlan(d, today, 30, false);
  const bal = accountBalances(d);
  const inf = Math.max(0, d.settings.inflationPct);
  const safeYield = d.settings.safeYieldPct;

  // ── Pillar 1: Preservation (حفظ ارزش دارایی‌ها) ────────────────────────────
  const usdRial = unitPrice('usd', items)?.rial ?? null;
  const g18Rial = unitPrice('g18', items)?.rial ?? null;
  const netUsd = usdRial && usdRial > 0 ? nw.netRial / usdRial : null;
  const netGoldGrams = g18Rial && g18Rial > 0 ? nw.netRial / g18Rial : null;

  const hedgeRial = Math.max(0, nw.marketRial) + Math.max(0, nw.manualRial);
  let fixedIncomeRial = 0;
  let erodingCashRial = 0;
  for (const a of d.accounts) {
    if (a.archived || a.bizId) continue;
    const b = Math.max(0, bal[a.id] ?? 0);
    if (a.kind === 'fund') fixedIncomeRial += b;
    else if (a.kind === 'bank' || a.kind === 'cash' || a.kind === 'wallet') erodingCashRial += b;
  }
  const grossAssetRial = hedgeRial + fixedIncomeRial + erodingCashRial;
  const shieldPct = grossAssetRial > 0 ? (hedgeRial / grossAssetRial) * 100 : null;

  const safeBufferRial = Math.max(lp.obligationsRial, h.avgExpenseRial * Math.min(2, Math.max(1, d.settings.emergencyMonths / 2)));
  const idleCashRial = Math.max(0, erodingCashRial - safeBufferRial);
  const monthlyErosionRial = inf > 0 ? Math.round(idleCashRial * (1 - 1 / Math.pow(1 + inf / 100, 1 / 12))) : 0;
  const annualErosionRial = inf > 0 ? Math.round(idleCashRial * (1 - 1 / (1 + inf / 100))) : 0;
  const fixedIncomeRealPct = realReturnPct(safeYield, inf);

  const perfs = d.assets
    .map((a) => assetPerformance(a, nw.byAsset.find((x) => x.id === a.id)?.rial ?? null, usdRial, today, inf))
    .filter((x): x is NonNullable<typeof x> => !!x);
  const portPerf = portfolioPerformance(perfs);
  const portfolioRealPct = portPerf?.realPct ?? null;
  const portfolioUsdPct = portPerf?.usdGrowthPct ?? null;

  const bubbleParts: string[] = [];
  if (market?.coinBubblePct != null && market.coinBubblePct > 15) bubbleParts.push(`حباب سکه امامی (${market.coinBubblePct.toLocaleString('fa-IR', { maximumFractionDigits: 1 })}٪)`);
  if (market?.g18BubblePct != null && market.g18BubblePct > 5) bubbleParts.push(`حباب طلای ۱۸ عیار (${market.g18BubblePct.toLocaleString('fa-IR', { maximumFractionDigits: 1 })}٪)`);
  if (market?.usdtPremiumPct != null && market.usdtPremiumPct > 4) bubbleParts.push(`پرمیوم تتر (${market.usdtPremiumPct.toLocaleString('fa-IR', { maximumFractionDigits: 1 })}٪)`);
  const bubbleWarn = bubbleParts.length ? `هشدار حباب: ${bubbleParts.join(' و ')} بالاست؛ برای ورود جدید احتیاط کنید.` : null;

  let presStatus: PillarStatus = 'strong';
  let presHeadline = 'ترکیب دارایی در برابر تورم متعادل است.';
  let presAction: PillarAction = { text: 'بررسی بازده واقعی دارایی‌ها در سرمایه‌ها', href: '/assets', label: 'سرمایه‌ها' };

  if (grossAssetRial <= 0) {
    presStatus = 'watch';
    presHeadline = 'هنوز دارایی یا حسابی ثبت نشده تا سپر تورمی سنجیده شود.';
    presAction = { text: 'موجودی حساب‌ها و دارایی‌های طلا/ارز را ثبت کنید.', href: '/assets', label: 'ثبت دارایی' };
  } else if (idleCashRial > safeBufferRial * 0.5 && monthlyErosionRial >= 5_000_000) {
    presStatus = 'risk';
    presHeadline = `${tomanFa(idleCashRial)} نقد راکد دارید که ماهانه حدود ${tomanFa(monthlyErosionRial)} از قدرت خریدش کم می‌شود.`;
    presAction = { text: 'مازاد نقد را به دارایی پوششی یا صندوق درآمد ثابت منتقل کنید.', href: '/portfolio', label: 'سبد پیشنهادی' };
  } else if (shieldPct !== null && shieldPct < 40 && grossAssetRial > safeBufferRial) {
    presStatus = 'risk';
    presHeadline = `سهم دارایی‌های پوششی تورم فقط ${Math.round(shieldPct).toLocaleString('fa-IR')}٪ است.`;
    presAction = { text: 'سهم دارایی‌های هم‌تراز دلار/طلا را تقویت کنید.', href: '/assets', label: 'سرمایه‌ها' };
  } else if (bubbleWarn) {
    presStatus = 'watch';
    presHeadline = bubbleWarn;
    presAction = { text: 'حباب‌ها و گزینه‌های کم‌ریسک‌تر را در نمای بازار ببینید.', href: '/market', label: 'نمای بازار' };
  } else if (shieldPct !== null && shieldPct < 60) {
    presStatus = 'watch';
    presHeadline = `${Math.round(shieldPct).toLocaleString('fa-IR')}٪ دارایی‌ها سپر تورمی دارند؛ بخش نقدی بیش از سپر را رصد کنید.`;
    presAction = { text: 'مقایسه سبد فعلی با سبد پیشنهادی.', href: '/portfolio', label: 'سبد پیشنهادی' };
  } else if (shieldPct !== null) {
    presHeadline = `${Math.round(shieldPct).toLocaleString('fa-IR')}٪ دارایی‌ها در دارایی‌های پوششی تورم محافظت می‌شوند.`;
  }

  // ── Pillar 2: Income & Growth (کسب درآمد و رشد سرمایه) ───────────────────
  const deployableSurplusRial = Math.max(0, Math.min(idleCashRial, lp.low.balanceRial - h.avgExpenseRial));
  const biz = bizAccountIds(d);
  const from90 = addDays(today, -89);
  const incomeCats = new Set<string>();
  for (const t of d.txns) {
    if (t.date < from90 || t.date > today) continue;
    const side = personalSide(t, biz);
    if (side?.kind === 'income') incomeCats.add(side.categoryId ?? 'i-other');
  }
  const incomeStreams = incomeCats.size + (d.biz ? 1 : 0);

  let cheapDebtRial = 0;
  let expensiveDebtRial = 0;
  for (const l of d.loans) {
    if (l.direction !== 'borrowed') continue;
    const st = loanState(l, today);
    if (st.done || st.remainingPrincipalRial <= 0) continue;
    // Compare effective annual loan rate against effective annual inflation (not nominal vs effective)
    const effRate = nominalToEffectiveAnnualPct(l.annualRatePct);
    if (effRate < inf - 5) cheapDebtRial += st.remainingPrincipalRial;
    else if (effRate >= inf) expensiveDebtRial += st.remainingPrincipalRial;
  }

  const bizProfit30Rial = d.biz ? sumRows(dailyProfit(d.biz, addDays(today, -29), today)).profitRial : null;

  let incStatus: PillarStatus = 'strong';
  let incHeadline = 'جریان درآمد و مازاد سرمایه‌گذاری وضعیت سالمی دارد.';
  let incAction: PillarAction = { text: 'فرصت‌های شروع رشد بورس و کریپتو را ببینید.', href: '/growth', label: 'دیده‌بان رشد' };

  if (expensiveDebtRial > 0) {
    incStatus = 'risk';
    incHeadline = `${tomanFa(expensiveDebtRial)} بدهی با نرخ بالاتر از تورم دارید؛ تسویه زودهنگام آن بازده واقعی تضمین‌شده دارد.`;
    incAction = { text: 'برنامه تسویه بدهی پرهزینه را در وام‌ها بررسی کنید.', href: '/debts', label: 'وام و بدهی' };
  } else if (mt.incomeRial === 0 && h.avgIncomeRial === 0) {
    incStatus = 'watch';
    incHeadline = 'درآمدی در دفتر ثبت نشده؛ ثبت درآمدها ظرفیت پس‌انداز و رشد را روشن می‌کند.';
    incAction = { text: 'درآمدهای پیش‌رو یا دریافتی‌های این ماه را ثبت کنید.', href: '/budget', label: 'درآمد و بودجه' };
  } else if (mt.savingsRatePct !== null && mt.savingsRatePct < 10) {
    incStatus = mt.savingsRatePct < 0 ? 'risk' : 'watch';
    incHeadline =
      mt.savingsRatePct < 0
        ? `این ماه خرج از درآمد جلو زده (نرخ پس‌انداز ${Math.round(mt.savingsRatePct).toLocaleString('fa-IR')}٪).`
        : `نرخ پس‌انداز این ماه ${Math.round(mt.savingsRatePct).toLocaleString('fa-IR')}٪ است؛ برای رشد سرمایه هدف بالای ۲۰٪ بگذارید.`;
    incAction = { text: 'مسیرهای رشد درآمد یا کاهش خرج را بررسی کنید.', href: d.biz ? '/biz' : '/growth', label: d.biz ? 'کسب‌وکار' : 'دیده‌بان رشد' };
  } else if (deployableSurplusRial >= 10_000_000) {
    incStatus = 'watch';
    incHeadline = `${tomanFa(deployableSurplusRial)} مازاد قابل سرمایه‌گذاری بدون فشار به نقدینگی ۳۰ روزه دارید.`;
    incAction = { text: 'روندهای تازه رشد و سبد پیشنهادی را بررسی کنید.', href: '/growth', label: 'دیده‌بان رشد' };
  } else if (cheapDebtRial > 0) {
    incHeadline = `${tomanFa(cheapDebtRial)} تسهیلات کم‌بهره (نرخ واقعی منفی در تورم) دارید؛ پیش‌تاخت آن منطقی نیست.`;
  } else if (mt.savingsRatePct !== null) {
    incHeadline = `نرخ پس‌انداز این ماه ${Math.round(mt.savingsRatePct).toLocaleString('fa-IR')}٪ است${incomeStreams > 1 ? ` از ${incomeStreams.toLocaleString('fa-IR')} منبع درآمد` : ''}.`;
  }

  // ── Pillar 3: Expense Discipline (مدیریت هزینه‌ها) ────────────────────────
  const expenseVsAvgPct = h.avgExpenseRial > 0 ? ((mt.expenseRial - h.avgExpenseRial) / h.avgExpenseRial) * 100 : null;
  const fixedCommitmentsPct = h.avgIncomeRial > 0 ? ((h.monthlyInstallmentsRial + h.monthlyBillsRial) / h.avgIncomeRial) * 100 : null;
  const budgets = budgetStatus(d, m, today);
  const hotBudgetCount = budgets.filter((b) => b.status === 'hot').length;
  const overBudgetCount = budgets.filter((b) => b.status === 'over').length;
  const firstShortfallDate = lp.firstShortfall?.date ?? null;

  const topCategories: ExpenseCategoryShare[] = mt.byCategory.slice(0, 3).map((b) => ({
    categoryId: b.categoryId,
    name: d.categories.find((c) => c.id === b.categoryId)?.name ?? 'سایر هزینه‌ها',
    rial: b.rial,
    sharePct: mt.expenseRial > 0 ? (b.rial / mt.expenseRial) * 100 : 0,
  }));

  let expStatus: PillarStatus = 'strong';
  let expHeadline = 'هزینه‌ها و تعهدات ماهانه تحت کنترل است.';
  let expAction: PillarAction = { text: 'جزئیات بودجه و هزینه‌های این ماه.', href: '/budget', label: 'بودجه' };

  if (firstShortfallDate) {
    const j = isoToJalali(firstShortfallDate);
    const jText = `${j.jd.toLocaleString('fa-IR')} ${JALALI_MONTHS[j.jm - 1]}`;
    expStatus = 'risk';
    expHeadline = `در سناریوی محافظه‌کارانه، احتمال کسری نقدینگی از ${jText} دیده می‌شود.`;
    expAction = { text: 'تعهدات، چک‌ها و هزینه‌های پیش‌رو را مدیریت کنید.', href: '/debts', label: 'وام، چک و قبض' };
  } else if (overBudgetCount > 0) {
    expStatus = 'risk';
    expHeadline = `${overBudgetCount.toLocaleString('fa-IR')} ردیف بودجه این ماه از سقف عبور کرده است.`;
    expAction = { text: 'ردیف‌های پرخرج بودجه را مهار کنید.', href: '/budget', label: 'بودجه' };
  } else if (fixedCommitmentsPct !== null && fixedCommitmentsPct > 45) {
    expStatus = 'risk';
    expHeadline = `اقساط و قبوض ثابت ${Math.round(fixedCommitmentsPct).toLocaleString('fa-IR')}٪ درآمد ماهانه را می‌برند.`;
    expAction = { text: 'تعهدات ثابت ماهانه را در بدهی‌ها بازنگری کنید.', href: '/debts', label: 'وام و قبض' };
  } else if (hotBudgetCount > 0 || (expenseVsAvgPct !== null && expenseVsAvgPct > 20)) {
    expStatus = 'watch';
    expHeadline =
      hotBudgetCount > 0
        ? `${hotBudgetCount.toLocaleString('fa-IR')} بودجه سریع‌تر از تقویم ماه مصرف می‌شود.`
        : `خرج این ماه ${Math.round(expenseVsAvgPct!).toLocaleString('fa-IR')}٪ بالاتر از میانگین ۹۰ روزه است.`;
    expAction = { text: 'سرعت خرج دسته‌ها را در بودجه کنترل کنید.', href: '/budget', label: 'بودجه' };
  } else if (mt.expenseRial === 0) {
    expStatus = 'watch';
    expHeadline = 'هنوز هزینه‌ای در این ماه ثبت نشده؛ ثبت منظم پایه کنترل تورم شخصی است.';
    expAction = { text: 'با یک جمله صوتی اولین هزینه را ثبت کنید.', href: '/transactions', label: 'تراکنش‌ها' };
  }

  return {
    today,
    inflationPct: inf,
    safeYieldPct: safeYield,
    preservation: {
      netUsd,
      netGoldGrams,
      hedgeRial,
      fixedIncomeRial,
      erodingCashRial,
      grossAssetRial,
      shieldPct,
      safeBufferRial,
      idleCashRial,
      monthlyErosionRial,
      annualErosionRial,
      fixedIncomeRealPct,
      portfolioRealPct,
      portfolioUsdPct,
      bubbleWarn,
      status: presStatus,
      headline: presHeadline,
      action: presAction,
    },
    income: {
      monthIncomeRial: mt.incomeRial,
      avgIncomeRial: h.avgIncomeRial,
      monthSavingsRial: mt.netRial,
      savingsRatePct: mt.savingsRatePct,
      deployableSurplusRial,
      incomeStreams,
      cheapDebtRial,
      expensiveDebtRial,
      bizProfit30Rial,
      status: incStatus,
      headline: incHeadline,
      action: incAction,
    },
    expenses: {
      monthExpenseRial: mt.expenseRial,
      avgExpenseRial: h.avgExpenseRial,
      expenseVsAvgPct,
      fixedCommitmentsPct,
      hotBudgetCount,
      overBudgetCount,
      firstShortfallDate,
      topCategories,
      status: expStatus,
      headline: expHeadline,
      action: expAction,
    },
  };
}

export interface FrequentTemplate {
  label: string;
  note: string;
  kind: Exclude<TxnKind, 'transfer'>;
  categoryId: string | null;
  accountId: string;
  avgAmountRial: number;
  count: number;
}

export interface LoggingHabit {
  todayCount: number;
  streakDays: number;
  pendingInboxCount: number;
  balanceGapCount: number;
  nudgeLevel: 'urgent' | 'remind' | 'good';
  nudgeText: string;
  frequentTemplates: FrequentTemplate[];
}

export function loggingHabit(d: FinanceData, today: Iso): LoggingHabit {
  const txnDates = new Set(d.txns.map((t) => t.date));
  const todayCount = d.txns.filter((t) => t.date === today).length;

  let streakDays = 0;
  let cursor = todayCount > 0 ? today : addDays(today, -1);
  while (txnDates.has(cursor) && streakDays < 365) {
    streakDays++;
    cursor = addDays(cursor, -1);
  }

  const pendingInboxCount = d.inbox.length;
  const balanceGapCount = openChecks(d).length;

  let nudgeLevel: LoggingHabit['nudgeLevel'] = 'good';
  let nudgeText = `امروز ${todayCount.toLocaleString('fa-IR')} تراکنش ثبت کرده‌اید${streakDays > 1 ? ` · ${streakDays.toLocaleString('fa-IR')} روز ثبت پیاپی` : ''}.`;

  if (pendingInboxCount > 0) {
    nudgeLevel = 'urgent';
    nudgeText = `${pendingInboxCount.toLocaleString('fa-IR')} پیامک یا ردیف بانکی منتظر تأیید است؛ با چند ثانیه ثبت، موجودی و بودجه دقیق می‌شود.`;
  } else if (balanceGapCount > 0) {
    nudgeLevel = 'urgent';
    nudgeText = `${balanceGapCount.toLocaleString('fa-IR')} حساب با موجودی بانک اختلاف دارد؛ احتمالاً یک خرج جا افتاده — الان در ۱۰ ثانیه با صدا ثبتش کنید.`;
  } else if (todayCount === 0) {
    nudgeLevel = 'remind';
    nudgeText = streakDays > 0
      ? `امروز هنوز تراکنشی ثبت نشده! با یک جمله ۱۰ ثانیه‌ای رکورد ${streakDays.toLocaleString('fa-IR')} روزه‌تان را حفظ کنید.`
      : 'امروز هنوز تراکنشی ثبت نشده؛ با یک جمله ۱۰ ثانیه‌ای دخل یا خرج امروز را ثبت کنید.';
  }

  // Frequent personal templates from the last 90 days (fallback to all txns if short history)
  const from90 = addDays(today, -89);
  const biz = bizAccountIds(d);
  const catMap = new Map(d.categories.map((c) => [c.id, c.name]));
  const liveAccIds = new Set(d.accounts.filter((a) => !a.archived && a.kind !== 'person').map((a) => a.id));
  const fallbackAcc = d.accounts.find((a) => !a.archived && a.kind !== 'person' && !a.bizId)?.id ?? d.accounts[0]?.id ?? '';

  const groups = new Map<
    string,
    {
      label: string;
      note: string;
      kind: Exclude<TxnKind, 'transfer'>;
      categoryId: string | null;
      accCounts: Map<string, number>;
      totalRial: number;
      count: number;
      lastDate: Iso;
    }
  >();

  for (const t of d.txns) {
    if (t.date < from90 || t.date > today) continue;
    if (t.kind === 'transfer' || biz.has(t.accountId)) continue;
    const cleanNote = (t.note ?? '').trim();
    const catName = (t.categoryId ? catMap.get(t.categoryId) : null) ?? (t.kind === 'income' ? 'درآمد' : 'سایر');
    const label = cleanNote && cleanNote.length <= 24 ? cleanNote : catName;
    const key = `${t.kind}|${t.categoryId ?? ''}|${label}`;
    let g = groups.get(key);
    if (!g) {
      g = {
        label,
        note: cleanNote && cleanNote.length <= 24 ? cleanNote : '',
        kind: t.kind,
        categoryId: t.categoryId ?? null,
        accCounts: new Map(),
        totalRial: 0,
        count: 0,
        lastDate: t.date,
      };
      groups.set(key, g);
    }
    g.totalRial += t.amountRial;
    g.count += 1;
    if (t.date >= g.lastDate) g.lastDate = t.date;
    if (liveAccIds.has(t.accountId)) g.accCounts.set(t.accountId, (g.accCounts.get(t.accountId) ?? 0) + 1);
  }

  const frequentTemplates: FrequentTemplate[] = [...groups.values()]
    .sort((a, b) => b.count - a.count || (b.lastDate > a.lastDate ? 1 : -1))
    .slice(0, 6)
    .map((g) => {
      const topAcc = [...g.accCounts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? fallbackAcc;
      return {
        label: g.label,
        note: g.note,
        kind: g.kind,
        categoryId: g.categoryId,
        accountId: topAcc,
        avgAmountRial: Math.round(g.totalRial / g.count),
        count: g.count,
      };
    });

  return {
    todayCount,
    streakDays,
    pendingInboxCount,
    balanceGapCount,
    nudgeLevel,
    nudgeText,
    frequentTemplates,
  };
}
