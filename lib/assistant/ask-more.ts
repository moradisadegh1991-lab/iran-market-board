// More of the app by voice (rule 85): loans with people («کی بهم بدهکاره؟»), budget («از بودجه خوراک چقدر مونده؟»),
// due dates («قسط بعدیم کیه؟»), goals («هدف خونه چقدر پیش رفته؟»), how the assets did since bought — against the dollar
// and inflation («دارایی‌هام از تورم جلو زدن؟»), a price alert («هر وقت دلار به سیصد هزار رسید خبرم کن») and opening a page
// («بودجه رو باز کن»). Pure and on the device (rule 7); an action (the alert, the page) is only offered — the screen asks
// «بله» before it does it.
import { NAV_GROUPS } from '@/components/nav';
import { creditBalance } from '../biz/ops';
import { accountBalances, addDays, budgetStatus, daysBetween, goalPlan, loanState, monthOf, netWorth, unitPrice, upcoming, type Due, type PriceItem } from '../finance/calc';
import { economyStrategy } from '../finance/economy';
import { defaultChoice } from '../finance/importers';
import { lendingSummary } from '../finance/lending';
import { isInstallmentLike } from '../finance/loan-match';
import { listItems } from '../finance/shopping';
import { isMoneyAccount, MARKET_ASSETS, type FinanceData, type Iso, type MarketKey } from '../finance/model';
import { assetPerformance, portfolioPerformance } from '../finance/performance';
import { amountIn, clean, dateWords, numToWords, tokens } from '../finance/voice';
import { fluentMoneyWords } from '../voice-io';
import { assetIn, periodDays, type AssetInfo } from './ask';
import { liquidityPlan } from '../finance/planning';
import { buildProactiveQueue } from './proactive';

export type MoreQ =
  | { type: 'cashPlan'; days: 30 | 90 }
  | { type: 'economyBrief' }
  | { type: 'inflationShield' }
  | { type: 'incomeStrategy' }
  | { type: 'expenseLeak' }
  | { type: 'people'; who: string | null; dir: 'owed' | 'owe' | 'both'; business: boolean }
  | { type: 'budget'; categoryId: string | null }
  | { type: 'setBudget'; categoryId: string; categoryName: string; monthlyRial: number }
  | { type: 'dues'; days: number; kind: 'all' | 'loan' | 'cheque' | 'bill' | 'income'; next: boolean }
  | { type: 'settleDue'; dueKind: 'all' | 'loan' | 'cheque' | 'bill'; query: string }
  | { type: 'goals'; goalId: string | null }
  | { type: 'addGoal'; name: string; targetRial: number; months: number }
  | { type: 'assetsPerf'; assetId: string | null }
  | { type: 'addAsset'; key: MarketKey; label: string; spoken: string; qty: number; costRial: number | null }
  | { type: 'addAccount'; name: string; kind: 'bank' | 'cash'; openingRial: number }
  | { type: 'proactiveCheck' }
  | { type: 'inboxReview' }
  | { type: 'undoLast' }
  | { type: 'askAdvisor'; question: string }
  | { type: 'brokerTip' }
  | { type: 'alert'; asset: AssetInfo; dir: 'above' | 'below'; value: number }
  | { type: 'nav'; href: string; label: string }
  | { type: 'shopAdd'; names: string[] }
  | { type: 'shopList' };

export interface MoreReply {
  text: string;
  speech: string;
  link?: { href: string; label: string };
  /** offered, done only after «بله» (the screen holds it) */
  action?:
    | { type: 'alert'; asset: string; dir: 'above' | 'below'; value: number; label: string }
    | { type: 'nav'; href: string; label: string }
    | { type: 'shopAdd'; names: string[]; label: string }
    | { type: 'setBudget'; categoryId: string; categoryName: string; monthlyRial: number; label: string }
    | { type: 'addAsset'; key: MarketKey; name: string; qty: number; costRial: number | null; label: string }
    | { type: 'addAccount'; name: string; kind: 'bank' | 'cash'; openingRial: number; label: string }
    | { type: 'addGoal'; name: string; targetRial: number; targetDate: Iso; label: string }
    | { type: 'settleDue'; due: Due; accountId: string; label: string }
    | { type: 'approveInbox'; ids: string[]; label: string }
    | { type: 'undoLast'; txnId: string; label: string };
}

const fa = (n: number, digits = 0) => n.toLocaleString('fa-IR', { maximumFractionDigits: digits, minimumFractionDigits: 0 });
const toman = (rial: number) => `${fa(Math.round(rial / 10))} تومان`;
const words = (rial: number) => fluentMoneyWords(rial);
const pct = (p: number) => `${p < 0 ? 'منفی ' : ''}${numToWords(Math.round(Math.abs(p)))} درصد`;
const ASKED = /[?؟]|(^| )(چند|چنده|چقدر|چقدره|چه قدر|کی|کیه|کیا|کدوم|کدام|چطور|چطوره|چیه|چی|مونده|مانده|بگو|نشون|نشان)( |$)/;

// pages by the words people use for them (the labels in components/nav.ts, plus everyday names)
const PAGE_ALIAS: [RegExp, string][] = [
  [/(^| )(خونه|خانه|داشبورد)( |$)/, '/'],
  [/(^| )تراکنش/, '/transactions'],
  [/(^| )(حساب|کارت)/, '/accounts'],
  [/(^| )(دارایی|سرمایه)/, '/assets'],
  [/(^| )(بودجه)/, '/budget'],
  [/(^| )(لیست خرید|فهرست خرید)/, '/shopping'],
  [/(^| )(آبان ?تتر|ابان ?تتر)/, '/aban'],
  [/(^| )(شارژ|بسته اینترنت|بسته ی اینترنت|پرداخت قبض|قبض (آب|برق|گاز|تلفن))/, '/pay'],
  [/(^| )(وام|قسط|چک|قبض|بدهی|قرض)/, '/debts'],
  [/(^| )(صندوق خانگی)/, '/fund'],
  [/(^| )(دنگ)/, '/split'],
  [/(^| )(صندوق فروش|فروش سریع)/, '/biz/pos'],
  [/(^| )(سفارش)/, '/biz/orders'],
  [/(^| )(نوبت)/, '/biz/booking'],
  [/(^| )(انبار)/, '/biz/stock'],
  [/(^| )(نسیه|مشتری)/, '/biz/customers'],
  [/(^| )(اهداف|هدف)/, '/goals'],
  [/(^| )(مشاور)/, '/advisor'],
  [/(^| )(بازار)/, '/market'],
  [/(^| )(نمودار|پیش بینی|پیشبینی)/, '/charts'],
  [/(^| )(هشدار|اعلان)/, '/alerts'],
  [/(^| )(تنظیمات|یادآوری|پشتیبان)/, '/settings'],
  [/(^| )(آموزش)/, '/learn'],
  [/(^| )(کسب ?و ?کار|مغازه)/, '/biz'],
  [/(^| )(دیده ?بان رشد|شروع رشد|رشد روزانه)/, '/growth'],
  [/(^| )(سبد پیشنهادی|سبد دارایی)/, '/portfolio'],
  [/(^| )(بورس|سهام)( |$)/, '/stocks'],
  [/(^| )(کریپتو|رمزارز|ارز دیجیتال)/, '/crypto'],
  [/(^| )(نوسان ?گیری|نوسانگیری)/, '/swing'],
  [/(^| )(فیوچرز)/, '/futures'],
  [/(^| )(معامله برخط)/, '/live'],
  [/(^| )(ماتریس ریسک|ریسک)/, '/risk'],
  [/(^| )(سناریو)/, '/scenarios'],
  [/(^| )(ماشین ?حساب)/, '/tools'],
  [/(^| )(ورود از بانک|صف پیامک|پیامک ?های بانکی)/, '/import'],
  [/(^| )(مرکز ربات|ربات تلگرام)/, '/bot'],
];
const OPEN = /(^| )(باز کن|بازش کن|برو به|برو تو|برو|ببرم به|ببر به|نشونم بده صفحه|صفحه)( |$)/;

