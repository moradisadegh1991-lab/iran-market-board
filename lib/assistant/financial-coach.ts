// Full Conversational Financial Advisory Brain for the Voice Agent.
// Pure, deterministic, offline-first (zero network calls; CLAUDE.md rule 7).
// Answers ANY personal-finance, investment, loan, stress-test, bucket, attribution, or 4-pillar market
// guidance question in fluent spoken Persian (optimized for Amir/Ganji Piper TTS) + rich UI text.

import { detectBehavioralPatterns } from '@/lib/agents/specialists';
import { loanVsSave } from '@/lib/finance/bnpl';
import { computeCapitalBuckets } from '@/lib/finance/buckets';
import { advisorSummary, health, loanState, netWorth, type PriceItem } from '@/lib/finance/calc';
import { economyStrategy } from '@/lib/finance/economy';
import type { FinanceData, Iso } from '@/lib/finance/model';
import { amountIn, clean, numToWords, tokens } from '@/lib/finance/voice';
import {
  buildSectorAnalystBrief,
  buildSectorTimeline,
  computeSectorHoldings,
  SECTOR_BY_ID,
  type MarketSectorId,
} from '@/lib/market-sectors';
import { fmtPct, isNum } from '@/lib/num';
import { attributePortfolioPerformance } from '@/lib/quant/attribution';
import { fisherRealReturnPct, nominalToEffectiveAnnualPct } from '@/lib/quant/risk-engine';
import { runPortfolioStressTest } from '@/lib/quant/stress-test';
import type { Snapshot } from '@/lib/types';
import { fluentMoneyWords } from '@/lib/voice-io';

export interface FinancialCoachReply {
  readonly intent:
    | 'loan_advice'
    | 'invest_compare'
    | 'stress_test'
    | 'real_attribution'
    | 'buckets_dca'
    | 'sector_brief'
    | 'emergency_survival'
    | 'expense_advice'
    | 'wealth_checkup';
  readonly text: string;
  readonly speech: string;
  readonly link?: { href: string; label: string };
  readonly canEscalateCloud?: boolean;
}

const tomanStr = (rial: number) => `${Math.round(Math.abs(rial) / 10).toLocaleString('fa-IR')} تومان`;
const moneySpoken = (rial: number) => fluentMoneyWords(Math.abs(rial));
const pctSpoken = (p: number) => `${Math.abs(Math.round(p)).toLocaleString('fa-IR')} درصد`;

function extractAmount(c: string) {
  const norm = c.replace(/(میلیون|هزار|میلیارد)ی(?=\s|$)/g, '$1');
  return amountIn(tokens(norm), false);
}

function extractPercent(c: string): number | null {
  const m = c.match(/(\d+(?:\.\d+)?)\s*(?:درصد|%)/);
  if (m) {
    const v = Number(m[1]);
    return Number.isFinite(v) && v > 0 && v <= 200 ? v : null;
  }
  return null;
}

function extractMonths(c: string): number | null {
  const mYear = c.match(/(\d+)\s*سال/);
  if (mYear) return Math.min(360, Math.max(1, Number(mYear[1]) * 12));
  const mMon = c.match(/(\d+)\s*ماه/);
  if (mMon) return Math.min(360, Math.max(1, Number(mMon[1])));
  return null;
}

function detectSector(c: string): MarketSectorId | null {
  if (/(بورس|سهام|فرابورس|شاخص کل|فولاد|شپنا)/.test(c)) return 'stocks';
  if (/(کریپتو|رمزارز|ارز دیجیتال|بیت ?کوین|اتریوم|آلت ?کوین|فیوچرز|نوسان)/.test(c)) return 'crypto';
  if (/(فلزات|طلا|سکه|نقره|انس|حباب سکه)/.test(c)) return 'metals';
  if (/(دلار|تتر|بازار ارز|ارز آزاد|اسکناس|دالر)/.test(c)) return 'fx';
  return null;
}

