'use client';
import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { ArrowDownRight, ArrowUpRight, BrainCircuit, CalendarClock, LineChart, Play, RefreshCw, ShieldCheck, Sparkles, XCircle } from 'lucide-react';
import { api } from '@/lib/api';
import type { BrokerPayload } from '@/lib/broker-store';
import type { BrokerCall, VirtualTrade } from '@/lib/engine/broker';
import { economyStrategy } from '@/lib/finance/economy';
import { fmtDateTimeFa, fmtInt, fmtPct, fmtPrice, isNum } from '@/lib/num';
import { useFinance } from '../finance/FinanceProvider';
import { useSnapshot } from '../SnapshotProvider';
import { Pct } from '../ui';

type Tab = 'all' | 'crypto' | 'stock' | 'engine';

const CAPITALS = [20_000_000, 50_000_000, 100_000_000, 250_000_000];
const RISKS = [1, 2, 3];

const fmtCallPx = (v: number | null, unit: 'USDT' | 'تومان') => {
  if (!isNum(v) || v <= 0) return '—';
  if (unit === 'تومان') return `${fmtInt(v)} ت`;
  return `${fmtPrice(v)} $`;
};

const WEIGHT_LABELS: { key: keyof BrokerPayload['model']['weights']; label: string }[] = [
  { key: 'trend', label: 'ساختار روند' },
  { key: 'momentum', label: 'مومنتوم' },
  { key: 'rsi', label: 'قدرت نسبی (RSI)' },
  { key: 'volume', label: 'حجم و جریان نقدینگی' },
  { key: 'risk', label: 'نسبت ریسک/ریسک‌گریزی' },
];

const TRADE_STATUS_FA: Record<VirtualTrade['status'], string> = {
  open: 'باز',
  tp2: 'هدف دوم ✓',
  tp3: 'هدف سوم ✓',
  sl: 'حد ضرر',
  liquidated: 'لیکویید',
  expired: 'انقضای افق',
  closed: 'بسته دستی',
};

