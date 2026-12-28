'use client';
// Unified 4-Pillar Market & Forecast Hub:
//   1. بورس (stocks)  ·  2. کریپتو (crypto)  ·  3. فلزات و طلا (metals)  ·  4. ارز (fx)
// Each pillar integrates all 6 required modules in one cohesive RTL interface:
//   (1) نمای کلی  (2) میزان دارایی کاربر  (3) پیشنهاد ایجنت تحلیلگر برای کسب درآمد
//   (4) پیش‌بینی و سناریوها  (5) نمودار قیمت و چارت تحلیلگر  (6) تاریخچه زمانی و ابزارهای ادغام‌شده

import dynamic from 'next/dynamic';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Bitcoin, BrainCircuit, Building2, CalendarClock, Coins, DollarSign, LineChart, ShieldAlert, TrendingUp, Wallet } from 'lucide-react';
import { api } from '@/lib/api';
import type { BrokerPayload } from '@/lib/broker-store';
import type { ChartData, Timeframe } from '@/lib/chart';
import { FORECAST_ASSETS, FORECAST_HORIZONS } from '@/lib/forecast-meta';
import { computeIndicators, INDICATORS, type IndicatorKey } from '@/lib/indicators';
import {
  buildSectorAnalystBrief,
  buildSectorTimeline,
  computeSectorHoldings,
  MARKET_SECTORS,
  SECTOR_BY_ID,
  validSector,
  type MarketSectorId,
} from '@/lib/market-sectors';
import { fmtInt, fmtPct, fmtPrice, isNum } from '@/lib/num';
import type { Snapshot } from '@/lib/types';
import ChartAnalyst from '../ChartAnalyst';
import ForecastPanel from '../ForecastPanel';
import IndicatorChips from '../IndicatorChips';
import Sparkline from '../Sparkline';
import { WithSnapshot } from '../SnapshotProvider';
import { useFinance } from '../finance/FinanceProvider';
import { Money } from '../finance/kit';
import { Pct } from '../ui';
import BrokerDeskView from './BrokerDeskView';

const PriceChart = dynamic(() => import('../PriceChart'), {
  ssr: false,
  loading: () => <div className="chart-host skeleton" />,
});

const UNIT_FA: Record<string, string> = { toman: 'تومان', usd: 'دلار', point: 'واحد' };
const TFS: { key: Timeframe; label: string }[] = [
  { key: '1d', label: 'روزانه' },
  { key: '1w', label: 'هفتگی' },
  { key: '1m', label: 'ماهانه' },
  { key: '3m', label: '۳ ماهه' },
  { key: '6m', label: '۶ ماهه' },
  { key: '1y', label: '۱ ساله' },
];

const SECTOR_ICON: Record<MarketSectorId, typeof Building2> = {
  stocks: Building2,
  crypto: Bitcoin,
  metals: Coins,
  fx: DollarSign,
};

const LEAD_KEY: Record<MarketSectorId, string> = {
  stocks: 'tse',
  crypto: 'btc',
  metals: 'g18',
  fx: 'usd',
};

