// Unified 4-Pillar Market Sector Engine: Stocks (بورس), Crypto (کریپتو), Metals (فلزات و طلا), FX (ارز).
// Pure, deterministic, on-device safe (CLAUDE.md rule 7). Powers both UnifiedMarketHub and the Voice Financial Agent.

import type { BrokerCall, BrokerDesk } from '@/lib/engine/broker';
import { computeCapitalBuckets } from '@/lib/finance/buckets';
import { netWorth, unitPrice, type PriceItem } from '@/lib/finance/calc';
import { assetPerformance } from '@/lib/finance/performance';
import type { FinanceData, Iso, MarketKey } from '@/lib/finance/model';
import { isIranHolidayIso } from '@/lib/iran-holidays';
import { isoToJalaliLabel } from '@/lib/jalali';
import { fmtPct, isNum, isTseSessionOpen, isTseTradingDay, tehranClock, tehranDate } from '@/lib/num';
import { fisherRealReturnPct } from '@/lib/quant/risk-engine';
import type { AssetRisk, AssetScenario, BoardItem, HorizonKey, Snapshot } from '@/lib/types';

export type MarketSectorId = 'stocks' | 'crypto' | 'metals' | 'fx';

export interface SectorMeta {
  readonly id: MarketSectorId;
  readonly label: string;
  readonly shortLabel: string;
  readonly subtitle: string;
  readonly boardKeys: string[];
  readonly defaultChartAsset: string;
  readonly forecastAssets: string[];
  readonly analystAssets: string[];
  readonly relatedLinks: { href: string; label: string; hint: string }[];
}

export const MARKET_SECTORS: readonly SectorMeta[] = [
  {
    id: 'stocks',
    label: 'بورس ایران',
    shortLabel: 'بورس',
    subtitle: 'شاخص کل، سهام مستعد رشد، پیشنهاد جلسه بعد کارگزار، صف فروش و دیده‌بان شروع رشد',
    boardKeys: ['tse'],
    defaultChartAsset: 'tse',
    forecastAssets: ['tse'],
    analystAssets: ['tse'],
    relatedLinks: [
      { href: '/stocks', label: 'غربال کامل سهام و صف فروش', hint: 'فیلتر صنعت، P/E و کف سالانه' },
      { href: '/growth', label: 'دیده‌بان شروع رشد', hint: 'تغییر روند ۵جلسه‌ای نمادها' },
      { href: '/scenarios', label: 'سناریوهای ۶افقی', hint: 'مقایسه بدترین/پایه/بهترین' },
      { href: '/risk', label: 'ماتریس ریسک', hint: 'امتیاز خرید/نگهداری/فروش' },
    ],
  },
  {
    id: 'crypto',
    label: 'ارزهای دیجیتال (کریپتو)',
    shortLabel: 'کریپتو',
    subtitle: 'بیت‌کوین، اتریوم، آلت‌کوین‌ها، سیگنال‌های لانگ و شورت اهرمی، نوسان‌گیری، فیوچرز و آبان‌تتر',
    boardKeys: ['btc', 'eth'],
    defaultChartAsset: 'btc',
    forecastAssets: ['btc', 'eth'],
    analystAssets: ['btc', 'eth'],
    relatedLinks: [
      { href: '/crypto', label: 'غربال کوین و میم‌کوین', hint: 'مومنتوم ۷ و ۳۰ روزه' },
      { href: '/futures', label: 'فیوچرز و اهرم کاغذی', hint: 'لیکویید، فاندینگ و روندسوار' },
      { href: '/swing', label: 'نوسان‌گیری و ارزهای آرام', hint: 'بک‌تست و جلسه من' },
      { href: '/live', label: 'معامله برخط', hint: 'ربات معامله زنده روی دستگاه' },
      { href: '/aban', label: 'صرافی آبان‌تتر (واقعی)', hint: 'کیف پول و سفارش مستقیم' },
    ],
  },
  {
    id: 'metals',
    label: 'فلزات گران‌بها و طلا',
    shortLabel: 'فلزات',
    subtitle: 'طلای ۱۸ عیار، سکه امامی/نیم/ربع، نقره ۹۹۹، انس جهانی، حباب و ارزان‌ترین مسیر خرید یک گرم طلا',
    boardKeys: ['g18', 'coin', 'nim', 'rob', 'silver', 'ons', 'silverOns'],
    defaultChartAsset: 'g18',
    forecastAssets: ['g18', 'coin', 'nim', 'rob', 'silver', 'ons', 'silverOns'],
    analystAssets: ['g18', 'coin', 'ons'],
    relatedLinks: [
      { href: '/scenarios', label: 'سناریوهای حباب و قیمت', hint: 'بدترین/پایه/بهترین تا ۱ سال' },
      { href: '/portfolio', label: 'سبد پیشنهادی ضدتورم', hint: 'وزن بهینه طلا در سبد' },
      { href: '/simulator', label: 'شبیه‌ساز تاریخی', hint: 'آزمون استراتژی روی تاریخچه واقعی' },
    ],
  },
  {
    id: 'fx',
    label: 'بازار ارز و نقدینگی',
    shortLabel: 'ارز',
    subtitle: 'دلار آزاد، تتر (فاصله از دلار)، شاخص قدرت دلار (DXY)، نفت برنت و مقایسه با درآمد ثابت ۳۰٪',
    boardKeys: ['usd', 'usdt', 'dxy', 'oilBrent'],
    defaultChartAsset: 'usd',
    forecastAssets: ['usd', 'usdt'],
    analystAssets: ['usd', 'usdt'],
    relatedLinks: [
      { href: '/portfolio', label: 'سبد پیشنهادی و درآمد ثابت', hint: 'موازنه نقدینگی و ارز' },
      { href: '/risk', label: 'ریسک خرید/فروش ارز', hint: 'ماتریس ۶افقی' },
      { href: '/simulator', label: 'شبیه‌ساز تاریخی', hint: 'مقایسه نگهداری ارز با تورم' },
      { href: '/tools', label: 'ماشین‌حساب تورم و وام', hint: 'محاسبه بازده واقعی' },
    ],
  },
];

