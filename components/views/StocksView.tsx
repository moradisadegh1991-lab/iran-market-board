'use client';
import Link from 'next/link';
import { useState } from 'react';
import { fmtInt, fmtNum, isNum } from '@/lib/num';
import { isoToJalaliLabel } from '@/lib/jalali';
import type { StockOpportunity, StockRow } from '@/lib/types';
import { WithSnapshot } from '../SnapshotProvider';
import { Chips, Empty, FilterBar, PageHead, Pct, Search, Select, Toggle } from '../ui';

type Sort = 'score' | 'r20' | 'r60' | 'today' | 'risk' | 'pe';
const SORTS: { key: Sort; label: string }[] = [
  { key: 'score', label: 'امتیاز غربال' },
  { key: 'r20', label: 'بازده ۲۰ روز' },
  { key: 'r60', label: 'بازده ۶۰ روز' },
  { key: 'today', label: 'تغییر امروز' },
  { key: 'risk', label: 'کم‌ریسک‌ترین در ماه' },
  { key: 'pe', label: 'کمترین P/E' },
];
const val = (x: number | null, dflt: number) => (isNum(x) ? x : dflt);
const sorter: Record<Sort, (a: StockRow, b: StockRow) => number> = {
  score: (a, b) => b.score - a.score,
  r20: (a, b) => val(b.r20, -1e9) - val(a.r20, -1e9),
  r60: (a, b) => val(b.r60, -1e9) - val(a.r60, -1e9),
  today: (a, b) => val(b.chgToday, -1e9) - val(a.chgToday, -1e9),
  risk: (a, b) => val(a.riskMonth, 999) - val(b.riskMonth, 999),
  pe: (a, b) => val(a.pe && a.pe > 0 ? a.pe : null, 1e9) - val(b.pe && b.pe > 0 ? b.pe : null, 1e9),
};

