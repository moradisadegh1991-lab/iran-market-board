// Proactive Voice Coach (pure, zero network calls — Rule 7):
// Scans the user's financial book (pending bank SMS, overdue/due-soon obligations, due salaries/incomes,
// missing accounts/budgets/assets, daily spending check-in, pending shop orders) and builds an ordered
// list of interactive prompts & actions so the assistant proactively asks for everything that should be
// recorded instead of waiting passively for the user to remember.
import { accountBalances, addDays, daysBetween, monthBounds, monthOf, upcoming, type Due } from '../finance/calc';
import { defaultChoice } from '../finance/importers';
import { isInstallmentLike, openBorrowedLoans } from '../finance/loan-match';
import { isMoneyAccount, type FinanceData, type Iso } from '../finance/model';
import { numToWords } from '../finance/voice';
import { fluentMoneyWords } from '../voice-io';

export type ProactiveKind = 'sms' | 'income' | 'due' | 'account' | 'budget' | 'asset' | 'daily_txn' | 'biz_pending';

export type ProactiveAction =
  | { type: 'approveInbox'; ids: string[]; label: string }
  | { type: 'settleDue'; due: Due; accountId: string; label: string }
  | { type: 'setBudget'; categoryId: string; categoryName: string; monthlyRial: number; label: string }
  | { type: 'nav'; href: string; label: string };

export interface ProactiveItem {
  id: string;
  priority: number;
  kind: ProactiveKind;
  title: string;
  prompt: string;
  speech: string;
  action?: ProactiveAction;
  link?: { href: string; label: string };
  /** True when the bot invites the user to dictate free-form speech (e.g. today's expense or new account details). */
  expectVoiceInput?: boolean;
  quickHint?: string;
}

const fa = (n: number) => Math.round(n).toLocaleString('fa-IR');
const toman = (rial: number) => `${fa(rial / 10)} تومان`;
const defaultBankId = (d: FinanceData) =>
  d.accounts.find((a) => !a.archived && !a.bizId && a.kind === 'bank')?.id ??
  d.accounts.find((a) => !a.archived && !a.bizId && isMoneyAccount(a))?.id ??
  d.accounts.find((a) => !a.archived && a.kind !== 'person')?.id ??
  null;

