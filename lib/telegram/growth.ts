import { dailyGrowth } from '../daily-growth';
import { fmtInt, fmtPrice } from '../num';
import { isoToJalaliLabel } from '../jalali';

export async function growthMessage() {
  const report = await dailyGrowth();
  const lines = [`<b>دیده‌بان شروع رشد · ${isoToJalaliLabel(report.date)}</b>`, 'تغییر روند در آخرین پایانی · افق پنج جلسه'];
  for (const [title, rows] of [['بورس ایران', report.stocks], ['رمزارز', report.coins]] as const) {
    const covered = rows.filter(r => r.status !== 'unavailable').length;
    lines.push(`\n<b>${title}</b> · پوشش ${fmtInt(covered)} از ${fmtInt(rows.length)}`);
    const signals = rows.filter(r => r.status === 'starting');
    for (const r of signals.slice(0, 5)) {
      lines.push(`${r.asset.label} · ${isoToJalaliLabel(r.asOf!)} · پایانی ${fmtPrice(r.last)} ${r.asset.unit} · میانگین ۲۰ جلسه ${fmtPrice(r.ema20)}`);
      lines.push(r.historicalMedian === null ? `سابقهٔ پنج‌جلسه‌ای ناکافی (${fmtInt(r.samples)} رخداد).` :
        `میانهٔ بازده پنج جلسه پس از ${fmtInt(r.samples)} رخداد مشابه ${fmtPrice(r.historicalMedian)}٪، در کل دوره ${fmtPrice(r.baselineMedian!)}٪.`);
    }
    if (signals.length > 5) lines.push(`۵ مورد از ${fmtInt(signals.length)} نماد. فهرست کامل در دیده‌بان اپ است.`);
    if (!signals.length) lines.push(covered ? 'در نمادهای بررسی‌شده شروع تازه‌ای دیده نشد.' : 'دادهٔ تازه و کافی در دسترس نیست.');
  }
  return lines.join('\n');
}