export const SECTOR_BY_ID: Record<MarketSectorId, SectorMeta> = Object.fromEntries(
  MARKET_SECTORS.map((s) => [s.id, s]),
) as Record<MarketSectorId, SectorMeta>;

export function validSector(raw: string | null | undefined): MarketSectorId {
  if (raw === 'stocks' || raw === 'crypto' || raw === 'metals' || raw === 'fx') return raw;
  return 'metals';
}

// ── 1. User Sector Holdings ──────────────────────────────────────────────────

export interface SectorHoldingRow {
  readonly id: string;
  readonly name: string;
  readonly key: string | null;
  readonly qty: number | null;
  readonly valueRial: number;
  readonly costRial: number | null;
  readonly nominalPnlRial: number | null;
  readonly realPct: number | null;
}

export interface SectorHoldingsSummary {
  readonly sector: MarketSectorId;
  readonly totalValueRial: number;
  readonly totalCostRial: number;
  readonly nominalPnlRial: number | null;
  readonly shareOfWealthPct: number;
  readonly rows: SectorHoldingRow[];
  readonly note: string;
}

const SECTOR_ASSET_KEYS: Record<MarketSectorId, Set<MarketKey>> = {
  stocks: new Set(), // manual TSE equity entries matched by name/note
  crypto: new Set(['btc', 'eth']),
  metals: new Set(['g18', 'coin', 'nim', 'rob', 'silver']),
  fx: new Set(['usd', 'usdt']),
};

const STOCK_NAME_RX = /(سهام|بورس|صندوق سهام|فولاد|شپنا|فملی|خودرو|وبملت|خساپا|شستا|اهرم|دارا|پالایش)/i;
const METAL_NAME_RX = /(طلا|سکه|نقره|آبشده|آب‌شده|عیار|لوتوس|کهربا)/i;
const CRYPTO_NAME_RX = /(بیت|اتریوم|کریپتو|رمزارز|سولانا|تون|دوج|ریپل|btc|eth|sol|crypto)/i;
const FX_NAME_RX = /(دلار|یورو|درهم|پوند|لیر|تتر|ارز|usd|usdt|eur)/i;

function manualMatchesSector(sector: MarketSectorId, name: string): boolean {
  if (sector === 'stocks') return STOCK_NAME_RX.test(name);
  if (sector === 'crypto') return CRYPTO_NAME_RX.test(name);
  if (sector === 'metals') return METAL_NAME_RX.test(name);
  return FX_NAME_RX.test(name);
}

