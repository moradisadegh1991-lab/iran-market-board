'use client';
import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import { HORIZONS, riskLevel } from '@/lib/engine/risk';
import { fmtDateTimeFa, fmtInt, fmtPct, fmtPrice, isNum } from '@/lib/num';
import { isoToJalaliLabel } from '@/lib/jalali';
import type { MarketAnalysis, Snapshot } from '@/lib/types';
import { WithSnapshot } from '../SnapshotProvider';
import RollingNumber from '../RollingNumber';
import Sparkline from '../Sparkline';
import TradingHubNav from './TradingHubNav';
import BrokerDeskView from './BrokerDeskView';
import { Pct } from '../ui';

const UNIT: Record<string, string> = { toman: 'تومان', usd: 'دلار', point: 'واحد' };
/** The three rates people actually open this page for — given the large treatment, first row. */
const LEAD = new Set(['usd', 'coin', 'g18']);
/** Board reading order: the lead trio, then the rest as listed, with not-yet-priced rows last
 *  so a missing feed leaves a gap at the end instead of a hole in the middle. */
const ORDER = ['usd', 'coin', 'g18', 'usdt', 'nim', 'rob', 'silver', 'ons', 'silverOns', 'tse', 'btc', 'eth', 'oilBrent', 'dxy'];
function boardOrder(items: Snapshot['live']['items']) {
  const rank = (k: string) => (ORDER.indexOf(k) < 0 ? ORDER.length : ORDER.indexOf(k));
  return [...items].sort((a, b) => {
    const aDead = !isNum(a.price) ? 1 : 0;
    const bDead = !isNum(b.price) ? 1 : 0;
    return aDead - bDead || rank(a.key) - rank(b.key);
  });
}

function Board({ snap }: { snap: Snapshot }) {
  const prev = useRef<Record<string, number | null>>({});
  const [flash, setFlash] = useState<Record<string, string>>({});
  useEffect(() => {
    const next: Record<string, string> = {};
    for (const it of snap.live.items) {
      const before = prev.current[it.key];
      if (isNum(before) && isNum(it.price) && before !== it.price) next[it.key] = it.price > before ? 'flash-up' : 'flash-down';
      prev.current[it.key] = it.price;
    }
    if (Object.keys(next).length) {
      setFlash(next);
      const t = setTimeout(() => setFlash({}), 900);
      return () => clearTimeout(t);
    }
  }, [snap]);
  return (
    <section className="board" aria-label="قیمت‌های لحظه‌ای">
      <div className="wrap">
        <div className="board-grid">
          {boardOrder(snap.live.items).map((it) => {
            const dir = !isNum(it.changePct) || it.changePct === 0 ? '' : it.changePct > 0 ? 'up' : 'down';
            const dead = !isNum(it.price);
            return (
            <Link
              href={`/charts?asset=${it.key}`}
              className={`rate${LEAD.has(it.key) ? ' lead' : ''}${dead ? ' dead' : ''}`}
              key={it.key}
            >
              <span className="rate-label">{it.label}</span>
              <span className={`rate-price num ${flash[it.key] ?? ''}`}>
                {dead ? <span className="rate-wait">در انتظار داده</span> : <RollingNumber text={fmtPrice(it.price)} />}
                {dead ? null : <small>{UNIT[it.unit]}</small>}
              </span>
              <span className="rate-meta">
                <span className={`rate-chg num ${dir}`}>
                  {isNum(it.changePct) ? `${it.changePct > 0 ? '▲' : it.changePct < 0 ? '▼' : ''} ${fmtPct(it.changePct)}` : ''}
                </span>
                {it.spark?.length ? (
                  <span className="rate-spark">
                    <Sparkline
                      data={it.spark}
                      width={LEAD.has(it.key) ? 110 : 76}
                      height={22}
                      label="روند سه ماه اخیر"
                      color="rgba(190, 208, 240, 0.75)"
                    />
                  </span>
                ) : null}
                <span className="rate-note">{it.note ?? ''}</span>
              </span>
            </Link>
            );
          })}
        </div>
      </div>
    </section>
  );
}

