'use client';
import BizSync from './biz/BizSync';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useEffect, useMemo, useState } from 'react';
import { useSnapshot } from './SnapshotProvider';
import { useNotify } from './NotifyProvider';
import { fmtDateTimeFa } from '@/lib/num';
import { BOTTOM_TABS, pageOf } from './nav';
import Assistant from './assistant/Assistant';
import GlassSidebar, { type ThemeMode } from './GlassSidebar';
import { onAssist } from '@/lib/voice-io';
import { Bell, LayoutGrid, Menu, Mic, RefreshCw } from 'lucide-react';
import { PageIcon } from './icons';
import { useFinance } from './finance/FinanceProvider';

/**
 * One app: on a phone a compact header, a bottom bar for the four places used every day and a
 * floating RTL Glass Sidebar slide-over drawer; on a wide screen the floating Glass Sidebar with
 * smooth collapse/expand and persisted dark/light theme. All navigation is client-side <Link> —
 * inside the APK an <a href="/x"> would always land on the dashboard (CLAUDE.md rule 35).
 */

const SIDEBAR_KEY = 'imf.sidebar.collapsed.v1';
const THEME_KEY = 'imf.theme.v1';

// the bottom bar and the header use the same Lucide set as the menu (components/icons.tsx)
const Icon = ({ k }: { k: string }) => (k === 'more' ? <LayoutGrid size={24} strokeWidth={1.9} aria-hidden="true" /> : <PageIcon href={k} size={24} />);
const BOTTOM_LABEL: Record<string, string> = { '/': 'خانه', '/transactions': 'تراکنش‌ها', '/accounts': 'حساب‌ها', '/market': 'بازار', '/advisor': 'مشاور' };

