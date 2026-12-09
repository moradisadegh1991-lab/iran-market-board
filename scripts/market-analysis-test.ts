import assert from 'node:assert/strict';
import { buildMarketAnalysis, isRecentSource, selectGoldOunce, TROY_OUNCE_GRAMS } from '../lib/engine/market-analysis';
import { buildStockOpportunities, sellQueue, summarizeAdjusted } from '../lib/engine/tse-opportunities';
import { parseBrsSymbols } from '../lib/sources/brsapi';
import { parseNobitex } from '../lib/sources/nobitex';
import type { SourceStatus } from '../lib/types';

const close = (a: number | null | undefined, b: number) => assert.ok(a != null && Math.abs(a - b) < 1e-8);
assert.deepEqual(selectGoldOunce(3000, 3100, false, true), { price: 3100, source: 'TGJU', fresh: true });
const source: SourceStatus = { name: 'x', label: 'x', via: 'fetch', ageSec: 301, stale: false, ok: true };
assert.equal(isRecentSource(source), false);
assert.equal(isRecentSource({ ...source, ageSec: 60, ok: false }), false);

const quotes = parseNobitex({ stats: { 'btc-rls': { latest: 21_000 }, 'btc-usdt': { latest: 10 }, 'eth-rls': { latest: 15, isClosed: true } } });
assert.equal(quotes.ethRls, null);

const analysis = buildMarketAnalysis(
  '2026-12-08',
  {
    dates: ['2026-12-06', '2026-12-07', '2026-12-08'],
    series: { g18: [1500, 1700, 1900], usd: [1000, null, 2000], ons: [TROY_OUNCE_GRAMS, TROY_OUNCE_GRAMS, null] },
  },
  { g18: 3000, usd: 2000, ons: TROY_OUNCE_GRAMS * 2, silverOns: TROY_OUNCE_GRAMS, silver: 1500, usdt: 2000 },
  [],
  [{ key: 'btc', tomanPairRial: quotes.btcRls?.price, usdtPair: quotes.btcUsdt?.price }],
);
const gold = analysis.metals.find((metal) => metal.key === 'g18');
close(gold?.premiumPct, 0);
assert.equal(gold?.marketToman, 300);
assert.equal(gold?.drivers?.date, '2026-12-06');
const move = gold?.drivers;
assert.ok(move);
close(move.dollarLogPct + move.ounceLogPct + move.premiumLogPct, move.marketLogPct);
close(analysis.metals.find((metal) => metal.key === 'silver')?.intrinsicToman, 199.8);
assert.equal(analysis.metals.find((metal) => metal.key === 'coin')?.premiumPct, null);
close(analysis.crypto[0].premiumPct, 5);

const now = new Date('2026-12-08T06:32:00Z'); // 10:02 Tehran
const brsRow = { l18: 'فولاد', l30: 'فولاد', time: '10:00:30', tmin: 100, pd1: 0, qd1: 0, po1: 100, qo1: 900 };
const [symbol] = parseBrsSymbols([brsRow]);
assert.equal(sellQueue(symbol, now, 60), true);
assert.equal(sellQueue(symbol, now, 301), null);
assert.equal(sellQueue(symbol, new Date('2026-12-08T10:32:00Z'), 60), null);
assert.equal(sellQueue(parseBrsSymbols([{ ...brsRow, qo1: undefined }])[0], now, 60), null);
assert.equal(sellQueue(parseBrsSymbols([{ ...brsRow, po1: 110 }])[0], now, 60), false);

const points: { date: string; adjustedClose: number }[] = [];
for (let day = 366; day >= 1; day--) {
  const date = new Date(Date.UTC(2026, 11, 8 - day));
  if (date.getUTCDay() !== 4 && date.getUTCDay() !== 5) {
    points.push({ date: date.toISOString().slice(0, 10), adjustedClose: 466 - day });
  }
}
const adjusted = summarizeAdjusted({ فولاد: points }, '2026-12-08');
assert.ok(adjusted);
const [row] = buildStockOpportunities([symbol], adjusted, now, 60);
close(row.weekPct, (points.at(-1)!.adjustedClose / points.at(-6)!.adjustedClose - 1) * 100);
close(row.yearLowPct, (points.at(-1)!.adjustedClose / points[0].adjustedClose - 1) * 100);
const short = summarizeAdjusted({ فولاد: points.slice(-30) }, '2026-12-08');
assert.equal(short?.فولاد.yearLowPct, null);
const weekly = { فولاد: { ...adjusted.فولاد, weekly: { asOf: '2026-12-07', action: 'exit' as const } } };
const liquid = { ...symbol, tno: 1, book: { ...symbol.book!, bidQty: 3, askPrice: 101 } };
assert.equal(buildStockOpportunities([liquid], weekly, now, 60)[0].weeklyAction, 'exit');
assert.equal(buildStockOpportunities([symbol], weekly, now, 60)[0].weeklyAction, null);
assert.equal(buildStockOpportunities([liquid], weekly, now, 360)[0].weeklyAction, null);
assert.equal(buildStockOpportunities([liquid], adjusted, new Date('2027-01-08'), 60)[0].weeklyAction, null);
assert.equal(summarizeAdjusted({ فولاد: [{ date: '2026-02-30', adjustedClose: 10 }] }, '2026-12-08'), null);
assert.equal(buildStockOpportunities([symbol], adjusted, new Date('2026-12-20T06:32:00Z'), 60)[0].weekPct, null);
console.log('Market analysis: metals, pair comparisons, fresh order book, adjusted coverage OK');
