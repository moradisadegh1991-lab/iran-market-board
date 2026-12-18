'use client';
import Link from 'next/link';
import { ArrowUpLeft, CalendarDays, Mic, Plus, ShieldCheck, Target, TrendingUp, Wallet } from 'lucide-react';
import type { NetWorth } from '@/lib/finance/calc';
import type { EconomyStrategy } from '@/lib/finance/economy';
import { fmtDateFa, Money } from './kit';

const shortcuts = [
  { href: '/assets', label: '۱. حفظ ارزش و سرمایه‌ها', hint: 'سپر تورمی، طلا و ارز', Icon: ShieldCheck },
  { href: '/growth', label: '۲. رشد سرمایه و درآمد', hint: 'فرصت‌های صعودی بازار', Icon: TrendingUp },
  { href: '/budget', label: '۳. مدیریت هزینه و بودجه', hint: 'مهار خرج در تورم', Icon: Target },
  { href: '/transactions', label: 'ثبت سریع تراکنش', hint: 'دخل و خرج روزمره', Icon: Plus },
];

export default function FinanceHero({
  today,
  worth,
  economy,
  onOpenVoice,
}: {
  today: string;
  worth: NetWorth;
  economy?: EconomyStrategy;
  onOpenVoice?: () => void;
}) {
  const p = economy?.preservation;
  return <>
    <section className="finance-hero" aria-label="نمای کلی مالی">
      <div className="finance-hero-intro">
        <span className="hero-kicker"><span className="hero-dot" /> نمای شخصی شما در اقتصاد تورمی</span>
        <h1>حفظ ارزش،<br /><span>رشد و نظم مالی.</span></h1>
        <p>اول قدرت خرید دارایی‌ها را حفظ کنید، دوم درآمد بسازید<br className="hero-break" /> و سوم هزینه‌ها را هوشمندانه مهار کنید.</p>
        <div className="hero-actions-row">
          <span className="hero-date"><CalendarDays size={16} aria-hidden="true" />{fmtDateFa(today)}</span>
          {onOpenVoice ? (
            <button type="button" className="hero-voice-btn" onClick={onOpenVoice}>
              <Mic size={16} aria-hidden="true" />
              <span>ثبت سریع و دستیار صوتی</span>
            </button>
          ) : null}
        </div>
      </div>
      <div className="hero-balance">
        <div className="hero-balance-label"><Wallet size={20} aria-hidden="true" /><span>دارایی خالص من</span><span className="hero-unit">تومان</span></div>
        <div className="hero-amount"><Money rial={worth.netRial} short /></div>
        {p && (p.netUsd !== null || p.netGoldGrams !== null || p.shieldPct !== null) ? (
          <div className="hero-real-anchors" aria-label="ارزش واقعی دارایی خالص">
            {p.netUsd !== null ? <span>≈ {Math.round(p.netUsd).toLocaleString('fa-IR')} دلار</span> : null}
            {p.netGoldGrams !== null ? <span>≈ {p.netGoldGrams.toLocaleString('fa-IR', { maximumFractionDigits: 1 })} گرم طلای ۱۸</span> : null}
            {p.shieldPct !== null ? <span>سپر تورمی: {Math.round(p.shieldPct).toLocaleString('fa-IR')}٪</span> : null}
          </div>
        ) : null}
        <p>دارایی‌ها + طلب − بدهی</p>
        {worth.unpriced.length ? <p className="hero-price-note">بدون قیمت: {worth.unpriced.join('، ')}</p> : worth.lastPriced.length ? <p className="hero-price-note">{worth.lastPriced.length.toLocaleString('fa-IR')} دارایی با آخرین قیمت ذخیره‌شده</p> : null}
        <Link href="/assets">جزئیات سرمایه‌ها <ArrowUpLeft size={18} aria-hidden="true" /></Link>
        <span className="hero-private"><ShieldCheck size={15} aria-hidden="true" /> دفتر مالی روی همین دستگاه ذخیره می‌شود</span>
      </div>
    </section>
    <nav className="finance-shortcuts" aria-label="دسترسی سریع مالی">
      {shortcuts.map(({ href, label, hint, Icon }) => <Link key={href} href={href}><span className="shortcut-icon"><Icon size={22} aria-hidden="true" /></span><span><b>{label}</b><small>{hint}</small></span><ArrowUpLeft className="shortcut-arrow" size={17} aria-hidden="true" /></Link>)}
    </nav>
  </>;
}