export default function Shell({ children }: { children: React.ReactNode }) {
  const path = usePathname();
  const { snap, busy, error, refresh } = useSnapshot();
  const { unread } = useNotify();
  const { data: financeData, today } = useFinance();
  const [more, setMore] = useState(false);
  const [collapsed, setCollapsed] = useState(false);
  const [theme, setTheme] = useState<ThemeMode>('light');
  const [ask, setAsk] = useState(false);

  // Hydrate persisted sidebar collapse & theme preferences
  useEffect(() => {
    try {
      if (localStorage.getItem(SIDEBAR_KEY) === '1') setCollapsed(true);
      const savedTheme = localStorage.getItem(THEME_KEY);
      if (savedTheme === 'dark' || savedTheme === 'light') {
        setTheme(savedTheme);
        document.documentElement.dataset.theme = savedTheme;
      }
    } catch {
      // storage unavailable
    }
  }, []);

  const toggleCollapse = () => {
    setCollapsed((prev) => {
      const next = !prev;
      try {
        localStorage.setItem(SIDEBAR_KEY, next ? '1' : '0');
      } catch {
        // session only
      }
      return next;
    });
  };

  const toggleTheme = () => {
    setTheme((prev) => {
      const next: ThemeMode = prev === 'dark' ? 'light' : 'dark';
      document.documentElement.dataset.theme = next;
      try {
        localStorage.setItem(THEME_KEY, next);
      } catch {
        // session only
      }
      return next;
    });
  };

  const nudgeDot = !!financeData && (financeData.inbox.length > 0 || !financeData.txns.some((t) => t.date === today));
  // the phone asked for the assistant (assist gesture, tile, shortcut — rule 74): open it and listen
  const [assistN, setAssistN] = useState(0);
  // …by its name, «مالی من» (rule 75): if nothing is said after, it goes away again
  const [byName, setByName] = useState(false);
  useEffect(
    () =>
      onAssist(({ wake }) => {
        setAsk(true);
        setByName(wake);
        setAssistN((n) => n + 1);
      }),
    [],
  );
  const failing = snap?.sources.filter((s) => !s.ok && s.ageSec === null).length ?? 0;
  const here = pageOf(path);
  const inBottom = (BOTTOM_TABS as readonly string[]).includes(path);

  const badges = useMemo<Record<string, number>>(() => {
    const out: Record<string, number> = {};
    if (unread > 0) out['/alerts'] = unread;
    const inboxCount = financeData?.inbox.length ?? 0;
    if (inboxCount > 0) out['/import'] = inboxCount;
    if (failing > 0) out['/bot'] = failing;
    const openShop = (financeData?.shopping ?? []).filter((x) => !x.done).length;
    if (openShop > 0) out['/shopping'] = openShop;
    return out;
  }, [unread, financeData, failing]);

  const activeAccounts = useMemo(
    () => (financeData?.accounts ?? []).filter((a) => !a.archived && a.kind !== 'person').length,
    [financeData],
  );
  const profileName = financeData?.biz?.name || 'دفتر مالی من';
  const profileSubtitle = financeData?.biz
    ? 'شخصی + کسب‌وکار · ذخیره محلی'
    : activeAccounts > 0
      ? `${activeAccounts.toLocaleString('fa-IR')} حساب فعال · ذخیره محلی`
      : 'ذخیره امن روی همین دستگاه';

  // the mobile drawer closes on navigation and on Escape, and the page behind it does not scroll
  useEffect(() => setMore(false), [path]);
  useEffect(() => {
    if (!more) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setMore(false);
    document.addEventListener('keydown', onKey);
    document.body.classList.add('sheet-open');
    return () => {
      document.removeEventListener('keydown', onKey);
      document.body.classList.remove('sheet-open');
    };
  }, [more]);

  // a business's page for its customers (/shop, rule 80): none of the owner's app around it
  if (path === '/shop')
    return (
      <div className="app public">
        <main className="page">{children}</main>
      </div>
    );

  return (
    <div className="app">
      <BizSync />
      <header className="appbar">
        <div className="appbar-inner">
          <button
            type="button"
            className="gs-mobile-trigger"
            onClick={() => setMore(true)}
            aria-label="باز کردن منوی بخش‌ها"
            aria-expanded={more}
          >
            <Menu size={19} strokeWidth={2} aria-hidden="true" />
          </button>
          <Link href="/" className="wordmark" aria-label="مالی من، خانه">
            مالی من
          </Link>
          <span className="appbar-title">{here && path !== '/' ? here.label : ''}</span>
          <div className="status" aria-live="polite">
            {snap ? (
              <span className={`dot ${error ? 'bad' : failing ? 'warn' : 'ok'}`} title={error ?? (failing ? `${failing} منبع در دسترس نیست` : 'همه منابع در دسترس')} />
            ) : null}
            <span className="when">{snap ? fmtDateTimeFa(snap.generatedAt) : 'در حال دریافت…'}</span>
            <button className="icon-btn" onClick={() => setAsk(true)} aria-label="دستیار صوتی: بپرسید یا تراکنش بگویید">
              <Mic size={18} strokeWidth={2} aria-hidden="true" />
            </button>
            <Link href="/alerts" className="icon-btn bell" aria-label={unread ? `هشدار و اعلان‌ها، ${unread.toLocaleString('fa-IR')} اعلان تازه` : 'هشدار و اعلان‌ها'}>
              {unread ? <span className="badge">{unread > 9 ? '۹+' : unread.toLocaleString('fa-IR')}</span> : null}
              <Bell size={18} strokeWidth={2} aria-hidden="true" />
            </Link>
            <button className="icon-btn" onClick={refresh} disabled={busy} aria-label="به‌روزرسانی قیمت‌ها">
              <RefreshCw size={18} strokeWidth={2} aria-hidden="true" className={busy ? 'spin' : ''} />
            </button>
          </div>
        </div>
      </header>

      <div className={`frame gs-frame${collapsed ? ' is-collapsed' : ''}`}>
        <GlassSidebar
          path={path}
          collapsed={collapsed}
          onToggleCollapse={toggleCollapse}
          mobileOpen={more}
          onCloseMobile={() => setMore(false)}
          theme={theme}
          onToggleTheme={toggleTheme}
          badges={badges}
          profileName={profileName}
          profileSubtitle={profileSubtitle}
        />
        <div className="content">
          {error && snap ? (
            <div className="wrap">
              <p className="banner warn" role="alert">
                آخرین به‌روزرسانی قیمت‌ها ناموفق بود ({error}). اعداد مربوط به آخرین دریافت موفق است.{' '}
                <button type="button" className="fin-mini" onClick={refresh} disabled={busy}>
                  {busy ? 'در حال تلاش…' : 'تلاش دوباره'}
                </button>
              </p>
            </div>
          ) : null}
          <main className="page">{children}</main>
          <footer className="foot">
            <div className="wrap">
              دفتر مالی شما فقط روی همین دستگاه ذخیره می‌شود و به سرور نمی‌رود. قیمت‌ها: TGJU، Gold API، نوبیتکس، BrsApi، TSETMC و CoinGecko. تحلیل‌ها و پاسخ‌های مشاور الگوریتمی‌اند و
              توصیه قطعی خرید یا فروش نیستند.
            </div>
          </footer>
        </div>
      </div>

      <nav className="bottombar" aria-label="بخش‌های اصلی">
        {BOTTOM_TABS.map((href) => (
          <Link key={href} href={href} aria-current={path === href ? 'page' : undefined}>
            <Icon k={href} />
            <span>{BOTTOM_LABEL[href]}</span>
          </Link>
        ))}
        <button type="button" onClick={() => setMore(true)} aria-expanded={more} aria-current={!inBottom ? 'page' : undefined} aria-haspopup="dialog">
          <Icon k="more" />
          <span>{!inBottom && here ? here.label : 'بیشتر'}</span>
        </button>
      </nav>

      {!ask ? (
        <button
          type="button"
          className="voice-fab"
          onClick={() => {
            setAsk(true);
            setByName(false);
            setAssistN((n) => n + 1);
          }}
          aria-label="ثبت سریع با صدا و دستیار هوشمند"
          title="ثبت سریع با صدا"
        >
          <Mic size={24} aria-hidden="true" />
          {nudgeDot ? <span className="voice-fab-dot" aria-hidden="true" /> : null}
        </button>
      ) : null}
      {ask ? (
        <Assistant
          listen={assistN}
          byName={byName}
          onClose={() => {
            setAsk(false);
            setAssistN(0);
            setByName(false);
          }}
        />
      ) : null}
    </div>
  );
}