function QueueScreen({ opportunities, generatedAt }: { opportunities: StockOpportunity[]; generatedAt: string }) {
  const [query, setQuery] = useState('');
  const [queueOnly, setQueueOnly] = useState(false);
  const [week, setWeek] = useState('all');
  const [low, setLow] = useState('all');
  const queueAvailable = Date.now() - Date.parse(generatedAt) < 2 * 60_000;
  const eligible = opportunities
    .filter((row) => !query.trim() || row.symbol.includes(query.trim()) || row.name.includes(query.trim()))
    .filter((row) => !queueOnly || (queueAvailable && row.sellQueue === true))
    .filter((row) => week === 'all' || (isNum(row.weekPct) && (week === 'down' ? row.weekPct < 0 : row.weekPct > 0)))
    .filter((row) => low === 'all' || (isNum(row.yearLowPct) && row.yearLowPct <= Number(low)))
    .sort((a, b) => val(a.yearLowPct, Infinity) - val(b.yearLowPct, Infinity) || a.symbol.localeCompare(b.symbol, 'fa'));
  const pct = (value: number | null) => isNum(value) ? <Pct v={value} /> : 'ناموجود';

  const weeklyView = (row: StockOpportunity) => {
    if (!queueAvailable || !row.weeklyAction) return 'ناموجود';
    return { entry: 'بررسی ورود', exit: 'بررسی کاهش موقعیت', wait: 'صبر' }[row.weeklyAction];
  };

  return (
    <section className="panel pad" aria-labelledby="queue-screen">
      <header className="digest-head"><h2 id="queue-screen">غربال صف فروش و کف یک‌ساله</h2></header>
      <p className="small muted">صف فروش بر اساس دفتر سفارش در ساعت بازار است. بازده هفتگی از پنج جلسه و فاصلهٔ کف از آخرین قیمت پایانی تعدیل‌شده حساب می‌شود.</p>
      <FilterBar>
        <Search value={query} onChange={setQuery} placeholder="جست‌وجو در غربال صف فروش" />
        <Toggle checked={queueOnly} onChange={setQueueOnly}>فقط صف فروش</Toggle>
        <Select label="بازده هفتگی" value={week} onChange={setWeek} options={[
          { key: 'all', label: 'همه' }, { key: 'down', label: 'منفی' }, { key: 'up', label: 'مثبت' },
        ]} />
        <Select label="فاصله از کف" value={low} onChange={setLow} options={[
          { key: 'all', label: 'همه' }, { key: '5', label: 'تا ۵٪' }, { key: '10', label: 'تا ۱۰٪' }, { key: '20', label: 'تا ۲۰٪' },
        ]} />
      </FilterBar>
      <p className="small muted">نظر هفتگی با فرض هزینهٔ ۰٫۶٪ در هر طرف و مقایسه با نگهداری محاسبه می‌شود. این ارزیابی به تاریخچهٔ تعدیل‌شده، دست‌کم ۱۲ دورهٔ مشابه و دفتر سفارش تازه با خریدار و فروشنده نیاز دارد.</p>
      {!queueAvailable || !opportunities.some((row) => row.sellQueue !== null) ? (
        <p className="small muted">دفتر سفارش تازه در دسترس نیست.</p>
      ) : null}
      {!opportunities.some((row) => row.yearLowPct !== null) ? (
        <p className="small muted">تاریخچهٔ تعدیل‌شدهٔ یک‌ساله برای نمادهای دریافتی در دسترس نیست.</p>
      ) : null}
      {!eligible.length ? <Empty>نمادی با این فیلترها پیدا نشد.</Empty> : (
        <div className="table-scroll">
          {eligible.length > 25 ? <p className="small muted">نمایش ۲۵ از {fmtInt(eligible.length)} نماد</p> : null}
          <table className="t sticky-first">
            <thead><tr><th scope="col">نماد</th><th scope="col">صف فروش</th><th scope="col">نظر هفتگی</th><th scope="col">۵ جلسه</th><th scope="col">فاصله از کف</th><th scope="col">تاریخ پایانی</th></tr></thead>
            <tbody>{eligible.slice(0, 25).map((row) => (
              <tr key={row.symbol}>
                <th scope="row" className="sym">{row.symbol}<small>{row.name}</small></th>
                <td>{!queueAvailable || row.sellQueue === null ? 'ناموجود' : row.sellQueue ? 'دارد' : 'ندارد'}</td>
                <td>{weeklyView(row)}</td>
                <td>{pct(row.weekPct)}</td>
                <td>{pct(row.yearLowPct)}</td>
                <td>{row.adjustedAsOf ? isoToJalaliLabel(row.adjustedAsOf) : 'ناموجود'}</td>
              </tr>
            ))}</tbody>
          </table>
        </div>
      )}
    </section>
  );
}