function CallCard({
  c,
  busy,
  onTake,
}: {
  c: BrokerCall;
  busy: boolean;
  onTake: (callId: string) => void;
}) {
  const isLong = c.side === 'long';
  const chartKey = c.market === 'stock' ? `stock:${c.symbol}` : c.symbol === 'BTC' || c.symbol === 'ETH' ? c.symbol.toLowerCase() : '';
  return (
    <article className={`broker-card ${c.side}`}>
      <header className="broker-card-head">
        <div>
          <span className={`broker-side ${c.side}`}>
            {isLong ? <ArrowUpRight size={15} aria-hidden="true" /> : <ArrowDownRight size={15} aria-hidden="true" />}
            <span>{c.market === 'crypto' ? (isLong ? 'لانگ (خرید)' : 'شورت (فروش تعهدی)') : isLong ? 'خرید بورس' : 'فروش / کاهش وزن'}</span>
          </span>
          <h3>{c.label}</h3>
        </div>
        <div className="broker-conf">
          <span>اطمینان مدل</span>
          <b>{fmtInt(c.confidence)}٪</b>
        </div>
      </header>

      <div className="broker-session">
        <CalendarClock size={14} aria-hidden="true" />
        <span>{c.sessionWindow}</span>
        {c.market === 'crypto' ? <b className="broker-lev">{fmtInt(c.leverage)}× اهرم</b> : <b className="broker-lev">اسپات بورس</b>}
      </div>

      <dl className="broker-levels">
        <div>
          <dt>قیمت ورود</dt>
          <dd className="num">{fmtCallPx(c.entry, c.unit)}</dd>
          <small className="num muted">محدوده: {fmtCallPx(c.entryZone[0], c.unit)} تا {fmtCallPx(c.entryZone[1], c.unit)}</small>
        </div>
        <div>
          <dt>حد ضرر (SL)</dt>
          <dd className="num down">{fmtCallPx(c.stopLoss, c.unit)}</dd>
          {c.liqPrice ? <small className="num muted">لیکویید: {fmtCallPx(c.liqPrice, c.unit)}</small> : <small className="muted">ریسک به بازده ۱:{c.rewardRisk.toLocaleString('fa-IR')}</small>}
        </div>
        <div>
          <dt>اهداف (TP1 / TP2 / TP3)</dt>
          <dd className="num up">{fmtCallPx(c.targets.tp1, c.unit)} · {fmtCallPx(c.targets.tp2, c.unit)}</dd>
          <small className="num muted">هدف ۳: {fmtCallPx(c.targets.tp3, c.unit)}</small>
        </div>
        <div>
          <dt>مبلغ پیشنهادی ورود</dt>
          <dd className="num">
            {c.market === 'crypto' ? `${fmtInt(c.suggestedMarginOrAmount)} تتر` : `${fmtInt(c.tomanEquivalent)} تومان`}
          </dd>
          <small className="num muted">
            {c.market === 'crypto' ? `≈ ${fmtInt(c.tomanEquivalent)} ت · حداکثر ریسک ${fmtInt(c.riskAmount)} $` : `حداکثر ریسک ${fmtInt(c.riskAmount)} تومان`}
          </small>
        </div>
      </dl>

      <ul className="broker-reasons">
        {c.reasons.map((r, i) => (
          <li key={i}>{r}</li>
        ))}
      </ul>

      <footer className="broker-card-foot">
        <button type="button" className="btn" disabled={busy} onClick={() => onTake(c.id)}>
          <Play size={14} aria-hidden="true" />
          <span>تست در معامله مجازی</span>
        </button>
        {chartKey ? (
          <Link href={`/charts?mode=analyst&asset=${encodeURIComponent(chartKey)}`} className="fin-mini">
            <LineChart size={14} aria-hidden="true" />
            <span>نمودار تحلیلگر</span>
          </Link>
        ) : null}
      </footer>
    </article>
  );
}

