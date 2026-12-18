'use client';
import { useEffect, useState } from 'react';
import Link from 'next/link';
import { api } from '@/lib/api';
import type { GrowthReport } from '@/lib/daily-growth';
import type { GrowthRow } from '@/lib/engine/growth-watch';
import { isoToJalaliLabel } from '@/lib/jalali';
import { formatLevel, LEVEL_LABELS } from '@/lib/growth-levels';
import { fmtInt, fmtPrice } from '@/lib/num';
import TradingHubNav from './views/TradingHubNav';

function MarketGroup({ title, rows }: { title: string; rows: GrowthRow[] }) {
  const available = rows.filter(r => r.status !== 'unavailable').length;
  const signals = rows.filter(r => r.status === 'starting');
  return <section className="panel"><h2>{title}</h2>
    <p className="muted">{fmtInt(available)} از {fmtInt(rows.length)} نماد قابل ارزیابی</p>
    {signals.length === 0 && <p>{available ? 'در نمادهای قابل ارزیابی، شروع روند صعودی ثبت نشد.' : 'برای سنجش شروع روند، دادهٔ کافی و تازه در دسترس نیست.'}</p>}
    {signals.map(r => <article key={r.asset.key} className="growth-item">
      <header className="chart-head"><div><h3><Link href={'/charts?mode=analyst&asset=' + encodeURIComponent(r.asset.key)}>{r.asset.label} ↗</Link></h3>
        <p>پایانی {isoToJalaliLabel(r.asOf!)} · {r.asset.source}</p></div><b>{fmtPrice(r.last)} {r.asset.unit}</b></header>
      {r.levels ? <dl aria-label={`سطح‌های معامله به ${r.asset.unit}`} className="analyst-levels growth-levels">
        {LEVEL_LABELS.map(([key, label]) => <div key={key} data-level={key}>
          <dt>{label}</dt><dd><bdi>{formatLevel(r.levels![key])}</bdi> <small>{r.asset.unit}</small></dd>
        </div>)}
      </dl> : <p>سطح‌های متمایز ورود و حد ضرر با دقت قیمت موجود قابل محاسبه نیستند.</p>}
      <p>{r.historicalMedian === null ? `فقط ${fmtInt(r.samples)} رخداد مشابه با نتیجهٔ پنج‌جلسه‌ای ثبت شده است. برای برآورد بازده، دست‌کم ۵ رخداد لازم است.` :
        `میانهٔ بازده ۵ جلسهٔ بعد در ${fmtInt(r.samples)} رخداد مشابه ${fmtPrice(r.historicalMedian)}٪ بود. میانهٔ بازده پنج‌جلسه‌ای همین نماد در کل دورهٔ قابل ارزیابی ${fmtPrice(r.baselineMedian!)}٪ بود.`}</p>
    </article>)}
    <details><summary>جزئیات پوشش {title}</summary><ul>{rows.map(r => <li key={r.asset.key}>{r.asset.label} · {r.status === 'unavailable' ? r.reason : r.status === 'quiet' ? 'بدون شروع تازه' : 'شروع صعود'}{r.asOf && ' · ' + isoToJalaliLabel(r.asOf)}</li>)}</ul></details>
  </section>;
}

export default function DailyGrowth() {
  const [report, setReport] = useState<GrowthReport | null>(null);
  const [error, setError] = useState(false);
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    const ctrl = new AbortController();
    let loading = false;
    async function refresh() {
      if (loading || document.hidden) return;
      loading = true;
      try {
        const res = await fetch(api('/api/chart/growth'), { signal: ctrl.signal, cache: 'no-store' });
        if (!res.ok) throw new Error();
        const value = await res.json();
        if (!ctrl.signal.aborted) { setReport(value); setError(false); }
      } catch { if (!ctrl.signal.aborted) setError(true); }
      finally { loading = false; }
    }
    void refresh();
    const timer = setInterval(refresh, 15 * 60_000);
    document.addEventListener('visibilitychange', refresh);
    return () => { ctrl.abort(); clearInterval(timer); document.removeEventListener('visibilitychange', refresh); };
  }, [retry]);
  return <div className="wrap">
    <TradingHubNav />
    <h1>دیده‌بان شروع رشد</h1>
    <p>نمادهایی که در آخرین جلسهٔ کامل از وضعیت خنثی یا نزولی به صعودی رسیده‌اند. افق بررسی پنج جلسهٔ معاملاتی است.</p>
    {error && <p role="alert">دریافت گزارش تازه ممکن نشد. <button className="linkish" onClick={() => setRetry(i => i + 1)}>تلاش دوباره</button></p>}
    {!report && !error && <p role="status">در حال بررسی قیمت‌های پایانی…</p>}
    {report && <><p>گزارش {isoToJalaliLabel(report.date)} · به وقت تهران</p>
      <div className="growth-groups"><MarketGroup title="بورس ایران" rows={report.stocks} /><MarketGroup title="رمزارز" rows={report.coins} /></div>
      <details className="panel"><summary>شروع رشد و سطح‌های معامله چگونه محاسبه می‌شوند؟</summary>
        <p>ورود مرجع، قیمت پایانی روز سیگنال است. حد ضرر از میانگین نمایی ۲۰ جلسه در همان روز گرفته می‌شود و در این طرح ثابت است. فاصلهٔ ورود تا حد ضرر، ریسک هر واحد است. هدف‌های اول تا سوم به‌ترتیب یک، دو و سه برابر این فاصله بالاتر از ورود قرار دارند. قیمت اجرای سفارش ممکن است متفاوت باشد.</p>
        <p>پایانی باید بالای میانگین نمایی ۲۰ جلسه و آن میانگین بالای میانگین نمایی ۵۰ جلسه باشد. شیب روند ۲۰ جلسه نیز باید مثبت شود. این شرایط باید در جلسهٔ قبل هم‌زمان برقرار نبوده باشند. قیمت روز جاری کنار گذاشته می‌شود. برای بورس، آخرین روز عادی معامله از شنبه تا چهارشنبه ملاک است. در تعطیلی رسمی یا توقف نماد، نبود پایانی آن جلسه در جزئیات پوشش دیده می‌شود.</p>
        <p>کارنامه با حداکثر ۲۶۰ پایانی و فقط با اطلاعات موجود در روز هر رخداد محاسبه می‌شود. بازه‌های پنج‌جلسه‌ای رخدادها هم‌پوشانی ندارند. بازده بر پایهٔ پایانی و پیش از کارمزد است. صف خرید، توقف نماد و امکان اجرای سفارش می‌توانند نتیجهٔ معامله را تغییر دهند.</p>
      </details></>}
  </div>;
}
