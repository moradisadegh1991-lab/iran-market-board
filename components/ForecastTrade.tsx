'use client';
import { useState } from 'react';
import { tradeReading, type TradeEvidence } from '@/lib/engine/trade-evidence';
import { fmtPct } from '@/lib/num';
import { fmtDateFa } from './finance/kit';

export default function ForecastTrade({ evidence, costPct, index }: {
  evidence: TradeEvidence; costPct: number | null; index: boolean;
}) {
  const [cost, setCost] = useState(costPct?.toString() ?? '');
  const value = cost.trim() ? Number(cost) : null;
  const reading = tradeReading(evidence, index ? 0 : value);
  let title = 'صبر برای شواهد روشن‌تر';
  if (evidence.status === 'stale') title = 'دادهٔ تازه برای تصمیم موجود نیست';
  else if (evidence.status === 'short') title = 'سابقهٔ کافی برای این افق موجود نیست';
  else if (!reading) title = 'هزینهٔ معامله را وارد کنید';
  else if (reading.replayPct === null) title = 'تعداد دوره‌ها برای آزمون روش کافی نیست';
  else if (!reading.supported) title = 'برتری زمان‌بندی در آزمون احراز نشد';
  else if (reading.action === 'entry') title = index ? 'تمایل صعودی شاخص' : 'بررسی ورود در جلسهٔ بعد';
  else if (reading.action === 'exit') title = index ? 'تمایل نزولی شاخص' : 'بررسی کاهش موقعیت در جلسهٔ بعد';

  return <section className="fc-timing fc-trade" aria-label="تصمیم بر پایهٔ سابقهٔ بازار">
    <h3>{title}</h3>
    <p>{evidence.asOf && <>آخرین قیمت پایانی {fmtDateFa(evidence.asOf)}. </>}
      {evidence.status !== 'stale' && <>{evidence.windows.toLocaleString('fa-IR')} دورهٔ مشابه بدون هم‌پوشانی. </>}
      {reading && <>{index ? 'میانهٔ تغییر تاریخی شاخص' : 'میانهٔ بازده تاریخی خرید پس از هزینه‌ها'} {fmtPct(reading.netMedianPct, 1)}. چارک پایین {fmtPct(reading.netLowerQuartilePct, 1)}.</>}
    </p>
    {!index && evidence.status === 'ready' && <label>هزینهٔ هر طرف معامله (درصد، شامل کارمزد و اختلاف قیمت)
      <input type="number" dir="ltr" min="0" max="99.99" step="any" value={cost} onChange={e => setCost(e.target.value)} />
    </label>}
    <details className="forecast-detail"><summary>مبنای تصمیم</summary>
      {reading?.replayPct != null && reading.holdPct != null && <p>بازپخش {evidence.replay.length.toLocaleString('fa-IR')} دورهٔ اخیر با همین هزینه‌ها، بازده {reading.method === 'trend' ? 'روش روند ۵۰ جلسه' : 'روش بازده دوره‌های مشابه'} {fmtPct(reading.replayPct, 1)} و نگهداری {fmtPct(reading.holdPct, 1)}.</p>}
      <p>دو روش بررسی می‌شود. یکی با عبور قیمت از میانگین ۵۰ جلسه جهت می‌گیرد و دیگری با بازده دوره‌های مشابه. جهت روش برتر زمانی نمایش داده می‌شود که در بازپخش دست‌کم ۱۲ دوره، با حداقل دو ورود، از نگهداری و نقد ماندن بدون بهره جلو افتاده باشد.</p>
      <p>موقعیت قیمت نسبت به میانگین ۵۰ قیمت پایانی، دوره‌های مشابه را مشخص می‌کند. بازده از قیمت پایانی جلسهٔ بعد تا پایان افق انتخابی سنجیده می‌شود. در یک‌چهارم دوره‌ها، بازده در حد چارک پایین یا کمتر بوده است. برای روش دوم، دست‌کم ۱۲ دوره لازم است و در هر دو نیمهٔ زمانی، میانهٔ بازده باید در یک سوی آستانهٔ هزینه بماند.</p>
      <p>{index ? 'این برآورد جهت شاخص کل را نشان می‌دهد. برای معاملهٔ هر نماد، قیمت و امکان اجرای سفارش آن را جداگانه بررسی کنید.' : 'هزینهٔ هر طرف را با نرخ صرافی یا بازار خود تنظیم کنید. زمان پر شدن سفارش و لغزش واقعی قیمت می‌تواند بازده را تغییر دهد.'}</p>
    </details>
  </section>;
}
