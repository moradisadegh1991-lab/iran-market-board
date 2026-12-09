'use client';
import { useEffect, useState } from 'react';
import { api } from '@/lib/api';
import { Card } from './finance/kit';

export default function ArvanSettings() {
  const [base, setBase] = useState('');
  const [model, setModel] = useState('');
  const [token, setToken] = useState('');
  const [admin, setAdmin] = useState('');
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState('');
  const [message, setMessage] = useState('');
  useEffect(() => {
    const ctrl = new AbortController();
    fetch(api('/api/settings/arvan'), { cache: 'no-store', signal: ctrl.signal })
      .then(async r => { if (!r.ok) throw Error(); return r.json(); })
      .then(j => { if (!ctrl.signal.aborted) setStatus(j.configured ? 'اتصال تنظیم شده است.' : 'اتصال هنوز تنظیم نشده است.'); })
      .catch(() => { if (!ctrl.signal.aborted) setStatus('وضعیت اتصال در دسترس نیست.'); });
    return () => ctrl.abort();
  }, []);
  return <Card title="آروان برای تحلیل نمودار">
    <p>{status}</p>
    <p className="muted small">نشانی و شناسهٔ مدل را از نمونهٔ درخواست سازگار با OpenAI در <a href="https://arvancloudai.ir/" target="_blank" rel="noreferrer">پنل آروان</a> کپی کنید. ذخیره، یک درخواست کوتاه برای آزمایش مدل می‌فرستد.</p>
    <form className="arvan-settings" onSubmit={async e => {
      e.preventDefault();
      if (busy) return;
      setBusy(true); setMessage('');
      try {
        const r = await fetch(api('/api/settings/arvan'), { method: 'POST',
          headers: { 'Content-Type': 'application/json', 'x-admin-secret': admin },
          body: JSON.stringify({ base: base.trim(), model: model.trim(), token: token.trim() }) });
        const j = await r.json();
        if (!r.ok || !j.configured) throw Error(j.error || 'ذخیرهٔ اتصال موفق نبود.');
        setStatus('اتصال تنظیم شده است.'); setMessage('مدل پاسخ داد و اتصال برای تحلیل‌گر ذخیره شد.');
        setAdmin(''); setToken('');
      } catch (e) { setMessage(e instanceof Error ? e.message : 'ارتباط با سرور برقرار نشد.'); }
      finally { setBusy(false); }
    }}>
      <label>نشانی پایهٔ درگاه (Base URL)<input className="fin-input" dir="ltr" type="url" required value={base} onChange={e => setBase(e.target.value)} /></label>
      <label>شناسهٔ مدل (Model ID)<input className="fin-input" dir="ltr" required value={model} onChange={e => setModel(e.target.value)} /></label>
      <label>کلید API آروان<input className="fin-input" dir="ltr" type="password" autoComplete="off" required value={token} onChange={e => setToken(e.target.value)} /></label>
      <label>رمز مدیر Market<input className="fin-input" dir="ltr" type="password" autoComplete="off" required value={admin} onChange={e => setAdmin(e.target.value)} /></label>
      <button className="btn" disabled={busy}>{busy ? 'در حال آزمایش…' : 'آزمایش و ذخیرهٔ اتصال'}</button>
      <span role="status">{message}</span>
    </form>
  </Card>;
}