/** Computes the user's exact holdings in a given market sector from their local FinanceData book. */
export function computeSectorHoldings(
  sector: MarketSectorId,
  d: FinanceData | null,
  items: PriceItem[],
  today: Iso,
): SectorHoldingsSummary {
  if (!d) {
    return { sector, totalValueRial: 0, totalCostRial: 0, nominalPnlRial: null, shareOfWealthPct: 0, rows: [], note: 'دفتر مالی در حال بارگذاری است.' };
  }
  const nw = netWorth(d, items, today);
  const grossWealth = Math.max(0, nw.cashRial + nw.marketRial + nw.manualRial);
  const usdNowRial = unitPrice('usd', items)?.rial ?? unitPrice('usdt', items)?.rial ?? null;
  const infPct = d.settings.inflationPct;
  const marketKeys = SECTOR_ASSET_KEYS[sector];

  const rows: SectorHoldingRow[] = [];
  let totalValueRial = 0;
  let totalCostRial = 0;
  let costedValueRial = 0;

  for (const a of d.assets) {
    const inSector = a.kind === 'market' && a.key ? marketKeys.has(a.key) : manualMatchesSector(sector, a.name);
    if (!inSector) continue;
    const valRow = nw.byAsset.find((x) => x.id === a.id);
    const val = Math.max(0, valRow?.rial ?? 0);
    const cost = a.costRial && a.costRial > 0 ? a.costRial : null;
    const perf = cost ? assetPerformance(a, val, usdNowRial, today, infPct) : null;
    totalValueRial += val;
    if (cost !== null) {
      totalCostRial += cost;
      costedValueRial += val;
    }
    rows.push({
      id: a.id,
      name: a.name,
      key: a.kind === 'market' ? (a.key ?? null) : null,
      qty: a.kind === 'market' ? (a.qty ?? null) : null,
      valueRial: Math.round(val),
      costRial: cost ? Math.round(cost) : null,
      nominalPnlRial: cost !== null ? Math.round(val - cost) : null,
      realPct: perf?.realPct ?? null,
    });
  }

  const shareOfWealthPct = grossWealth > 0 ? Math.round((totalValueRial / grossWealth) * 1000) / 10 : 0;
  const nominalPnlRial = totalCostRial > 0 ? Math.round(costedValueRial - totalCostRial) : null;

  let note = rows.length
    ? `${rows.length.toLocaleString('fa-IR')} قلم دارایی در بخش ${SECTOR_BY_ID[sector].shortLabel} ثبت کرده‌اید (${shareOfWealthPct.toLocaleString('fa-IR')}٪ از کل دارایی).`
    : `هنوز دارایی در بخش ${SECTOR_BY_ID[sector].shortLabel} ثبت نکرده‌اید.`;
  if (sector === 'fx' && nw.cashRial > 0) {
    note += ` (نقد و صندوق ریالی جداگانه: ${Math.round(nw.cashRial / 10).toLocaleString('fa-IR')} تومان)`;
  }

  return {
    sector,
    totalValueRial: Math.round(totalValueRial),
    totalCostRial: Math.round(totalCostRial),
    nominalPnlRial,
    shareOfWealthPct,
    rows,
    note,
  };
}

// ── 2. Analyst Agent Income & Action Brief per Sector ────────────────────────

export interface SectorAnalystProposal {
  readonly id: string;
  readonly badge: string;
  readonly tone: 'up' | 'down' | 'neutral';
  readonly title: string;
  readonly actionText: string;
  readonly rationale: string;
  readonly entryHint: string | null;
  readonly riskHint: string | null;
}

export interface SectorAnalystBrief {
  readonly sector: MarketSectorId;
  readonly headline: string;
  readonly riskGuardianLocked: boolean;
  readonly riskGuardianBanner: string;
  readonly safeDeployableToman: number;
  readonly proposals: SectorAnalystProposal[];
  readonly brokerCalls: BrokerCall[];
}

