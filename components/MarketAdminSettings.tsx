'use client';
import { useState, type FormEvent } from 'react';
import { AdminActions } from './ui';

const ERRORS: Record<string, string> = {
  forbidden: 'رمز فعلی مدیر معتبر نیست.',
  invalid_password: 'رمز جدید باید ۱۶ تا ۱۲۸ نویسهٔ انگلیسی بدون فاصله باشد و با رمز فعلی فرق کند.',
  busy: 'تغییر دیگری در حال انجام است. دوباره تلاش کنید.',
  storage_unavailable: 'ذخیرهٔ رمز در حال حاضر در دسترس نیست.',
};

export default function MarketAdminSettings() {
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [confirm, setConfirm] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');

  async function change(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (next !== confirm) {
      setMessage('رمز جدید و تکرار آن یکسان نیستند.');
      return;
    }
    setBusy(true);
    setMessage('');
    try {
      const response = await fetch('/api/settings/admin-password', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-admin-secret': current },
        body: JSON.stringify({ password: next }),
        cache: 'no-store',
      });
      const result = await response.json();
      if (!response.ok || !result.ok) {
        setMessage(ERRORS[result.error] ?? 'تغییر رمز انجام نشد.');
        return;
      }
      setCurrent('');
      setNext('');
      setConfirm('');
      setMessage('رمز مدیر تغییر کرد. از این پس رمز جدید را در فرم‌های Market وارد کنید.');
    } catch {
      setMessage('ارتباط با Market برقرار نشد. دوباره تلاش کنید.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <AdminActions>
      <form className="field" onSubmit={change} aria-label="تغییر رمز مدیر Market">
        <label htmlFor="market-admin-current">رمز فعلی مدیر</label>
        <input id="market-admin-current" type="password" autoComplete="current-password" dir="ltr"
          value={current} onChange={(event) => setCurrent(event.target.value)} required />
        <label htmlFor="market-admin-next">رمز جدید مدیر</label>
        <input id="market-admin-next" type="password" autoComplete="new-password" dir="ltr"
          value={next} onChange={(event) => setNext(event.target.value)} required minLength={16}
          maxLength={128} aria-describedby="market-admin-password-hint" />
        <p id="market-admin-password-hint" className="small muted">حداقل ۱۶ نویسهٔ انگلیسی بدون فاصله.</p>
        <label htmlFor="market-admin-confirm">تکرار رمز جدید</label>
        <input id="market-admin-confirm" type="password" autoComplete="new-password" dir="ltr"
          value={confirm} onChange={(event) => setConfirm(event.target.value)} required maxLength={128} />
        <button type="submit" className="btn" disabled={busy || !current || !next || !confirm}>
          {busy ? 'در حال ذخیره…' : 'تغییر رمز مدیر'}
        </button>
        {message ? <p className="small" role="status">{message}</p> : null}
      </form>
    </AdminActions>
  );
}
