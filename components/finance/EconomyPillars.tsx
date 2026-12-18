'use client';
import Link from 'next/link';
import { ArrowUpLeft, Flame, Mic, ShieldAlert, ShieldCheck, Sparkles, TrendingUp, Wallet } from 'lucide-react';
import type { EconomyStrategy, FrequentTemplate, LoggingHabit, PillarStatus } from '@/lib/finance/economy';
import { Money } from './kit';

const STATUS_LABEL: Record<PillarStatus, string> = {
  strong: 'مطلوب',
  watch: 'نیازمند توجه',
  risk: 'اولویت اقدام',
};

const pctFa = (v: number | null, digits = 0) =>
  v === null || !Number.isFinite(v) ? '—' : `${v.toLocaleString('fa-IR', { maximumFractionDigits: digits })}٪`;

export default function EconomyPillars({
  economy,
  habit,
  onOpenVoice,
  onQuickChip,
}: {
  economy: EconomyStrategy;
  habit: LoggingHabit;
  onOpenVoice: () => void;
  onQuickChip: (tpl: FrequentTemplate) => void;
}) {
  const { preservation: p, income: inc, expenses: ex } = economy;

  return (
    <section className="economy-section" aria-label="اولویت‌های اقتصاد تورمی و ثبت سریع">
      <div className={`nudge-strip tone-${habit.nudgeLevel}`}>
        <div className="nudge-main">
          <div className="nudge-title">
            <span className="nudge-badge">
              <Flame size={15} aria-hidden="true" />
              {habit.streakDays > 0 ? `${habit.streakDays.toLocaleString('fa-IR')} روز پیاپی` : 'شروع عادت ۱۰ ثانیه‌ای'}
            </span>
            <b>ثبت هوشمند تراکنش</b>
          </div>
          <p>{habit.nudgeText}</p>
          {habit.frequentTemplates.length ? (
            <div className="nudge-chips" aria-label="تراکنش‌های پرتکرار شما">
              {habit.frequentTemplates.slice(0, 4).map((t, idx) => (
                <button key={`${t.label}-${idx}`} type="button" className="nudge-chip" onClick={() => onQuickChip(t)}>
                  <Sparkles size={13} aria-hidden="true" />
                  <span>{t.label}</span>
                  <small>{Math.round(t.avgAmountRial / 10).toLocaleString('fa-IR')}</small>
                </button>
              ))}
            </div>
          ) : null}
        </div>
        <div className="nudge-actions">
          <button type="button" className="btn nudge-mic-btn" onClick={onOpenVoice}>
            <Mic size={18} aria-hidden="true" />
            <span>در ۱۰ ثانیه بگو چی خرج کردی</span>
          </button>
          {habit.pendingInboxCount > 0 ? (
            <Link href="/import" className="fin-mini">
              بررسی {habit.pendingInboxCount.toLocaleString('fa-IR')} پیامک
            </Link>
          ) : null}
        </div>
      </div>

      <div className="economy-pillars" aria-label="سه اولویت مالی در اقتصاد تورمی ایران">
        <article className={`pillar-card status-${p.status}`}>
          <div className="pillar-head">
            <span className="pillar-rank">اولویت ۱ · حفظ ارزش دارایی‌ها</span>
            <span className={`pillar-pill status-${p.status}`}>{STATUS_LABEL[p.status]}</span>
          </div>
          <h3>
            {p.status === 'risk' ? <ShieldAlert size={18} aria-hidden="true" /> : <ShieldCheck size={18} aria-hidden="true" />}
            <span>سپر تورمی: {pctFa(p.shieldPct)}</span>
          </h3>
          <p className="pillar-headline">{p.headline}</p>
          <dl className="pillar-stats">
            <div>
              <dt>نقد راکد بالای سپر</dt>
              <dd>{p.idleCashRial > 0 ? <Money rial={p.idleCashRial} short /> : '۰ تومان'}</dd>
            </div>
            <div>
              <dt>فرسایش ماهانه نقد</dt>
              <dd className={p.monthlyErosionRial > 0 ? 'down' : ''}>{p.monthlyErosionRial > 0 ? <Money rial={p.monthlyErosionRial} short /> : '۰ تومان'}</dd>
            </div>
          </dl>
          {p.bubbleWarn ? <p className="pillar-warn">{p.bubbleWarn}</p> : null}
          <Link href={p.action.href} className="pillar-link">
            <span>{p.action.text}</span>
            <ArrowUpLeft size={16} aria-hidden="true" />
          </Link>
        </article>

        <article className={`pillar-card status-${inc.status}`}>
          <div className="pillar-head">
            <span className="pillar-rank">اولویت ۲ · کسب درآمد و رشد سرمایه</span>
            <span className={`pillar-pill status-${inc.status}`}>{STATUS_LABEL[inc.status]}</span>
          </div>
          <h3>
            <TrendingUp size={18} aria-hidden="true" />
            <span>نرخ پس‌انداز: {pctFa(inc.savingsRatePct)}</span>
          </h3>
          <p className="pillar-headline">{inc.headline}</p>
          <dl className="pillar-stats">
            <div>
              <dt>مازاد آماده سرمایه‌گذاری</dt>
              <dd className={inc.deployableSurplusRial > 0 ? 'up' : ''}>
                {inc.deployableSurplusRial > 0 ? <Money rial={inc.deployableSurplusRial} short /> : '۰ تومان'}
              </dd>
            </div>
            <div>
              <dt>{inc.expensiveDebtRial > 0 ? 'بدهی پرهزینه' : 'تسهیلات کم‌بهره'}</dt>
              <dd className={inc.expensiveDebtRial > 0 ? 'down' : ''}>
                <Money rial={inc.expensiveDebtRial > 0 ? inc.expensiveDebtRial : inc.cheapDebtRial} short />
              </dd>
            </div>
          </dl>
          <Link href={inc.action.href} className="pillar-link">
            <span>{inc.action.text}</span>
            <ArrowUpLeft size={16} aria-hidden="true" />
          </Link>
        </article>

        <article className={`pillar-card status-${ex.status}`}>
          <div className="pillar-head">
            <span className="pillar-rank">اولویت ۳ · مدیریت هزینه‌ها</span>
            <span className={`pillar-pill status-${ex.status}`}>{STATUS_LABEL[ex.status]}</span>
          </div>
          <h3>
            <Wallet size={18} aria-hidden="true" />
            <span>خرج این ماه: <Money rial={ex.monthExpenseRial} short /></span>
          </h3>
          <p className="pillar-headline">{ex.headline}</p>
          <dl className="pillar-stats">
            <div>
              <dt>سهم اقساط و قبوض ثابت</dt>
              <dd className={ex.fixedCommitmentsPct !== null && ex.fixedCommitmentsPct > 40 ? 'down' : ''}>
                {pctFa(ex.fixedCommitmentsPct)}
              </dd>
            </div>
            <div>
              <dt>بیشترین دسته خرج</dt>
              <dd>{ex.topCategories[0] ? ex.topCategories[0].name : '—'}</dd>
            </div>
          </dl>
          <Link href={ex.action.href} className="pillar-link">
            <span>{ex.action.text}</span>
            <ArrowUpLeft size={16} aria-hidden="true" />
          </Link>
        </article>
      </div>
    </section>
  );
}