function navTarget(c: string): { href: string; label: string } | null {
  const all = NAV_GROUPS.flatMap((g) => g.items);
  // «تنظیمات کسب و کار» is the shop's page, not the app's (spoken without the half-space)
  if (/تنظیمات (کسب ?و ?کار|مغازه)/.test(c)) return { href: '/biz/settings', label: 'تنظیمات کسب‌وکار' };
  for (const it of all) if (` ${c} `.includes(` ${clean(it.label)} `)) return { href: it.href, label: it.label };
  for (const [rx, href] of PAGE_ALIAS) if (rx.test(c)) return { href, label: all.find((x) => x.href === href)?.label ?? href };
  return null;
}

const LIST = /(لیست|فهرست) ?(ی )?خرید(م)?/;
const ADD = /(اضافه کن|اضافش کن|بنویس|یادداشت کن|بذار|بزار|اضافه)( |$)/;
// what is left of «شیر و دو تا نون رو هم به لیست خرید اضافه کن» once the command words go
const FILLER = /(^| )(رو|را|به|توی|تو|در|هم|لطفا|لطفاً|برام|واسم|یه|یک|لیست|فهرست|خرید|خریدم|اضافه|کن|بنویس|یادداشت|بذار|بزار|اضافش|ی)(?= |$)/g;

function shoppingQ(c: string, asked: boolean): MoreQ | null {
  if (LIST.test(c)) {
    if (OPEN.test(c)) return { type: 'nav', href: '/shopping', label: 'لیست خرید' };
    if (ADD.test(c)) {
      const names = c
        .replace(LIST, ' ')
        .replace(ADD, ' ')
        .replace(FILLER, ' ')
        .split(/ و |،|,/)
        .map((x) => x.replace(/\s+/g, ' ').trim())
        .filter((x) => x.length > 1);
      return names.length ? { type: 'shopAdd', names } : { type: 'nav', href: '/shopping', label: 'لیست خرید' };
    }
    return { type: 'shopList' };
  }
  if (asked && /(چی|چیا|چه چیزی|چه چیزهایی) (باید )?بخرم/.test(c)) return { type: 'shopList' };
  return null;
}

