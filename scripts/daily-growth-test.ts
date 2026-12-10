import assert from 'node:assert/strict';
import { analyzeCloses, type AnalystAsset } from '../lib/engine/chart-analyst';
import { assessGrowth } from '../lib/engine/growth-watch';
import { dailyGrowth } from '../lib/daily-growth';
import { cacheKv, storeMode } from '../lib/store';
import { tehranDate, lastExpectedClose } from '../lib/num';
import { GET } from '../app/api/chart/growth/route';
import { growthMessage } from '../lib/telegram/growth';
import { WATCH_COINS, WATCH_STOCKS } from '../lib/growth-universe';

const asset: AnalystAsset = { key: 'btc', unit: 'تتر', label: 'BTC', source: 'test' };
const day = 86400000;
const utc = new Date().toISOString().slice(0, 10);
const start = Date.parse(utc) - 260 * day;
const date = (i: number) => new Date(start + i * day).toISOString().slice(0, 10);
// Flat base, then alternating advances/declines. Locate actual transitions instead of seeding a future return.
const rows: [string,number][] = Array.from({length:260}, (_, i) => [date(i), 100 + 6 * Math.sin(i / 3.4)]);
function chart(i: number) { return analyzeCloses(rows.slice(0, i+1), asset, date(i+1)); }
async function main() {
  assert.equal(storeMode, 'memory');
  assert.equal(assessGrowth(chart(25)).status, 'unavailable');
  const indices = rows.map((_, i) => i).filter(i => i >= 50 && chart(i).technical?.trend === 'up' &&
    chart(i-1).technical?.trend !== 'up');
  const idx = indices.at(-1)!;
  const signal = assessGrowth(chart(idx));
  assert.equal(signal.status, 'starting');
  if (signal.status !== 'starting') throw Error();
  const prior = indices.filter(i => i+5 <= idx);
  assert.equal(signal.samples, prior.length);
  const returns = prior.map(i => (rows[i+5][1]/rows[i][1]-1)*100).sort((a,b) => a-b);
  assert.ok(returns.length >= 5);
  assert.equal(signal.historicalMedian, (returns[Math.floor((returns.length-1)/2)]+returns[Math.floor(returns.length/2)])/2);
  assert.equal(assessGrowth(chart(idx+1)).status, 'quiet');
  const early = assessGrowth(chart(indices[0]));
  assert.ok(early.status === 'starting' && early.historicalMedian === null);
  const stale = analyzeCloses(rows.slice(0, idx+1), asset, date(idx+10));
  assert.equal(assessGrowth(stale).status, 'unavailable');
  const gap = analyzeCloses(rows.slice(0, idx+1).filter((_, i) => i !== idx-8), asset, date(idx+1));
  assert.equal(assessGrowth(gap).status, 'unavailable');
  const future = analyzeCloses([...rows.slice(0, idx+1), [date(idx+1), 900]], asset, date(idx+1));
  assert.deepEqual(assessGrowth(future), signal);

  assert.equal(lastExpectedClose('2026-12-12', true), '2026-12-09');
  assert.equal(lastExpectedClose('2026-12-12', false), '2026-12-11');
  const end = Date.parse(lastExpectedClose(tehranDate(), true));
  const localDates = rows.map((_, i) => new Date(end - (259 - i)*day).toISOString().slice(0,10));
  await cacheKv.set('hist:tse:v1', { dates:localDates, sym:Object.fromEntries([...WATCH_STOCKS, 'شتران'].map(s =>
    [s,{c:rows.map(r=>r[1]*10),v:rows.map(()=>1)}])) });
  // One provider is a full day behind. Coverage for the other four coins must survive.
  for (const c of WATCH_COINS) await cacheKv.set('src:dailyFull:'+c.symbol,
    {at:Date.now(), lastOkAt:Date.now(), ok:true, data:c.symbol === 'ADA' ? rows.slice(0,-1) : rows, via:'fetch'});
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => { throw Error('unexpected network fetch'); };
  try {
    const [report, same] = await Promise.all([dailyGrowth(), dailyGrowth()]);
    assert.deepEqual(report, same);
    assert.equal(report.date, tehranDate());
    assert.ok(report.stocks.some(r => r.asset.label === 'شتران'));
    assert.equal(report.coins.length, WATCH_COINS.length);
    assert.ok(report.stocks.every(r=>r.status !== 'unavailable'));
    assert.equal(report.coins.filter(r=>r.status === 'unavailable').length, 1);
    assert.equal(report.coins.find(r=>r.asset.key === 'pair:ADA')?.status, 'unavailable');
    assert.deepEqual(await (await GET()).json(), report);
    assert.match(await growthMessage(), /بورس ایران/);
  } finally { globalThis.fetch = originalFetch; }
  console.log('Daily growth: onset, sustained trend, freshness, completed sessions, five-session replay, cache, API and digest OK');
}
main().catch(e=>{ console.error(e); process.exitCode=1; });