/** True when an utterance looks like a financial/advisory/planning question rather than random noise. */
export function isFinancialGuidanceQuery(raw: string): boolean {
  const c = clean(raw);
  return /(وام|قسط|تسهیلات|بدهی|طلا|سکه|دلار|تتر|بورس|سهام|کریپتو|بیت ?کوین|فلزات|ارز|سرمایه ?گذاری|پس ?انداز|تورم|بازده|سود|ضرر|ریسک|استرس|شوک|باکت|اضطراری|ترید|معامله|خرید پله|dca|هزینه|خرج|بودجه|درآمد|حقوق|سبد|بازنشستگی|اجاره|رهن|ملک|ماشین|پیش ?بینی|چی بخرم|چیکار کنم|کجا بذارم|بهتره|می ?صرفه|بصرفه|وضعیت مالی|راهنمایی|مشاوره|پیشنهاد|توصیه)/.test(c);
}

/**
 * Deterministic on-device financial advisory agent.
 * Returns null ONLY if the utterance has no recognizable financial/advisory intent.
 */
export function answerFinancialAdvice(
  d: FinanceData,
  items: PriceItem[],
  today: Iso,
  raw: string,
  snap: Snapshot | null = null,
): FinancialCoachReply | null {
  const c = clean(raw);
  if (!c || !isFinancialGuidanceQuery(raw)) return null;

  const infPct = d.settings.inflationPct;
  const safeYieldPct = d.settings.safeYieldPct;
  const buckets = computeCapitalBuckets(d, items, today);
  const econ = economyStrategy(d, items, today, snap?.live);
  const h = health(d, items, today);

  // ── 1. Loan / Installment / Prepayment Arbitrage Advice ──
  if (/(وام|قسط|تسهیلات|تسویه زودتر|زودتر تسویه|اقساط)/.test(c) && /(بگیرم|بهتره|می ?صرفه|بصرفه|تسویه زود|زودتر تسویه|ارزون|گرون|راهنمایی|پیشنهاد|مقایسه|یا پس ?انداز|درصد|ماهه|قسطش چقدر|قسط ماهانه)/.test(c)) {
    const amt = extractAmount(c);
    const rate = extractPercent(c) ?? 23;
    const months = extractMonths(c) ?? 24;

    // Specific new-loan evaluation if an amount was spoken
    if (amt && amt.rial >= 10_000_000) {
      const res = loanVsSave({
        priceRial: amt.rial,
        savedRial: 0,
        downPct: 0,
        months,
        ratePct: rate,
        rateKind: 'declining',
        growthPct: infPct,
        saveYieldPct: safeYieldPct,
      });
      const eff = Math.round(res.effectivePct * 10) / 10;
      const realCost = Math.round(fisherRealReturnPct(eff, infPct) * 10) / 10;
      const affordable = h.avgIncomeRial <= 0 || (h.monthlyInstallmentsRial + res.monthlyRial) / h.avgIncomeRial <= 0.45;
      const verdictText = !affordable
        ? 'با توجه به فشار اقساط روی درآمد ماهانه شما (بالای ۴۵٪)، گرفتن این وام ریسک کسری نقدینگی دارد.'
        : realCost < -3
          ? `از نظر اقتصادی به نفع وام است (نرخ مؤثر ${eff.toLocaleString('fa-IR')}٪ کمتر از تورم ${infPct.toLocaleString('fa-IR')}٪).`
          : 'نرخ مؤثر این وام نزدیک یا بالاتر از تورم است؛ پس‌انداز پله‌ای یا مذاکره برای نرخ پایین‌تر امن‌تر است.';

      return {
        intent: 'loan_advice',
        text: `تحلیل قطعی وام ${tomanStr(amt.rial)} با نرخ ${rate.toLocaleString('fa-IR')}٪ برای ${months.toLocaleString('fa-IR')} ماه:\n• قسط ماهانه: ${tomanStr(res.monthlyRial)}\n• نرخ مؤثر سالانه: ${eff.toLocaleString('fa-IR')}٪ (هزینه واقعی نسبت به تورم: ${fmtPct(realCost, 1)})\n• جمع کل بازپرداخت: ${tomanStr(res.totalPaidRial)}\n• جمع‌بندی: ${verdictText}`,
        speech: `برای وام ${moneySpoken(amt.rial)} با سود ${pctSpoken(rate)} و بازپرداخت ${numToWords(months)} ماهه، قسط ماهانه‌اش حدود ${moneySpoken(res.monthlyRial)} می‌شه و نرخ مؤثرش ${Math.round(eff)} درصده. ${verdictText}`,
        link: { href: '/tools', label: 'ماشین‌حساب وام و پس‌انداز' },
        canEscalateCloud: true,
      };
    }

    // Existing loans prioritization
    const openLoans = d.loans
      .filter((l) => l.direction === 'borrowed')
      .map((l) => ({ loan: l, st: loanState(l, today), eff: nominalToEffectiveAnnualPct(l.annualRatePct) }))
      .filter((x) => !x.st.done && x.st.remainingPrincipalRial > 0)
      .sort((a, b) => b.eff - a.eff);

    if (openLoans.length) {
      const top = openLoans[0];
      const cheapCount = openLoans.filter((x) => x.eff < infPct - 5).length;
      const msg = top.eff >= infPct
        ? `اولویت اول تسویه زودتر «${top.loan.name}» با نرخ مؤثر ${top.eff.toFixed(1)}٪ (بالاتر از تورم ${infPct}٪) و مانده اصل ${tomanStr(top.st.remainingPrincipalRial)} است.`
        : `هر ${openLoans.length.toLocaleString('fa-IR')} وام شما نرخ مؤثری کمتر از تورم ${infPct.toLocaleString('fa-IR')}٪ دارند (بالاترین: «${top.loan.name}» با ${top.eff.toFixed(1)}٪)؛ معمولاً تسویه زودتر وامِ ارزان‌تر از تورم به‌صرفه نیست و بهتر است مازاد پول را در دارایی پوششی بگذارید.`;
      return {
        intent: 'loan_advice',
        text: `${msg}${cheapCount > 0 ? `\nتعداد وام‌های ارزان‌تر از تورم: ${cheapCount.toLocaleString('fa-IR')}.` : ''}`,
        speech: top.eff >= infPct
          ? `اولویت تسویه زودتر با ${top.loan.name} هست چون نرخ مؤثرش حدود ${Math.round(top.eff)} درصده و از تورم بیشتره.`
          : `وام‌های فعلی شما نرخ مؤثرشون از تورم کمتره؛ پس تسویه زودهنگام به صرفه نیست و بهتره مازاد پولت رو حفظ ارزش کنی.`,
        link: { href: '/debts', label: 'وام، چک و قبض' },
        canEscalateCloud: true,
      };
    }
  }

  // ── 2. Stress Test & Shock Simulation ("اگه دلار جهش کنه / سکه بریزه / درآمدم قطع بشه") ──
  if (/(تست استرس|استرس|شوک|جهش (ارز|دلار)|ریزش (سکه|طلا|بورس|کریپتو)|سقوط|بحران|درآمدم.*قطع|قطع.*درآمد)/.test(c)) {
    if (/(درآمدم.*قطع|قطع.*درآمد|بیکار|۳ ماه درآمد|سه ماه درآمد)/.test(c)) {
      const months = h.emergencyMonths ?? 0;
      const em = buckets.buckets.find((b) => b.id === 'emergency')!;
      const text = `با نقدینگی و دارایی نقدشونده فعلی، حدود ${months.toFixed(1)} ماه هزینه زندگی شما پوشش داده می‌شود (باکت اضطراری: ${em.coveragePct.toLocaleString('fa-IR')}٪ تکمیل، ${tomanStr(em.currentRial)} از هدف ${tomanStr(em.targetRial)}). اولویت پرداخت در شرایط قطع درآمد: ۱) چک‌های صیاد و اقساط دارای جریمه، ۲) مسکن و خوراک پایه، ۳) توقف کامل خریدهای غیراساسی.`;
      return {
        intent: 'emergency_survival',
        text,
        speech: `با نقدینگی فعلی حدود ${Math.round(months)} ماه هزینه زندگیت پوشش داده می‌شه و صندوق اضطراریت ${em.coveragePct} درصد تکمیله. در صورت قطع درآمد اولویت اولت چک‌های صیاد و اقساطه.`,
        link: { href: '/assets', label: 'باکت اضطراری و تست استرس' },
        canEscalateCloud: true,
      };
    }

    const shocks = runPortfolioStressTest({
      byClassRial: buckets.stressAllocation,
      monthlyExpenseRial: h.avgExpenseRial,
      annualInflationPct: infPct,
      fixedIncomeYieldPct: safeYieldPct,
    });
    const worst = [...shocks].sort((a, b) => a.realDeltaPct - b.realDeltaPct)[0];
    const fxUp = shocks.find((s) => s.scenarioId === 'fx_shock_up')!;
    const text = buckets.totalPersonalWealthRial <= 0
      ? 'هنوز دارایی یا موجودی کافی ثبت نشده تا تست استرس روی سبد شما اجرا شود.'
      : `نتیجه تست استرس روی سبد ${tomanStr(buckets.totalPersonalWealthRial)} شما:\n• حساس‌ترین سناریو: «${worst.title}» با اثر واقعی ${fmtPct(worst.realDeltaPct, 1)} (اسمی ${fmtPct(worst.nominalDeltaPct, 1)})\n• در جهش ۳۵٪ ارز: اثر واقعی ${fmtPct(fxUp.realDeltaPct, 1)} (اسمی ${fmtPct(fxUp.nominalDeltaPct, 1)})\n• پوشش نقدی پس از بدترین شوک: ${worst.emergencyMonthsAfter !== null ? `${worst.emergencyMonthsAfter.toFixed(1)} ماه` : 'ثبت نشده'}`;
    return {
      intent: 'stress_test',
      text,
      speech: buckets.totalPersonalWealthRial <= 0
        ? 'برای تست استرس، اول موجودی حساب‌ها و دارایی‌هات رو ثبت کن.'
        : `تست استرس سبدت انجام شد. حساس‌ترین شوک برات ${worst.title} هست که حدود ${pctSpoken(worst.realDeltaPct)} قدرت خرید واقعی رو کم می‌کنه؛ ولی در جهش ارز، اثر اسمی سبدت ${pctSpoken(fxUp.nominalDeltaPct)} می‌شه.`,
      link: { href: '/assets', label: 'مشاهده کامل تست استرس و مونت‌کارلو' },
      canEscalateCloud: true,
    };
  }

  // ── 3. Causal Real Return & Inflation Attribution ──
  if (/(سود واقعی|بعد از تورم|توهم تورم|تفکیک عل|آلفا|کارمزد خروج|قدرت خرید واقعی)/.test(c)) {
    const attr = attributePortfolioPerformance(d, items, today);
    if (attr.pricedAssetsCount === 0) {
      return {
        intent: 'real_attribution',
        text: 'برای محاسبه سود واقعی بعد از تورم و تفکیک اثر دلار و کارمزد، در بخش «سرمایه‌ها» تاریخ و مبلغ خرید دارایی‌ها را ثبت کنید.',
        speech: 'برای اینکه سود واقعیت رو بعد از تورم حساب کنم، تاریخ و مبلغ خرید دارایی‌هات رو توی صفحه سرمایه‌ها ثبت کن.',
        link: { href: '/assets', label: 'ثبت تاریخ خرید دارایی‌ها' },
      };
    }
    const text = `تفکیک علّی عملکرد ${attr.pricedAssetsCount.toLocaleString('fa-IR')} دارایی شما:\n• سود/زیان اسمی: ${attr.nominalPnlRial >= 0 ? '+' : '−'}${tomanStr(attr.nominalPnlRial)}\n• سهم تورم (توهم اسمی): ${tomanStr(attr.inflationIllusionRial)}\n• سود/زیان واقعی قدرت خرید: ${attr.realWealthPnlRial >= 0 ? '+' : '−'}${tomanStr(attr.realWealthPnlRial)}\n• اصطکاک تخمینی خروج: ${tomanStr(attr.estimatedFrictionRial)}`;
    return {
      intent: 'real_attribution',
      text,
      speech: `از ${moneySpoken(attr.nominalPnlRial)} سود اسمی، حدود ${moneySpoken(attr.inflationIllusionRial)} فقط اثر تورمه و ${attr.realWealthPnlRial >= 0 ? 'سود واقعی قدرت خریدت' : 'افت واقعی قدرت خریدت'} ${moneySpoken(attr.realWealthPnlRial)} هست.`,
      link: { href: '/assets', label: 'جزئیات تفکیک علّی' },
      canEscalateCloud: true,
    };
  }

  // ── 4. Smart Capital Buckets, Emergency Fund, DCA & Safe Trading Limit ──
  if (/(باکت|صندوق اضطراری|چقدر.*ترید|چقدر.*معامله|بودجه معامله|خرید پله|dca|برنامه پس ?انداز|مازاد ماهانه)/.test(c)) {
    const em = buckets.buckets.find((b) => b.id === 'emergency')!;
    const dcaLines = buckets.dcaPlan.map((s) => `• ${s.label}: ${tomanStr(s.amountRial)} (${s.sharePct.toLocaleString('fa-IR')}٪)`).join('\n');
    const tradeMsg = buckets.tradingLocked
      ? buckets.tradingLockReason!
      : `سقف بودجه امن معامله فعال شما ${tomanStr(buckets.safeActiveTradingBudgetRial)} است.`;
    const text = `وضعیت باکت‌های سرمایه شما:\n• صندوق اضطراری: ${em.coveragePct.toLocaleString('fa-IR')}٪ تکمیل (${tomanStr(em.currentRial)} از ${tomanStr(em.targetRial)})\n• ${tradeMsg}${dcaLines ? `\n• برنامه خرید پله‌ای ماهانه (DCA):\n${dcaLines}` : ''}`;
    return {
      intent: 'buckets_dca',
      text,
      speech: `صندوق اضطراریت ${em.coveragePct} درصد تکمیله. ${buckets.tradingLocked ? 'تا وقتی صندوق اضطراری به هشتاد درصد نرسه، بودجه معامله پرریسک قفله.' : `حداکثر ${moneySpoken(buckets.safeActiveTradingBudgetRial)} می‌تونی برای معامله فعال بذاری.`}`,
      link: { href: '/assets', label: 'باکت‌های هوشمند سرمایه' },
      canEscalateCloud: true,
    };
  }

  // ── 5. Investment Comparison & "What Should I Buy?" ──
  if (/(طلا بخرم یا دلار|دلار بخرم یا طلا|سکه بخرم یا طلا|طلا یا سکه|بورس یا کریپتو|کریپتو یا بورس|چی بخرم|کجا سرمایه|پولمو کجا|مازاد.*چیکار|با .* (میلیون|تومن|تومان) (چی|کجا|چیکار))/.test(c)) {
    const amt = extractAmount(c);
    const amountNote = amt && amt.rial > 0 ? `برای مبلغ ${tomanStr(amt.rial)}` : 'برای سرمایه‌گذاری جدید شما';
    const bestRoute = snap?.live.goldRoutes?.[0];
    const coinB = snap?.live.coinBubblePct;
    const usdtP = snap?.live.usdtPremiumPct;

    if (buckets.tradingLocked) {
      const em = buckets.buckets.find((b) => b.id === 'emergency')!;
      return {
        intent: 'invest_compare',
        text: `${amountNote} — هشدار Risk Guardian:\nصندوق اضطراری شما فقط ${em.coveragePct.toLocaleString('fa-IR')}٪ تکمیل است. اولویت اول: حداقل ۶۰٪ این مبلغ را در صندوق درآمد ثابت (${safeYieldPct.toLocaleString('fa-IR')}٪ نقدشونده) بگذارید و حداکثر ۴۰٪ را به شکل پله‌ای وارد ${bestRoute ? bestRoute.label : 'طلای ۱۸ عیار / صندوق طلا'} کنید.${isNum(coinB) && coinB > 15 ? `\n⚠️ حباب سکه امامی بالاست (${coinB.toFixed(1)}٪)؛ سکه فعلاً گزینه بهینه‌ای نیست.` : ''}`,
        speech: `${amt ? `برای ${moneySpoken(amt.rial)}، ` : ''}چون صندوق اضطراریت هنوز کامل نیست، شصت درصدش رو بذار صندوق درآمد ثابت و بقیه‌اش رو پله‌ای ${bestRoute ? bestRoute.label : 'طلای هجده عیار'} بخر.${isNum(coinB) && coinB > 15 ? ' الان حباب سکه بالاست و سکه به صرفه نیست.' : ''}`,
        link: { href: '/market?sector=metals', label: 'مقایسه زنده بازار و حباب‌ها' },
        canEscalateCloud: true,
      };
    }

    const parts: string[] = [];
    if (bestRoute) parts.push(`ارزان‌ترین مسیر خرید طلا الان «${bestRoute.label}» است.`);
    if (isNum(coinB) && coinB > 15) parts.push(`حباب سکه امامی بالاست (${coinB.toFixed(1)}٪)، پس طلای ۱۸ عیار یا صندوق طلای بورس از سکه کم‌ریسک‌تر است.`);
    if (isNum(usdtP) && usdtP > 3) parts.push(`پرمیوم تتر بالاست (${usdtP.toFixed(1)}٪)؛ دلار نقدی یا طلا از تتر به‌صرفه‌تر است.`);
    parts.push('در افق بلندمدت (بالای ۱ سال) طلا همزمان تورم داخلی و انس جهانی را پوشش می‌دهد و تاریخی بهتر از نگهداری صرف دلار عمل کرده است. ورود را پله‌ای (DCA) انجام دهید.');

    return {
      intent: 'invest_compare',
      text: `پیشنهاد تحلیلی ${amountNote}:\n${parts.map((p) => `• ${p}`).join('\n')}`,
      speech: `${bestRoute ? `الان ارزان‌ترین مسیر طلا ${bestRoute.label} هست. ` : ''}${isNum(coinB) && coinB > 15 ? 'حباب سکه بالاست پس طلای هجده یا صندوق طلا بهتره. ' : ''}در افق بالای یک سال، خرید پله‌ای طلا معمولاً از دلار تنها بهتر عمل می‌کنه.`,
      link: { href: '/market?sector=metals', label: 'مرکز یکپارچه بازار و پیش‌بینی' },
      canEscalateCloud: true,
    };
  }

  // ── 6. 4-Pillar Sector Market & Forecast Briefs ──
  const sec = detectSector(c);
  if (sec && /(وضعیت|چطوره|پیش ?بینی|تحلیل|پیشنهاد|بخرم|بفروشم|آینده|سناریو|روند|چشم ?انداز|حباب)/.test(c)) {
    const meta = SECTOR_BY_ID[sec];
    const sh = computeSectorHoldings(sec, d, items, today);
    const brief = buildSectorAnalystBrief(sec, snap, d, items, today, null);
    const tl = buildSectorTimeline(sec, meta.defaultChartAsset, snap);
    const m1 = tl.horizons.find((x) => x.key === 'm1');
    const y1 = tl.horizons.find((x) => x.key === 'y1');

    const lines = [
      `گزارش یکپارچه بخش ${meta.label} (${tl.todayJalali}):`,
      `• وضعیت جلسه: ${tl.sessionLabel}`,
      `• دارایی شما در این بخش: ${tomanStr(sh.totalValueRial)} (${sh.shareOfWealthPct.toLocaleString('fa-IR')}٪ کل ثروت)`,
      `• تحلیل ایجنت: ${brief.headline}`,
    ];
    if (m1?.basePct !== null && m1) lines.push(`• سناریوی ۱ماهه: پایه ${fmtPct(m1.basePct, 1)} (بازه ${fmtPct(m1.worstPct ?? 0, 1)} تا ${fmtPct(m1.bestPct ?? 0, 1)})`);
    if (y1?.basePct !== null && y1) lines.push(`• سناریوی ۱ساله: پایه ${fmtPct(y1.basePct, 1)} (بازه ${fmtPct(y1.worstPct ?? 0, 1)} تا ${fmtPct(y1.bestPct ?? 0, 1)})`);

    return {
      intent: 'sector_brief',
      text: lines.join('\n'),
      speech: `توی بخش ${meta.shortLabel}، دارایی فعلی تو ${sh.totalValueRial > 0 ? moneySpoken(sh.totalValueRial) : 'صفر'} هست. ${brief.headline}${m1?.basePct !== null && m1 ? ` سناریوی پایه یک‌ماهه حدود ${pctSpoken(m1.basePct)} هست.` : ''}`,
      link: { href: `/market?sector=${sec}`, label: `باز کردن بخش ${meta.shortLabel}` },
      canEscalateCloud: true,
    };
  }

  // ── 7. Expense Discipline & Budget Advice ──
  if (/(هزینه|خرج|بودجه|پولم کم|چرا پولم|صرفه ?جویی|نشت)/.test(c)) {
    const top = econ.expenses.topCategories[0];
    const text = `تحلیل مدیریت هزینه شما:\n• میانگین هزینه ماهانه: ${tomanStr(h.avgExpenseRial)} (نرخ پس‌انداز: ${h.savingsRatePct !== null ? `${Math.round(h.savingsRatePct).toLocaleString('fa-IR')}٪` : 'نامشخص'})\n• تعهدات ثابت نسبت به درآمد: ${econ.expenses.fixedCommitmentsPct !== null ? `${Math.round(econ.expenses.fixedCommitmentsPct).toLocaleString('fa-IR')}٪` : '—'}\n• بیشترین خرج این ماه: ${top ? `«${top.name}» (${tomanStr(top.rial)})` : 'ثبت نشده'}\n• پیشنهاد: ${econ.expenses.headline}`;
    return {
      intent: 'expense_advice',
      text,
      speech: `میانگین خرج ماهانه‌ات حدود ${moneySpoken(h.avgExpenseRial)} هست.${top ? ` بیشترین خرجت توی دسته ${top.name} با ${moneySpoken(top.rial)} بوده.` : ''} ${econ.expenses.headline}`,
      link: { href: '/budget', label: 'مدیریت بودجه' },
      canEscalateCloud: true,
    };
  }

  // ── 8. Complete 3-Pillar Executive Wealth Checkup (catch-all for general financial guidance) ──
  const nw = netWorth(d, items, today);
  const beh = detectBehavioralPatterns(advisorSummary(d, items, today) as unknown as Record<string, unknown>, snap);
  const text = `چکاپ جامع مالی شما (۳ ستون اقتصاد تورمی):\n۱) حفظ ارزش: دارایی خالص ${tomanStr(nw.netRial)} · ${econ.preservation.headline}\n۲) رشد و درآمد: مازاد قابل سرمایه‌گذاری ${tomanStr(econ.income.deployableSurplusRial)} · ${econ.income.headline}\n۳) مدیریت هزینه: ${econ.expenses.headline}${beh.flags[0] ? `\n• نکته رفتاری: ${beh.flags[0].message}` : ''}`;

  return {
    intent: 'wealth_checkup',
    text,
    speech: `دارایی خالصت الان حدود ${moneySpoken(nw.netRial)} هست. از نظر حفظ ارزش، ${econ.preservation.headline} و برای هزینه‌ها، ${econ.expenses.headline}`,
    link: { href: '/advisor', label: 'مشاور چندعاملی مالی' },
    canEscalateCloud: true,
  };
}

