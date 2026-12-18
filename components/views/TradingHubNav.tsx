'use client';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { Activity, Bitcoin, Building2, Compass, Gauge, TrendingUp } from 'lucide-react';

const TABS = [
  { href: '/market', label: 'میز کارگزار و بازار', Icon: Compass },
  { href: '/growth', label: 'شروع رشد', Icon: TrendingUp },
  { href: '/stocks', label: 'بورس ایران', Icon: Building2 },
  { href: '/crypto', label: 'کریپتو', Icon: Bitcoin },
  { href: '/futures', label: 'فیوچرز و اهرم', Icon: Gauge },
  { href: '/live', label: 'معامله برخط', Icon: Activity },
] as const;

export default function TradingHubNav() {
  const path = usePathname();
  return (
    <nav className="trading-hub-nav" aria-label="ناوبری یکپارچه بازار و معامله">
      {TABS.map(({ href, label, Icon }) => (
        <Link key={href} href={href} className={`trading-hub-tab${path === href ? ' active' : ''}`} aria-current={path === href ? 'page' : undefined}>
          <Icon size={16} aria-hidden="true" />
          <span>{label}</span>
        </Link>
      ))}
    </nav>
  );
}
