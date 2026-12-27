'use client';
import Link from 'next/link';
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronsUpDown,
  Moon,
  Search,
  Sun,
  User,
  Wallet,
  X,
} from 'lucide-react';
import { ALL_PAGES, NAV_GROUPS, type NavGroup, type NavItem } from './nav';
import { PageIcon } from './icons';

export type ThemeMode = 'light' | 'dark';

export interface GlassSidebarProps {
  path: string;
  collapsed: boolean;
  onToggleCollapse: () => void;
  mobileOpen: boolean;
  onCloseMobile: () => void;
  theme: ThemeMode;
  onToggleTheme: () => void;
  badges: Record<string, number>;
  profileName: string;
  profileSubtitle: string;
}

const PRIMARY_GROUP_TITLES = new Set(['پول من', 'بدهی، طلب و گروه', 'پس‌انداز و برنامه']);
const WORKSPACE_GROUP_TITLES = new Set(['بازار', 'معامله', 'کسب‌وکار من', 'یادگیری و تنظیمات']);

const TONE_DOT: Record<NavGroup['tone'], string> = {
  teal: '#2dd4bf',
  rose: '#fb7185',
  copper: '#f59e0b',
  plum: '#c084fc',
  saffron: '#b8f12b',
  lapis: '#60a5fa',
  slate: '#94a3b8',
};

const GROUP_LEAD_HREF: Record<string, string> = {
  'پول من': '/',
  'بدهی، طلب و گروه': '/debts',
  'پس‌انداز و برنامه': '/goals',
  'بازار': '/market',
  'معامله': '/live',
  'کسب‌وکار من': '/biz',
  'یادگیری و تنظیمات': '/settings',
};

const faCount = (n: number) => (n > 99 ? '۹۹+' : n.toLocaleString('fa-IR'));

