import { Suspense } from 'react';
import UnifiedMarketHub from '@/components/views/UnifiedMarketHub';

export const metadata = { title: 'بازار و پیش‌بینی یکپارچه' };

export default function Page() {
  return (
    <Suspense fallback={<div className="wrap"><div className="panel pad muted">در حال بارگذاری مرکز یکپارچه بازار…</div></div>}>
      <UnifiedMarketHub />
    </Suspense>
  );
}
