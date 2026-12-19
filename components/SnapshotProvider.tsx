'use client';
import { api, IN_APP } from '@/lib/api';
import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import type { Snapshot } from '@/lib/types';

const POLL_MS = 60_000;
const RESUME_MIN_GAP_MS = 15_000;
/**
 * In the APK there is no server render, so the last board received is kept on the phone and
 * shown (with its own timestamp in the header) until a fresh one arrives — the market pages
 * then open without internet instead of spinning.
 */
const CACHE_KEY = 'imf.snapshot.v1';
function cached(): Snapshot | null {
  try {
    const raw = localStorage.getItem(CACHE_KEY);
    const s = raw ? (JSON.parse(raw) as Snapshot) : null;
    return s && Array.isArray(s.live?.items) ? s : null;
  } catch {
    return null;
  }
}

interface Ctx {
  snap: Snapshot | null;
  busy: boolean;
  error: string | null;
  refresh: () => Promise<void>;
}
const SnapshotCtx = createContext<Ctx>({ snap: null, busy: false, error: null, refresh: async () => {} });
export const useSnapshot = () => useContext(SnapshotCtx);

export default function SnapshotProvider({ initial, children }: { initial: Snapshot | null; children: React.ReactNode }) {
  const [snap, setSnap] = useState<Snapshot | null>(initial);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const lastFetchAt = useRef(0);
  const inflight = useRef(false);

  const loadSnapshot = useCallback(async (manual: boolean) => {
    if (inflight.current) return;
    inflight.current = true;
    lastFetchAt.current = Date.now();
    setBusy(true);
    try {
      const path = manual ? `/api/snapshot?t=${Date.now()}` : '/api/snapshot';
      const signal = typeof AbortSignal !== 'undefined' && 'timeout' in AbortSignal ? AbortSignal.timeout(15_000) : undefined;
      const res = await fetch(api(path), { cache: 'no-store', signal });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json.error || `HTTP ${res.status}`);
      setSnap(json);
      setError(null);
      if (IN_APP) {
        try {
          localStorage.setItem(CACHE_KEY, JSON.stringify(json));
        } catch {
          // storage full: the board still works, it just will not open offline
        }
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      inflight.current = false;
      setBusy(false);
    }
  }, []);

  const refresh = useCallback(() => loadSnapshot(true), [loadSnapshot]);

  useEffect(() => {
    if (!initial && IN_APP) {
      const c = cached();
      if (c) setSnap(c);
    }
    if (!initial) void loadSnapshot(false);
    const id = setInterval(() => {
      if (document.visibilityState === 'visible') void loadSnapshot(false);
    }, POLL_MS);
    const onWake = () => {
      if (document.visibilityState === 'visible' && Date.now() - lastFetchAt.current >= RESUME_MIN_GAP_MS) {
        void loadSnapshot(false);
      }
    };
    const onOnline = () => void loadSnapshot(true);
    document.addEventListener('visibilitychange', onWake);
    window.addEventListener('focus', onWake);
    window.addEventListener('online', onOnline);
    return () => {
      clearInterval(id);
      document.removeEventListener('visibilitychange', onWake);
      window.removeEventListener('focus', onWake);
      window.removeEventListener('online', onOnline);
    };
  }, [initial, loadSnapshot]);

  return <SnapshotCtx.Provider value={{ snap, busy, error, refresh }}>{children}</SnapshotCtx.Provider>;
}

/** Renders children only once a snapshot exists; otherwise a loading / error state that says what to do. */
export function WithSnapshot({ children }: { children: (snap: Snapshot) => React.ReactNode }) {
  const { snap, error, refresh, busy } = useSnapshot();
  if (snap) return <>{children(snap)}</>;
  return (
    <div className="state">
      {error ? (
        <>
          <p>داده‌ها دریافت نشد: {error}</p>
          <p className="muted">اتصال منابع را در صفحه «ربات و منابع» بررسی کنید.</p>
          <button className="btn" onClick={refresh} disabled={busy}>
            {busy ? 'در حال تلاش…' : 'تلاش دوباره'}
          </button>
        </>
      ) : (
        <p className="muted">در حال دریافت داده‌ها…</p>
      )}
    </div>
  );
}