export function parseMore(d: FinanceData, raw: string, today: Iso): MoreQ | null {
  const c = clean(raw);
  const asked = ASKED.test(raw) || ASKED.test(c);

  // the shopping list (shopping.ts, rule 100): «شیر و نون رو به لیست خرید اضافه کن», «چی باید بخرم؟»
  const shop = shoppingQ(c, asked);
  if (shop) return shop;

  // ask advisor directly: «از مشاور بپرس چیکار کنم»
  const advMatch = raw.trim().match(/^(?:از\s+)?(?:مشاور|کلود)\s+بپرس[:،\s]+(.+)$/);
  if (advMatch && advMatch[1].trim().length >= 3) {
    return { type: 'askAdvisor', question: advMatch[1].trim() };
  }

  // undo last transaction: «آخرین تراکنش رو پاک کن»
  if (/(آخرین تراکنش|تراکنش آخر|تراکنش قبلی).*(پاک|حذف|برگردون|لغو)|(پاک|حذف|برگردون).*(آخرین تراکنش|تراکنش آخر)/.test(c)) {
    return { type: 'undoLast' };
  }

  // broker assistant queries: «الان چی بخرم؟», «پیشنهاد بورس چیه؟», «بیت کوین لانگ یا شورت»
  if (/(الان چی بخرم|چی بخرم|چی بفروشم|پیشنهاد کارگزار|پیشنهاد بورس|پیشنهاد کریپتو|سیگنال امروز|لانگ بگیرم یا شورت|لانگ یا شورت|شورت یا لانگ|بخرم یا بفروشم)/.test(c)) {
    return { type: 'brokerTip' };
  }

  // pending SMS / import inbox review (when not asking to open the page)
  if (!OPEN.test(c) && /(پیامک ?های منتظر|صف پیامک|پیامک ?های ثبت ?نشده|پیامک جدید چی|چند تا پیامک مونده)/.test(c)) {
    return { type: 'inboxReview' };
  }

  // proactive completeness / missing items check
  if (/(چی مونده|چی باید ثبت|چی لازمه ثبت|چیا رو ثبت نکردم|چک ?لیست ثبت|بررسی خودکار|همه چیز ثبت|موردی مونده)/.test(c)) {
    return { type: 'proactiveCheck' };
  }

  // add bank or cash account: «حساب ملت با موجودی بیست میلیون اضافه کن»
  if (/(حساب|کارت|کیف ?پول) /.test(` ${c} `) && /(اضافه کن|بساز|بذار|بزار|تعریف کن)/.test(c)) {
    const kind: 'bank' | 'cash' = /کیف ?پول|نقد/.test(c) ? 'cash' : 'bank';
    const amt = amountIn(tokens(c), false);
    const openingRial = amt ? amt.rial : 0;
    const afterAcc = c.match(/(?:حساب|کارت|کیف ?پول)\s+([^\s]+(?:\s+[^\s]+)?)/);
    const stopWords = new Set(['با', 'به', 'را', 'رو', 'موجودی', 'اضافه', 'بساز', 'بذار', 'بزار', 'تعریف', 'کن', 'جدید']);
    const parts = (afterAcc?.[1] ?? '').split(' ').filter((w) => w && !stopWords.has(w) && !/^\d/.test(w));
    const name = parts.length ? parts.join(' ') : kind === 'cash' ? 'کیف پول' : 'حساب بانکی جدید';
    return { type: 'addAccount', name, kind, openingRial };
  }

  // 3-pillar economy queries (only when not a budget/goal/asset specific query)
  if (/(خلاصه مالی|وضعیت کلی|گزارش مالی|تحلیل تورمی|اوضاع مالیم چطوره|وضعیت اقتصادیم)/.test(c)) {
    return { type: 'economyBrief' };
  }
  if (/(سپر تورمی|نقد راکد|پول راکد|فرسایش|حفظ ارزش دارایی|ارزش دارایی.*به (دلار|طلا)|داراییم به (دلار|طلا)|تورم چقدر از پولم)/.test(c)) {
    return { type: 'inflationShield' };
  }
  if (/(پول مازاد|مازاد سرمایه|مازاد نقد|پول اضافمو چیکار|چطور درآمدم|کسب درآمد|فرصت رشد|وام در تورم|کجا سرمایه ?گذاری)/.test(c)) {
    return { type: 'incomeStrategy' };
  }
  if (/(کجا بیشتر خرج|بیشترین خرج|بیشترین هزینه|نشت مالی|خرجم رو کم کنم|هزینه هامو کم کنم|خرج اضافه)/.test(c)) {
    return { type: 'expenseLeak' };
  }

  // set budget: «بودجه خوراک رو بکن ۱۵ میلیون»
  if (/(^| )بودجه /.test(` ${c} `) && /(بکن|بذار|بزار|تنظیم کن|عوض کن|تغییر بده|بگذار)/.test(c)) {
    const cat = d.categories.find((x) => x.kind === 'expense' && ` ${c} `.includes(` ${clean(x.name)} `));
    const normScale = c.replace(/(میلیون|هزار|میلیارد)ی(?=\s|$)/g, '$1');
    const amt = amountIn(tokens(normScale), false);
    if (cat && amt && amt.rial > 0) {
      return { type: 'setBudget', categoryId: cat.id, categoryName: cat.name, monthlyRial: amt.rial };
    }
  }

  // add asset to portfolio explicitly: «۱۰ گرم طلا به دارایی‌هام اضافه کن» (separates qty from optional price clause)
  if (/(به دارایی|به سرمایه|دارایی اضافه کن|سرمایه اضافه کن|تو دارایی ثبت کن)/.test(c)) {
    const asset = assetIn(c);
    const meta = asset ? MARKET_ASSETS.find((m) => m.key === asset.key) : null;
    if (asset && meta) {
      const assetClean = c.replace(/(?:^|\s)(?:18|۱۸)\s*عیار(?=\s|$)|(?:^|\s)(?:999|۹۹۹)(?=\s|$)/g, ' ');
      const priceSplit = assetClean.split(/(?:به\s+قیمت|با\s+قیمت|به\s+ارزش|قیمت|ارزش)\s+/);
      const qtyPart = priceSplit[0] ?? assetClean;
      const pricePart = priceSplit.length > 1 ? priceSplit.slice(1).join(' ') : '';
      const qtyAmt = amountIn(tokens(qtyPart), false);
      const priceAmt = pricePart ? amountIn(tokens(pricePart), false) : null;
      const qty = qtyAmt ? (qtyAmt.span.unit === 'rial' ? qtyAmt.rial : qtyAmt.rial / 10) : 0;
      const costRial = priceAmt && priceAmt.rial > 0 ? priceAmt.rial : null;
      if (qty > 0) {
        return { type: 'addAsset', key: meta.key, label: meta.label, spoken: asset.spoken, qty, costRial };
      }
    }
  }

  // add savings goal: «هدف خرید لپ‌تاپ ۵۰ میلیونی برای ۶ ماه دیگه بذار»
  if (/(^| )هدف /.test(` ${c} `) && /(بذار|بزار|بساز|اضافه کن|تعریف کن|تنظیم کن)/.test(c)) {
    const normScale = c.replace(/(میلیون|هزار|میلیارد)ی(?=\s|$)/g, '$1');
    const amt = amountIn(tokens(normScale), false);
    if (amt && amt.rial > 0) {
      const days = periodDays(c);
      const months = days ? Math.max(1, Math.round(days / 30)) : 12;
      const nameClean = c
        .replace(/(^| )(هدف|برای|بذار|بزار|بساز|اضافه کن|تعریف کن|تنظیم کن|دیگه|تومان|تومن|ریال|میلیون|میلیونی|هزار|هزاری|میلیارد|میلیاردی|ماه|ماهه|سال|ساله|رو|را)(?= |$)/g, ' ')
        .replace(/\b\d+(?:\.\d+)?\b/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();
      const name = nameClean.length >= 2 && nameClean.length <= 36 ? nameClean : 'هدف مالی جدید';
      return { type: 'addGoal', name, targetRial: amt.rial, months };
    }
  }

  // settle due obligation explicitly: «قسط بعدی رو پرداخت شده بزن»
  if (/(پرداخت شده بزن|پرداخت شد بزن|تسویه کن|تسویه بزن|تیک بزن)/.test(c) && /(قسط|اقساط|چک|قبض|اجاره)/.test(c)) {
    const dueKind = /(قسط|اقساط)/.test(c) ? 'loan' : /چک/.test(c) ? 'cheque' : /(قبض|اجاره)/.test(c) ? 'bill' : 'all';
    return { type: 'settleDue', dueKind, query: c };
  }

  if (/(پولم|پول من|نقدینگی|کسری|کم میارم|کم میاریم|کم می آورم)/.test(c) && /(تا کی|تا کجا|می ?رسه|می ?رسد|کافیه|کافی|چقدر|چقد|کسری|کم میار|کم می آور|وضعیت|برنامه)/.test(c)) {
    return { type: 'cashPlan', days: /(سه ماه|۳ ماه|3 ماه|نود|۹۰|90)/.test(c) ? 90 : 30 };
  }

  // opening a page: «بودجه رو باز کن», «برو به صندوق فروش»
  if (OPEN.test(c) && !/(قرض|خرید|فروختم|خریدم)/.test(c)) {
    const t = navTarget(c.replace(OPEN, ' '));
    if (t) return { type: 'nav', ...t };
  }

  // a price alert: «هر وقت دلار به سیصد هزار رسید خبرم کن», «اگه طلا زیر هفت میلیون اومد بهم بگو»
  if (/(خبرم کن|خبر بده|بهم بگو|هشدار بذار|هشدار بده|یادم بنداز|اطلاع بده)/.test(c)) {
    const asset = assetIn(c);
    const amt = amountIn(tokens(c), false);
    if (asset && amt) {
      // the amount as said is in the board's own unit for that row: toman, or dollars for the coins and the ounce
      const value = amt.rial / 10;
      const dir = /(زیر|پایین|کمتر|کم شد|ارزون|ارزان|برسه به کمتر)/.test(c) ? 'below' : 'above';
      return { type: 'alert', asset, dir, value };
    }
  }

  // loans with people
  // «نسیه» is the business's credit book (sales on account), not money lent — that question stays with ask.ts
  if (/(بدهکار|طلبکار|طلب|بدهی|قرض)/.test(c) && asked && !/(^| )نسیه/.test(c)) {
    const business = !!d.biz && /(مغازه|کسب ?و ?کار|کسبوکار|فروشگاه)/.test(c);
    const names = d.accounts.filter((a) => a.kind === 'person' && !!a.bizId === business).map((a) => a.name);
    const who = names.find((n) => ` ${c} `.includes(` ${clean(n)} `)) ?? null;
    const owe = /(بدهکارم|به کی بدهکار|بدهی هام|بدهیام|بدهی‌هام|من بدهکار|باید بدم|بدهی من)/.test(c);
    const owed = /(بهم بدهکار|به من بدهکار|طلب|طلبکارم|بدهکاره|بدهکارن|ازش طلب)/.test(c);
    return { type: 'people', who, dir: owe && !owed ? 'owe' : owed && !owe ? 'owed' : 'both', business };
  }

  // budget
  if (/(^| )بودجه/.test(c) && asked) {
    const cat = d.categories.find((x) => x.kind === 'expense' && ` ${c} `.includes(` ${clean(x.name)} `));
    return { type: 'budget', categoryId: cat?.id ?? null };
  }

  // due dates: «قسط بعدی», «چک‌های این ماه», «این هفته چی باید بدم؟»
  if (/(^| )(قسط|اقساط|چک|قبض|سررسید|اجاره)/.test(c) && asked) {
    const kind = /(^| )(قسط|اقساط)/.test(c) ? 'loan' : /(^| )چک/.test(c) ? 'cheque' : /(^| )(قبض|اجاره)/.test(c) ? 'bill' : 'all';
    const days = /(این هفته|هفته)/.test(c) ? 7 : /(دو ماه|۲ ماه)/.test(c) ? 60 : 31;
    return { type: 'dues', days, kind, next: /(بعدی|بعدیم|نزدیک ترین|اولین)/.test(c) };
  }
  if (/(این هفته|این ماه|فردا|امروز).*(چی باید بدم|چی باید پرداخت|پرداخت دارم|چی دارم که بدم)/.test(c)) return { type: 'dues', days: /هفته/.test(c) ? 7 : /فردا|امروز/.test(c) ? 1 : 31, kind: 'all', next: false };

  // goals
  if (/(^| )(هدف|اهداف|هدفم|هدفام)/.test(c) && asked) {
    const g = d.goals.find((x) => ` ${c} `.includes(` ${clean(x.name)} `) || clean(x.name).split(' ').some((w) => w.length > 2 && ` ${c} `.includes(` ${w} `)));
    return { type: 'goals', goalId: g?.id ?? null };
  }

  // assets since bought: against the dollar and inflation
  if ((/(تورم|نسبت به دلار|به دلار|دلاری|از دلار)/.test(c) && /(دارایی|طلا|سکه|دلار|ماشین|خونه|ملک|سرمایه|خرید)/.test(c)) || /(دارایی ?ها?م|داراییام).*(سود|رشد|ضرر|چطور)/.test(c)) {
    const a = d.assets.find((x) => ` ${c} `.includes(` ${clean(x.name)} `));
    return { type: 'assetsPerf', assetId: a?.id ?? null };
  }
  return null;
}

/**
 * What else is owed besides loans with people — the same parts net worth counts (calc.netWorth), so «کی بهم بدهکاره؟»
 * and «دارایی خالصم چقدره؟» never disagree: the home fund and دنگ positions, installment loans given or taken, and for
 * the business its credit book (نسیه).
 */
function otherClaims(d: FinanceData, today: Iso, business: boolean): { owed: { label: string; rial: number }[]; owe: { label: string; rial: number }[] } {
  const owed: { label: string; rial: number }[] = [];
  const owe: { label: string; rial: number }[] = [];
  if (business) {
    const r = (d.biz?.credit ?? []).reduce((s, c) => s + Math.max(0, creditBalance(c)), 0);
    if (r > 0) owed.push({ label: 'نسیه مشتری‌ها', rial: r });
    return { owed, owe };
  }
  const bal = accountBalances(d);
  for (const a of d.accounts) {
    if (a.archived || isMoneyAccount(a) || a.kind === 'person') continue;
    const b = bal[a.id] ?? 0;
    if (b > 0) owed.push({ label: a.name, rial: b });
    else if (b < 0) owe.push({ label: a.name, rial: -b });
  }
  for (const l of d.loans) {
    const r = loanState(l, today).remainingPrincipalRial;
    if (r > 0) (l.direction === 'lent' ? owed : owe).push({ label: `وام «${l.name}»`, rial: r });
  }
  return { owed, owe };
}

export function answerMore(d: FinanceData, items: PriceItem[], today: Iso, q: MoreQ, now: number): MoreReply {
  switch (q.type) {
    case 'cashPlan': {
      const p = liquidityPlan(d, today, q.days);
      const link = { href: '/', label: 'برنامه نقدینگی و جزئیات' };
      if (!p.cashAccountCount || (!p.startRial && !d.txns.length && !p.obligationsRial)) return { text: 'برای بررسی نقدینگی، ابتدا موجودی حساب‌ها و هزینه‌هایتان را ثبت کنید.', speech: 'اول موجودی حساب و هزینه‌هات رو ثبت کن تا بتونم برآورد کنم.', link };
      const result = p.firstShortfall
        ? `در سناریوی بدون دریافت جدید، از ${dateWords(p.firstShortfall.date, today)} احتمال کسری دارید. برای پوشش کسری تا پایان ${fa(q.days)} روز، دست‌کم ${toman(-p.low.balanceRial)} لازم است.`
        : `در سناریوی بدون دریافت جدید، تا ${fa(q.days)} روز آینده کسری دیده نمی‌شود؛ مانده پایان بازه ${toman(p.endRial)} است.`;
      const caveat = p.basisDays < 30 ? ' سابقه هزینه کمتر از سی روز است؛ برآورد ممکن است خوش‌بینانه باشد.' : ' برآورد بر اساس هزینه‌های گذشته و تعهدات ثبت‌شده است؛ دریافت آینده قطعی فرض نشده.';
      return { text: result + caveat, speech: result + caveat, link };
    }
    case 'nav':
      return { text: `«${q.label}» را باز کنم؟`, speech: `${q.label} رو باز کنم؟`, action: { type: 'nav', href: q.href, label: q.label } };

    case 'shopAdd': {
      const list = q.names.join('، ');
      return {
        text: `به لیست خرید اضافه کنم: ${list}؟`,
        speech: `${q.names.join(' و ')} رو به لیست خرید اضافه کنم؟`,
        action: { type: 'shopAdd', names: q.names, label: list },
      };
    }

    case 'shopList': {
      const link = { href: '/shopping', label: 'لیست خرید' };
      const left = listItems(d).filter((x) => !x.done);
      const inBasket = listItems(d).filter((x) => x.done).length;
      if (!left.length)
        return {
          text: inBasket ? `همه را خریده‌اید؛ ${fa(inBasket)} قلم در سبد منتظر ثبت در دفتر است.` : 'لیست خرید خالی است.',
          speech: inBasket ? 'همه رو خریدی؛ فقط مونده ثبتش کنی.' : 'لیست خریدت خالیه.',
          link,
        };
      const names = left.map((x) => (x.qty ? `${x.name} (${x.qty})` : x.name));
      const shown = names.slice(0, 12);
      return {
        text: `${fa(left.length)} قلم مانده: ${shown.join('، ')}${names.length > shown.length ? '، …' : ''}.`,
        speech: `${numToWords(left.length)} تا چیز مونده: ${left.slice(0, 6).map((x) => x.name).join('، ')}${left.length > 6 ? ' و چند تا دیگه' : ''}.`,
        link,
      };
    }

    case 'alert': {
      const unit = ['ons', 'silverOns', 'btc', 'eth'].includes(q.asset.key) ? 'دلار' : 'تومان';
      const label = `${q.asset.label} ${q.dir === 'above' ? 'بالاتر از' : 'پایین‌تر از'} ${fa(q.value)} ${unit}`;
      return {
        text: `هشدار بگذارم: ${label}؟ (فقط وقتی اپ باز است بررسی می‌شود.)`,
        speech: `هشدار بذارم برای وقتی ${q.asset.spoken} ${q.dir === 'above' ? 'بالای' : 'زیر'} ${numToWords(Math.round(q.value))} ${unit === 'دلار' ? 'دلار' : 'تومن'} رفت؟`,
        action: { type: 'alert', asset: q.asset.key, dir: q.dir, value: q.value, label },
      };
    }

    case 'people': {
      const s = lendingSummary(d, q.business);
      const link = { href: '/debts', label: 'قرض با اشخاص' };
      const who = q.business ? 'کسب‌وکار' : '';
      if (q.who) {
        const p = [...s.owedToMe, ...s.iOwe].find((x) => x.account.name === q.who);
        const b = p?.balanceRial ?? 0;
        if (!b) return { text: `با ${q.who} حساب صاف است.`, speech: `با ${q.who} بی‌حسابی.`, link };
        return b > 0
          ? { text: `${q.who} ${toman(b)} به ${who || 'شما'} بدهکار است.`, speech: `${q.who} ${words(b)} به ${who || 'تو'} بدهکاره.`, link }
          : { text: `${who || 'شما'} ${toman(-b)} به ${q.who} بدهکار${who ? ' است' : 'ید'}.`, speech: `${who ? 'کسب‌وکار' : ''} ${words(-b)} به ${q.who} بدهکاری.`.trim(), link };
      }
      const list = (rows: typeof s.owedToMe) => rows.slice(0, 5).map((p) => `${p.account.name} ${toman(Math.abs(p.balanceRial))}`).join('، ');
      const other = otherClaims(d, today, q.business);
      const more = (rows: { label: string; rial: number }[]) => (rows.length ? ` به‌علاوه ${rows.map((x) => `${x.label} ${toman(x.rial)}`).join('، ')}.` : '');
      const sum = (rows: { rial: number }[]) => rows.reduce((t, x) => t + x.rial, 0);
      const parts: string[] = [];
      const spoken: string[] = [];
      if (q.dir !== 'owe') {
        parts.push((s.owedToMe.length ? `طلب ${who || 'شما'} از اشخاص: ${toman(s.owedToMeRial)} — ${list(s.owedToMe)}.` : 'کسی قرض بدهکار نیست.') + more(other.owed));
        spoken.push(
          (s.owedToMe.length ? `${numToWords(s.owedToMe.length)} نفر روی هم ${words(s.owedToMeRial)} ${who ? 'به کسب‌وکار' : 'بهت'} بدهکارن${s.owedToMe[0] ? `؛ بیشترش ${s.owedToMe[0].account.name}` : ''}.` : 'کسی قرض بهت بدهکار نیست.') +
            (other.owed.length ? ` به‌علاوه ${words(sum(other.owed))} از ${other.owed.map((x) => x.label).slice(0, 3).join(' و ')}.` : ''),
        );
      }
      if (q.dir !== 'owed') {
        parts.push((s.iOwe.length ? `بدهی ${who || 'شما'} به اشخاص: ${toman(s.iOweRial)} — ${list(s.iOwe)}.` : `${who || 'شما'} قرض به کسی بدهکار نیست${who ? '' : 'ید'}.`) + more(other.owe));
        spoken.push(
          (s.iOwe.length ? `روی هم ${words(s.iOweRial)} به ${numToWords(s.iOwe.length)} نفر بدهکاری.` : 'قرض به کسی بدهکار نیستی.') +
            (other.owe.length ? ` به‌علاوه ${words(sum(other.owe))} برای ${other.owe.map((x) => x.label).slice(0, 3).join(' و ')}.` : ''),
        );
      }
      return { text: parts.join(' '), speech: spoken.join(' '), link };
    }

    case 'budget': {
      const lines = budgetStatus(d, monthOf(today), today);
      const link = { href: '/budget', label: 'بودجه' };
      if (!lines.length) return { text: 'هنوز بودجه‌ای تعریف نکرده‌اید.', speech: 'هنوز بودجه‌ای نذاشتی.', link };
      const name = (id: string) => d.categories.find((c) => c.id === id)?.name ?? 'بی‌دسته';
      const pick = q.categoryId ? lines.filter((l) => l.categoryId === q.categoryId) : lines;
      if (!pick.length) return { text: `برای ${name(q.categoryId!)} بودجه‌ای تعریف نشده.`, speech: `برای ${name(q.categoryId!)} بودجه نذاشتی.`, link };
      if (pick.length === 1) {
        const l = pick[0];
        const left = l.limitRial - l.spentRial;
        return {
          text: `بودجه ${name(l.categoryId)} این ماه: ${toman(l.limitRial)}؛ خرج ${toman(l.spentRial)} (${fa(l.usedPct)}٪ در ${fa(l.pacePct)}٪ ماه)؛ ${left >= 0 ? `${toman(left)} مانده` : `${toman(-left)} بیشتر از بودجه`}.`,
          speech: left >= 0 ? `از بودجه ${name(l.categoryId)} ${words(left)} مونده.` : `از بودجه ${name(l.categoryId)} ${words(-left)} بیشتر خرج کردی.`,
          link,
        };
      }
      const limit = pick.reduce((s, l) => s + l.limitRial, 0);
      const spent = pick.reduce((s, l) => s + l.spentRial, 0);
      const hot = pick.filter((l) => l.status !== 'ok');
      return {
        text: `بودجه این ماه: ${toman(limit)}، خرج ${toman(spent)}، مانده ${toman(limit - spent)}.${hot.length ? ` تند یا بیشتر از بودجه: ${hot.map((l) => name(l.categoryId)).join('، ')}.` : ''}`,
        speech: `از کل بودجه این ماه ${words(Math.max(0, limit - spent))} مونده${hot.length ? `؛ ${hot.slice(0, 2).map((l) => name(l.categoryId)).join(' و ')} داره تند جلو می‌ره` : ''}.`,
        link,
      };
    }

    case 'dues': {
      const all = upcoming(d, today, q.days).filter((x) => q.kind === 'all' || x.type === q.kind).sort((a, b) => (a.date < b.date ? -1 : 1));
      const link = { href: '/debts', label: 'وام، چک و قبض' };
      const what = q.kind === 'loan' ? 'قسطی' : q.kind === 'cheque' ? 'چکی' : q.kind === 'bill' ? 'قبض و پرداختی' : 'سررسیدی';
      if (!all.length) return { text: `در ${fa(q.days)} روز آینده ${what} ندارید.`, speech: `تو ${numToWords(q.days)} روز آینده ${what} نداری.`, link };
      if (q.next) {
        const x = all[0];
        return {
          text: `${x.label}: ${toman(Math.abs(x.rial))}، ${dateWords(x.date, today)}${x.overdue ? ' (گذشته!)' : ''}.`,
          speech: `${x.label}، ${words(Math.abs(x.rial))}، ${dateWords(x.date, today)}${x.overdue ? '؛ عقب افتاده' : ''}.`,
          link,
        };
      }
      const out = all.filter((x) => x.rial < 0).reduce((s, x) => s - x.rial, 0);
      return {
        text: `${fa(all.length)} سررسید در ${fa(q.days)} روز آینده (پرداختی ${toman(out)}): ${all
          .slice(0, 6)
          .map((x) => `${x.label} ${toman(Math.abs(x.rial))} ${dateWords(x.date, today)}`)
          .join('، ')}.`,
        speech: `${numToWords(all.length)} تا سررسید داری، روی هم ${words(out)} باید بدی؛ اولیش ${all[0].label}، ${dateWords(all[0].date, today)}.`,
        link,
      };
    }

    case 'goals': {
      const link = { href: '/goals', label: 'اهداف' };
      const gs = q.goalId ? d.goals.filter((g) => g.id === q.goalId) : d.goals;
      if (!gs.length) return { text: 'هنوز هدفی تعریف نکرده‌اید.', speech: 'هنوز هدفی نذاشتی.', link };
      const rows = gs.map((g) => ({ g, p: goalPlan(g, today, d.settings.inflationPct, d.settings.safeYieldPct) }));
      if (rows.length === 1) {
        const { g, p } = rows[0];
        return {
          text: `${g.name}: ${fa(p.progressPct)}٪ (پس‌انداز ${toman(g.savedRial)} از ${toman(p.futureTargetRial)})؛ ${p.reached ? 'رسیدید!' : `${fa(p.monthsLeft)} ماه مانده، ماهی ${toman(p.monthlyAtSafeYieldRial)} لازم است.`}`,
          speech: p.reached ? `به هدف ${g.name} رسیدی.` : `هدف ${g.name} ${pct(p.progressPct)} پیش رفته؛ ماهی ${words(p.monthlyAtSafeYieldRial)} لازمه.`,
          link,
        };
      }
      return {
        text: rows.map(({ g, p }) => `${g.name} ${fa(p.progressPct)}٪`).join('، ') + '.',
        speech: rows
          .slice(0, 3)
          .map(({ g, p }) => `${g.name} ${pct(p.progressPct)}`)
          .join('، '),
        link,
      };
    }

    case 'assetsPerf': {
      const link = { href: '/assets', label: 'سرمایه‌ها' };
      const nw = netWorth(d, items, today);
      const usdNow = unitPrice('usd', items)?.rial ?? null;
      const perfs = d.assets
        .filter((a) => !q.assetId || a.id === q.assetId)
        .map((a) => assetPerformance(a, nw.byAsset.find((x) => x.id === a.id)?.rial ?? null, usdNow, today, d.settings.inflationPct))
        .filter((x): x is NonNullable<typeof x> => !!x);
      if (!perfs.length)
        return { text: 'برای مقایسه با دلار و تورم، تاریخ و مبلغ خرید دارایی‌ها را در «سرمایه‌ها» بنویسید.', speech: 'تاریخ و مبلغ خرید دارایی‌هات رو وارد نکردی؛ اول اونا رو بنویس.', link };
      if (perfs.length === 1) {
        const p = perfs[0];
        const yrs = p.years >= 1 ? `${fa(p.years, 1)} سال` : `${fa(Math.max(1, daysBetween(p.boughtOn, today)))} روز`;
        return {
          text: `${p.name} در ${yrs}: ${fa(p.growthPct, 1)}٪ تومانی${p.usdGrowthPct != null ? `، ${fa(p.usdGrowthPct, 1)}٪ دلاری (دلار ${fa(p.dollarMovePct ?? 0, 0)}٪ رشد کرد)` : ''}${p.realPct != null ? `، بعد از تورم ${fa(p.realPct, 1)}٪` : ''}.`,
          speech: `${p.name} ${pct(p.growthPct)} رشد کرده${p.vsDollar ? `؛ از دلار ${p.vsDollar === 'beat' ? 'جلو زده' : p.vsDollar === 'lost' ? 'عقب مونده' : 'هم‌پا بوده'}` : ''}${p.vsInflation ? ` و از تورم ${p.vsInflation === 'beat' ? 'جلو زده' : p.vsInflation === 'lost' ? 'عقب مونده' : 'هم‌پا بوده'}` : ''}.`,
          link,
        };
      }
      const t = portfolioPerformance(perfs)!;
      return {
        text: `${fa(t.count)} دارایی با تاریخ خرید: ${fa(t.growthPct, 1)}٪ تومانی${t.usdGrowthPct != null ? `، ${fa(t.usdGrowthPct, 1)}٪ دلاری` : ''}${t.realPct != null ? `، بعد از تورم ${fa(t.realPct, 1)}٪` : ''}.`,
        speech: `روی هم ${pct(t.growthPct)} رشد کردن${t.realPct != null ? `؛ بعد از تورم ${pct(t.realPct)}` : ''}${t.usdGrowthPct != null ? `، به دلار ${pct(t.usdGrowthPct)}` : ''}.`,
        link,
      };
    }

    case 'economyBrief': {
      const e = economyStrategy(d, items, today);
      const link = { href: '/', label: 'داشبورد ۳ اولویت تورمی' };
      const usdPart = e.preservation.netUsd !== null ? ` (معادل ${fa(Math.round(e.preservation.netUsd))} دلار)` : '';
      const text =
        `خلاصه ۳ اولویت اقتصاد تورمی:\n` +
        `۱) حفظ ارزش: ${e.preservation.headline}${usdPart}\n` +
        `۲) کسب درآمد و رشد: ${e.income.headline}\n` +
        `۳) مدیریت هزینه‌ها: ${e.expenses.headline}`;
      const speech =
        `اول حفظ ارزش دارایی‌ها: ${e.preservation.shieldPct !== null ? `${pct(e.preservation.shieldPct)} سپر تورمی داری` : 'هنوز دارایی ثبت نشده'}${e.preservation.idleCashRial > 0 ? ` و حدود ${words(e.preservation.idleCashRial)} نقد راکد` : ''}. ` +
        `دوم درآمد و رشد: ${e.income.savingsRatePct !== null ? `نرخ پس انداز این ماهت ${pct(e.income.savingsRatePct)} است` : 'درآمدی ثبت نشده'}. ` +
        `سوم هزینه ها: ${e.expenses.overBudgetCount > 0 ? `${numToWords(e.expenses.overBudgetCount)} ردیف بودجه رد شده` : 'بودجه ها تحت کنترلن'}.`;
      return { text, speech, link };
    }

    case 'inflationShield': {
      const e = economyStrategy(d, items, today);
      const p = e.preservation;
      const link = { href: '/assets', label: 'سرمایه‌ها و سپر تورمی' };
      const parts = [
        p.shieldPct !== null ? `سپر تورمی: ${fa(p.shieldPct)}٪` : 'سپر تورمی: ثبت‌نشده',
        p.netUsd !== null ? `دارایی خالص دلاری: ${fa(Math.round(p.netUsd))} دلار` : null,
        p.netGoldGrams !== null ? `معادل طلا: ${fa(p.netGoldGrams, 1)} گرم طلای ۱۸ عیار` : null,
        p.idleCashRial > 0 ? `نقد راکد بالای سپر اضطراری: ${toman(p.idleCashRial)} (فرسایش ماهانه حدود ${toman(p.monthlyErosionRial)})` : 'نقد راکد مازاد ندارید',
        p.bubbleWarn,
      ].filter(Boolean);
      const speech =
        (p.shieldPct !== null ? `سپر تورمی تو ${pct(p.shieldPct)} است. ` : 'هنوز دارایی ثبت نکردی. ') +
        (p.netUsd !== null ? `ارزش کل دارایی هات حدود ${numToWords(Math.round(p.netUsd))} دلاره. ` : '') +
        (p.idleCashRial > 0 ? `حدود ${words(p.idleCashRial)} نقد راکد داری که ماهانه نزدیک ${words(p.monthlyErosionRial)} از قدرت خریدش کم میشه.` : 'نقد راکد زیادی توی بانک نخوابوندی.');
      return { text: parts.join(' · ') + '.', speech, link };
    }

    case 'incomeStrategy': {
      const e = economyStrategy(d, items, today);
      const inc = e.income;
      const link = { href: inc.expensiveDebtRial > 0 ? '/debts' : '/growth', label: inc.expensiveDebtRial > 0 ? 'وام و بدهی' : 'دیده‌بان رشد' };
      const text =
        `${inc.headline} ` +
        (inc.deployableSurplusRial > 0 ? `مازاد قابل سرمایه‌گذاری بدون فشار به نقدینگی ۳۰ روزه: ${toman(inc.deployableSurplusRial)}. ` : '') +
        (inc.cheapDebtRial > 0 ? `تسهیلات کم‌بهره (زیر تورم): ${toman(inc.cheapDebtRial)} (پیش‌تاخت نکنید). ` : '') +
        `بازده واقعی صندوق درآمد ثابت با تورم فعلی: ${fa(e.preservation.fixedIncomeRealPct, 1)}٪.`;
      const speech =
        (inc.expensiveDebtRial > 0 ? `اول ${words(inc.expensiveDebtRial)} بدهی پرهزینه داری که باید تسویه بشه. ` : '') +
        (inc.deployableSurplusRial > 0 ? `حدود ${words(inc.deployableSurplusRial)} مازاد آماده سرمایه گذاری داری. ` : 'الان مازاد نقد آزادی برای سرمایه گذاری نداری. ') +
        (inc.savingsRatePct !== null ? `نرخ پس اندازت هم ${pct(inc.savingsRatePct)} است.` : '');
      return { text, speech, link };
    }

    case 'expenseLeak': {
      const e = economyStrategy(d, items, today);
      const ex = e.expenses;
      const link = { href: '/budget', label: 'بودجه و هزینه‌ها' };
      if (!ex.monthExpenseRial) {
        return { text: 'این ماه هنوز هزینه‌ای ثبت نشده است.', speech: 'این ماه هنوز خرجی ثبت نکردی.', link };
      }
      const tops = ex.topCategories.map((c) => `${c.name} ${toman(c.rial)} (${fa(Math.round(c.sharePct))}٪)`).join('، ');
      const text =
        `خرج این ماه: ${toman(ex.monthExpenseRial)}` +
        (ex.expenseVsAvgPct !== null ? ` (${ex.expenseVsAvgPct >= 0 ? '+' : ''}${fa(Math.round(ex.expenseVsAvgPct))}٪ نسبت به میانگین ۹۰ روزه)` : '') +
        `. بیشترین دسته‌ها: ${tops}.` +
        (ex.overBudgetCount || ex.hotBudgetCount ? ` بودجه ردشده: ${fa(ex.overBudgetCount)}، تند: ${fa(ex.hotBudgetCount)}.` : '');
      const top0 = ex.topCategories[0];
      const speech =
        `این ماه ${words(ex.monthExpenseRial)} خرج کردی` +
        (top0 ? `؛ بیشترینش برای ${top0.name} بوده، یعنی ${words(top0.rial)}` : '') +
        (ex.overBudgetCount ? ` و ${numToWords(ex.overBudgetCount)} بودجه رو رد کردی` : '') +
        '.';
      return { text, speech, link };
    }

    case 'setBudget': {
      const label = `بودجه «${q.categoryName}» = ${toman(q.monthlyRial)}`;
      return {
        text: `بودجه ماهانه «${q.categoryName}» را روی ${toman(q.monthlyRial)} بگذارم؟`,
        speech: `بودجه ماهانه ${q.categoryName} رو بذارم روی ${words(q.monthlyRial)}؟`,
        action: { type: 'setBudget', categoryId: q.categoryId, categoryName: q.categoryName, monthlyRial: q.monthlyRial, label },
        link: { href: '/budget', label: 'بودجه' },
      };
    }

    case 'addAsset': {
      const qInt = Math.round(q.qty);
      const qText = Number.isInteger(q.qty) ? fa(q.qty) : fa(q.qty, 3);
      const qSpeech = Number.isInteger(q.qty) ? numToWords(qInt) : `${numToWords(Math.floor(q.qty))} ممیز ${numToWords(Math.round((q.qty % 1) * 100))}`;
      const label = `${qText} ${q.label}`;
      return {
        text: `به فهرست سرمایه‌ها اضافه کنم: ${label}؟`,
        speech: `${qSpeech} تا ${q.spoken} به سرمایه هات اضافه کنم؟`,
        action: { type: 'addAsset', key: q.key, name: q.label, qty: q.qty, costRial: q.costRial, label },
        link: { href: '/assets', label: 'سرمایه‌ها' },
      };
    }

    case 'addGoal': {
      const targetDate = addDays(today, q.months * 30);
      const label = `${q.name} (${toman(q.targetRial)})`;
      return {
        text: `هدف پس‌انداز «${q.name}» با مبلغ ${toman(q.targetRial)} برای ${fa(q.months)} ماه آینده اضافه شود؟`,
        speech: `هدف ${q.name} با مبلغ ${words(q.targetRial)} برای ${numToWords(q.months)} ماه دیگه رو بذارم؟`,
        action: { type: 'addGoal', name: q.name, targetRial: q.targetRial, targetDate, label },
        link: { href: '/goals', label: 'اهداف' },
      };
    }

    case 'settleDue': {
      const link = { href: '/debts', label: 'وام، چک و قبض' };
      const all = upcoming(d, today, 60)
        .filter((x) => x.rial < 0 && (q.dueKind === 'all' || x.type === q.dueKind))
        .sort((a, b) => (a.date < b.date ? -1 : 1));
      if (!all.length) {
        return { text: 'سررسید پرداخت‌نشده‌ای در ۶۰ روز آینده پیدا نشد.', speech: 'قسط یا قبض پرداخت نشده ای پیدا نکردم.', link };
      }
      const picked = all.find((x) => q.query.includes(clean(x.label))) ?? all[0];
      const defAcc = d.accounts.find((a) => !a.archived && !a.bizId && a.kind === 'bank')?.id ?? d.accounts.find((a) => !a.archived && a.kind !== 'person')?.id ?? '';
      if (!defAcc) {
        return { text: 'ابتدا یک حساب بانکی یا نقدی بسازید.', speech: 'اول یه حساب بساز.', link: { href: '/accounts', label: 'حساب‌ها' } };
      }
      const accName = d.accounts.find((a) => a.id === defAcc)?.name ?? '';
      const label = `${picked.label} (${toman(-picked.rial)}) از ${accName}`;
      const spokenLabel = picked.label.replace(/[0-9۰-۹]+/g, (m) => numToWords(Number(m.replace(/[۰-۹]/g, (ch) => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(ch))))));
      return {
        text: `«${picked.label}» به مبلغ ${toman(-picked.rial)} را از حساب «${accName}» پرداخت‌شده ثبت کنم؟`,
        speech: `${spokenLabel} به مبلغ ${words(-picked.rial)} رو از ${accName} پرداخت شده ثبت کنم؟`,
        action: { type: 'settleDue', due: picked, accountId: defAcc, label },
        link,
      };
    }

    case 'inboxReview': {
      const link = { href: '/import', label: 'ورود از بانک و پیامک' };
      if (!d.inbox.length) {
        return { text: 'صف پیامک و ورود از بانک خالی است؛ همه ردیف‌ها ثبت شده‌اند.', speech: 'هیچ پیامک ثبت نشده ای توی صف نداری.', link };
      }
      const preview = d.inbox.slice(0, 3).map((r) => `${r.description || 'تراکنش'} (${toman(r.amountRial)})`).join('، ');
      const defAcc = d.accounts.find((a) => !a.archived && !a.bizId && a.kind === 'bank')?.id ?? d.accounts.find((a) => !a.archived && a.kind !== 'person')?.id ?? null;
      const hasOpenBorrowedLoan = d.loans.some((l) => l.direction === 'borrowed' && !loanState(l, today).done);
      const ready = d.inbox.filter((r) => {
        const ch = defaultChoice(r);
        const loanAmbiguous = hasOpenBorrowedLoan && ch === 'expense' && isInstallmentLike(r);
        return !loanAmbiguous && (ch === 'expense' || ch === 'income') && !!r.date && !!(r.accountId || defAcc);
      });
      if (ready.length) {
        return {
          text: `${fa(d.inbox.length)} ردیف در صف است (${preview}). ${fa(ready.length)} ردیف جهت و تاریخ مشخص دارند؛ آن‌ها را خودکار ثبت کنم؟`,
          speech: `${numToWords(d.inbox.length)} تا پیامک توی صف مونده؛ ${numToWords(ready.length)} تاش آماده ثبته. ثبتشون کنم؟`,
          action: { type: 'approveInbox', ids: ready.map((r) => r.id), label: `ثبت ${fa(ready.length)} ردیف آماده از صف` },
          link,
        };
      }
      return {
        text: `${fa(d.inbox.length)} ردیف منتظر بررسی است: ${preview}. صفحه ورود را باز کنم؟`,
        speech: `${numToWords(d.inbox.length)} تا پیامک توی صف مونده که باید نوعش مشخص بشه. صفحه ورود رو باز کنم؟`,
        action: { type: 'nav', href: '/import', label: 'ورود از بانک و پیامک' },
        link,
      };
    }

    case 'undoLast': {
      const link = { href: '/transactions', label: 'تراکنش‌ها' };
      if (!d.txns.length) return { text: 'تراکنشی در دفتر برای حذف وجود ندارد.', speech: 'تراکنشی توی دفتر نداری.', link };
      const last = d.txns[d.txns.length - 1];
      const lbl = `${toman(last.amountRial)}${last.note ? ` (${last.note})` : ''}`;
      return {
        text: `آخرین تراکنش (${lbl} — ${dateWords(last.date, today)}) حذف شود؟`,
        speech: `آخرین تراکنش، یعنی ${words(last.amountRial)}${last.note ? ` بابت ${last.note}` : ''} رو پاک کنم؟`,
        action: { type: 'undoLast', txnId: last.id, label: `حذف ${lbl}` },
        link,
      };
    }

    case 'askAdvisor': {
      const href = `/advisor?q=${encodeURIComponent(q.question)}`;
      return {
        text: `سؤال «${q.question}» را به مشاور هوش مصنوعی (Claude) ببرم؟`,
        speech: 'سؤالت رو ببرم پیش مشاور هوشمند؟',
        action: { type: 'nav', href, label: 'مشاور مالی' },
        link: { href, label: 'باز کردن مشاور' },
      };
    }

    case 'brokerTip': {
      return {
        text: 'در «میز کارگزار و بازار» پیشنهادهای لحظه‌ای لانگ و شورت کریپتو (با اهرم، حد ضرر، حد سود و قیمت لیکویید) و سیگنال خرید یا فروش جلسه بعدی بورس همراه با موتور خودبهینه‌ساز آماده است. بازش کنم؟',
        speech: 'توی میز کارگزار، پیشنهادهای خرید و فروش بورس و لانگ و شورت کریپتو با حد ضرر و سود و اهرم آماده است. صفحه میز کارگزار رو باز کنم؟',
        action: { type: 'nav', href: '/market', label: 'میز کارگزار و بازار' },
        link: { href: '/market', label: 'باز کردن میز کارگزار' },
      };
    }

    case 'addAccount': {
      const lbl = `${q.name} (موجودی ${toman(q.openingRial)})`;
      return {
        text: `حساب «${q.name}» از نوع ${q.kind === 'cash' ? 'نقد' : 'بانکی'} با موجودی اولیه ${toman(q.openingRial)} اضافه شود؟`,
        speech: `حساب ${q.name} با موجودی ${q.openingRial > 0 ? fluentMoneyWords(q.openingRial) : 'صفر تومان'} رو اضافه کنم؟`,
        action: { type: 'addAccount', name: q.name, kind: q.kind, openingRial: q.openingRial, label: lbl },
        link: { href: '/accounts', label: 'حساب و دارایی' },
      };
    }

    case 'proactiveCheck': {
      const items = buildProactiveQueue(d, today);
      if (!items.length) {
        return {
          text: 'همه چیز به‌روز و مرتب است؛ پیامک منتظر، قسط یا درآمد عقب‌افتاده و کسری ثبتی ندارید.',
          speech: 'همه چیزت مرتب و ثبت شده‌ست؛ مورد جدیدی برای ثبت نداری.',
        };
      }
      const first = items[0];
      return {
        text: `از ${fa(items.length)} مورد نیازمند ثبت، مورد اول (${first.title}): ${first.prompt}`,
        speech: `${numToWords(items.length)} مورد برای بررسی داری. اولیش: ${first.speech}`,
        action: first.action,
        link: first.link,
      };
    }
  }
}