export function buildSectorAnalystBrief(
  sector: MarketSectorId,
  snap: Snapshot | null,
  book: FinanceData | null,
  items: PriceItem[],
  today: Iso,
  brokerDesk: BrokerDesk | null = null,
): SectorAnalystBrief {
  const buckets = book ? computeCapitalBuckets(book, items, today) : null;
  const riskGuardianLocked = buckets?.tradingLocked ?? false;
  const safeDeployableToman = buckets ? Math.round(buckets.safeActiveTradingBudgetRial / 10) : 0;
  const riskGuardianBanner = riskGuardianLocked && buckets?.tradingLockReason
    ? `⛔ محافظ ریسک (Risk Guardian): ${buckets.tradingLockReason}`
    : safeDeployableToman > 0
      ? `✓ Risk Guardian مجاز: حداکثر بودجه امن برای معامله فعال ${safeDeployableToman.toLocaleString('fa-IR')} تومان است (مابقی در باکت اضطراری و هسته ضدتورم).`
      : '✓ Risk Guardian فعال: خریدها را پله‌ای (DCA) و بدون اهرم سنگین انجام دهید.';

  const proposals: SectorAnalystProposal[] = [];
  let brokerCalls: BrokerCall[] = [];
  let headline = 'در حال تحلیل فرصت‌های کسب درآمد این بخش...';

  if (!snap) {
    return { sector, headline: 'داده‌های بازار هنوز بارگذاری نشده‌اند.', riskGuardianLocked, riskGuardianBanner, safeDeployableToman, proposals, brokerCalls };
  }

  const board = (k: string): BoardItem | undefined => snap.live.items.find((x) => x.key === k);
  const riskOf = (k: string): AssetRisk | undefined => snap.risk.find((r) => r.key === k);

  if (sector === 'stocks') {
    brokerCalls = brokerDesk?.stockCalls ?? [];
    const topBuy = brokerCalls.filter((c) => c.side === 'long').slice(0, 3);
    const topStocks = snap.stocks.rows.slice(0, 3);
    headline = topBuy.length
      ? `${topBuy.length.toLocaleString('fa-IR')} فرصت خرید بورسی برای جلسه آینده با لحاظ کارمزد واقعی ۱٫۲۵٪ شناسایی شد.`
      : topStocks.length
        ? `برترین نمادهای غربال‌شده بورس: ${topStocks.map((s) => s.symbol).join('، ')}.`
        : 'در حال رصد بازار بورس و فرابورس تهران.';

    for (const s of topStocks) {
      proposals.push({
        id: `stk-${s.symbol}`,
        badge: s.score >= 70 ? 'خرید پله‌ای' : 'رصد / نگهداری',
        tone: s.score >= 70 ? 'up' : 'neutral',
        title: `${s.symbol} (${s.name}) — امتیاز ${s.score.toLocaleString('fa-IR')}`,
        actionText: s.price ? `قیمت فعلی حدود ${Math.round(s.price / 10).toLocaleString('fa-IR')} تومان` : 'منتظر قیمت پایانی',
        rationale: s.reasons.slice(0, 2).join('؛ ') || 'قدرت نسبی و جریان نقدینگی مناسب در غربال بورس.',
        entryHint: isNum(s.r20) ? `بازده ۲۰ روزه: ${fmtPct(s.r20, 1)}` : null,
        riskHint: isNum(s.riskMonth) ? `ریسک ماهانه: ${Math.round(s.riskMonth).toLocaleString('fa-IR')}/۱۰۰ · کارمزد رفت‌وبرگشت ۱٫۲۵٪` : 'کارمزد رفت‌وبرگشت بورس ~۱٫۲۵٪ (شامل ۰٫۵٪ مالیات فروش)',
      });
    }
  } else if (sector === 'crypto') {
    brokerCalls = brokerDesk?.cryptoCalls ?? [];
    const btc = board('btc');
    const topCoins = snap.crypto.coins.filter((c) => c.onNobitex !== false).slice(0, 3);
    headline = brokerCalls.length
      ? `${brokerCalls.length.toLocaleString('fa-IR')} سیگنال فعال لانگ/شورت کریپتو با حد ضرر محافظت‌شده پیش از لیکوییدیشن آماده است.`
      : `رصد بیت‌کوین (${btc?.price ? `${Math.round(btc.price).toLocaleString('fa-IR')} دلار` : '—'}) و آلت‌کوین‌های قابل معامله در نوبیتکس/والکس.`;

    for (const c of topCoins) {
      proposals.push({
        id: `cry-${c.id}`,
        badge: riskGuardianLocked ? 'فقط اسپات (بدون اهرم)' : c.score >= 70 ? 'مومنتوم قوی' : 'زیر نظر',
        tone: (c.m7 ?? 0) >= 0 ? 'up' : 'down',
        title: `${c.symbol} (${c.name}) — امتیاز ${c.score.toLocaleString('fa-IR')}`,
        actionText: `قیمت ${c.price.toLocaleString('fa-IR', { maximumFractionDigits: 4 })} دلار · بازده ۷ روزه ${fmtPct(c.m7 ?? 0, 1)}`,
        rationale: c.reasons.slice(0, 2).join('؛ ') || 'مومنتوم و گردش معاملاتی برتر در هفته اخیر.',
        entryHint: c.onNobitex ? 'قابل معامله ریالی در نوبیتکس' : c.onWallex ? 'قابل معامله در والکس' : 'بازار جهانی / تتر',
        riskHint: isNum(c.riskWeek) ? `ریسک هفتگی: ${Math.round(c.riskWeek).toLocaleString('fa-IR')}/۱۰۰` : null,
      });
    }
  } else if (sector === 'metals') {
    const routes = snap.live.goldRoutes ?? [];
    const bestRoute = routes[0];
    const coinBubble = snap.live.coinBubblePct;
    const g18Bubble = snap.live.g18BubblePct;
    const g18Risk = riskOf('g18')?.horizons.m3;

    headline = bestRoute
      ? `ارزان‌ترین مسیر خرید هر گرم طلای خالص الان «${bestRoute.label}» است${isNum(coinBubble) ? ` (حباب سکه امامی ${coinBubble.toFixed(1)}٪)` : ''}.`
      : 'تحلیل ارزش ذاتی و حباب بازار طلا، سکه و نقره.';

    if (bestRoute) {
      proposals.push({
        id: 'metal-best-route',
        badge: 'بهترین مسیر خرید طلا',
        tone: 'up',
        title: `اولویت خرید: ${bestRoute.label}`,
        actionText: `هر گرم طلای خالص: ${Math.round(bestRoute.tomanPerGram).toLocaleString('fa-IR')} تومان`,
        rationale: bestRoute.premiumPct !== null
          ? `کمترین حباب روی طلای خالص (${bestRoute.premiumPct.toFixed(1)}٪) در مقایسه با سایر گزینه‌های طلا و سکه.`
          : 'کمترین هزینه تمام‌شده به ازای هر گرم طلای خالص در تابلو امروز.',
        entryHint: 'روش پیشنهادی: خرید پله‌ای (DCA) در هسته ثروت بلندمدت (افق بالای ۶ ماه)',
        riskHint: 'برای کاهش اجرت و حباب، صندوق طلای بورس (کارمزد ۰٫۲۴٪) یا طلای آب‌شده معتبر را بسنجید.',
      });
    }

    if (isNum(coinBubble) && coinBubble > 14) {
      proposals.push({
        id: 'metal-coin-bubble',
        badge: 'آربیتراژ / هشدار حباب',
        tone: 'down',
        title: `حباب بالای سکه امامی (${coinBubble.toFixed(1)}٪)`,
        actionText: 'پرهیز از خرید هیجانی سکه؛ تبدیل بخشی از سکه پرحباب به طلای ۱۸ عیار یا صندوق طلا',
        rationale: `با حباب ${coinBubble.toFixed(1)}٪، در صورت نصف‌شدن حباب حدود ${(100 * (1 - (1 + 0.5 * coinBubble / 100) / (1 + coinBubble / 100))).toFixed(1)}٪ افت مستقل از قیمت دلار رخ می‌دهد.`,
        entryHint: isNum(g18Bubble) ? `حباب طلای ۱۸ عیار الان ${g18Bubble.toFixed(1)}٪ است.` : null,
        riskHint: 'نوسان حباب ریسک غیرسیستماتیک است و در اصلاح بازار سریع‌تر تخلیه می‌شود.',
      });
    } else if (g18Risk) {
      proposals.push({
        id: 'metal-g18-hold',
        badge: g18Risk.buy <= 45 ? 'ورود پله‌ای مناسب' : 'نگهداری / صبر',
        tone: g18Risk.buy <= 45 ? 'up' : 'neutral',
        title: 'ارزیابی افق ۳ماهه طلای ۱۸ عیار',
        actionText: `ریسک خرید ${Math.round(g18Risk.buy).toLocaleString('fa-IR')}/۱۰۰ · بازده مورد انتظار ${fmtPct(g18Risk.expReturnPct, 1)}`,
        rationale: 'طلا در اقتصاد تورمی ایران ستون اصلی حفظ قدرت خرید بلندمدت است.',
        entryHint: 'از ورود یک‌جا با پول کوتاه‌مدت (زیر ۶ ماه) خودداری کنید.',
        riskHint: `احتمال افت ۳ماهه: ${Math.round(g18Risk.pDown * 100).toLocaleString('fa-IR')}٪`,
      });
    }
  } else {
    // FX sector
    const usd = board('usd');
    const usdt = board('usdt');
    const dxy = board('dxy');
    const prem = snap.live.usdtPremiumPct;
    const infPct = book?.settings.inflationPct ?? 40;
    const fixedPct = book?.settings.safeYieldPct ?? 30;
    const realFixed = fisherRealReturnPct(fixedPct, infPct);

    headline = isNum(prem)
      ? `فاصله تتر از دلار آزاد ${fmtPct(prem, 1)} است · بازده واقعی درآمد ثابت ${fmtPct(realFixed, 1)}.`
      : 'تحلیل سپر ارزی، تتر، شاخص DXY و مدیریت نقدینگی ریالی.';

    if (isNum(prem)) {
      proposals.push({
        id: 'fx-usdt-arb',
        badge: prem > 3 ? 'دلار به‌صرفه‌تر از تتر' : prem < 0.5 ? 'تتر به‌صرفه‌تر' : 'تعادل دلار و تتر',
        tone: prem > 3 ? 'down' : 'up',
        title: prem > 3 ? `پرمیوم بالای تتر (${fmtPct(prem, 1)})` : `مقایسه دلار آزاد (${usd?.price ? Math.round(usd.price).toLocaleString('fa-IR') : '—'}) و تتر (${usdt?.price ? Math.round(usdt.price).toLocaleString('fa-IR') : '—'})`,
        actionText: prem > 3 ? 'برای خرید نقدی/بلندمدت دلار اسکناس یا طلا به صرفه‌تر از تتر پرحباب است.' : 'تتر نقدشوندگی ۲۴ساعته بدون کارمزد صرافی فیزیکی دارد و برای پارک ارزی مناسب است.',
        rationale: 'شکاف بین تتر و دلار آزاد در هیجانات بالا می‌رود و در آرامش به میانگین ۱–۲٪ برمی‌گردد.',
        entryHint: dxy?.price ? `شاخص جهانی قدرت دلار (DXY): ${dxy.price.toFixed(2)}` : null,
        riskHint: 'ارز نقدی به‌تنهایی سود مرکب تولید نمی‌کند و در بلندمدت ممکن است از طلا عقب بماند.',
      });
    }

    proposals.push({
      id: 'fx-fixed-hurdle',
      badge: realFixed < 0 ? 'فقط باکت اضطراری' : 'سود واقعی مثبت',
      tone: realFixed < 0 ? 'neutral' : 'up',
      title: `نقدینگی ریالی در برابر صندوق درآمد ثابت (${fixedPct.toLocaleString('fa-IR')}٪)`,
      actionText: `بازده واقعی صندوق درآمد ثابت پس از تورم ${infPct.toLocaleString('fa-IR')}٪ برابر ${fmtPct(realFixed, 1)} است.`,
      rationale: 'نقدِ داخل حساب جاری صفر درصد سود دارد و هر ماه قدرت خریدش آب می‌رود؛ باکت اضطراری را در صندوق درآمد ثابت و مازاد بلندمدت را در ارز/طلا نگه دارید.',
      entryHint: 'همیشه ۳ تا ۶ ماه مخارج زندگی را نقدشونده نگه دارید.',
      riskHint: 'تنوع بین دلار، تتر و طلا همبستگی بالای ۶۵٪ دارد (همه به تضعیف ریال وابسته‌اند).',
    });
  }

  return {
    sector,
    headline,
    riskGuardianLocked,
    riskGuardianBanner,
    safeDeployableToman,
    proposals,
    brokerCalls,
  };
}

