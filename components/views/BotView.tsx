'use client';
import { sourceBadge, sourceErrorSummary } from '@/lib/sources/status';
import { isoToJalaliLabel } from '@/lib/jalali';
import { api } from '@/lib/api';
import { useState } from 'react';
import { fmtInt } from '@/lib/num';
import { WithSnapshot } from '../SnapshotProvider';
import { AdminActions, PageHead } from '../ui';
import BotControlCenter from '../BotControlCenter';

const age = (s: number | null) => (s === null ? 'هرگز' : s < 90 ? 'همین حالا' : s < 3600 ? `${fmtInt(s / 60)} دقیقه پیش` : s < 86400 ? `${fmtInt(s / 3600)} ساعت پیش` : `${fmtInt(s / 86400)} روز پیش`);

export default function BotView({ botUsername }: { botUsername: string }) {
  const [secret, setSecret] = useState('');
  const [state, setState] = useState<{ busy: boolean; msg: string }>({ busy: false, msg: '' });

  async function send() {
    setState({ busy: true, msg: '' });
    try {
      const res = await fetch(api('/api/telegram/broadcast'), { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-admin-secret': secret }, body: '{}' });
      const j = await res.json();
      if (!res.ok || !j.ok) throw new Error(j.error === 'forbidden' ? 'رمز مدیر اشتباه است.' : j.error || 'ارسال انجام نشد.');
      setState({ busy: false, msg: `ارسال شد: ${j.messages} پیام به ${j.sent} گفتگو${j.failed?.length ? `. ${j.failed.length} مورد ناموفق (${j.failed[0].chat}: ${j.failed[0].error})` : ''}` });
    } catch (e) {
      setState({ busy: false, msg: e instanceof Error ? e.message : 'ارسال انجام نشد.' });
    }
  }

  return (
    <div className="wrap">
      <PageHead title="مرکز ربات‌ها">جلسات معاملاتی، گزارش تلگرام و وضعیت منابع بازار را از اینجا دنبال کنید.</PageHead>
      <BotControlCenter />
      <div className="split">
        <section className="panel pad">
          <h2>دستورهای ربات</h2>
          {botUsername ? (
            <p>
              <a className="btn" href={`https://t.me/${botUsername}`}>باز کردن @{botUsername}</a>
            </p>
          ) : (
            <p className="muted">نام ربات در NEXT_PUBLIC_BOT_USERNAME تنظیم نشده است.</p>
          )}
          <ul className="cmds">
            <li><code>/prices</code> قیمت لحظه‌ای</li>
            <li><code>/scenarios</code> بدترین و بهترین سناریو</li>
            <li><code>/risk</code> ریسک در ۶ افق</li>
            <li><code>/stocks</code> ۱۰ سهم یک‌ماهه</li>
            <li><code>/crypto</code> و <code>/meme</code> فهرست‌های هفتگی</li>
            <li><code>/portfolio</code> سبد متعادل؛ <code>/portfolio_safe</code> و <code>/portfolio_bold</code></li>
            <li><code>/all</code> گزارش کامل</li>
          </ul>
        </section>
        <section className="panel pad">
          <h2>ارسال فوری گزارش</h2>
          <p className="muted">گزارش کامل به کانال و همه مشترکان فرستاده می‌شود.</p>
          <AdminActions>
            <input type="password" placeholder="رمز مدیر (ADMIN_SECRET)" value={secret} onChange={(e) => setSecret(e.target.value)} aria-label="رمز مدیر" />
            <button className="btn" onClick={send} disabled={!secret || state.busy}>
              {state.busy ? 'در حال ارسال…' : 'ارسال به تلگرام'}
            </button>
          </AdminActions>
          {state.msg ? <p className="small" role="status">{state.msg}</p> : null}
        </section>
      </div>

      <WithSnapshot>
        {(snap) => (
          <section className="panel table-scroll" style={{ marginTop: 20 }}>
            <table className="t">
              <caption>وضعیت منابع داده</caption>
              <thead>
                <tr>
                  <th scope="col">منبع</th>
                  <th scope="col">وضعیت</th>
                  <th scope="col">آخرین دریافت موفق</th>
                  <th scope="col">خطا</th>
                </tr>
              </thead>
              <tbody>
                {snap.sources.map((s) => {
                  const badge = sourceBadge(s);
                  return (
                    <tr key={s.name}>
                      <th scope="row" className="sym">
                        {s.label}
                        {s.provider ? <small>{s.provider}</small> : null}
                      </th>
                      <td>
                        <span className={`state-pill ${badge.tone}`}>{badge.label}</span>
                        {s.via === 'ingest' ? <small className="muted"> ارسال از ایران</small> : null}
                      </td>
                      <td className="num">
                        {age(s.ageSec)}
                        {s.dataAsOf ? <div className="muted small">آخرین رکورد {isoToJalaliLabel(s.dataAsOf)}</div> : null}
                      </td>
                      <td className="reasons">{sourceErrorSummary(s.error) ?? ''}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </section>
        )}
      </WithSnapshot>
    </div>
  );
}
