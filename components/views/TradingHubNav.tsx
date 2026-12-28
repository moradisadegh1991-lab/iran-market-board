'use client';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { Activity, Bitcoin, Building2, Coins, DollarSign, LineChart } from 'lucide-react';

const TABS = [
  { href: '/market?sector=stocks', match: '/stocks', label: 'بورس', Icon: Building2 },
  { href: '/market?sector=crypto', match: '/crypto', label: 'کریپتو', Icon: Bitcoin },
  { href: '/market?sector=metals', match: '/market', label: 'فلزات و طلا', Icon: Coins },
  { href: '/market?sector=fx', match: '/portfolio', label: 'ارز و سبد', Icon: DollarSign },
  { href: '/charts', match: '/charts', label: 'چارت و پیش‌بینی', Icon: LineChart },
  { href: '/live', match: '/live', label: 'معامله برخط', Icon: Activity },
] as const;

export default function TradingHubNav() {
  const path = usePathname();
  return (
    <nav className="trading-hub-nav" aria-label="ناوبری یکپارچه چهاربخش بازار">
      {TABS.map(({ href, match, label, Icon }) => {
        const active = path === match;
        return (
          <Link key={href} href={href} className={`trading-hub-tab${active ? ' active' : ''}`} aria-current={active ? 'page' : undefined}>
            <Icon size={16} aria-hidden="true" />
            <span>{label}</span>
          </Link>
        );
      })}
    </nav>
  );
}
