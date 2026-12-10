import assert from 'node:assert/strict';
import { analyzeCloses, type AnalystAsset } from '../lib/engine/chart-analyst';
import { arvanConfig, chartFacts, explainChart } from '../lib/arvan-chart';
import { readStockArchive } from '../lib/sources/shakhesban';
import { analystChart, validAnalystAsset } from '../lib/analyst-data';
import { GET, POST } from '../app/api/chart/analyst/route';
import { kv, storeMode } from '../lib/store';
import { lastExpectedClose, tehranDate } from '../lib/num';
import type { DatedPairs } from '../lib/sources/history';

async function main() {
  assert.equal(storeMode, 'memory', 'run against a local in-memory store');
  const end = Date.parse(lastExpectedClose(tehranDate(), true)) + 86400000;
  const iso = (t: number) => new Date(t).toISOString().slice(0, 10);
  const rows: DatedPairs = Array.from({ length: 80 }, (_, i) => [iso(end - (80 - i) * 86400000), 100 + i]);
  const stock: AnalystAsset = { key: 'stock:فولاد', label: 'فولاد', unit: 'تومان', source: 'نمونه' };
  const make = (rs: DatedPairs) => analyzeCloses(rs, stock, iso(end));
  const chart = make(rows);
  const t = chart.technical!;
  assert.equal(t.trend, 'up');
  assert.equal(t.resistance, 178);
  assert.equal(t.plan?.trigger, 178);
  assert.equal(t.plan?.target, 197);
  assert.equal(t.plan?.invalidation, 169);
  assert.equal(t.plan?.crossed, true);
  assert.equal(t.trendLine.length, 20);
  assert.deepEqual(make([...rows, [iso(end), 500]]), chart);
  assert.equal(make(rows.map(([d,p]) => [d, 400 - p])).technical?.trend, 'down');
  assert.equal(make(rows.map(([d]) => [d, 100])).technical?.plan, null);
  assert.equal(make(rows.slice(0, -6)).technical, null);
  assert.equal(make([...rows.slice(0, -30), ...rows.slice(-10)]).technical, null);
  assert.equal(make([...rows.slice(0,-1), [rows.at(-1)![0], 500]]).technical, null);
  assert.equal(make([]).technical, null);
  assert.equal(validAnalystAsset('stock:فولاد'), true);
  assert.equal(validAnalystAsset('cg:../foo'), false);

  // A short, stale local history like the Foulad chart should recover from the public archive.
  const short = rows.slice(0, 30);
  const oldChart = make(short);
  assert.match(oldChart.reason!, /۳۰/);
  assert.match(oldChart.reason!, /قدیمی/);
  await kv.set('hist:tse:v1', { dates: short.map(([d]) => d), sym: { فولاد: { c: short.map(([, p]) => p * 10) } } });
  const symbolUrl = 'https://www.shakhesban.com/markets/stock/' + encodeURIComponent('فولاد') + '/history';
  const trades = rows.map(([trade_date, p]) => ({ trade_date, close_price: p * 10, real_close_price: 9999, trade_count: 7 }));
  const payload = JSON.stringify({ rows: [...trades, { ...trades[0], trade_count: 0, close_price: 999 }] });
  const page = `<link rel="canonical" href="${symbolUrl}"/><script>self.__next_f.push(${JSON.stringify([1,payload])})</script>`;
  assert.deepEqual(readStockArchive(page, 'فولاد'), rows);
  assert.throws(() => readStockArchive(page, 'فملی'));
  assert.throws(() => readStockArchive(page.replace('trade_date', 'other_date').replace('"rows', '"other'), 'فولاد'));
  const originalFetch = globalThis.fetch;
  try {
    let calls = 0;
    globalThis.fetch = async (input) => {
      assert.equal(String(input), symbolUrl);
      calls++;
      return Response.json(null, { status: 503 });
    };
    assert.deepEqual((await analystChart(stock.key)).points, oldChart.points);
    assert.equal((await analystChart(stock.key)).technical, null);
    assert.equal(calls, 1, 'failed lookup is cached briefly');
    await kv.del('src:shakhesban:stock:فولاد');
    globalThis.fetch = async () => { calls++; return new Response(page); };
    const recovered = await analystChart(stock.key);
    assert.equal(recovered.last, 179);
    assert.equal(recovered.technical?.trend, 'up');
    assert.match(recovered.asset.source, /شاخص‌بان/);
    assert.deepEqual(await analystChart(stock.key), recovered);
    assert.equal(calls, 2, 'successful lookup is cached');
  } finally { globalThis.fetch = originalFetch; }

  process.env.ARVAN_AI_BASE_URL = 'https://arvan.example/gateway/test/v1/';
  process.env.ARVAN_AI_API_KEY = 'test-key';
  process.env.ARVAN_AI_MODEL = 'test-model';
  process.env.ADVISOR_SECRET = 'test-secret';
  const config = arvanConfig()!;
  const facts = chartFacts(chart)!;
  const reply = async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
    assert.equal(String(input), 'https://arvan.example/gateway/test/v1/chat/completions');
    assert.equal((init!.headers as Record<string,string>).Authorization, 'Bearer test-key');
    const body = JSON.parse(String(init!.body));
    assert.equal(body.model, 'test-model');
    assert.equal(JSON.parse(body.messages[1].content).resistance, 178);
    return Response.json({ choices: [{ message: { content: JSON.stringify({summary: 'تفسیر آزمایشی', focus: ['resistance','rsi']}) } }] });
  };
  assert.deepEqual(await explainChart(config, facts, reply), {text: 'تفسیر آزمایشی', focus:['resistance','rsi']});
  await assert.rejects(explainChart(config, facts, async () => Response.json({choices:[{message:{content: JSON.stringify({summary:'نمونه',focus:['invented']})}}]})));
  await assert.rejects(explainChart(config, facts, async () => Response.json({}, {status: 401})));
  await kv.set('hist:tse:v1', { dates: rows.map(r => r[0]), sym: { فولاد: { c: rows.map(r=>r[1]*10), v: rows.map(()=>1) } } });
  const url = 'http://localhost/api/chart/analyst?asset=' + encodeURIComponent(stock.key);
  const report = await (await GET(new Request(url))).json();
  assert.equal(report.chart.last, 179);
  assert.equal(report.configured, true);
  assert.equal(JSON.stringify(report).includes('test-key'), false);
  const post = (secret: string, revision = report.revision) => POST(new Request(url, {method: 'POST',
    headers: {'x-advisor-secret': secret}, body: JSON.stringify({asset: stock.key, revision})}));
  const orig = globalThis.fetch;
  globalThis.fetch = reply;
  try {
    assert.equal((await post('bad')).status, 403);
    assert.equal((await post('test-secret','f'.repeat(64))).status, 409);
    process.env.ARVAN_AI_DAILY_LIMIT = '1';
    assert.equal((await (await post('test-secret')).json()).text, 'تفسیر آزمایشی');
    assert.equal((await post('test-secret')).status, 429);
  } finally { globalThis.fetch = orig; }
  console.log('Chart analyst: trend, levels, stale and incomplete data, real route and mocked Arvan gateway OK');
}
main().catch(e => { console.error(e); process.exitCode = 1; });
