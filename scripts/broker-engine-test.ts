/**
 * Verifies the Smart Broker Desk (crypto long/short with leverage/liqPrice + TSE next-session
 * buy/sell calls) and the self-testing / self-optimizing analyst loop on real prices.
 * Run: npx tsx scripts/broker-engine-test.ts
 */
import assert from 'node:assert/strict';
import {
  buildBrokerDesk,
  DEFAULT_ANALYST_MODEL,
  evaluateVirtualTrades,
  livePriceMapFromSnapshot,
  normalizeAnalystModel,
  openVirtualTradeFromCall,
  optimizeAnalystModel,
  type VirtualTrade,
} from '../lib/engine/broker';
import type { Snapshot } from '../lib/types';

let n = 0;
const ok = (name: string, fn: () => void) => {
  fn();
  n++;
  console.log(`✓ ${name}`);
};

function makeSnapshot(): Snapshot {
  const btcSpark = Array.from({ length: 30 }, (_, i) => 95_000 - i * 350); // clear downtrend → SHORT
  const solSpark = Array.from({ length: 30 }, (_, i) => 150 + i * 2.5); // clear uptrend → LONG
  return {
    version: 2,
    generatedAt: '2026-10-12T08:00:00.000Z',
    storeMode: 'memory',
    sources: [],
    live: {
      items: [
        { key: 'usdt', label: 'تتر', price: 100_000, unit: 'toman', changePct: 0.4 },
        { key: 'btc', label: 'بیت‌کوین', price: 84_850, unit: 'usd', changePct: -2.4, spark: btcSpark },
        { key: 'eth', label: 'اتریوم', price: 3_100, unit: 'usd', changePct: 1.8, spark: Array.from({ length: 30 }, (_, i) => 2800 + i * 10) },
      ],
      goldRoutes: [],
      coinBubblePct: 8,
      g18BubblePct: 1,
      nimBubblePct: null,
      robBubblePct: null,
      silverBubblePct: null,
      usdtPremiumPct: 1,
    },
    risk: [
      { key: 'btc', label: 'بیت‌کوین', unit: 'usd', price: 84_850, points: 100, firstDate: '2026-01-01', annualVolPct: 45, horizons: { d1: null, w1: { buy: 72, hold: 60, sell: 28, pDown: 0.65, pUp: 0.35, expReturnPct: -3, rangeLow: 78000, rangeHigh: 89000, confidence: 0.8, signal: 'entry-high' }, m1: null, d1_unused: null } as never },
    ],
    crypto: {
      coins: [
        { rank: 1, id: 'solana', symbol: 'SOL', name: 'Solana', price: 222.5, mcap: 9e10, m24: 4.5, m7: 16, m30: 32, turnoverPct: 6, weeklyVolPct: 8, score: 86, riskWeek: 30, reasons: ['مومنتوم قوی ۷ روزه و حجم بالا'], spark: solSpark, onNobitex: true },
      ],
      memes: [],
      note: '',
    },
    stocks: {
      rows: [
        { rank: 1, symbol: 'فولاد', name: 'فولاد مبارکه', price: 45_000, chgToday: 3.1, r20: 14, r60: 25, volSurge: 2.1, pe: 6.4, sector: 'فلزات', score: 84, riskMonth: 32, reasons: ['ورود پول حقیقی و شکست مقاومت'], flags: [] },
        { rank: 2, symbol: 'شپنا', name: 'پالایش نفت اصفهان', price: 72_000, chgToday: -2.4, r20: -9, r60: -14, volSurge: 0.9, pe: 9.2, sector: 'پالایشی', score: 42, riskMonth: 74, reasons: ['فشار فروش و ضعف روند'], flags: ['ریسک ماهانه بالا'] },
      ],
      mode: 'history',
      historyDays: 200,
      note: '',
      opportunities: [{ symbol: 'فولاد', name: 'فولاد مبارکه', sellQueue: false, weekPct: 6, yearLowPct: 9, adjustedAsOf: '2026-10-11' }],
    },
    scenarios: { assets: [], note: '' },
    portfolios: {} as Snapshot['portfolios'],
    defaultProfile: 'balanced',
  };
}