function HubInner({ snap }: { snap: Snapshot }) {
  const params = useSearchParams();
  const { data: book, items, today } = useFinance();

  const [sector, setSector] = useState<MarketSectorId>(() => validSector(params.get('sector')));
  const meta = SECTOR_BY_ID[sector];

  const [selectedAsset, setSelectedAsset] = useState<string>(() => params.get('asset') || meta.defaultChartAsset);
  const [chartTab, setChartTab] = useState<'forecast' | 'price' | 'analyst'>('forecast');
  const [tf, setTf] = useState<Timeframe>('3m');
  const [fH, setFH] = useState<string>('m1');
  const [ind, setInd] = useState<IndicatorKey[]>(['ema20', 'rsi']);

  // Live price chart state (when user switches to 'price' tab)
  const [chartData, setChartData] = useState<ChartData | null>(null);
  const [chartState, setChartState] = useState<'idle' | 'loading' | 'ok' | 'error'>('idle');
  const [chartErr, setChartErr] = useState('');

  // Live Broker Analyst payload (for stocks & crypto actionable income calls)
  const [broker, setBroker] = useState<BrokerPayload | null>(null);

  // Sync URL ?sector= changes (e.g. clicking sidebar or TradingHubNav links)
  useEffect(() => {
    const qs = params.get('sector');
    if (qs) {
      const next = validSector(qs);
      setSector(next);
      setSelectedAsset(SECTOR_BY_ID[next].defaultChartAsset);
    }
  }, [params]);

  // Keep selectedAsset inside active sector when user switches tabs
  const switchSector = useCallback((next: MarketSectorId) => {
    setSector(next);
    setSelectedAsset(SECTOR_BY_ID[next].defaultChartAsset);
    if (typeof window !== 'undefined') {
      window.history.replaceState(null, '', `/market?sector=${next}`);
    }
  }, []);

  // Load broker calls once (non-blocking)
  useEffect(() => {
    let active = true;
    fetch(api('/api/broker'), { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => {
        if (active && j && !j.error) setBroker(j as BrokerPayload);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  // Load interactive price chart when on 'price' tab
  useEffect(() => {
    if (chartTab !== 'price') return;
    const ctrl = new AbortController();
    setChartState('loading');
    fetch(api(`/api/chart?asset=${encodeURIComponent(selectedAsset)}&tf=${tf}&warm=1`), { signal: ctrl.signal })
      .then(async (r) => {
        const j = await r.json();
        if (!r.ok) throw new Error(j.error || `HTTP ${r.status}`);
        setChartData(j);
        setChartState('ok');
      })
      .catch((e) => {
        if (ctrl.signal.aborted) return;
        setChartErr(e instanceof Error ? e.message : String(e));
        setChartState('error');
      });
    return () => ctrl.abort();
  }, [selectedAsset, tf, chartTab]);

  const sectorItems = useMemo(
    () => meta.boardKeys.map((k) => snap.live.items.find((x) => x.key === k)).filter((x): x is NonNullable<typeof x> => !!x),
    [meta.boardKeys, snap.live.items],
  );

  const holdings = useMemo(() => computeSectorHoldings(sector, book, items, today), [sector, book, items, today]);
  const analyst = useMemo(
    () => buildSectorAnalystBrief(sector, snap, book, items, today, broker?.desk ?? null),
    [sector, snap, book, items, today, broker],
  );
  const timeline = useMemo(() => buildSectorTimeline(sector, selectedAsset, snap), [sector, selectedAsset, snap]);

  const forecastAsset = FORECAST_ASSETS.some((a) => a.key === selectedAsset)
    ? selectedAsset
    : meta.forecastAssets[0] ?? 'usd';

  const chartLines = useMemo(
    () => (chartData && ind.length && chartData.points.length >= 2 ? computeIndicators(chartData.points, chartData.warmup ?? [], ind) : null),
    [chartData, ind],
  );
  const chartDecimals = chartData?.stats ? (chartData.stats.last < 10 ? 4 : chartData.stats.last < 1000 && chartData.unit === 'usd' ? 2 : 0) : 0;

  return (
    <div className="wrap" style={{ display: 'grid', gap: 16 }}>
      {/* ── Top Header & 4-Pillar Unified Selector ── */}
      <section className="panel pad" aria-label="مرکز یکپارچه بازار و پیش‌بینی">
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 12, flexWrap: 'wrap', marginBottom: 14 }}>
          <div>
            <h1 style={{ margin: 0, fontSize: 22 }}>مرکز یکپارچه بازار، پیش‌بینی و کسب درآمد</h1>
            <p className="muted small" style={{ margin: '4px 0 0' }}>
              ۴ بخش اصلی بورس، کریپتو، فلزات و ارز — همراه با دارایی شما، پیشنهاد ایجنت تحلیلگر، پیش‌بینی، چارت و تاریخچه زمانی.
            </p>
          </div>
          <div style={{ display: 'flex', gap: 8, alignItems: 'center', fontSize: 12 }} className="muted">
            <CalendarClock size={15} aria-hidden="true" />
            <span>{timeline.todayJalali} · {timeline.tehranTime}</span>
          </div>
        </div>

        {/* 4 Pillar Cards / Tabs */}
        <div
          role="tablist"
          aria-label="بخش‌های چهارگانه بازار"
          style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(175px, 1fr))', gap: 10 }}
        >
          {MARKET_SECTORS.map((s) => {
            const Icon = SECTOR_ICON[s.id];
            const active = s.id === sector;
            const lead = snap.live.items.find((x) => x.key === LEAD_KEY[s.id]);
            return (
              <button
                key={s.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => switchSector(s.id)}
                className="fin-stat"
                style={{
                  textAlign: 'right',
                  cursor: 'pointer',
                  padding: '12px 14px',
                  borderRadius: 14,
                  border: active ? '2px solid var(--teal)' : '1px solid var(--line)',
                  background: active ? 'var(--teal-soft)' : 'var(--surface)',
                  display: 'grid',
                  gap: 6,
                }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 6 }}>
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontWeight: 800, fontSize: 14 }}>
                    <Icon size={17} aria-hidden="true" />
                    {s.shortLabel}
                  </span>
                  {lead && isNum(lead.changePct) ? <Pct v={lead.changePct} digits={1} /> : null}
                </div>
                <div className="num" style={{ fontSize: 14, fontWeight: 700 }}>
                  {lead && isNum(lead.price) ? (
                    <>
                      {fmtPrice(lead.price)} <small className="muted">{UNIT_FA[lead.unit]}</small>
                    </>
                  ) : (
                    <span className="muted small">در انتظار قیمت</span>
                  )}
                </div>
                <small className="muted" style={{ fontSize: 11 }}>{lead?.label ?? s.label}</small>
              </button>
            );
          })}
        </div>
      </section>

      {/* ── Section 1: نمای کلی بخش (Sector Overview) ── */}
      <section className="panel pad" aria-label={`نمای کلی ${meta.label}`}>
        <header className="digest-head" style={{ marginBottom: 10 }}>
          <h2 style={{ margin: 0 }}>۱. نمای کلی {meta.label}</h2>
          <span className={`small ${timeline.sessionOpen ? 'up' : 'muted'}`}>{timeline.sessionLabel}</span>
        </header>
        <p className="muted small" style={{ marginTop: 0 }}>{meta.subtitle}</p>

        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: 10 }}>
          {sectorItems.map((it) => {
            const isSel = selectedAsset === it.key;
            return (
              <button
                key={it.key}
                type="button"
                onClick={() => setSelectedAsset(it.key)}
                className="fin-stat"
                style={{
                  textAlign: 'right',
                  cursor: 'pointer',
                  padding: 12,
                  borderRadius: 12,
                  border: isSel ? '2px solid var(--teal)' : '1px solid var(--line)',
                  display: 'grid',
                  gap: 6,
                }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 6 }}>
                  <strong style={{ fontSize: 13 }}>{it.label}</strong>
                  {isNum(it.changePct) ? <Pct v={it.changePct} digits={1} /> : null}
                </div>
                <div className="num" style={{ fontSize: 16, fontWeight: 800 }}>
                  {isNum(it.price) ? (
                    <>
                      {fmtPrice(it.price)} <small className="muted">{UNIT_FA[it.unit]}</small>
                    </>
                  ) : (
                    '—'
                  )}
                </div>
                {it.spark?.length ? <Sparkline data={it.spark} width={120} height={22} /> : null}
                {it.note ? <small className="muted" style={{ fontSize: 11 }}>{it.note}</small> : null}
              </button>
            );
          })}
        </div>

        {/* Gold routes inside Metals overview */}
        {sector === 'metals' && (snap.live.goldRoutes?.length ?? 0) >= 2 ? (
          <div style={{ marginTop: 14, paddingTop: 12, borderTop: '1px solid var(--line)' }}>
            <strong style={{ fontSize: 13, display: 'block', marginBottom: 8 }}>مقایسه ارزان‌ترین مسیر خرید هر گرم طلای خالص:</strong>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 1fr))', gap: 8 }}>
              {snap.live.goldRoutes.map((r, i) => (
                <div key={r.key} className="fin-stat" style={{ padding: 10, borderRadius: 10, border: i === 0 ? '1px solid var(--up)' : '1px solid var(--line)' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12.5 }}>
                    <strong>{r.label}</strong>
                    <span className={i === 0 ? 'up' : 'muted'}>{i === 0 ? 'ارزان‌ترین' : `+${r.vsBestPct.toFixed(1)}٪`}</span>
                  </div>
                  <div className="num" style={{ fontWeight: 700, fontSize: 13.5, marginTop: 4 }}>
                    {fmtInt(r.tomanPerGram)} <small className="muted">تومان/گرم</small>
                  </div>
                  {isNum(r.premiumPct) ? <small className="muted">حباب: {fmtPct(r.premiumPct, 1, false)}</small> : null}
                </div>
              ))}
            </div>
          </div>
        ) : null}
      </section>

      {/* ── Section 2: میزان دارایی کاربر در این بخش (User Sector Holdings) ── */}
      <section className="panel pad" aria-label={`دارایی شما در ${meta.label}`}>
        <header className="digest-head" style={{ marginBottom: 10 }}>
          <h2 style={{ margin: 0, display: 'inline-flex', alignItems: 'center', gap: 6 }}>
            <Wallet size={18} aria-hidden="true" />
            ۲. میزان دارایی شما در بخش {meta.shortLabel}
          </h2>
          <Link href="/assets" className="fin-mini">
            مدیریت / ثبت دارایی
          </Link>
        </header>

        <div className="fin-kpis tight" style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(175px, 1fr))', gap: 10, marginBottom: holdings.rows.length ? 12 : 0 }}>
          <div className="fin-stat">
            <dt>ارزش فعلی شما در {meta.shortLabel}</dt>
            <dd><Money rial={holdings.totalValueRial} /></dd>
          </div>
          <div className="fin-stat">
            <dt>سهم از کل ثروت شما</dt>
            <dd>{holdings.shareOfWealthPct.toLocaleString('fa-IR')}٪</dd>
          </div>
          <div className="fin-stat">
            <dt>سود/زیان اسمی اقلام ثبت‌شده</dt>
            <dd className={holdings.nominalPnlRial === null ? 'muted' : holdings.nominalPnlRial >= 0 ? 'up' : 'down'}>
              {holdings.nominalPnlRial !== null ? <Money rial={holdings.nominalPnlRial} signed /> : 'ثبت قیمت خرید لازم است'}
            </dd>
          </div>
        </div>
        <p className="muted small" style={{ margin: '6px 0 0' }}>{holdings.note}</p>

        {holdings.rows.length > 0 ? (
          <ul className="fin-list" style={{ margin: '10px 0 0' }}>
            {holdings.rows.map((r) => (
              <li key={r.id} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
                <span>
                  <strong>{r.name}</strong>
                  {r.qty !== null ? <small className="muted"> ({r.qty.toLocaleString('fa-IR', { maximumFractionDigits: 4 })})</small> : null}
                </span>
                <span style={{ display: 'inline-flex', gap: 10, alignItems: 'center' }}>
                  <strong><Money rial={r.valueRial} /></strong>
                  {r.nominalPnlRial !== null ? (
                    <span className={`small ${r.nominalPnlRial >= 0 ? 'up' : 'down'}`}>
                      (<Money rial={r.nominalPnlRial} signed />)
                    </span>
                  ) : null}
                </span>
              </li>
            ))}
          </ul>
        ) : null}
      </section>

      {/* ── Section 3: پیشنهاد ایجنت تحلیلگر برای کسب درآمد (Analyst Agent Income Proposals) ── */}
      <section className="panel pad" aria-label={`پیشنهاد ایجنت تحلیلگر در ${meta.label}`}>
        <header className="digest-head" style={{ marginBottom: 10 }}>
          <h2 style={{ margin: 0, display: 'inline-flex', alignItems: 'center', gap: 6 }}>
            <BrainCircuit size={18} aria-hidden="true" />
            ۳. پیشنهاد ایجنت تحلیلگر برای کسب درآمد از {meta.shortLabel}
          </h2>
          <Link href="/advisor" className="fin-mini">
            مشورت عمیق با ایجنت CIO
          </Link>
        </header>

        <p className={`note ${analyst.riskGuardianLocked ? 'down' : ''}`} style={{ marginTop: 0, display: 'flex', alignItems: 'center', gap: 8 }}>
          <ShieldAlert size={16} aria-hidden="true" style={{ flex: 'none' }} />
          <span>{analyst.riskGuardianBanner}</span>
        </p>
        <p className="small" style={{ fontWeight: 600 }}>{analyst.headline}</p>

        {/* Actionable Broker Calls (Stocks & Crypto) */}
        {analyst.brokerCalls.length > 0 ? (
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))', gap: 10, marginBottom: 12 }}>
            {analyst.brokerCalls.slice(0, 4).map((c) => (
              <article key={c.id} className="fin-stat" style={{ padding: 12, borderRadius: 12, border: '1px solid var(--line)', display: 'grid', gap: 6 }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                  <strong style={{ fontSize: 13.5 }}>{c.actionLabel}</strong>
                  <span className={`small ${c.side === 'long' ? 'up' : 'down'}`} style={{ fontWeight: 700 }}>
                    اطمینان {fmtInt(c.confidence)}٪
                  </span>
                </div>
                <div className="small num" style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
                  <span>ورود: <b>{fmtPrice(c.entry)}</b> {c.unit}</span>
                  <span className="down">حد ضرر: <b>{fmtPrice(c.stopLoss)}</b></span>
                  <span className="up">هدف ۲: <b>{fmtPrice(c.targets.tp2)}</b></span>
                  {c.leverage > 1 ? <span>اهرم: <b>{fmtInt(c.leverage)}×</b></span> : null}
                </div>
                <small className="muted">
                  پنجره اجرا: {c.sessionWindow} · مبلغ پیشنهادی: {fmtInt(c.tomanEquivalent)} تومان
                  {c.liqPrice ? ` · لیکویید: ${fmtPrice(c.liqPrice)}` : ''}
                </small>
                {c.reasons[0] ? <small>{c.reasons[0]}</small> : null}
              </article>
            ))}
          </div>
        ) : null}

        {/* Sector Income Proposals (All 4 sectors) */}
        {analyst.proposals.length > 0 ? (
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(250px, 1fr))', gap: 10 }}>
            {analyst.proposals.map((p) => (
              <article key={p.id} className="fin-stat" style={{ padding: 12, borderRadius: 12, border: '1px solid var(--line)', display: 'grid', gap: 6 }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                  <strong style={{ fontSize: 13.5 }}>{p.title}</strong>
                  <span className={`small ${p.tone === 'up' ? 'up' : p.tone === 'down' ? 'down' : 'muted'}`} style={{ fontWeight: 700 }}>
                    {p.badge}
                  </span>
                </div>
                <div className="small" style={{ fontWeight: 600 }}>{p.actionText}</div>
                <small className="muted">{p.rationale}</small>
                {p.entryHint ? <small>{p.entryHint}</small> : null}
                {p.riskHint ? <small className="muted">{p.riskHint}</small> : null}
              </article>
            ))}
          </div>
        ) : null}
      </section>

      {/* ── Sections 4 & 5: پیش‌بینی، نمودار قیمت و چارت تحلیلگر (Unified Forecast + Price Chart + Analyst) ── */}
      <section className="panel pad" aria-label={`پیش‌بینی و نمودار ${meta.label}`}>
        <header className="digest-head" style={{ marginBottom: 12, flexWrap: 'wrap', gap: 10 }}>
          <h2 style={{ margin: 0, display: 'inline-flex', alignItems: 'center', gap: 6 }}>
            <LineChart size={18} aria-hidden="true" />
            ۴ و ۵. پیش‌بینی، نمودار قیمت و تحلیلگر تکنیکال ({snap.live.items.find((x) => x.key === selectedAsset)?.label ?? selectedAsset})
          </h2>
          <div className="seg" role="tablist" aria-label="نمای نمودار و پیش‌بینی">
            <button type="button" role="tab" aria-pressed={chartTab === 'forecast'} onClick={() => setChartTab('forecast')}>
              پیش‌بینی سه‌روشی
            </button>
            <button type="button" role="tab" aria-pressed={chartTab === 'price'} onClick={() => setChartTab('price')}>
              نمودار و اندیکاتورها
            </button>
            <button type="button" role="tab" aria-pressed={chartTab === 'analyst'} onClick={() => setChartTab('analyst')}>
              تحلیلگر تکنیکال
            </button>
          </div>
        </header>

        {chartTab === 'forecast' ? (
          <ForecastPanel
            asset={forecastAsset}
            horizon={fH}
            onChange={(nextAsset, nextH) => {
              setSelectedAsset(nextAsset);
              setFH(nextH);
            }}
            ind={ind}
            onInd={setInd}
          />
        ) : null}

        {chartTab === 'price' ? (
          <div style={{ display: 'grid', gap: 10 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
              <div className="seg">
                {TFS.map((t) => (
                  <button key={t.key} type="button" aria-pressed={tf === t.key} onClick={() => setTf(t.key)}>
                    {t.label}
                  </button>
                ))}
              </div>
              <IndicatorChips value={ind} onChange={setInd} />
            </div>
            {chartState === 'loading' ? <div className="chart-host skeleton" /> : null}
            {chartState === 'error' ? <p className="banner warn">{chartErr}</p> : null}
            {chartState === 'ok' && chartData && chartData.points.length >= 2 ? (
              <PriceChart
                points={chartData.points}
                intraday={chartData.resolution === 'intraday'}
                rising={chartData.points[chartData.points.length - 1][1] >= chartData.points[0][1]}
                decimals={chartDecimals}
                lines={chartLines}
              />
            ) : null}
          </div>
        ) : null}

        {chartTab === 'analyst' ? (
          <ChartAnalyst
            asset={meta.analystAssets.includes(selectedAsset) ? selectedAsset : meta.analystAssets[0]}
          />
        ) : null}
      </section>

      {/* ── Section 6: تاریخچه زمانی، ماتریس ۶ افق و ابزارهای ادغام‌شده (Timeline & Merged Tools) ── */}
      <section className="panel pad" aria-label={`تاریخچه زمانی و ابزارهای ${meta.label}`}>
        <header className="digest-head" style={{ marginBottom: 10 }}>
          <h2 style={{ margin: 0, display: 'inline-flex', alignItems: 'center', gap: 6 }}>
            <TrendingUp size={18} aria-hidden="true" />
            ۶. تاریخچه زمانی، افق‌های سناریو و ابزارهای ادغام‌شده
          </h2>
          <span className="muted small">به‌روزرسانی: {timeline.generatedAtJalali}</span>
        </header>

        {timeline.horizons.some((h) => h.basePct !== null || h.buyRisk !== null) ? (
          <div className="table-scroll" style={{ marginBottom: 14 }}>
            <table className="t">
              <thead>
                <tr>
                  <th scope="col">افق زمانی</th>
                  <th scope="col">بدترین سناریو (۵٪)</th>
                  <th scope="col">سناریوی پایه</th>
                  <th scope="col">بهترین سناریو (۹۵٪)</th>
                  <th scope="col">ریسک خرید</th>
                  <th scope="col">شانس رشد</th>
                </tr>
              </thead>
              <tbody>
                {timeline.horizons.map((row) => (
                  <tr key={row.key}>
                    <th scope="row">{row.label}</th>
                    <td className="num down">{row.worstPct !== null ? fmtPct(row.worstPct, 1) : '—'}</td>
                    <td className="num">{row.basePct !== null ? fmtPct(row.basePct, 1) : '—'}</td>
                    <td className="num up">{row.bestPct !== null ? fmtPct(row.bestPct, 1) : '—'}</td>
                    <td className="num">{row.buyRisk !== null ? `${fmtInt(row.buyRisk)}/۱۰۰` : '—'}</td>
                    <td className="num">{row.pUpPct !== null ? `${fmtInt(row.pUpPct)}٪` : '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="muted small">برای این نماد، تاریخچه بلندمدت سناریو پس از تکمیل داده روزانه نمایش داده می‌شود.</p>
        )}

        <div>
          <strong style={{ fontSize: 13, display: 'block', marginBottom: 8 }}>ابزارهای تخصصی ادغام‌شده در بخش {meta.shortLabel}:</strong>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(190px, 1fr))', gap: 8 }}>
            {meta.relatedLinks.map((lnk) => (
              <Link
                key={lnk.href}
                href={lnk.href}
                className="fin-stat"
                style={{ padding: '10px 12px', borderRadius: 12, border: '1px solid var(--line)', textDecoration: 'none', display: 'grid', gap: 3 }}
              >
                <strong style={{ fontSize: 13 }}>{lnk.label}</strong>
                <small className="muted" style={{ fontSize: 11.5 }}>{lnk.hint}</small>
              </Link>
            ))}
          </div>
        </div>

        {(sector === 'stocks' || sector === 'crypto') ? (
          <details style={{ marginTop: 14, paddingTop: 12, borderTop: '1px solid var(--line)' }}>
            <summary style={{ cursor: 'pointer', fontWeight: 700, fontSize: 13.5 }}>
              باز کردن میز کامل کارگزار، ژورنال معاملات مجازی و مدل خودبهینه‌ساز
            </summary>
            <div style={{ marginTop: 12 }}>
              <BrokerDeskView />
            </div>
          </details>
        ) : null}
      </section>
    </div>
  );
}

export default function UnifiedMarketHub() {
  return (
    <WithSnapshot>
      {(snap) => <HubInner snap={snap} />}
    </WithSnapshot>
  );
}