/**
 * Which of these actually buys a gram of gold for the least money.
 *
 * The board answers "what does each cost", which is the wrong question: a quarter coin has the
 * smallest price tag on the page and is usually the dearest gold on it. Dividing each instrument
 * by the pure metal it holds is the only way to line them up, and the spread between the cheapest
 * and dearest route is regularly several percent — larger than most of the moves people watch
 * the board for.
 */
function GoldRoutes({ snap }: { snap: Snapshot }) {
  const routes = snap.live.goldRoutes ?? [];
  if (routes.length < 2) return null;
  const worst = routes[routes.length - 1];
  // The bar measures the gap to the cheapest route, not the absolute price. Drawn from zero the
  // four bars are all ~95% full and the 9% that actually matters is invisible.
  const maxGap = Math.max(0.01, worst.vsBestPct);
  return (
    <section className="panel pad gold-routes">
      <header className="digest-head">
        <h2>ارزان‌ترین راه خرید طلا</h2>
        <Link href="/scenarios">سناریوی هرکدام</Link>
      </header>
      <p className="muted small">
        قیمت هر کدام تقسیم بر طلای خالصی که دارد — تنها مقایسه‌ای که معنا دارد. طول نوار یعنی چقدر از ارزان‌ترین
        گزینه گران‌تر است. کارمزد و اجرت خرید در این عدد نیست.
      </p>
      <ul className="routes">
        {routes.map((r, i) => (
          <li key={r.key} className={i === 0 ? 'best' : ''}>
            <span className="rt-name">
              {r.label}
              {i === 0 ? <b className="rt-tag">ارزان‌ترین</b> : null}
            </span>
            <span className="rt-val num">
              {fmtInt(r.tomanPerGram)}
              <small> تومان/گرم</small>
            </span>
            <span className={`rt-gap num ${i === 0 ? 'up' : 'down'}`}>{i === 0 ? '—' : `+${fmtPct(r.vsBestPct, 1, false)}`}</span>
            <span className="rt-bar" aria-hidden="true">
              <span style={{ width: `${(r.vsBestPct / maxGap) * 100}%` }} />
            </span>
          </li>
        ))}
      </ul>
      {worst.vsBestPct > 1 ? (
        <p className="small">
          همین حالا {worst.label} برای هر گرم طلا {fmtPct(worst.vsBestPct, 1, false)} گران‌تر از {routes[0].label} تمام می‌شود.
        </p>
      ) : null}
    </section>
  );
}