// ── 3. Sector Timeline, Session Status & 6-Horizon Matrix ────────────────────

export interface HorizonTimelineRow {
  readonly key: HorizonKey;
  readonly label: string;
  readonly worstPct: number | null;
  readonly basePct: number | null;
  readonly bestPct: number | null;
  readonly buyRisk: number | null;
  readonly holdRisk: number | null;
  readonly pUpPct: number | null;
}

export interface SectorTimelineInfo {
  readonly todayJalali: string;
  readonly tehranTime: string;
  readonly sessionOpen: boolean;
  readonly sessionLabel: string;
  readonly holidayToday: boolean;
  readonly generatedAtJalali: string;
  readonly assetScenario: AssetScenario | null;
  readonly assetRisk: AssetRisk | null;
  readonly horizons: HorizonTimelineRow[];
}

const HORIZON_LIST: { key: HorizonKey; label: string }[] = [
  { key: 'd1', label: '۱ روزه' },
  { key: 'w1', label: '۱ هفته' },
  { key: 'm1', label: '۱ ماهه' },
  { key: 'm3', label: '۳ ماهه' },
  { key: 'm6', label: '۶ ماهه' },
  { key: 'y1', label: '۱ ساله' },
];

export function buildSectorTimeline(
  sector: MarketSectorId,
  assetKey: string,
  snap: Snapshot | null,
  now: Date = new Date(),
): SectorTimelineInfo {
  const iso = tehranDate(now);
  const holidayToday = isIranHolidayIso(iso);
  const clk = tehranClock(now);
  const hh = String(Math.floor(clk.minutes / 60)).padStart(2, '0');
  const mm = String(clk.minutes % 60).padStart(2, '0');

  let sessionOpen = true;
  let sessionLabel = 'بازار ۲۴ ساعته فعال';
  if (sector === 'stocks') {
    sessionOpen = isTseSessionOpen(now);
    sessionLabel = holidayToday
      ? 'تعطیل رسمی ایران (بورس بسته)'
      : sessionOpen
        ? 'جلسه معاملاتی بورس تهران باز است (۰۹:۰۰ تا ۱۲:۳۰)'
        : isTseTradingDay(now)
          ? 'خارج از ساعت معاملات بورس (۰۹:۰۰ تا ۱۲:۳۰)'
          : 'پایان هفته (پنجشنبه/جمعه — بورس بسته)';
  } else if (sector === 'metals' || sector === 'fx') {
    const fri = clk.weekday === 5;
    sessionOpen = !fri && !holidayToday && clk.minutes >= 10 * 60 && clk.minutes <= 18 * 60;
    sessionLabel = holidayToday
      ? 'تعطیل رسمی — نرخ‌های غیررسمی/آخرین پایانی'
      : fri
        ? 'جمعه — بازار فیزیکی تهران بسته (تتر ۲۴ساعته فعال)'
        : sessionOpen
          ? 'ساعت معاملات فعال بازار آزاد تهران (۱۰:۰۰ تا ۱۸:۰۰)'
          : 'خارج از ساعت بازار فیزیکی (تتر و انس جهانی فعال)';
  }

  const assetScenario = snap?.scenarios.assets.find((a) => a.key === assetKey) ?? null;
  const assetRisk = snap?.risk.find((r) => r.key === assetKey) ?? null;

  const horizons: HorizonTimelineRow[] = HORIZON_LIST.map(({ key, label }) => {
    const sc = assetScenario?.rows[key] ?? null;
    const rk = assetRisk?.horizons[key] ?? null;
    return {
      key,
      label,
      worstPct: sc ? Math.round(sc.worstPct * 10) / 10 : null,
      basePct: sc ? Math.round(sc.basePct * 10) / 10 : null,
      bestPct: sc ? Math.round(sc.bestPct * 10) / 10 : null,
      buyRisk: rk ? Math.round(rk.buy) : null,
      holdRisk: rk ? Math.round(rk.hold) : null,
      pUpPct: rk ? Math.round(rk.pUp * 100) : null,
    };
  });

  const genIso = snap?.generatedAt ? tehranDate(new Date(snap.generatedAt)) : iso;

  return {
    todayJalali: isoToJalaliLabel(iso),
    tehranTime: `${hh}:${mm} به وقت تهران`,
    sessionOpen,
    sessionLabel,
    holidayToday,
    generatedAtJalali: isoToJalaliLabel(genIso),
    assetScenario,
    assetRisk,
    horizons,
  };
}
