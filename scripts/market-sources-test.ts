import assert from 'node:assert/strict';
import { tehranDate } from '../lib/num';
import { selectTetherHistory } from '../lib/series';
import { cachedSource } from '../lib/sources/cache';
import { parseSilverOunce } from '../lib/sources/goldapi';
import { fetchTseIndexHistory } from '../lib/sources/history';
import { sourceBadge, sourceErrorSummary } from '../lib/sources/status';
import { parseWallexMarkets, parseWallexTetherHistory } from '../lib/sources/wallex';
import type { SourceStatus } from '../lib/types';

const market = (baseAsset: string, quoteAsset: string, price: string) => ({
  symbol: baseAsset + quoteAsset, baseAsset, quoteAsset, stats: { lastPrice: price, '24h_ch': '-1.5' },
});
const wallex = parseWallexMarkets({
  success: true,
  result: { symbols: { USDTTMN: market('USDT', 'TMN', '10000'), BTCUSDT: market('BTC', 'USDT', '12345') } },
});
assert.equal(wallex.usdtRls?.price, 100000);
assert.equal(wallex.btcUsdt?.price, 12345);
assert.equal(wallex.btcRls, null);
assert.deepEqual(wallex.tradable, ['usdt']);
assert.throws(() => parseWallexMarkets({ success: true, result: { symbols: {} } }));
assert.deepEqual(parseWallexTetherHistory({ s: 'ok', t: [2, 1, 3], c: ['80', '70', '90'] }, 2), [[1000, 700], [2000, 800]]);
assert.throws(() => parseWallexTetherHistory({ s: 'ok', t: [1], c: [] }, 2));
assert.throws(() => parseSilverOunce({ symbol: 'XAU', currency: 'USD', updatedAt: '2026-12-01T10:00:00Z', price: 99 }));
assert.equal(parseSilverOunce({ symbol: 'XAG', currency: 'USD', updatedAt: '2026-12-01T10:00:00Z', price: 50 }).price, 50);

const date = (ms: number) => new Date(ms).toISOString().slice(0, 10);
const today = Date.parse(tehranDate());
const day = 86_400_000;
const history = (age: number) => new Map(Array.from({ length: 31 }, (_, i) => [date(today - (age + i) * day), i + 1]));
assert.equal(selectTetherHistory([{ label: 'Nobitex', map: history(10) }, { label: 'Wallex', map: history(1) }], today)?.label, 'Wallex');

const status: SourceStatus = { name: 'test', label: 'test', via: 'fetch', ok: false, stale: true, ageSec: 86400 };
assert.equal(sourceBadge({ ...status, hasData: false }).label, 'در دسترس نیست');
assert.equal(sourceBadge({ ...status, hasData: true }).label, 'دادهٔ قدیمی');
assert.equal(sourceBadge({ ...status, error: sourceErrorSummary('BRSAPI_KEY is not set') }).label, 'تنظیم نشده');
assert.equal(sourceErrorSummary('TSETMC: HTTP 502: <html>raw</html>'), 'HTTP 502');

async function indexFallback() {
  const priorFetch = globalThis.fetch;
  try {
    globalThis.fetch = async (input) => {
      const url = String(input);
      if (url.includes('cdn.tsetmc.com')) return new Response('upstream error', { status: 502 });
      assert.match(url, /summary-table-data\/bourse$/);
      return Response.json({ data: Array.from({ length: 12 }, (_, i) =>
        [0, 0, 0, '8,000,000', 0, 0, date(today - (i + 1) * day).replaceAll('-', '/')]
      ) });
    };
    const result = await fetchTseIndexHistory();
    assert.equal(result.via, 'TGJU');
    assert.deepEqual(result.pairs.at(-1), [date(today - day), 8000000]);
  } finally {
    globalThis.fetch = priorFetch;
  }
}
async function retainNewerCache() {
  const name = 'test-market-index-cache';
  const recent = await cachedSource(name, 0, async () => ({ date: date(today - day) }));
  assert.equal(recent.status.ok, true);
  const old = await cachedSource(name, 0, async () => ({ date: date(today - 5 * day) }), 60,
    (cached, received) => cached.date > received.date);
  assert.equal(old.data?.date, recent.data?.date);
  assert.equal(old.status.hasData, true);
  assert.equal(old.status.stale, true);
}

Promise.all([indexFallback(), retainNewerCache()])
  .then(() => console.log('Market data sources: units, source failures, dates and fallbacks OK'))
  .catch((error) => { console.error(error); process.exitCode = 1; });
