'use client';
import { sourceBadge, sourceErrorSummary } from '@/lib/sources/status';
import { isoToJalaliLabel } from '@/lib/jalali';
import { api } from '@/lib/api';
import Link from 'next/link';
import { useState, type FormEvent } from 'react';
import { fmtInt } from '@/lib/num';
import { useSnapshot, WithSnapshot } from '../SnapshotProvider';
import { AdminActions, PageHead } from '../ui';
import BotControlCenter from '../BotControlCenter';

const age = (s: number | null) => (s === null ? 'هرگز' : s < 90 ? 'همین حالا' : s < 3600 ? `${fmtInt(s / 60)} دقیقه پیش` : s < 86400 ? `${fmtInt(s / 3600)} ساعت پیش` : `${fmtInt(s / 86400)} روز پیش`);

const brsErrors: Record<string, string> = {
  forbidden: 'رمز مدیر معتبر نیست.',
  invalid_key: 'کلید API را از پنل BrsApi کپی کنید.',
  symbols_unavailable: 'BrsApi دادهٔ نمادها را نداد. کلید، دسترسی بستهٔ بورس یا اتصال سرور را بررسی کنید.',
  storage_unavailable: 'ذخیرهٔ پایدار روی Redis در دسترس نیست. دوباره تلاش کنید.',
};

function BrsSettings() {
  const { refresh } = useSnapshot();
  const [key, setKey] = useState('');
  const [admin, setAdmin] = useState('');
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState('');

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setStatus('');
    try {
      const response = await fetch('/api/sources/brs', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-admin-secret': admin },
        body: JSON.stringify({ key: key.trim() }),
        cache: 'no-store',
      });
      const result = await response.json();
      if (!response.ok || !result.ok) {
        setStatus(brsErrors[result.error] ?? 'ذخیرهٔ کلید انجام نشد.');
        return;
      }
      setKey('');
      setAdmin('');
      setStatus(`کلید ذخیره شد. ${fmtInt(result.symbolCount)} نماد دریافت شد.${result.hasIndex ? ' شاخص کل هم در دسترس است.' : ' شاخص کل از این کلید پاسخ نداد.'}`);
      void refresh();
    } catch {
      setStatus('ارتباط با Market برقرار نشد. دوباره تلاش کنید.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="panel pad" aria-labelledby="brs-settings">
      <header className="digest-head">
        <h2 id="brs-settings">کلید دادهٔ بورس</h2>
        <a href="https://brsapi.ir/tsetmc-exchange-free-bourse-api-key-request/" target="_blank" rel="noreferrer">دریافت کلید BrsApi</a>
      </header>
      <p className="small muted">کلید بستهٔ بورس تهران برای دریافت تابلوی نمادها و سفارش‌های خرید و فروش استفاده می‌شود.</p>
      <AdminActions>
        <form className="field" onSubmit={save} autoComplete="off">
          <label htmlFor="brs-provider-key">کلید API از BrsApi</label>
          <input id="brs-provider-key" type="password" dir="ltr" autoComplete="off"
            value={key} onChange={(event) => setKey(event.target.value)} required maxLength={256} />
          <label htmlFor="brs-market-admin">رمز مدیر Market</label>
          <input id="brs-market-admin" type="password" dir="ltr" autoComplete="off"
            value={admin} onChange={(event) => setAdmin(event.target.value)} required />
          <button type="submit" className="btn" disabled={busy || !key.trim() || !admin}>
            {busy ? 'در حال بررسی اتصال…' : 'آزمایش و ذخیرهٔ کلید'}
          </button>
        </form>
      </AdminActions>
      {status ? <p className="small" role="status">{status}</p> : null}
      <p className="small"><Link href="/settings#set-market-admin">تغییر رمز مدیر در تنظیمات</Link></p>
    </section>
  );
}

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
            <input type="password" placeholder="رمز مدیر Market" value={secret} onChange={(e) => setSecret(e.target.value)} aria-label="رمز مدیر" />
            <button className="btn" onClick={send} disabled={!secret || state.busy}>
              {state.busy ? 'در حال ارسال…' : 'ارسال به تلگرام'}
            </button>
          </AdminActions>
          {state.msg ? <p className="small" role="status">{state.msg}</p> : null}
        </section>
      </div>

      <BrsSettings />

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