export default function StocksView() {
  const [q, setQ] = useState('');
  const [sector, setSector] = useState('all');
  const [sort, setSort] = useState<Sort>('score');
  const [clean, setClean] = useState(false);
  const [limit, setLimit] = useState<'10' | '25'>('10');

  return (
    <div className="wrap">
      <PageHead title="بورس و فرابورس: مستعد رشد در یک ماه">قدرت نسبی به شاخص، جهش ارزش معاملات، نزدیکی به سقف ۶۰ روزه، روند میانگین‌ها و ورود پول حقیقی. نمادهای زیان‌ده، اشباع خرید و صف خرید امتیاز منفی می‌گیرند.</PageHead>
      <WithSnapshot>
        {(snap) => {
          const all = snap.stocks.rows;
          const sectors = [...new Set(all.map((r) => r.sector).filter((s): s is string => !!s))].sort((a, b) => a.localeCompare(b, 'fa'));
          const term = q.trim();
          const rows = all
            .filter((r) => !term || r.symbol.includes(term) || r.name.includes(term))
            .filter((r) => sector === 'all' || r.sector === sector)
            .filter((r) => !clean || r.flags.length === 0)
            .sort(sorter[sort])
            .slice(0, Number(limit));
          const tse = snap.scenarios.assets.find((a) => a.key === 'tse');
          return (
            <>
              <QueueScreen opportunities={snap.stocks.opportunities ?? []} generatedAt={snap.generatedAt} />
              {snap.stocks.mode !== 'history' ? <p className="banner">{snap.stocks.note}</p> : null}
              {tse?.rows.m1 ? (
                <p className="banner info">
                  شاخص کل در یک ماه آینده با احتمال ۹۰٪ بین <bdi className="num">{fmtInt(tse.rows.m1.worst)}</bdi> و <bdi className="num">{fmtInt(tse.rows.m1.best)}</bdi> است.{' '}
                  <Link href="/scenarios#s-tse">دلایل و افق‌های دیگر</Link>
                </p>
              ) : null}
              <FilterBar>
                <Search value={q} onChange={setQ} placeholder="جست‌وجوی نماد یا نام شرکت" />
                {sectors.length > 1 ? <Select label="صنعت" value={sector} onChange={setSector} options={[{ key: 'all', label: 'همه صنایع' }, ...sectors.map((s) => ({ key: s, label: s }))]} /> : null}
                <Select label="مرتب‌سازی" value={sort} onChange={setSort} options={SORTS} />
                <Chips label="تعداد" value={limit} onChange={setLimit} options={[{ key: '10', label: '۱۰ ردیف' }, { key: '25', label: '۲۵ ردیف' }]} />
                <Toggle checked={clean} onChange={setClean}>
                  بدون هشدار (صف، اشباع، زیان)
                </Toggle>
              </FilterBar>
              <div className="panel table-scroll">
                {rows.length === 0 ? (
                  <Empty>{all.length ? 'هیچ نمادی با این فیلترها پیدا نشد. جست‌وجو یا فیلتر را تغییر دهید.' : snap.stocks.note}</Empty>
                ) : (
                  <table className="t sticky-first">
                    <thead>
                      <tr>
                        <th scope="col">نماد</th>
                        <th scope="col">قیمت (ریال)</th>
                        <th scope="col">امروز</th>
                        <th scope="col">۲۰ روز</th>
                        <th scope="col">۶۰ روز</th>
                        <th scope="col">جهش حجم</th>
                        <th scope="col">P/E</th>
                        <th scope="col">امتیاز</th>
                        <th scope="col">ریسک ماه</th>
                        <th scope="col">دلایل و هشدارها</th>
                      </tr>
                    </thead>
                    <tbody>
                      {rows.map((r) => (
                        <tr key={r.symbol}>
                          <th scope="row" className="sym">
                            <span className="rank num">{fmtInt(r.rank)}</span> {r.symbol}
                            <small>{r.name}{r.sector ? `، ${r.sector}` : ''}</small>
                          </th>
                          <td className="num">{fmtInt(r.price)}</td>
                          <td><Pct v={r.chgToday} /></td>
                          <td><Pct v={r.r20} digits={0} /></td>
                          <td><Pct v={r.r60} digits={0} /></td>
                          <td className="num">{isNum(r.volSurge) ? `×${fmtNum(r.volSurge, 1)}` : '—'}</td>
                          <td className="num">{isNum(r.pe) ? fmtNum(r.pe, 1) : '—'}</td>
                          <td>
                            <span className="scorebar num">
                              <span className="bar"><b style={{ width: `${r.score}%` }} /></span>
                              {fmtInt(r.score)}
                            </span>
                          </td>
                          <td className="num">{fmtInt(r.riskMonth)}</td>
                          <td className="reasons">
                            {r.flags.map((f) => (
                              <span className="flag" key={f}>{f}</span>
                            ))}
                            {r.reasons.join('؛ ')}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </div>
            </>
          );
        }}
      </WithSnapshot>
    </div>
  );
}