ok('buildBrokerDesk emits actionable crypto LONG & SHORT calls with leverage, liqPrice, SL, TP1-TP3, and session timing', () => {
  const snap = makeSnapshot();
  const desk = buildBrokerDesk(snap, DEFAULT_ANALYST_MODEL, { capitalToman: 50_000_000, riskPct: 2, now: new Date('2026-10-12T06:00:00Z') });

  const btc = desk.cryptoCalls.find((c) => c.symbol === 'BTC');
  const sol = desk.cryptoCalls.find((c) => c.symbol === 'SOL');
  assert.ok(btc && btc.side === 'short', 'BTC downtrend generates SHORT call');
  assert.ok(btc.stopLoss > btc.entry && btc.targets.tp1 < btc.entry && btc.targets.tp2 < btc.targets.tp1);
  assert.ok(btc.liqPrice !== null && btc.liqPrice > btc.stopLoss, 'isolated short liquidation above stop loss');
  assert.ok(btc.leverage >= 1 && btc.leverage <= DEFAULT_ANALYST_MODEL.maxLeverageCap);
  assert.ok(btc.suggestedMarginOrAmount >= 10 && btc.tomanEquivalent > 0);
  assert.match(btc.sessionWindow, /تهران/);

  assert.ok(sol && sol.side === 'long', 'SOL uptrend generates LONG call');
  assert.ok(sol.stopLoss < sol.entry && sol.targets.tp1 > sol.entry && sol.targets.tp3 > sol.targets.tp2);
});

ok('buildBrokerDesk emits next-session TSE stock BUY & SELL calls in toman', () => {
  const snap = makeSnapshot();
  const desk = buildBrokerDesk(snap, DEFAULT_ANALYST_MODEL, { capitalToman: 100_000_000, riskPct: 2, now: new Date('2026-10-12T10:00:00Z') });
  const foolad = desk.stockCalls.find((c) => c.symbol === 'فولاد');
  const shapna = desk.stockCalls.find((c) => c.symbol === 'شپنا');

  assert.ok(foolad && foolad.side === 'long' && foolad.entry === 4500 && foolad.unit === 'تومان');
  assert.ok(foolad.stopLoss < foolad.entry && foolad.targets.tp2 > foolad.entry);
  assert.match(foolad.sessionWindow, /بورس|جلسه/);

  assert.ok(shapna && shapna.side === 'short' && shapna.entry === 7200);
  assert.match(shapna.actionLabel, /فروش/);
});

ok('evaluateVirtualTrades settles TP, SL, liquidation on real prices and optimizeAnalystModel updates bounded weights & stats', () => {
  const snap = makeSnapshot();
  const desk = buildBrokerDesk(snap, DEFAULT_ANALYST_MODEL, { capitalToman: 50_000_000, riskPct: 2 });
  const sol = desk.cryptoCalls.find((c) => c.symbol === 'SOL')!;
  const btc = desk.cryptoCalls.find((c) => c.symbol === 'BTC')!;

  const nowMs = Date.parse('2026-10-12T08:00:00Z');
  const tWin = openVirtualTradeFromCall(sol, nowMs, true);
  const tLoss = openVirtualTradeFromCall(btc, nowMs, true);

  const prices = livePriceMapFromSnapshot(snap);
  // Move SOL to TP2 and BTC to SL
  prices['crypto:SOL'] = sol.targets.tp2 * 1.01;
  prices['crypto:BTC'] = btc.stopLoss * 1.01;

  const ev = evaluateVirtualTrades([tWin, tLoss], prices, nowMs + 3600_000);
  assert.equal(ev.newlyClosed.length, 2);
  assert.equal(ev.newlyClosed[0].status, 'tp2');
  assert.ok(ev.newlyClosed[0].roePct > 0);
  assert.equal(ev.newlyClosed[1].status, 'sl');
  assert.ok(ev.newlyClosed[1].roePct < 0);

  // Run optimization over a few closed trades and check bounds + journal
  const extraWin: VirtualTrade = { ...ev.newlyClosed[0], id: 'vt-extra', components: { trend: 0.9, momentum: 0.8, rsi: 0.4, volume: 0.6, risk: 0.5 } };
  const nextModel = optimizeAnalystModel(DEFAULT_ANALYST_MODEL, [extraWin, ...ev.newlyClosed], [extraWin, ...ev.newlyClosed]);
  assert.equal(nextModel.version, 2);
  assert.equal(nextModel.stats.totalEvaluated, 3);
  assert.equal(nextModel.stats.wins, 2);
  assert.equal(nextModel.stats.losses, 1);
  assert.ok(nextModel.journal.length === 1);
  for (const w of Object.values(nextModel.weights)) assert.ok(w >= 0.5 && w <= 1.8);

  const norm = normalizeAnalystModel({ version: -5, weights: { trend: 99, momentum: 0.1 }, maxLeverageCap: 50 });
  assert.equal(norm.weights.trend, 1.8);
  assert.equal(norm.weights.momentum, 0.5);
  assert.equal(norm.maxLeverageCap, 5);
});

console.log(`\nbroker-engine: ${n} checks OK`);
