'use client';
// Smart Capital Buckets, Causal Performance Attribution, and Iranian Shock / Monte Carlo Stress-Test UI.
// Pure on-device computations (zero network calls; CLAUDE.md rule 7). RTL Persian, Light + Dark mode native.

import { useMemo, useState } from 'react';
import { computeCapitalBuckets } from '@/lib/finance/buckets';
import { health } from '@/lib/finance/calc';
import type { FinanceData } from '@/lib/finance/model';
import { attributePortfolioPerformance } from '@/lib/quant/attribution';
import { runMonteCarloSimulation, runPortfolioStressTest } from '@/lib/quant/stress-test';
import { useFinance } from './FinanceProvider';
import { Card, Money } from './kit';

type PanelTab = 'buckets' | 'attribution' | 'stress';

const STATUS_BADGE: Record<string, { label: string; cls: string }> = {
  funded: { label: 'تکمیل', cls: 'up' },
  partial: { label: 'در حال تکمیل', cls: 'muted' },
  deficit: { label: 'کسری', cls: 'down' },
  locked: { label: 'قفل ریسک', cls: 'down' },
};

const SEV_BADGE: Record<string, { label: string; cls: string }> = {
  safe: { label: 'مقاوم', cls: 'up' },
  watch: { label: 'احتیاط', cls: 'muted' },
  critical: { label: 'بحرانی', cls: 'down' },
};

