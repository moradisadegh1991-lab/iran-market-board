'use client';
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { emptyData, normalizeData, type FinanceData } from '@/lib/finance/model';
import type { PriceItem } from '@/lib/finance/calc';
import { normalizeMemo, PRICE_MEMO_KEY, rememberPrices, withLastPrices, type PriceMemo } from '@/lib/finance/prices';
import { tehranDate } from '@/lib/num';
import { useSnapshot } from '../SnapshotProvider';

/**
 * The whole personal-finance book lives in this browser's localStorage under one key.
 * It is never sent to the server (CLAUDE.md rule 7); backups are files the user downloads.
 */
export const STORAGE_KEY = 'imf.finance.v1';

interface Ctx {
  /** null until the browser copy has been read (first client render) */
  data: FinanceData | null;
  today: string;
  items: PriceItem[];
  /** mutate a copy and persist it. Runs synchronously, so values the callback sets are readable right after. */
  update: (fn: (draft: FinanceData) => void) => void;
  replace: (d: FinanceData) => void;
  saveError: string | null;
}

const FinanceCtx = createContext<Ctx | null>(null);

export function useFinance(): Ctx {
  const c = useContext(FinanceCtx);
  if (!c) throw new Error('useFinance outside FinanceProvider');
  return c;
}

function read(today: string): { data: FinanceData; corruptError: string | null } {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) return { data: normalizeData(JSON.parse(raw), today), corruptError: null };
  } catch {
    // Preserve corrupt payload under a recovery key so the next automatic update NEVER destroys it
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) localStorage.setItem(`imf.finance.corrupt.${Date.now()}`, raw);
    } catch {
      // ignore quota error during emergency quarantine
    }
    return {
      data: emptyData(today),
      corruptError: 'داده ذخیره‌شده در حافظه مرورگر آسیب دیده بود؛ نسخه آسیب‌دیده برای بازیابی حفظ شد. لطفاً از پشتیبان بازگردانی کنید.',
    };
  }
  return { data: emptyData(today), corruptError: null };
}

export default function FinanceProvider({ children }: { children: React.ReactNode }) {
  const { snap } = useSnapshot();
  const [data, setData] = useState<FinanceData | null>(null);
  const [today, setToday] = useState(() => tehranDate());
  const [saveError, setSaveError] = useState<string | null>(null);
  // the latest book, read synchronously by `update` (a state updater would run later, during render)
  const ref = useRef<FinanceData | null>(null);
  ref.current = data;

  useEffect(() => {
    const t = tehranDate();
    setToday(t);
    const loaded = read(t);
    ref.current = loaded.data;
    setData(loaded.data);
    if (loaded.corruptError) setSaveError(loaded.corruptError);

    // Refresh `today` across Tehran midnight or when tab/APK returns to foreground
    const refreshDay = () => {
      const cur = tehranDate();
      setToday((prev) => (prev === cur ? prev : cur));
    };
    const onVisibility = () => {
      if (document.visibilityState === 'visible') refreshDay();
    };
    const dayTimer = window.setInterval(refreshDay, 60_000);

    // another tab edited the book → follow it
    const onStorage = (e: StorageEvent) => {
      if (e.key === STORAGE_KEY) {
        const next = read(tehranDate());
        ref.current = next.data;
        setData(next.data);
      }
    };
    window.addEventListener('storage', onStorage);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      window.clearInterval(dayTimer);
      window.removeEventListener('storage', onStorage);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, []);

  const persist = useCallback((d: FinanceData): boolean => {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(d));
      setSaveError(null);
      return true;
    } catch (e) {
      setSaveError(e instanceof Error ? `حافظه مرورگر پر شده یا ذخیره ممکن نشد: ${e.message}` : 'ذخیره در حافظه مرورگر ناموفق بود.');
      return false;
    }
  }, []);

  const update = useCallback(
    (fn: (draft: FinanceData) => void) => {
      if (!ref.current) return;
      const prev = ref.current;
      const draft = structuredClone(prev);
      const known = new Set(prev.txns.map((t) => t.id));
      fn(draft);
      // when each new row was booked: orders a same-day row without a time against the bank's balance (balance.ts)
      const now = Date.now();
      for (const t of draft.txns) if (!known.has(t.id) && !t.time && t.addedAt == null) t.addedAt = now;
      if (!persist(draft)) return; // Do not let React state silently diverge from storage on QuotaExceededError
      ref.current = draft;
      setData(draft);
    },
    [persist],
  );

  const replace = useCallback(
    (d: FinanceData) => {
      if (!persist(d)) return;
      ref.current = d;
      setData(d);
    },
    [persist],
  );

  // the last price of each item, for a board that lacks one (holiday, feed down, offline start)
  const [memo, setMemo] = useState<PriceMemo>({});
  useEffect(() => {
    try {
      setMemo(normalizeMemo(JSON.parse(localStorage.getItem(PRICE_MEMO_KEY) ?? 'null')));
    } catch {
      // no memory yet
    }
  }, []);
  const board = snap?.live.items;
  useEffect(() => {
    if (!board?.length) return;
    setMemo((m) => {
      const next = rememberPrices(m, board, tehranDate());
      try {
        localStorage.setItem(PRICE_MEMO_KEY, JSON.stringify(next));
      } catch {
        // memory only
      }
      return next;
    });
  }, [board]);
  const items: PriceItem[] = useMemo(() => withLastPrices(board ?? [], memo), [board, memo]);
  return <FinanceCtx.Provider value={{ data, today, items, update, replace, saveError }}>{children}</FinanceCtx.Provider>;
}

/** Renders children only once the local book is loaded (it cannot exist during SSR). */
export function WithBook({ children }: { children: (d: FinanceData) => React.ReactNode }) {
  const { data, saveError } = useFinance();
  if (!data) return <p className="muted state">در حال بارگذاری دفتر مالی…</p>;
  return (
    <>
      {saveError ? (
        <p className="banner warn" role="alert">
          ذخیره ناموفق بود ({saveError}). حافظه مرورگر پر است یا در حالت خصوصی هستید؛ از صفحه «تنظیمات» پشتیبان بگیرید.
        </p>
      ) : null}
      {children(data)}
    </>
  );
}