export default function BrokerDeskView() {
  const { data: book, today, items } = useFinance();
  const { snap } = useSnapshot();
  const defaultCap = (() => {
    if (!book) return 50_000_000;
    const surp = Math.round(economyStrategy(book, items, today, snap?.live).income.deployableSurplusRial / 10);
    return surp >= 10_000_000 ? surp : 50_000_000;
  })();

  const [capital, setCapital] = useState<number>(defaultCap);
  const [capTouched, setCapTouched] = useState(false);
  const [riskPct, setRiskPct] = useState<number>(2);
  const [adminSecret, setAdminSecret] = useState('');
  const [tab, setTab] = useState<Tab>('all');
  const [payload, setPayload] = useState<BrokerPayload | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);

  // Sync capital once book hydrates from localStorage if user has not manually chosen a chip
  useEffect(() => {
    if (!capTouched && book && defaultCap !== capital) {
      setCapital(defaultCap);
    }
  }, [book, defaultCap, capTouched, capital]);

  const load = useCallback(async (cap: number, rsk: number) => {
    setBusy(true);
    setErr(null);
    try {
      const res = await fetch(api(`/api/broker?capital=${cap}&risk=${rsk}`), { cache: 'no-store' });
      const j = await res.json();
      if (!res.ok || j.error) throw new Error(j.error || `HTTP ${res.status}`);
      setPayload(j);
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }, []);

  useEffect(() => {
    void load(capital, riskPct);
  }, [capital, riskPct, load]);

  async function postAction(body: Record<string, unknown>, msg?: string) {
    if (!adminSecret.trim()) {
      setErr('برای ثبت/بستن معامله مجازی و آموزش مدل روی سرور، رمز مدیر (ADMIN_SECRET) را وارد کنید.');
      return;
    }
    setBusy(true);
    setErr(null);
    setNote(null);
    try {
      const res = await fetch(api('/api/broker'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-admin-secret': adminSecret.trim() },
        body: JSON.stringify({ ...body, capitalToman: capital, riskPct }),
      });
      const j = (await res.json()) as BrokerPayload & { error?: string };
      if (!res.ok || j.error) throw new Error(j.error || `HTTP ${res.status}`);
      setPayload(j);
      if (msg) setNote(msg);
      else if (j.newlyClosedCount > 0) setNote(`${fmtInt(j.newlyClosedCount)} معامله مجازی روی قیمت واقعی بسته شد و موتور مدل نسخه ${fmtInt(j.model.version)} را بهینه کرد.`);
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  const desk = payload?.desk;
  const model = payload?.model;
  const trades = payload?.trades ?? [];
  const openTrades = trades.filter((t) => t.status === 'open');
  const closedTrades = trades.filter((t) => t.status !== 'open');

  return (
    <section className="wrap broker-desk" aria-label="دستیار هوشمند کارگزار بورس و کریپتو">
      <div className="broker-hero">
        <div className="broker-hero-main">
          <span className="broker-kicker">
            <BrainCircuit size={16} aria-hidden="true" />
            دستیار کارگزار هوشمند · مدل خودبهینه‌ساز نسخه {model ? fmtInt(model.version) : '۱'}
          </span>
          <h1>الان چی بخرم؟ چی بفروشم؟</h1>
          <p>{desk?.regimeSummary ?? 'در حال تحلیل لحظه‌ای قیمت‌های بورس، کریپتو و محاسبه نقطه ورود، حد ضرر، اهداف و اهرم...'}</p>
        </div>

        <div className="broker-controls">
          <div>
            <span className="broker-ctrl-label">سرمایه مبنای پیشنهاد (تومان)</span>
            <div className="broker-chips">
              {CAPITALS.map((c) => (
                <button key={c} type="button" className={capital === c ? 'on' : ''} onClick={() => { setCapTouched(true); setCapital(c); }}>
                  {fmtInt(c / 1_000_000)} م
                </button>
              ))}
            </div>
          </div>
          <div>
            <span className="broker-ctrl-label">رمز مدیر (فقط برای ثبت/بستن معامله)</span>
            <input
              type="password"
              value={adminSecret}
              onChange={(e) => setAdminSecret(e.target.value)}
              placeholder="ADMIN_SECRET"
              autoComplete="off"
              style={{ maxWidth: 180, fontSize: 12, padding: '6px 10px', borderRadius: 10 }}
            />
          </div>
          <div>
            <span className="broker-ctrl-label">حداکثر ریسک هر معامله</span>
            <div className="broker-chips">
              {RISKS.map((r) => (
                <button key={r} type="button" className={riskPct === r ? 'on' : ''} onClick={() => setRiskPct(r)}>
                  {fmtInt(r)}٪
                </button>
              ))}
            </div>
          </div>
        </div>
      </div>

      {desk?.topPick ? (
        <div className="broker-top-banner">
          <Sparkles size={18} aria-hidden="true" />
          <div>
            <b>اولویت شماره ۱ الان: {desk.topPick.actionLabel}</b>
            <span>
              ورود {fmtCallPx(desk.topPick.entry, desk.topPick.unit)} · حد ضرر {fmtCallPx(desk.topPick.stopLoss, desk.topPick.unit)} · هدف {fmtCallPx(desk.topPick.targets.tp2, desk.topPick.unit)} ·{' '}
              {desk.topPick.sessionWindow}
            </span>
          </div>
          <button type="button" className="btn" disabled={busy} onClick={() => postAction({ action: 'take', callId: desk.topPick!.id }, `معامله مجازی ${desk.topPick!.symbol} ثبت شد.`)}>
            ثبت تست مجازی
          </button>
        </div>
      ) : null}

      <div className="broker-tabs-row">
        <div className="broker-tabs" role="tablist" aria-label="بخش‌های میز کارگزار">
          <button type="button" role="tab" aria-selected={tab === 'all'} onClick={() => setTab('all')}>همه پیشنهادها</button>
          <button type="button" role="tab" aria-selected={tab === 'crypto'} onClick={() => setTab('crypto')}>کریپتو و فیوچرز ({fmtInt(desk?.cryptoCalls.length ?? 0)})</button>
          <button type="button" role="tab" aria-selected={tab === 'stock'} onClick={() => setTab('stock')}>بورس ایران ({fmtInt(desk?.stockCalls.length ?? 0)})</button>
          <button type="button" role="tab" aria-selected={tab === 'engine'} onClick={() => setTab('engine')}>موتور خودآزما ({fmtInt(openTrades.length)} باز)</button>
        </div>
        <button
          type="button"
          className="fin-mini"
          disabled={busy}
          onClick={() => postAction({ action: 'tick' }, 'ارزیابی قیمت‌های واقعی و به‌روزرسانی موتور تحلیلگر انجام شد.')}
        >
          <RefreshCw size={14} className={busy ? 'spin' : ''} aria-hidden="true" />
          <span>تست روی قیمت واقعی و خودبهینه‌سازی</span>
        </button>
      </div>

      {err ? <p className="fin-err" role="alert">{err}</p> : null}
      {note ? <p className="fin-ok" role="status">{note}</p> : null}

      {tab === 'all' || tab === 'crypto' ? (
        <div className="broker-section">
          <div className="broker-section-head">
            <h2>پیشنهادهای رمزارز و فیوچرز (لانگ / شورت)</h2>
            <Link href="/futures">ماشین‌حساب دقیق فیوچرز ←</Link>
          </div>
          {desk?.cryptoCalls.length ? (
            <div className="broker-grid">
              {(tab === 'all' ? desk.cryptoCalls.slice(0, 4) : desk.cryptoCalls).map((c) => (
                <CallCard key={c.id} c={c} busy={busy} onTake={(id) => postAction({ action: 'take', callId: id }, `معامله مجازی ${c.symbol} ثبت شد.`)} />
              ))}
            </div>
          ) : (
            <p className="muted">در حال دریافت سیگنال‌های رمزارز...</p>
          )}
        </div>
      ) : null}

      {tab === 'all' || tab === 'stock' ? (
        <div className="broker-section">
          <div className="broker-section-head">
            <h2>پیشنهادهای بورس ایران (جلسه پیش‌رو)</h2>
            <Link href="/stocks">فهرست کامل نمادها ←</Link>
          </div>
          {desk?.stockCalls.length ? (
            <div className="broker-grid">
              {(tab === 'all' ? desk.stockCalls.slice(0, 4) : desk.stockCalls).map((c) => (
                <CallCard key={c.id} c={c} busy={busy} onTake={(id) => postAction({ action: 'take', callId: id }, `معامله مجازی ${c.symbol} ثبت شد.`)} />
              ))}
            </div>
          ) : (
            <p className="muted">{snap?.stocks.note ?? 'در حال دریافت داده‌های بورس...'}</p>
          )}
        </div>
      ) : null}

      {tab === 'engine' || tab === 'all' ? (
        <div className="broker-self-test">
          <div className="broker-section-head">
            <h2>
              <ShieldCheck size={18} aria-hidden="true" />
              موتور تحلیلگر خودآزما و خودبهینه‌ساز (روی قیمت واقعی)
            </h2>
            {model ? <span className="muted small">نسخه مدل: {fmtInt(model.version)} · حداقل اطمینان: {fmtInt(model.minConfidence)}٪ · سقف اهرم: {fmtInt(model.maxLeverageCap)}×</span> : null}
          </div>

          {model ? (
            <div className="broker-model-grid">
              <dl className="broker-kpis">
                <div>
                  <dt>معاملات ارزیابی‌شده</dt>
                  <dd className="num">{fmtInt(model.stats.totalEvaluated)}</dd>
                </div>
                <div>
                  <dt>نرخ برد کل</dt>
                  <dd className="num">{fmtInt(model.stats.winRatePct)}٪</dd>
                </div>
                <div>
                  <dt>میانگین بازده (ROE)</dt>
                  <dd className={model.stats.avgRoePct >= 0 ? 'up' : 'down'}><Pct v={model.stats.avgRoePct} digits={1} /></dd>
                </div>
                <div>
                  <dt>ضریب سود (PF)</dt>
                  <dd className="num">{model.stats.profitFactor !== null ? model.stats.profitFactor.toLocaleString('fa-IR') : '—'}</dd>
                </div>
              </dl>

              <div className="broker-weights">
                <b>وزن‌های تطبیقی موتور تحلیلگر</b>
                <ul>
                  {WEIGHT_LABELS.map(({ key, label }) => {
                    const w = model.weights[key];
                    const pct = Math.round(((w - 0.5) / 1.3) * 100);
                    return (
                      <li key={key}>
                        <span>{label}</span>
                        <div className="broker-wbar"><i style={{ width: `${Math.max(8, Math.min(100, pct))}%` }} /></div>
                        <small className="num">{w.toLocaleString('fa-IR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</small>
                      </li>
                    );
                  })}
                </ul>
              </div>
            </div>
          ) : null}

          <div className="broker-trades-cols">
            <div>
              <h3>معاملات مجازی باز ({fmtInt(openTrades.length)})</h3>
              {openTrades.length ? (
                <ul className="broker-trade-list">
                  {openTrades.slice(0, 8).map((t) => (
                    <li key={t.id}>
                      <div>
                        <b>{t.symbol} · {t.side === 'long' ? 'خرید/لانگ' : 'فروش/شورت'} {t.leverage > 1 ? `${fmtInt(t.leverage)}×` : ''}</b>
                        <small className="num">ورود {fmtCallPx(t.entry, t.unit)} → اکنون {fmtCallPx(t.currentPrice, t.unit)}</small>
                      </div>
                      <div className="broker-trade-right">
                        <span className={t.roePct >= 0 ? 'up' : 'down'}><Pct v={t.roePct} digits={2} /></span>
                        <button type="button" className="fin-mini ghost" disabled={busy} onClick={() => postAction({ action: 'close', id: t.id })}>
                          <XCircle size={13} aria-hidden="true" />
                          بستن
                        </button>
                      </div>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="muted small">فعلاً معامله مجازی بازی ثبت نشده؛ روی دکمه «تست در معامله مجازی» کلیک کنید یا خودبهینه‌سازی را بزنید.</p>
              )}
            </div>

            <div>
              <h3>گزارش خودبهینه‌سازی و معاملات بسته‌شده</h3>
              {model?.journal.length ? (
                <ul className="broker-journal">
                  {model.journal.slice(0, 5).map((j, i) => (
                    <li key={i}>
                      <small>{fmtDateTimeFa(j.at)} · v{fmtInt(j.fromVersion)}→v{fmtInt(j.toVersion)}</small>
                      <p>{j.summary}</p>
                    </li>
                  ))}
                </ul>
              ) : null}
              {closedTrades.length ? (
                <ul className="broker-trade-list closed">
                  {closedTrades.slice(0, 5).map((t) => (
                    <li key={t.id}>
                      <div>
                        <b>{t.symbol} ({TRADE_STATUS_FA[t.status]})</b>
                        <small className="num">ورود {fmtCallPx(t.entry, t.unit)} → خروج {fmtCallPx(t.exitPrice, t.unit)}</small>
                      </div>
                      <span className={t.roePct >= 0 ? 'up' : 'down'}><Pct v={t.roePct} digits={2} /></span>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="muted small">با بسته شدن اولین معاملات مجازی روی قیمت واقعی، گزارش یادگیری موتور این‌جا ثبت می‌شود.</p>
              )}
            </div>
          </div>
        </div>
      ) : null}
    </section>
  );
}