function MarketComparison({ analysis }: { analysis: MarketAnalysis }) {
  const price = (value: number | null) => isNum(value) ? fmtPrice(value) : 'ناموجود';
  const pct = (value: number | null) => isNum(value) ? <Pct v={value} /> : 'ناموجود';
  return (
    <section className="panel pad" aria-labelledby="metal-comparison">
      <header className="digest-head">
        <h2 id="metal-comparison">ارزش فلز و حباب بازار</h2>
      </header>
      <div className="table-scroll">
        <table className="t sticky-first">
          <thead>
            <tr>
              <th scope="col">دارایی</th><th scope="col">بازار (تومان)</th>
              <th scope="col">ارزش فلز (تومان)</th><th scope="col">حباب</th>
            </tr>
          </thead>
          <tbody>
            {analysis.metals.map((row) => (
              <tr key={row.key}>
                <th scope="row"><Link href={`/charts?asset=${row.key}`}>{row.label}</Link></th>
                <td className="num">{price(row.marketToman)}</td>
                <td className="num">{price(row.intrinsicToman)}</td>
                <td>{pct(row.premiumPct)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <details>
        <summary>سهم دلار، اونس و حباب در تغییر قیمت</summary>
        <p className="small muted">از آخرین تاریخ ثبت مشترک هر دارایی. سهم‌ها با بازده لگاریتمی محاسبه شده‌اند و جمع آن‌ها برابر بازده لگاریتمی بازار است.</p>
        <div className="table-scroll">
          <table className="t sticky-first">
            <thead><tr><th scope="col">دارایی</th><th scope="col">تاریخ مبنا</th><th scope="col">دلار</th><th scope="col">اونس</th><th scope="col">حباب</th><th scope="col">بازار</th></tr></thead>
            <tbody>{analysis.metals.map(({ key, label, drivers }) => (
              <tr key={key}>
                <th scope="row">{label}</th>
                <td>{drivers ? isoToJalaliLabel(drivers.date) : 'ناموجود'}</td>
                <td>{pct(drivers?.dollarLogPct ?? null)}</td>
                <td>{pct(drivers?.ounceLogPct ?? null)}</td>
                <td>{pct(drivers?.premiumLogPct ?? null)}</td>
                <td>{pct(drivers?.marketLogPct ?? null)}</td>
              </tr>
            ))}</tbody>
          </table>
        </div>
      </details>
      <p className="small muted">
        دریافت داده: {analysis.sources.filter((source) => source.label !== (analysis.cryptoVenue ?? 'نوبیتکس')).map((source) =>
          `${source.label} ${source.receivedAt ? fmtDateTimeFa(source.receivedAt) : 'ناموجود'}${source.receivedAt && !source.recent ? ' (قدیمی)' : ''}`
        ).join(' · ')}
      </p>
    </section>
  );
}

function CryptoPairComparison({ analysis }: { analysis: MarketAnalysis }) {
  const venue = analysis.cryptoVenue ?? (analysis.sources.some((item) => item.label === 'نوبیتکس') ? 'نوبیتکس' : null);
  const source = analysis.sources.find((item) => item.label === venue);
  return (
    <section className="panel pad" aria-labelledby="crypto-comparison">
      <header className="digest-head"><h2 id="crypto-comparison">مقایسهٔ بازار تومانی و تتری</h2><Link href="/crypto">بازار کریپتو</Link></header>
      <p className="small muted">معادل تومانی از قیمت جفت تتری و نرخ تتر همان صرافی محاسبه می‌شود. اختلاف بر اساس آخرین معامله‌ها و پیش از هزینهٔ معامله است.</p>
      <div className="table-scroll">
        <table className="t sticky-first">
          <thead><tr><th scope="col">دارایی</th><th scope="col">بازار (تومان)</th><th scope="col">معادل تتری (تومان)</th><th scope="col">اختلاف</th></tr></thead>
          <tbody>{analysis.crypto.map((row) => (
            <tr key={row.key}>
              <th scope="row">{row.key === 'btc' ? 'بیت‌کوین' : 'اتریوم'}</th>
              <td className="num">{isNum(row.marketToman) ? fmtPrice(row.marketToman) : 'ناموجود'}</td>
              <td className="num">{isNum(row.referenceToman) ? fmtPrice(row.referenceToman) : 'ناموجود'}</td>
              <td>{isNum(row.premiumPct) ? <Pct v={row.premiumPct} /> : 'ناموجود'}</td>
            </tr>
          ))}</tbody>
        </table>
      </div>
      <p className="small muted">منبع {venue ?? 'ناموجود'}: {source?.receivedAt ? fmtDateTimeFa(source.receivedAt) : 'ناموجود'}{source?.receivedAt && !source.recent ? ' (قدیمی)' : ''}</p>
    </section>
  );
}

function Digest({ snap }: { snap: Snapshot }) {
  const core = snap.scenarios.assets.filter((a) => a.group !== 'alt' && a.rows.m1);
  const maxAbs = Math.max(1, ...core.map((a) => Math.max(-a.rows.m1!.worstPct, a.rows.m1!.bestPct)));
  const alerts = snap.risk
    .filter((a) => !a.hidden)
    .flatMap((a) => HORIZONS.slice(0, 3).map((h) => ({ a, h, r: a.horizons[h.key] })))
    .filter((x) => x.r && x.r.buy >= 65)
    .sort((x, y) => y.r!.buy - x.r!.buy)
    .slice(0, 5);
  return (
    <div className="wrap digest">
      <section className="panel pad digest-scn">
        <header className="digest-head">
          <h2>یک ماه آینده: بدترین و بهترین حالت</h2>
          <Link href="/scenarios">همه افق‌ها و دلایل</Link>
        </header>
        <ul className="mini-ladder">
          {core.map((a) => {
            const r = a.rows.m1!;
            return (
              <li key={a.key}>
                <span className="ml-name">{a.label}</span>
                <span className="ml-val down num">{fmtPct(r.worstPct, 0)}</span>
                <span className="ml-bar" dir="ltr" aria-hidden="true">
                  <span className="wing loss" style={{ right: '50%', width: `${(-r.worstPct / maxAbs) * 50}%` }} />
                  <span className="wing gain" style={{ left: '50%', width: `${(r.bestPct / maxAbs) * 50}%` }} />
                  <span className="zero" />
                </span>
                <span className="ml-val up num">{fmtPct(r.bestPct, 0)}</span>
              </li>
            );
          })}
        </ul>
      </section>

      {snap.live.analysis ? <MarketComparison analysis={snap.live.analysis} /> : null}
      <GoldRoutes snap={snap} />
      {snap.live.analysis ? <CryptoPairComparison analysis={snap.live.analysis} /> : null}

      <section className="panel pad">
        <header className="digest-head">
          <h2>ریسک خرید بالا در کوتاه‌مدت</h2>
          <Link href="/risk">جدول کامل ریسک</Link>
        </header>
        {alerts.length ? (
          <ul className="list">
            {alerts.map(({ a, h, r }) => (
              <li key={`${a.key}-${h.key}`}>
                <span>
                  {a.label}، {h.label}
                </span>
                <span className={`rc-inline lv${riskLevel(r!.buy)} num`}>{fmtInt(r!.buy)}</span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="muted">در افق‌های روزانه تا ماهانه، هیچ دارایی ریسک خرید بالای ۶۵ ندارد.</p>
        )}
      </section>

      <section className="panel pad">
        <header className="digest-head">
          <h2>سهم‌های برتر ماه</h2>
          <Link href="/stocks">همه نمادها</Link>
        </header>
        {snap.stocks.rows.length ? (
          <ol className="list">
            {snap.stocks.rows.slice(0, 5).map((r) => (
              <li key={r.symbol}>
                <span>
                  <b>{r.symbol}</b> <small className="muted">{r.name}</small>
                </span>
                <Pct v={r.r20 ?? r.chgToday} digits={0} />
              </li>
            ))}
          </ol>
        ) : (
          <p className="muted">{snap.stocks.note}</p>
        )}
      </section>

      <section className="panel pad">
        <header className="digest-head">
          <h2>کوین‌های برتر هفته</h2>
          <Link href="/crypto">همه کوین‌ها</Link>
        </header>
        <ol className="list">
          {snap.crypto.coins.slice(0, 5).map((c) => (
            <li key={c.id}>
              <span>
                <b>{c.symbol}</b> <small className="muted">{c.name}</small>
              </span>
              <Pct v={c.m7} digits={0} />
            </li>
          ))}
        </ol>
      </section>
    </div>
  );
}

export default function OverviewView() {
  return (
    <WithSnapshot>
      {(snap) => (
        <>
          <div className="wrap">
            <TradingHubNav />
          </div>
          <BrokerDeskView />
          <Board snap={snap} />
          <p className="wrap"><Link href="/growth">دیده‌بان روزانهٔ شروع رشد سهام و رمزارز ←</Link></p>
          <Digest snap={snap} />
        </>
      )}
    </WithSnapshot>
  );
}
