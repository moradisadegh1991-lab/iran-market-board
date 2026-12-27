import { dailyGrowth } from '../daily-growth';
import { formatLevel, LEVEL_LABELS } from '../growth-levels';
import { fmtInt, fmtPrice } from '../num';
import { isoToJalaliLabel } from '../jalali';

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

export async function growthMessages() {
  const report = await dailyGrowth();
  const header = [`<b>دیده‌بان شروع رشد · ${isoToJalaliLabel(report.date)}</b>`, 'تغییر روند در آخرین پایانی · افق پنج جلسه'].join('\n');
  const sections: string[] = [];
  for (const [title, rows] of [['بورس ایران', report.stocks], ['رمزارز', report.coins]] as const) {
    const covered = rows.filter(r => r.status !== 'unavailable').length;
    const lines = [`<b>${title}</b> · پوشش ${fmtInt(covered)} از ${fmtInt(rows.length)}`];
    const signals = rows.filter(r => r.status === 'starting');
    for (const r of signals.slice(0, 5)) {
      lines.push(`${esc(r.asset.label)} · ${isoToJalaliLabel(r.asOf!)} · سطح‌ها به ${esc(r.asset.unit)}`);
      if (r.levels) {
        for (const [key, label] of LEVEL_LABELS) lines.push(`${label}  ${formatLevel(r.levels[key])}`);
      } else {
        lines.push('با دقت قیمت موجود، سطح‌های معامله قابل محاسبه نیستند.');
      }
      lines.push(r.historicalMedian === null ? `سابقهٔ پنج‌جلسه‌ای ناکافی (${fmtInt(r.samples)} رخداد).` :
        `میانهٔ بازده پنج جلسه پس از ${fmtInt(r.samples)} رخداد مشابه ${fmtPrice(r.historicalMedian)}٪، در کل دوره ${fmtPrice(r.baselineMedian!)}٪.`);
    }
    if (signals.length > 5) lines.push(`۵ مورد از ${fmtInt(signals.length)} نماد. فهرست کامل در دیده‌بان اپ است.`);
    if (!signals.length) lines.push(covered ? 'در نمادهای بررسی‌شده شروع تازه‌ای دیده نشد.' : 'دادهٔ تازه و کافی در دسترس نیست.');
    sections.push(lines.join('\n'));
  }
  const full = [header, ...sections].join('\n\n');
  return full.length <= 3900 ? [full] : sections.map(section => header + '\n\n' + section);
}
