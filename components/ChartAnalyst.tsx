'use client';
import Link from 'next/link';
import dynamic from 'next/dynamic';
import { useEffect, useMemo, useRef, useState } from 'react';
import { api } from '@/lib/api';
import type { AnalystChart } from '@/lib/engine/chart-analyst';
import { computeIndicators, type IndicatorKey } from '@/lib/indicators';
import { isoToJalaliLabel } from '@/lib/jalali';

const PriceChart = dynamic(() => import('./PriceChart'), { ssr: false });
type Report = { chart: AnalystChart; revision: string; configured: boolean };
const trendName = { up: 'روند صعودی', down: 'روند نزولی', range: 'روند نامشخص' };
const fmt = (n: number) => n.toLocaleString('fa-IR', { maximumSignificantDigits: 7 });

function ModelReading({ report, onFocus }: { report: Report; onFocus: (keys: string[]) => void }) {
  const [secret, setSecret] = useState('');
  const [pending, setPending] = useState(false);
  const [answer, setAnswer] = useState('');
  const [error, setError] = useState('');
  const active = useRef<AbortController | null>(null);
  useEffect(() => () => active.current?.abort(), []);
  if (!report.configured) return <p className="note">برای تفسیر با مدل، اتصال آروان را در <Link href="/settings#set-ai">تنظیمات هوش مصنوعی</Link> وارد کنید.</p>;
  return <form className="analyst-model" onSubmit={async e => {
    e.preventDefault();
    if (active.current || !secret.trim()) return;
    const ctrl = new AbortController();
    active.current = ctrl;
    setPending(true); setError(''); setAnswer(''); onFocus([]);
    try {
      const r = await fetch(api('/api/chart/analyst'), {
        method: 'POST', headers: { 'Content-Type': 'application/json', 'x-advisor-secret': secret.trim() },
        body: JSON.stringify({ asset: report.chart.asset.key, revision: report.revision }), signal: ctrl.signal,
      });
      const j = await r.json();
      if (!r.ok) throw new Error(j.error || 'تفسیر مدل در دسترس نیست.');
      setAnswer(j.text); onFocus(j.focus); setSecret('');
    } catch (e) {
      if (!ctrl.signal.aborted) setError(e instanceof Error ? e.message : 'ارتباط با مدل برقرار نشد.');
    } finally { active.current = null; if (!ctrl.signal.aborted) setPending(false); }
  }}>
    <label>رمز مشاور Market <input type="password" autoComplete="off" value={secret} onChange={e => setSecret(e.target.value)} required /></label>
    <button className="btn" disabled={pending || !secret.trim()}>{pending ? 'در حال خواندن نمودار…' : 'تفسیر نمودار با آروان'}</button>
    <div aria-live="polite">{error && <p className="banner warn">{error}</p>}{answer && <p><b>برداشت مدل آروان</b><br />{answer}</p>}</div>
  </form>;
}