export default function WealthIntelligencePanel({ d }: { d: FinanceData }) {
  const { items, today } = useFinance();
  const [tab, setTab] = useState<PanelTab>('buckets');
  const [horizonMonths, setHorizonMonths] = useState<12 | 24 | 36>(12);

  const bucketsPlan = useMemo(() => computeCapitalBuckets(d, items, today), [d, items, today]);
  const attribution = useMemo(() => attributePortfolioPerformance(d, items, today), [d, items, today]);
  const h = useMemo(() => health(d, items, today), [d, items, today]);

  const stressInput = useMemo(
    () => ({
      byClassRial: bucketsPlan.stressAllocation,
      monthlyExpenseRial: h.avgExpenseRial,
      annualInflationPct: d.settings.inflationPct,
      fixedIncomeYieldPct: d.settings.safeYieldPct,
    }),
    [bucketsPlan.stressAllocation, h.avgExpenseRial, d.settings.inflationPct, d.settings.safeYieldPct],
  );

  const shocks = useMemo(() => runPortfolioStressTest(stressInput), [stressInput]);
  const mc = useMemo(() => runMonteCarloSimulation(stressInput, { horizonMonths, paths: 500 }), [stressInput, horizonMonths]);

  if (bucketsPlan.totalPersonalWealthRial <= 0 && attribution.pricedAssetsCount === 0) {
    return null;
  }

  return (
    <Card
      title="موتور هوشمند مدیریت ثروت، تفکیک علّی و تست استرس"
      action={
        <div className="seg" role="tablist" aria-label="بخش‌های هوش ثروت">
          <button type="button" role="tab" aria-pressed={tab === 'buckets'} onClick={() => setTab('buckets')}>
            باکت‌های سرمایه
          </button>
          <button type="button" role="tab" aria-pressed={tab === 'attribution'} onClick={() => setTab('attribution')}>
            تفکیک علّی سود
          </button>
          <button type="button" role="tab" aria-pressed={tab === 'stress'} onClick={() => setTab('stress')}>
            تست استرس ایران
          </button>
        </div>
      }
    >
      {tab === 'buckets' ? (
        <div style={{ display: 'grid', gap: 14 }}>
          {bucketsPlan.tradingLocked && bucketsPlan.tradingLockReason ? (
            <p className="note down" role="status">
              <strong>محافظ ریسک (Risk Guardian):</strong> {bucketsPlan.tradingLockReason}
            </p>
          ) : null}

          <div className="fin-kpis tight" style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 10 }}>
            {bucketsPlan.buckets.map((b) => {
              const badge = STATUS_BADGE[b.status] ?? STATUS_BADGE.partial;
              const pct = Math.min(100, Math.max(0, b.coveragePct));
              return (
                <div key={b.id} className="fin-stat" style={{ display: 'grid', gap: 6, padding: 12, borderRadius: 12 }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                    <strong style={{ fontSize: 13 }}>{b.label}</strong>
                    <span className={badge.cls} style={{ fontSize: 11.5, fontWeight: 700 }}>
                      {badge.label} ({b.coveragePct.toLocaleString('fa-IR')}٪)
                    </span>
                  </div>
                  <div style={{ fontSize: 14, fontWeight: 700 }}>
                    <Money rial={b.currentRial} />{' '}
                    <span className="muted small">از <Money rial={b.targetRial} /></span>
                  </div>
                  <div style={{ height: 6, borderRadius: 999, background: 'var(--line)', overflow: 'hidden' }}>
                    <div
                      style={{
                        height: '100%',
                        width: `${pct}%`,
                        borderRadius: 999,
                        background: b.status === 'funded' ? 'var(--up)' : b.status === 'deficit' || b.status === 'locked' ? 'var(--down)' : 'var(--teal)',
                      }}
                    />
                  </div>
                  <small className="muted" style={{ fontSize: 11.5, lineHeight: 1.5 }}>{b.venueHint}</small>
                </div>
              );
            })}
          </div>

          {bucketsPlan.dcaPlan.length > 0 ? (
            <div style={{ display: 'grid', gap: 6 }}>
              <strong style={{ fontSize: 13 }}>
                برنامه خرید پله‌ای ماهانه (DCA) از مازاد <Money rial={bucketsPlan.monthlySurplusRial} />:
              </strong>
              <ul className="fin-list" style={{ margin: 0 }}>
                {bucketsPlan.dcaPlan.map((step) => (
                  <li key={step.bucketId} style={{ display: 'flex', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap' }}>
                    <span>
                      <strong>{step.label}</strong> <small className="muted">— {step.reason}</small>
                    </span>
                    <strong>
                      <Money rial={step.amountRial} /> ({step.sharePct.toLocaleString('fa-IR')}٪)
                    </strong>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
        </div>
      ) : null}

      {tab === 'attribution' ? (
        <div style={{ display: 'grid', gap: 12 }}>
          {attribution.pricedAssetsCount === 0 ? (
            <p className="muted small">برای تفکیک علّی سود (آلفای واقعی در برابر توهم تورم و کارمزد)، حداقل برای یک دارایی تاریخ و مبلغ خرید ثبت کنید.</p>
          ) : (
            <>
              <div className="fin-kpis tight" style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(175px, 1fr))', gap: 10 }}>
                <div className="fin-stat">
                  <dt>سود/زیان اسمی (تومانی)</dt>
                  <dd className={attribution.nominalPnlRial >= 0 ? 'up' : 'down'}>
                    <Money rial={attribution.nominalPnlRial} signed />
                  </dd>
                </div>
                <div className="fin-stat">
                  <dt>سهم تورم (توهم اسمی)</dt>
                  <dd className="muted">
                    <Money rial={attribution.inflationIllusionRial} signed />
                  </dd>
                </div>
                <div className="fin-stat">
                  <dt>سود/زیان واقعی قدرت خرید</dt>
                  <dd className={attribution.realWealthPnlRial >= 0 ? 'up' : 'down'}>
                    <Money rial={attribution.realWealthPnlRial} signed />
                  </dd>
                </div>
                <div className="fin-stat">
                  <dt>اصطکاک تخمینی خروج</dt>
                  <dd className="down">
                    −<Money rial={attribution.estimatedFrictionRial} />
                  </dd>
                </div>
                {attribution.pureAssetAlphaRial !== null ? (
                  <div className="fin-stat">
                    <dt>آلفای خالص دارایی (دلاری)</dt>
                    <dd className={attribution.pureAssetAlphaRial >= 0 ? 'up' : 'down'}>
                      <Money rial={attribution.pureAssetAlphaRial} signed />
                    </dd>
                  </div>
                ) : null}
                {attribution.fxDevaluationRial !== null ? (
                  <div className="fin-stat">
                    <dt>سهم تضعیف ریال (ارزی)</dt>
                    <dd className="muted">
                      <Money rial={attribution.fxDevaluationRial} signed />
                    </dd>
                  </div>
                ) : null}
              </div>

              {attribution.behavioralSignals.length > 0 ? (
                <ul className="fin-list" style={{ margin: 0 }}>
                  {attribution.behavioralSignals.map((sig) => (
                    <li key={sig.code} className={sig.severity === 'risk' ? 'overdue' : ''}>
                      <strong>{sig.title}:</strong> <span className="small">{sig.detail}</span>
                    </li>
                  ))}
                </ul>
              ) : null}
            </>
          )}
        </div>
      ) : null}

      {tab === 'stress' ? (
        <div style={{ display: 'grid', gap: 14 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
            <strong style={{ fontSize: 13 }}>
              شبیه‌سازی مونت‌کارلو با همبستگی ارزی ایران (۵۰۰ مسیر دُم‌پهن)
            </strong>
            <div className="seg">
              {([12, 24, 36] as const).map((m) => (
                <button key={m} type="button" aria-pressed={horizonMonths === m} onClick={() => setHorizonMonths(m)}>
                  {m.toLocaleString('fa-IR')} ماهه
                </button>
              ))}
            </div>
          </div>

          <div className="fin-kpis tight" style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(165px, 1fr))', gap: 10 }}>
            <div className="fin-stat">
              <dt>میانه بازده واقعی (پس از تورم)</dt>
              <dd className={mc.medianRealPct >= 0 ? 'up' : 'down'}>
                {mc.medianRealPct >= 0 ? '+' : ''}{mc.medianRealPct.toLocaleString('fa-IR')}٪
              </dd>
            </div>
            <div className="fin-stat">
              <dt>سناریوی بد (صدک ۵٪ واقعی)</dt>
              <dd className="down">
                {mc.p05RealPct >= 0 ? '+' : ''}{mc.p05RealPct.toLocaleString('fa-IR')}٪
              </dd>
            </div>
            <div className="fin-stat">
              <dt>شانس شکست دادن تورم</dt>
              <dd className={mc.probBeatInflationPct >= 50 ? 'up' : 'down'}>
                {mc.probBeatInflationPct.toLocaleString('fa-IR')}٪
              </dd>
            </div>
            <div className="fin-stat">
              <dt>ریسک افت واقعی بیش از ۲۰٪</dt>
              <dd className={mc.probDeepRealLossPct > 25 ? 'down' : 'muted'}>
                {mc.probDeepRealLossPct.toLocaleString('fa-IR')}٪
              </dd>
            </div>
          </div>

          <div style={{ display: 'grid', gap: 6 }}>
            <strong style={{ fontSize: 13 }}>۵ شوک تاریخی بازار ایران روی سبد فعلی شما:</strong>
            <ul className="fin-list" style={{ margin: 0 }}>
              {shocks.map((sc) => {
                const badge = SEV_BADGE[sc.severity] ?? SEV_BADGE.watch;
                return (
                  <li key={sc.scenarioId} className={sc.severity === 'critical' ? 'overdue' : ''} style={{ display: 'grid', gap: 4 }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                      <strong>{sc.title}</strong>
                      <span className={badge.cls} style={{ fontWeight: 700, fontSize: 12 }}>
                        {badge.label} · تغییر واقعی: {sc.realDeltaPct >= 0 ? '+' : ''}{sc.realDeltaPct.toLocaleString('fa-IR')}٪
                        {' '}(اسمی: {sc.nominalDeltaPct >= 0 ? '+' : ''}{sc.nominalDeltaPct.toLocaleString('fa-IR')}٪)
                      </span>
                    </div>
                    <small className="muted">
                      {sc.description}
                      {sc.illiquidSharePct > 0 ? ` · سهم در معرض قفل نقدشوندگی: ${sc.illiquidSharePct.toLocaleString('fa-IR')}٪` : ''}
                      {sc.emergencyMonthsAfter !== null ? ` · پوشش نقدی پس از شوک: ${sc.emergencyMonthsAfter.toLocaleString('fa-IR')} ماه` : ''}
                    </small>
                  </li>
                );
              })}
            </ul>
          </div>
        </div>
      ) : null}
    </Card>
  );
}
