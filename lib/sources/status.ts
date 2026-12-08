import type { SourceStatus } from '@/lib/types';

export function sourceErrorSummary(error?: string): string | undefined {
  if (!error) return undefined;
  if (/stored credential unavailable|کلید ذخیره‌شده/.test(error)) return 'کلید ذخیره‌شده در دسترس نیست';
  if (error.includes('BRSAPI_KEY')) return 'کلید BRSAPI_KEY تنظیم نشده است';
  if (/Provider returned older data|رکورد قدیمی‌تر/i.test(error)) return 'منبع رکورد قدیمی‌تر برگرداند';
  const codes = [...new Set(error.match(/\bHTTP [45]\d{2}\b/g) ?? [])];
  if (codes.length) return codes.join(' · ');
  if (/timeout|timed out|زمان انتظار/i.test(error)) return 'زمان انتظار تمام شد';
  if (/fetch failed|ECONN|ENOTFOUND|خطای اتصال/i.test(error)) return 'خطای اتصال';
  return 'پاسخ منبع معتبر نبود';
}

export function sourceBadge(source: SourceStatus): { label: string; tone: 'ok' | 'warn' | 'bad' } {
  if (source.error?.includes('BRSAPI_KEY')) return { label: 'تنظیم نشده', tone: 'warn' };
  const hasData = source.hasData ?? source.ageSec !== null;
  if (!hasData) return { label: 'در دسترس نیست', tone: 'bad' };
  if (source.stale || !source.ok) return { label: 'دادهٔ قدیمی', tone: 'warn' };
  return { label: 'فعال', tone: 'ok' };
}