const PRIORITY_EXCLUSION =
  /(خریدم|فروختم|دادم|گرفتم|پرداخت کردم|واریز کردم|هزینه کردم|خرج کردم|قرض دادم|قرض گرفتم|اضافه کن|بکن|بذار|بزار|باز کن|برو به|خبرم کن|تیک بزن|پاک کن|از مشاور بپرس|کلود بپرس)/;

/**
 * High-precision advisory matcher that runs BEFORE plain price lookup / transaction recording
 * so explicit financial consultations ("وام ۲۰۰ میلیونی ۲۳ درصد بگیرم؟", "با ۵۰ میلیون طلا بخرم یا دلار؟",
 * "تست استرس سبدم چطوره؟", "پیش‌بینی بازار فلزات چیه؟") are never misread as bare price checks
 * or transactions, while leaving 100% of existing price/chart/command/transaction intents untouched.
 */
export function matchPriorityFinancialAdvice(
  d: FinanceData,
  items: PriceItem[],
  today: Iso,
  raw: string,
  snap: Snapshot | null = null,
): FinancialCoachReply | null {
  const c = clean(raw);
  if (!c || PRIORITY_EXCLUSION.test(c)) return null;
  // Let existing «الان چی بخرم؟» / «پیشنهاد بورس چیه؟» stay with brokerTip when no comparison or amount is given
  if (/^(الان چی بخرم|چی بخرم|چی بفروشم|پیشنهاد کارگزار|پیشنهاد بورس|پیشنهاد کریپتو|سیگنال امروز)[؟?]?$/.test(c)) return null;
  const r = answerFinancialAdvice(d, items, today, raw, snap);
  if (!r) return null;
  if (
    r.intent === 'loan_advice' ||
    r.intent === 'stress_test' ||
    r.intent === 'emergency_survival' ||
    r.intent === 'real_attribution' ||
    r.intent === 'buckets_dca'
  ) {
    return r;
  }
  if (r.intent === 'invest_compare') {
    // Only take priority over parseQuestion when comparing assets («یا») or specifying an amount
    if (/ یا /.test(` ${c} `) || !!extractAmount(c)) return r;
    return null;
  }
  if (r.intent === 'sector_brief') {
    // Only take priority over bare price/chart lookup when explicitly asking for outlook/forecast/bubble/sector analysis
    if (/(پیش ?بینی|چشم ?انداز|وضعیت بازار|بخش |تحلیل|سناریو|حباب)/.test(c)) return r;
    return null;
  }
  return null;
}
