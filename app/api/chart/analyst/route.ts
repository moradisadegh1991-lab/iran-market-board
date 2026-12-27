import { createHash } from 'node:crypto';
import { NextResponse } from 'next/server';
import { advisorSecret } from '@/lib/advisor';
import { safeEqual } from '@/lib/auth';
import { analystChart, validAnalystAsset } from '@/lib/analyst-data';
import { resolveArvanConfig } from '@/lib/arvan-settings';
import { chartFacts, explainChart } from '@/lib/arvan-chart';
import { tehranDate } from '@/lib/num';
import { kv } from '@/lib/store';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;
const json = (body: unknown, status = 200) =>
  NextResponse.json(body, { status, headers: { 'Cache-Control': 'no-store' } });
const revision = (facts: ReturnType<typeof chartFacts>) =>
  createHash('sha256').update(JSON.stringify(facts)).digest('hex');

export async function GET(req: Request) {
  const asset = new URL(req.url).searchParams.get('asset');
  if (!validAnalystAsset(asset)) return json({ error: 'نماد نامعتبر است.' }, 400);
  try {
    const chart = await analystChart(asset);
    return json({ chart, revision: revision(chartFacts(chart)), configured: !!await resolveArvanConfig().catch(() => null) && !!advisorSecret() });
  } catch { return json({ error: 'دریافت تاریخچهٔ نمودار ممکن نشد.' }, 503); }
}

export async function POST(req: Request) {
  const config = await resolveArvanConfig().catch(() => null);
  const secret = advisorSecret();
  if (!config || !secret) return json({ error: 'اتصال مدل آروان در تنظیمات سرور کامل نشده است.' }, 503);
  if (!safeEqual(req.headers.get('x-advisor-secret'), secret)) return json({ error: 'رمز مشاور پذیرفته نشد.' }, 403);
  const input = await req.json().catch(() => null);
  if (!validAnalystAsset(input?.asset) || typeof input.revision !== 'string' || !/^[a-f0-9]{64}$/.test(input.revision))
    return json({ error: 'نمودار نامعتبر است.' }, 400);
  const chart = await analystChart(input.asset).catch(() => null);
  if (!chart) return json({ error: 'تاریخچهٔ قیمت در دسترس نیست.' }, 503);
  const facts = chartFacts(chart);
  if (!facts || revision(facts) !== input.revision)
    return json({ error: 'دادهٔ نمودار تغییر کرده یا قدیمی است. نمودار را تازه کنید.' }, 409);
  const used = await kv.incr('advisor:calls:arvan:' + tehranDate(), 2 * 86400).catch(() => null);
  if (used === null) return json({ error: 'بررسی سهمیهٔ امروز ممکن نشد.' }, 503);
  const limit = Number(process.env.ARVAN_AI_DAILY_LIMIT ?? 30);
  if (!Number.isSafeInteger(limit) || used > limit) return json({ error: 'سهمیهٔ روزانهٔ تحلیل آروان به پایان رسیده است.' }, 429);
  try {
    return json({ ...await explainChart(config, facts), model: config.model });
  } catch { return json({ error: 'پاسخ مدل آروان دریافت نشد. اتصال و مشخصات مدل را بررسی کنید.' }, 502); }
}