export function buildProactiveQueue(d: FinanceData, today: Iso, now = Date.now()): ProactiveItem[] {
  const out: ProactiveItem[] = [];
  const defAccId = defaultBankId(d);
  const accName = defAccId ? (d.accounts.find((a) => a.id === defAccId)?.name ?? 'حساب اصلی') : null;
  const openLoans = openBorrowedLoans(d, today);

  // 1. Pending Bank SMS / Import Queue
  if (d.inbox.length > 0) {
    const ready = d.inbox.filter((r) => {
      const ch = defaultChoice(r);
      const loanAmbiguous = ch === 'expense' && openLoans.length > 0 && isInstallmentLike({ categoryId: r.categoryId, note: r.description });
      return (ch === 'expense' || ch === 'income') && !!r.date && !!(r.accountId || defAccId) && !loanAmbiguous;
    });
    const preview = d.inbox
      .slice(0, 2)
      .map((r) => `${r.description || 'تراکنش'} (${toman(r.amountRial)})`)
      .join(' و ');
    if (ready.length > 0) {
      out.push({
        id: `sms-ready-${d.inbox.length}-${ready.length}`,
        priority: 10,
        kind: 'sms',
        title: `${fa(ready.length)} پیامک بانکی آماده ثبت`,
        prompt: `${fa(d.inbox.length)} پیامک بانکی در صف ورود است (${preview}). ${fa(ready.length)} ردیف آماده ثبت خودکار هستند؛ الان ثبتشان کنم؟`,
        speech: `${numToWords(ready.length)} پیامک بانکی آماده ثبت در صف داری. همین الان ثبتشون کنم؟`,
        action: { type: 'approveInbox', ids: ready.map((r) => r.id), label: `ثبت ${fa(ready.length)} پیامک آماده` },
        link: { href: '/import', label: 'بررسی صف پیامک' },
      });
    } else {
      out.push({
        id: `sms-review-${d.inbox.length}`,
        priority: 12,
        kind: 'sms',
        title: `${fa(d.inbox.length)} پیامک نیازمند تعیین تکلیف`,
        prompt: `${fa(d.inbox.length)} پیامک بانکی (${preview}) هنوز دسته‌بندی یا وامش مشخص نشده است. صفحه ورود را باز کنم تا مشخصش کنید؟`,
        speech: `${numToWords(d.inbox.length)} پیامک بانکی منتظر تایید یا انتخاب وام داری. صفحه ورود از بانک رو باز کنم؟`,
        action: { type: 'nav', href: '/import', label: 'ورود از بانک و پیامک' },
        link: { href: '/import', label: 'ورود از بانک و پیامک' },
      });
    }
  }

  // 2. Due Expected Incomes (today or overdue)
  const dues = upcoming(d, today, 3);
  if (defAccId && accName) {
    const dueIncome = dues.find((x) => x.type === 'income' && x.date <= today);
    if (dueIncome) {
      out.push({
        id: `income-${dueIncome.key}`,
        priority: 18,
        kind: 'income',
        title: `سررسید ${dueIncome.label}`,
        prompt: `موعد «${dueIncome.label}» به مبلغ ${toman(dueIncome.rial)} رسیده است. واریز شده تا به حساب «${accName}» ثبت کنم؟`,
        speech: `موعد واریز ${dueIncome.label} به مبلغ ${fluentMoneyWords(dueIncome.rial)} رسیده. واریز شده که به ${accName} ثبتش کنم؟`,
        action: { type: 'settleDue', due: dueIncome, accountId: defAccId, label: `${dueIncome.label} (${toman(dueIncome.rial)})` },
        link: { href: '/debts', label: 'سررسیدها' },
      });
    }

    // 3. Overdue or Due-Soon Outgoing Obligations (loans, cheques, bills, personal debt)
    const urgentOut = dues.find((x) => x.type !== 'income' && x.rial < 0 && (x.overdue || daysBetween(today, x.date) <= 3));
    if (urgentOut) {
      const whenFa = urgentOut.overdue ? 'عقب‌افتاده' : urgentOut.date === today ? 'امروز' : `${fa(daysBetween(today, urgentOut.date))} روز دیگر`;
      out.push({
        id: `due-${urgentOut.key}`,
        priority: urgentOut.overdue ? 15 : 22,
        kind: 'due',
        title: `سررسید ${urgentOut.label}`,
        prompt: `موعد «${urgentOut.label}» (${whenFa}) به مبلغ ${toman(-urgentOut.rial)} است. پرداخت کردید تا از حساب «${accName}» ثبت شود؟`,
        speech: `${urgentOut.label} به مبلغ ${fluentMoneyWords(-urgentOut.rial)} ${urgentOut.overdue ? 'عقب افتاده' : 'نزدیک سررسیدشه'}. پرداختش کردی که ثبتش کنم؟`,
        action: { type: 'settleDue', due: urgentOut, accountId: defAccId, label: `${urgentOut.label} (${toman(-urgentOut.rial)})` },
        link: { href: '/debts', label: 'وام، چک و قبض' },
      });
    }
  }

  // 4. Core Setup Gaps (bank accounts, monthly incomes, budgets, inflation hedge assets)
  const hasBankAccount = d.accounts.some((a) => !a.archived && !a.bizId && a.kind === 'bank');
  if (!hasBankAccount) {
    out.push({
      id: 'missing-bank-account',
      priority: 26,
      kind: 'account',
      title: 'ثبت حساب بانکی اصلی',
      prompt: 'هنوز هیچ حساب بانکی در دفتر ثبت نکرده‌اید. اسم بانک و موجودی فعلی‌تان را بگویید (مثلاً: «حساب ملت با موجودی بیست میلیون اضافه کن») یا صفحه حساب‌ها را باز کنم؟',
      speech: 'هنوز هیچ حساب بانکی توی دفترت ثبت نکردی. می‌تونی بگی مثلاً حساب ملت با موجودی بیست میلیون اضافه کن، یا صفحه حساب‌ها رو باز کنم؟',
      action: { type: 'nav', href: '/accounts', label: 'حساب و دارایی' },
      link: { href: '/accounts', label: 'مدیریت حساب‌ها' },
      expectVoiceInput: true,
      quickHint: 'حساب ملت با موجودی ۲۰ میلیون اضافه کن',
    });
  }

  if (!d.incomes?.length) {
    out.push({
      id: 'missing-income-schedule',
      priority: 34,
      kind: 'income',
      title: 'ثبت درآمد ماهانه ثابت',
      prompt: 'برای پیش‌بینی جریان نقدی و محاسبه دقیق کسری آخر ماه، بهتر است حقوق یا درآمد ماهانه ثابت را ثبت کنید. صفحه بودجه و درآمد را باز کنم؟',
      speech: 'هنوز درآمد ماهانه رو تعریف نکردی تا پیش‌بینی آخر ماه دقیق بشه. صفحه بودجه و درآمد رو باز کنم؟',
      action: { type: 'nav', href: '/budget', label: 'تنظیم درآمد و بودجه' },
      link: { href: '/budget', label: 'بودجه و درآمد' },
    });
  }

  if (!d.budgets.length) {
    const m = monthBounds(monthOf(today));
    const catTotals = new Map<string, number>();
    for (const t of d.txns) {
      if (t.kind === 'expense' && t.categoryId && t.link?.type !== 'biz' && t.date >= m.from && t.date <= today) {
        catTotals.set(t.categoryId, (catTotals.get(t.categoryId) ?? 0) + t.amountRial);
      }
    }
    const top = [...catTotals.entries()].sort((a, b) => b[1] - a[1])[0];
    if (top && top[1] > 0) {
      const catName = d.categories.find((c) => c.id === top[0])?.name ?? 'خوراک';
      const suggestedRial = Math.max(10_000_000, Math.ceil((top[1] * 1.25) / 10_000_000) * 10_000_000);
      out.push({
        id: `suggest-budget-${top[0]}`,
        priority: 38,
        kind: 'budget',
        title: `تعیین بودجه برای «${catName}»`,
        prompt: `این ماه تا اینجا ${toman(top[1])} در دسته «${catName}» خرج داشته‌اید و هنوز سقفی نگذاشته‌اید. بودجه ماهانه‌اش را ${toman(suggestedRial)} بگذارم؟`,
        speech: `برای دسته ${catName} که تا الان ${fluentMoneyWords(top[1])} خرج داشتی هنوز بودجه نگذاشتی. بودجه‌اش رو ${fluentMoneyWords(suggestedRial)} تنظیم کنم؟`,
        action: { type: 'setBudget', categoryId: top[0], categoryName: catName, monthlyRial: suggestedRial, label: `بودجه ${catName} = ${toman(suggestedRial)}` },
        link: { href: '/budget', label: 'بودجه' },
      });
    }
  }

  const bal = accountBalances(d);
  const liquidRial = d.accounts
    .filter((a) => !a.archived && !a.bizId && isMoneyAccount(a))
    .reduce((s, a) => s + Math.max(0, bal[a.id] ?? 0), 0);
  if (!d.assets.length && liquidRial >= 200_000_000) {
    out.push({
      id: 'missing-hedge-assets',
      priority: 44,
      kind: 'asset',
      title: 'ثبت دارایی‌های ضدتورم',
      prompt: `در حساب‌های نقدی بیش از ${toman(liquidRial)} دارید و در بخش «سرمایه‌ها» دارایی‌ای ثبت نشده است. اگر طلا، دلار یا تتر دارید بگویید (مثلاً «۱۰ گرم طلا به دارایی‌هام اضافه کن») یا صفحه سرمایه‌ها را باز کنم؟`,
      speech: `بیش از ${fluentMoneyWords(liquidRial)} پول نقد توی حساب‌هاته و دارایی طلا یا ارز ثبت نشده. می‌تونی همین الان بگی چه دارایی داری تا به سپر تورمیت اضافه کنم، یا صفحه سرمایه‌ها رو باز کنم؟`,
      action: { type: 'nav', href: '/assets', label: 'ثبت سرمایه و دارایی' },
      link: { href: '/assets', label: 'سرمایه‌ها' },
      expectVoiceInput: true,
      quickHint: '۱۰ گرم طلا به دارایی‌هام اضافه کن',
    });
  }

  // 5. Business pending orders or today's open bookings
  if (d.biz) {
    const pendingOrders = d.biz.orders.filter((o) => o.status === 'pending').length;
    const openBookings = d.biz.bookings.filter((b) => (b.status === 'pending' || b.status === 'confirmed') && b.startsAt <= now + 12 * 3600_000).length;
    if (pendingOrders > 0) {
      out.push({
        id: `biz-orders-${pendingOrders}`,
        priority: 20,
        kind: 'biz_pending',
        title: `${fa(pendingOrders)} سفارش آنلاین منتظر تأیید`,
        prompt: `${fa(pendingOrders)} سفارش جدید در فروشگاه منتظر بررسی است. صفحه سفارش‌ها را باز کنم؟`,
        speech: `${numToWords(pendingOrders)} تا سفارش آنلاین جدید توی مغازه منتظر تاییده. صفحه سفارش‌ها رو باز کنم؟`,
        action: { type: 'nav', href: '/biz/orders', label: 'سفارش‌های کسب‌وکار' },
        link: { href: '/biz/orders', label: 'سفارش‌ها' },
      });
    } else if (openBookings > 0) {
      out.push({
        id: `biz-bookings-${openBookings}`,
        priority: 30,
        kind: 'biz_pending',
        title: `${fa(openBookings)} نوبت باز نزدیک`,
        prompt: `${fa(openBookings)} نوبت باز پیش رو دارید. می‌توانید با صدا بگویید کدام نوبت انجام شد («نوبت … انجام شد، کارت») یا صفحه نوبت‌ها را باز کنم؟`,
        speech: `${numToWords(openBookings)} نوبت باز توی کسب‌وکارت داری. صفحه نوبت‌ها رو باز کنم؟`,
        action: { type: 'nav', href: '/biz/booking', label: 'نوبت‌دهی' },
        link: { href: '/biz/booking', label: 'نوبت‌ها' },
      });
    }
  }

  // 6. Today's daily logging check-in
  const hasTodayTxn = d.txns.some((t) => t.date === today && t.link?.type !== 'biz');
  if (!hasTodayTxn) {
    out.push({
      id: `daily-txn-${today}`,
      priority: 40,
      kind: 'daily_txn',
      title: 'ثبت تراکنش‌های امروز',
      prompt: 'امروز هنوز هیچ هزینه یا درآمدی ثبت نکرده‌اید. اگر خرید، کارت‌به‌کارت، قسط یا دریافتی داشته‌اید، خیلی خلاصه بگویید (مثلاً: «۱۸۰ هزار سوپرمارکت») تا در ۱۰ ثانیه ثبت شود.',
      speech: 'امروز هنوز خرج یا درآمدی ثبت نکردی. از صبح تا الان هر خرجی کردی بگو تا سریع برات ثبتش کنم.',
      expectVoiceInput: true,
      quickHint: '۱۸۰ هزار تومان سوپرمارکت',
    });
  }

  return out.sort((a, b) => a.priority - b.priority);
}

export function nextProactivePrompt(d: FinanceData, today: Iso, skippedIds: Set<string>, now = Date.now()): ProactiveItem | null {
  return buildProactiveQueue(d, today, now).find((x) => !skippedIds.has(x.id)) ?? null;
}