function Analysis({ report }: { report: Report }) {
  const { chart } = report;
  const [focus, setFocus] = useState<string[]>([]);
  const { technical: t, asset, points } = chart;
  const visible = useMemo(() => points.slice(-75), [points]);
  const lines = useMemo(() => {
    const keys: IndicatorKey[] = [];
    if (points.length >= 15) keys.push('rsi');
    if (points.length >= 20) keys.push('ema20');
    if (points.length >= 50) keys.push('ema50');
    const v = computeIndicators(visible, points.slice(0, -75), keys);
    if (t) v.overlays.push({ key: 'trend', label: 'روند ۲۰ جلسه', color: '#33466f', dashed: true, points: t.trendLine });
    return v;
  }, [t, points, visible]);
  const plan = t?.plan;
  const up = t?.trend === 'up';
  const index = asset.key === 'tse';
  return <>
    <header className="chart-head"><div><h2>{asset.label}</h2><p>{chart.asOf && <>پایانی {isoToJalaliLabel(chart.asOf)} · </>}{asset.source}</p></div>
      {chart.last !== null && <strong>{fmt(chart.last)} {asset.unit}</strong>}</header>
    {points.length >= 2 && <PriceChart points={visible} intraday={false} decimals={chart.last! < 1 ? Math.min(12, Math.max(4, 3 - Math.floor(Math.log10(chart.last!)))) : chart.last! < 1000 ? 2 : 0}
      rising={visible.at(-1)![1] >= visible[0][1]} lines={lines} levels={t?.levels} focus={focus} breakout={plan?.crossed ? (up ? 'up' : 'down') : undefined} />}
    {chart.reason && <p className="banner warn">{chart.reason}</p>}
    {!t && lines.rsi && <div className="analyst-summary"><b>اندیکاتورهای تاریخی</b>
      <span dir="ltr">RSI (14) · {fmt(lines.rsi.at(-1)![1]!)}</span>
      {lines.overlays.map(line => <span key={line.key}>{line.label} · {fmt(line.points.at(-1)![1]!)}</span>)}
    </div>}
    {t && <>
      <div className="analyst-summary"><h3 data-focus={focus.includes('trend')}>{trendName[t.trend]}</h3><span data-focus={focus.includes('rsi')} dir="ltr">RSI (14) · {fmt(t.rsi)}</span>
        <span data-focus={focus.includes('ema20')} dir="ltr">EMA 20 · {fmt(t.ema20)}</span><span data-focus={focus.includes('ema50')} dir="ltr">EMA 50 · {fmt(t.ema50)}</span></div>
      <p>{!plan ? 'سطح‌های حمایت و مقاومت برای پایش بازار نمایش داده می‌شوند. شرایط طرح ورود یا خروج کامل نشده است.' :
        plan.crossed ? 'آخرین پایانی از سطح تأیید عبور کرده است. قیمت اجرای سفارش می‌تواند متفاوت باشد.' :
        up ? 'شرط تأیید رشد، بسته‌شدن قیمت بالای مقاومت است.' : 'شرط تأیید افت، بسته‌شدن قیمت زیر حمایت است.'}</p>
      <dl className="analyst-levels">{t.levels.map(l => <div key={l.key} data-focus={focus.includes(l.key)} style={{ borderInlineStartColor: l.color }}>
        <dt>{l.label}</dt><dd>{fmt(l.value)} <small>{asset.unit}</small></dd></div>)}</dl>
      <details className="forecast-detail"><summary>این سطح‌ها چگونه محاسبه شده‌اند؟</summary>
        <p>خط چین روند روی ۲۰ قیمت پایانی برازش می‌شود. حمایت و مقاومت از کمترین و بیشترین پایانی ۲۰ جلسهٔ قبل از آخرین مشاهده می‌آیند. هدف فرضی به فاصلهٔ یک پهنای همین کانال از سطح شکست قرار می‌گیرد و سطح ابطال از ۱۰ جلسهٔ قبلی به دست می‌آید. آخرین روز تکمیل‌شدهٔ موجود مبنای تحلیل است.</p>
        <p>{index ? 'سطح‌ها فقط برای جهت شاخص کل هستند.' : 'این سناریو پیش از کارمزد و لغزش قیمت است. لمس سطح، اجرای معامله را تضمین نمی‌کند.'}</p>
      </details>
      <ModelReading report={report} onFocus={setFocus} />
      {focus.length > 0 && <p className="small muted">خطوط برجسته، انتخاب مدل برای این نمودار هستند.</p>}
    </>}
  </>;
}

export default function ChartAnalyst({ asset }: { asset: string }) {
  const [report, setReport] = useState<Report | null>(null);
  const [error, setError] = useState('');
  const [version, setVersion] = useState(0);
  useEffect(() => {
    const ctrl = new AbortController();
    fetch(api('/api/chart/analyst?asset=' + encodeURIComponent(asset)), { signal: ctrl.signal, cache: 'no-store' })
      .then(async r => { const j = await r.json(); if (!r.ok) throw new Error(j.error); if (!ctrl.signal.aborted) setReport(j); })
      .catch(e => { if (!ctrl.signal.aborted) setError(e instanceof Error ? e.message : 'دریافت نمودار ممکن نشد.'); });
    return () => ctrl.abort();
  }, [asset, version]);
  return <section className="panel chart-panel" aria-label="تحلیل تکنیکال روزانه">
    {report ? <Analysis report={report} /> : error ? <p role="alert">{error}</p> : <p role="status">در حال دریافت قیمت‌های پایانی…</p>}
    {(report || error) && <button className="linkish" onClick={() => { setReport(null); setError(''); setVersion(v => v + 1); }}>تازه‌سازی نمودار</button>}
  </section>;
}