export default function GlassSidebar({
  path,
  collapsed,
  onToggleCollapse,
  mobileOpen,
  onCloseMobile,
  theme,
  onToggleTheme,
  badges,
  profileName,
  profileSubtitle,
}: GlassSidebarProps) {
  const [query, setQuery] = useState('');
  const searchRef = useRef<HTMLInputElement | null>(null);

  const primaryGroups = useMemo(() => NAV_GROUPS.filter((g) => PRIMARY_GROUP_TITLES.has(g.title)), []);
  const workspaceGroups = useMemo(() => NAV_GROUPS.filter((g) => WORKSPACE_GROUP_TITLES.has(g.title)), []);

  // Top-level direct items from «پول من», and expandable tree groups for the rest
  const directItems: NavItem[] = primaryGroups[0]?.items ?? [];
  const primaryTrees = primaryGroups.slice(1);

  const activeGroupTitle = useMemo(
    () => NAV_GROUPS.find((g) => g.items.some((it) => it.href === path))?.title ?? null,
    [path],
  );

  const [openTrees, setOpenTrees] = useState<Record<string, boolean>>(() => ({
    'بدهی، طلب و گروه': true,
    'بازار': true,
    ...(activeGroupTitle ? { [activeGroupTitle]: true } : {}),
  }));

  // Keep the group containing the active route expanded automatically
  useEffect(() => {
    if (activeGroupTitle) {
      setOpenTrees((prev) => (prev[activeGroupTitle] ? prev : { ...prev, [activeGroupTitle]: true }));
    }
  }, [activeGroupTitle]);

  // Global Cmd+K / Ctrl+K shortcut to focus sidebar search (skip when mobile drawer is closed)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        if (window.innerWidth < 1024 && !mobileOpen) return;
        e.preventDefault();
        if (collapsed && window.innerWidth >= 1024) onToggleCollapse();
        requestAnimationFrame(() => searchRef.current?.focus());
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [collapsed, mobileOpen, onToggleCollapse]);

  const trimmed = query.trim();
  const searchHits = useMemo(() => {
    if (!trimmed) return [];
    const q = trimmed.toLowerCase();
    return ALL_PAGES.filter(
      (p) => p.label.toLowerCase().includes(q) || (p.hint && p.hint.toLowerCase().includes(q)) || p.href.toLowerCase().includes(q),
    );
  }, [trimmed]);

  const toggleTree = (title: string) => {
    setOpenTrees((prev) => ({ ...prev, [title]: !prev[title] }));
  };

  const groupBadgeCount = (g: NavGroup) => g.items.reduce((sum, it) => sum + (badges[it.href] ?? 0), 0);

  const isCollapsedDesktop = collapsed && !mobileOpen;

  const renderTreeGroup = (g: NavGroup) => {
    const isOpen = !!openTrees[g.title];
    const hasActive = g.items.some((it) => it.href === path);
    const totalBadge = groupBadgeCount(g);
    const leadHref = GROUP_LEAD_HREF[g.title] ?? g.items[0]?.href ?? '/';

    if (isCollapsedDesktop) {
      return (
        <Link
          key={g.title}
          href={leadHref}
          className={`gs-icon-pill${hasActive ? ' is-active' : ''}`}
          aria-current={hasActive ? 'page' : undefined}
          aria-label={g.title}
        >
          <PageIcon href={leadHref} size={19} />
          {totalBadge > 0 ? <span className="gs-lime-dot" aria-hidden="true" /> : null}
          <span className="gs-tooltip" role="tooltip">
            {g.title}
            {totalBadge > 0 ? ` (${faCount(totalBadge)})` : ''}
          </span>
        </Link>
      );
    }

    return (
      <div key={g.title} className="gs-tree-group">
        <button
          type="button"
          className={`gs-nav-pill gs-tree-trigger${hasActive ? ' is-parent-active' : ''}`}
          onClick={() => toggleTree(g.title)}
          aria-expanded={isOpen}
        >
          <span className="gs-nav-ic" aria-hidden="true">
            <PageIcon href={leadHref} size={18} />
          </span>
          <span className="gs-nav-label">{g.title}</span>
          {totalBadge > 0 ? <span className="gs-badge-pill">{faCount(totalBadge)}</span> : null}
          <ChevronDown size={15} className={`gs-tree-chev${isOpen ? ' is-open' : ''}`} aria-hidden="true" />
        </button>

        {isOpen ? (
          <ul className="gs-tree-list" role="list">
            {g.items.map((it) => {
              const active = path === it.href;
              const b = badges[it.href] ?? 0;
              return (
                <li key={it.href} className="gs-tree-item">
                  <Link
                    href={it.href}
                    className={`gs-tree-link${active ? ' is-active' : ''}`}
                    aria-current={active ? 'page' : undefined}
                    onClick={onCloseMobile}
                  >
                    <span className="gs-status-dot" style={{ backgroundColor: active ? '#b8f12b' : TONE_DOT[g.tone] }} aria-hidden="true" />
                    <span className="gs-nav-label">{it.label}</span>
                    {b > 0 ? <span className="gs-badge-pill">{faCount(b)}</span> : null}
                  </Link>
                </li>
              );
            })}
          </ul>
        ) : null}
      </div>
    );
  };

  return (
    <>
      {mobileOpen ? (
        <div className="gs-backdrop" onClick={onCloseMobile} aria-hidden="true" />
      ) : null}

      <aside
        className={`gs-shell${isCollapsedDesktop ? ' is-collapsed' : ''}${mobileOpen ? ' is-mobile-open' : ''}`}
        role={mobileOpen ? 'dialog' : undefined}
        aria-modal={mobileOpen ? true : undefined}
        aria-label="منوی اصلی"
        dir="rtl"
      >
        {/* Floating circular collapse/expand button on the left outer edge (RTL) */}
        <button
          type="button"
          className="gs-collapse-btn"
          onClick={onToggleCollapse}
          aria-label={collapsed ? 'باز کردن منو' : 'جمع کردن منو'}
          aria-expanded={!collapsed}
          title={collapsed ? 'باز کردن منو' : 'جمع کردن منو'}
        >
          {collapsed ? <ChevronLeft size={16} aria-hidden="true" /> : <ChevronRight size={16} aria-hidden="true" />}
        </button>

        <div className="gs-card">
          {/* Brand header */}
          <div className="gs-header">
            <Link href="/" className="gs-brand" onClick={onCloseMobile} aria-label="مالی من، خانه">
              <span className="gs-brand-badge" aria-hidden="true">
                <Wallet size={20} strokeWidth={2.2} />
              </span>
              {!isCollapsedDesktop ? (
                <span className="gs-brand-text">
                  <strong>مالی من</strong>
                  <small>دفتر مالی و بازار</small>
                </span>
              ) : null}
            </Link>
            {mobileOpen ? (
              <button type="button" className="gs-mobile-close" onClick={onCloseMobile} aria-label="بستن منو">
                <X size={18} aria-hidden="true" />
              </button>
            ) : null}
          </div>

          {/* Glass pill search bar (expanded) or search icon trigger (collapsed) */}
          {!isCollapsedDesktop ? (
            <div className="gs-search-wrap">
              <Search size={15} className="gs-search-ic" aria-hidden="true" />
              <input
                ref={searchRef}
                type="search"
                className="gs-search-input"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="جستجو در بخش‌ها…"
                aria-label="جستجو در بخش‌ها"
              />
              {query ? (
                <button type="button" className="gs-search-clear" onClick={() => setQuery('')} aria-label="پاک کردن جستجو">
                  <X size={13} aria-hidden="true" />
                </button>
              ) : (
                <kbd className="gs-kbd" dir="ltr">⌘K</kbd>
              )}
            </div>
          ) : (
            <button
              type="button"
              className="gs-icon-pill gs-search-collapsed"
              onClick={() => {
                onToggleCollapse();
                requestAnimationFrame(() => searchRef.current?.focus());
              }}
              aria-label="جستجو (⌘K)"
            >
              <Search size={18} aria-hidden="true" />
              <span className="gs-tooltip" role="tooltip">جستجو (⌘K)</span>
            </button>
          )}

          {/* Scrollable middle navigation */}
          <nav className="gs-scroll" aria-label="ناوبری صفحات">
            {!isCollapsedDesktop && trimmed ? (
              <div className="gs-section">
                <div className="gs-section-title">نتایج جستجو ({searchHits.length.toLocaleString('fa-IR')})</div>
                {searchHits.length ? (
                  <div className="gs-nav-list">
                    {searchHits.map((p) => {
                      const active = path === p.href;
                      const b = badges[p.href] ?? 0;
                      return (
                        <Link
                          key={p.href}
                          href={p.href}
                          className={`gs-nav-pill${active ? ' is-active' : ''}`}
                          aria-current={active ? 'page' : undefined}
                          onClick={() => {
                            setQuery('');
                            onCloseMobile();
                          }}
                        >
                          <span className="gs-nav-ic" aria-hidden="true">
                            <PageIcon href={p.href} size={18} />
                          </span>
                          <span className="gs-nav-label">{p.label}</span>
                          {b > 0 ? <span className="gs-badge-pill">{faCount(b)}</span> : null}
                        </Link>
                      );
                    })}
                  </div>
                ) : (
                  <p className="gs-empty">بخشی با این نام پیدا نشد.</p>
                )}
              </div>
            ) : (
              <>
                {/* Section 1: اصلی */}
                <div className="gs-section">
                  {!isCollapsedDesktop ? <div className="gs-section-title">اصلی</div> : null}
                  <div className={isCollapsedDesktop ? 'gs-icon-list' : 'gs-nav-list'}>
                    {directItems.map((p) => {
                      const active = path === p.href;
                      const b = badges[p.href] ?? 0;
                      if (isCollapsedDesktop) {
                        return (
                          <Link
                            key={p.href}
                            href={p.href}
                            className={`gs-icon-pill${active ? ' is-active' : ''}`}
                            aria-current={active ? 'page' : undefined}
                            aria-label={p.label}
                          >
                            <PageIcon href={p.href} size={19} />
                            {b > 0 ? <span className="gs-lime-dot" aria-hidden="true" /> : null}
                            <span className="gs-tooltip" role="tooltip">
                              {p.label}
                              {b > 0 ? ` (${faCount(b)})` : ''}
                            </span>
                          </Link>
                        );
                      }
                      return (
                        <Link
                          key={p.href}
                          href={p.href}
                          className={`gs-nav-pill${active ? ' is-active' : ''}`}
                          aria-current={active ? 'page' : undefined}
                          onClick={onCloseMobile}
                        >
                          <span className="gs-nav-ic" aria-hidden="true">
                            <PageIcon href={p.href} size={18} />
                          </span>
                          <span className="gs-nav-label">{p.label}</span>
                          {b > 0 ? <span className="gs-badge-pill">{faCount(b)}</span> : null}
                        </Link>
                      );
                    })}
                    {primaryTrees.map(renderTreeGroup)}
                  </div>
                </div>

                {isCollapsedDesktop ? <div className="gs-divider" role="separator" /> : null}

                {/* Section 2: فضای کاری */}
                <div className="gs-section">
                  {!isCollapsedDesktop ? <div className="gs-section-title">فضای کاری</div> : null}
                  <div className={isCollapsedDesktop ? 'gs-icon-list' : 'gs-nav-list'}>
                    {workspaceGroups.map(renderTreeGroup)}
                  </div>
                </div>
              </>
            )}
          </nav>

          {/* Footer: Theme toggle switch + User profile card */}
          <div className="gs-footer">
            {isCollapsedDesktop ? (
              <button
                type="button"
                className="gs-icon-pill"
                onClick={onToggleTheme}
                aria-label={theme === 'dark' ? 'تغییر به حالت روز' : 'تغییر به حالت شب'}
              >
                {theme === 'dark' ? <Sun size={18} aria-hidden="true" /> : <Moon size={18} aria-hidden="true" />}
                <span className="gs-tooltip" role="tooltip">
                  {theme === 'dark' ? 'حالت روز' : 'حالت شب'}
                </span>
              </button>
            ) : (
              <button
                type="button"
                className="gs-theme-row"
                onClick={onToggleTheme}
                role="switch"
                aria-checked={theme === 'dark'}
              >
                <span className="gs-theme-lead">
                  {theme === 'dark' ? <Moon size={17} aria-hidden="true" /> : <Sun size={17} aria-hidden="true" />}
                  <span>حالت شب</span>
                </span>
                <span className={`gs-switch${theme === 'dark' ? ' is-on' : ''}`} aria-hidden="true">
                  <span className="gs-switch-thumb" />
                </span>
              </button>
            )}

            <Link
              href="/accounts"
              className={`gs-profile${isCollapsedDesktop ? ' is-collapsed' : ''}`}
              onClick={onCloseMobile}
              aria-label={`${profileName} — ${profileSubtitle}`}
            >
              <span className="gs-avatar" aria-hidden="true">
                <User size={18} />
                <span className="gs-online-dot" />
              </span>
              {!isCollapsedDesktop ? (
                <>
                  <span className="gs-profile-meta">
                    <strong>{profileName}</strong>
                    <small>{profileSubtitle}</small>
                  </span>
                  <ChevronsUpDown size={15} className="gs-profile-chev" aria-hidden="true" />
                </>
              ) : (
                <span className="gs-tooltip" role="tooltip">
                  {profileName} · {profileSubtitle}
                </span>
              )}
            </Link>
          </div>
        </div>
      </aside>
    </>
  );
}
