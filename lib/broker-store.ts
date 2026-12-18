// Server-side persistence & orchestration for the self-testing Broker Analyst Engine.
// Uses kv (Redis when configured, in-memory fallback otherwise — Rule 82).
import { tehranDate } from '@/lib/num';
import { getSnapshot } from '@/lib/snapshot';
import { kv } from '@/lib/store';
import {
  buildBrokerDesk,
  DEFAULT_ANALYST_MODEL,
  evaluateVirtualTrades,
  livePriceMapFromSnapshot,
  normalizeAnalystModel,
  openVirtualTradeFromCall,
  optimizeAnalystModel,
  type AnalystModel,
  type BrokerDesk,
  type VirtualTrade,
} from './engine/broker';

const MODEL_KEY = 'broker:model:v1';
const TRADES_KEY = 'broker:trades:v1';
const AUTO_DAY_KEY = 'broker:autoday:v1';
const MAX_TRADES = 120;

export interface BrokerPayload {
  desk: BrokerDesk;
  model: AnalystModel;
  trades: VirtualTrade[];
  prices: Record<string, number>;
  newlyClosedCount: number;
  autoOpenedCount: number;
}

async function loadModelAndTrades(): Promise<{ model: AnalystModel; trades: VirtualTrade[] }> {
  const [rawModel, rawTrades] = await Promise.all([
    kv.get<AnalystModel>(MODEL_KEY).catch(() => null),
    kv.get<VirtualTrade[]>(TRADES_KEY).catch(() => null),
  ]);
  return {
    model: normalizeAnalystModel(rawModel ?? DEFAULT_ANALYST_MODEL),
    trades: Array.isArray(rawTrades) ? rawTrades : [],
  };
}

async function saveModelAndTrades(model: AnalystModel, trades: VirtualTrade[]): Promise<void> {
  await Promise.all([
    kv.set(MODEL_KEY, model).catch(() => undefined),
    kv.set(TRADES_KEY, trades.slice(0, MAX_TRADES)).catch(() => undefined),
  ]);
}

export async function getBrokerPayload(
  opts: { capitalToman?: number; riskPct?: number; runAuto?: boolean } = {},
): Promise<BrokerPayload> {
  const now = new Date();
  const nowMs = now.getTime();
  const today = tehranDate(now);

  const [snap, loaded] = await Promise.all([getSnapshot(), loadModelAndTrades()]);
  let { model, trades } = loaded;
  const prices = livePriceMapFromSnapshot(snap);

  // 1. Evaluate open virtual trades against real snapshot prices
  const ev = evaluateVirtualTrades(trades, prices, nowMs);
  trades = ev.trades;
  let changed = ev.newlyClosed.length > 0;
  if (ev.newlyClosed.length > 0) {
    model = optimizeAnalystModel(model, ev.newlyClosed, trades, now.toISOString());
  }

  // 2. Build fresh actionable broker desk with current optimized model
  const desk = buildBrokerDesk(snap, model, {
    capitalToman: opts.capitalToman,
    riskPct: opts.riskPct,
    now,
  });

  // 3. Auto-open virtual test trades once per Tehran day (or when explicitly ticked and empty)
  let autoOpenedCount = 0;
  const lastAutoDay = await kv.get<string>(AUTO_DAY_KEY).catch(() => null);
  const openSymbols = new Set(trades.filter((t) => t.status === 'open').map((t) => `${t.market}:${t.symbol}`));
  const shouldAuto =
    (opts.runAuto && lastAutoDay !== today) || (opts.runAuto && trades.filter((t) => t.status === 'open').length === 0);

  if (shouldAuto) {
    const picks = [
      desk.cryptoCalls.find((c) => c.confidence >= model.minConfidence && !openSymbols.has(`crypto:${c.symbol}`)) ??
        desk.cryptoCalls.find((c) => !openSymbols.has(`crypto:${c.symbol}`)),
      desk.stockCalls.find((c) => c.confidence >= model.minConfidence && !openSymbols.has(`stock:${c.symbol}`)) ??
        desk.stockCalls.find((c) => !openSymbols.has(`stock:${c.symbol}`)),
    ].filter((x): x is NonNullable<typeof x> => !!x);

    for (const c of picks) {
      trades.unshift(openVirtualTradeFromCall(c, nowMs, true));
      autoOpenedCount++;
      changed = true;
    }
    if (autoOpenedCount > 0) {
      await kv.set(AUTO_DAY_KEY, today, 2 * 86400).catch(() => undefined);
    }
  }

  if (changed) {
    await saveModelAndTrades(model, trades);
  }

  return {
    desk,
    model,
    trades: trades.slice(0, MAX_TRADES),
    prices,
    newlyClosedCount: ev.newlyClosed.length,
    autoOpenedCount,
  };
}

export async function takeBrokerTrade(callId: string, capitalToman?: number, riskPct?: number): Promise<BrokerPayload> {
  const payload = await getBrokerPayload({ capitalToman, riskPct, runAuto: false });
  const call = [...payload.desk.cryptoCalls, ...payload.desk.stockCalls].find((c) => c.id === callId);
  if (!call) return payload;
  const nowMs = Date.now();
  const trade = openVirtualTradeFromCall(call, nowMs, false);
  const trades = [trade, ...payload.trades].slice(0, MAX_TRADES);
  await saveModelAndTrades(payload.model, trades);
  return { ...payload, trades };
}

export async function closeBrokerTrade(id: string, capitalToman?: number, riskPct?: number): Promise<BrokerPayload> {
  const payload = await getBrokerPayload({ capitalToman, riskPct, runAuto: false });
  const now = new Date();
  const nowMs = now.getTime();
  const target = payload.trades.find((t) => t.id === id && t.status === 'open');
  if (!target) return payload;

  const closed: VirtualTrade = {
    ...target,
    status: 'closed',
    exitPrice: target.currentPrice,
    exitAt: nowMs,
  };
  const trades = payload.trades.map((t) => (t.id === id ? closed : t));
  const model = optimizeAnalystModel(payload.model, [closed], trades, now.toISOString());
  await saveModelAndTrades(model, trades);
  const snap = await getSnapshot();
  const desk = buildBrokerDesk(snap, model, { capitalToman, riskPct, now });
  return { ...payload, desk, model, trades, newlyClosedCount: 1 };
}
