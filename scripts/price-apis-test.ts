/**
 * Verifies the restored price APIs & parsers:
 *  - Nobitex apiv2 host + USDTIRT UDF fallback to Wallex history
 *  - Yahoo Finance global DXY parser (`parseDxyYahoo`)
 *  - TGJU live `tse` (`bourse`) quote parser (`parseTgju`)
 *  - Shakhesban TSE market watch parser (`parseShakhesbanStocks`, filtering bonds/rights)
 * Run: npx tsx scripts/price-apis-test.ts
 */
import assert from 'node:assert/strict';
import { parseDxyYahoo } from '../lib/sources/dxy';
import { fetchNobitexDaily, parseNobitex } from '../lib/sources/nobitex';
import { parseShakhesbanStocks } from '../lib/sources/shakhesban';
import { parseTgju } from '../lib/sources/tgju';

let n = 0;
const ok = async (name: string, fn: () => void | Promise<void>) => {
  await fn();
  n++;
  console.log(`✓ ${name}`);
};

async function run() {
  await ok('parseDxyYahoo extracts DXY price and changePct accurately', () => {
    const q = parseDxyYahoo({
      chart: {
        result: [
          {
            meta: { regularMarketPrice: 106.42, chartPreviousClose: 105.9 },
            indicators: { quote: [{ close: [105.9, 106.42] }] },
          },
        ],
      },
    });
    assert.ok(q && Math.abs(q.price - 106.42) < 1e-6);
    assert.ok(q.changePct !== null && Math.abs(q.changePct - ((106.42 / 105.9 - 1) * 100)) < 1e-6);
    assert.equal(parseDxyYahoo({}), null);
  });

  await ok('parseTgju reads live TSE index (bourse) alongside currencies and gold', () => {
    const parsed = parseTgju({
      current: {
        price_dollar_rl: { p: '2,865,000', dp: 0, dt: '' },
        bourse: { p: '8,354,035.8', dp: 1.25, dt: 'high' },
      },
    });
    assert.equal(parsed.usd?.price, 2_865_000);
    assert.equal(parsed.tse?.price, 8_354_035.8);
    assert.equal(parsed.tse?.changePct, 1.25);
  });

  await ok('parseShakhesbanStocks extracts active equities and filters bonds/funds/rights', () => {
    const stockRows = Array.from({ length: 12 }, (_, i) => ({
      quote: {
        id: 100 + i,
        symbol: i === 10 ? 'فولادح' : i === 11 ? 'صندوق سرو' : i === 0 ? 'فولاد' : `نماد${i}`,
        name: i === 11 ? 'صندوق سرمایه‌گذاری سرو' : `شرکت نمونه ${i}`,
        last_price: 10_000 + i * 100,
        final_price: 9_950 + i * 100,
        final_change_pct: 0.025,
        change_pct: 0.03,
        trade_count: 1500,
        volume: 5_000_000,
        value: 50_000_000_000,
        share_count: 1_000_000_000,
        tsetmc_pe: 7.4,
        tsetmc_eps: 1350,
        price_max_allowed: 10_500,
        sector_name: 'فلزات اساسی',
      },
    }));
    // Include one extra symbol without Arabic/Latin digits to keep count >= 10 after filtering
    const cleanRows = [
      ...Array.from({ length: 11 }, (_, i) => ({
        quote: {
          ...stockRows[0].quote,
          id: 200 + i,
          symbol: i === 0 ? 'فولاد' : `سهم${String.fromCharCode(1575 + i)}`,
          name: `شرکت صنعتی ${i}`,
        },
      })),
      stockRows[10], // حق تقدم فولادح -> filtered
      stockRows[11], // صندوق -> filtered
    ];
    const html = `<html><script>self.__next_f.push(${JSON.stringify([1, `abc:${JSON.stringify({ stocks: cleanRows })}:end`])})</script></html>`;
    const syms = parseShakhesbanStocks(html);
    assert.equal(syms.length, 11);
    assert.ok(syms.some((s) => s.symbol === 'فولاد' && s.pe === 7.4 && Math.abs((s.chgPct ?? 0) - 2.5) < 1e-6));
    assert.ok(!syms.some((s) => s.symbol === 'فولادح'));
    assert.ok(!syms.some((s) => s.symbol.includes('صندوق')));
  });

  await ok('Nobitex parses apiv2 stats and falls back USDTIRT daily UDF to Wallex on 403', async () => {
    const stats = parseNobitex({ stats: { 'usdt-rls': { isClosed: false, latest: '2940000', dayChange: '0.2' } } });
    assert.equal(stats.usdtRls?.price, 2_940_000);

    const priorFetch = globalThis.fetch;
    try {
      globalThis.fetch = async (input) => {
        const u = String(input);
        if (u.includes('apiv2.nobitex.ir')) return new Response('Forbidden', { status: 403 });
        assert.match(u, /api\.wallex\.ir\/v1\/udf\/history\?symbol=USDTTMN/);
        return Response.json({ s: 'ok', t: [1000, 2000], c: ['290000', '294000'] });
      };
      const pts = await fetchNobitexDaily('USDTIRT', 10);
      assert.deepEqual(pts, [
        [1_000_000, 2_900_000],
        [2_000_000, 2_940_000],
      ]);
    } finally {
      globalThis.fetch = priorFetch;
    }
  });

  console.log(`\nprice-apis: ${n} checks OK`);
}

run().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
