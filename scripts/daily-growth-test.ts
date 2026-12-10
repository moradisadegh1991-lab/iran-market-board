import assert from 'node:assert/strict';
import { analyzeCloses, type AnalystAsset } from '../lib/engine/chart-analyst';
import { assessGrowth } from '../lib/engine/growth-watch';
import { dailyGrowth } from '../lib/daily-growth';
import { cacheKv, storeMode } from '../lib/store';
import { tehranDate, lastExpectedClose } from '../lib/num';
import { GET } from '../app/api/chart/growth/route';
import { growthLevels, formatLevel, LEVEL_LABELS } from '../lib/growth-levels';
import { growthMessages } from '../lib/telegram/growth';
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
  assert.deepEqual(growthLevels(596, 570.26, true), { entry:596, stop:570.2, target1:621.8, target2:647.6, target3:673.4 });
  assert.deepEqual(growthLevels(0.5123456, 0.5023456, false), { entry:0.5123456, stop:0.5023456, target1:0.5223456, target2:0.5323456, target3:0.5423456 });
  assert.equal(growthLevels(1, 1, false), null);
  assert.equal(growthLevels(0.1, 0.09, true), null);
  assert.ok(signal.levels);
  assert.ok(signal.levels.stop < signal.levels.entry && signal.levels.entry < signal.levels.target1);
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
  const signalRows = rows.slice(0, idx+1);
  const shifted = signalRows.map(([,p], i): [string,number] => [date(260-signalRows.length+i), p]);
  const localDates = shifted.map((_, i) => new Date(end - (shifted.length - 1 - i)*day).toISOString().slice(0,10));
  await cacheKv.set('hist:tse:v1', { dates:localDates, sym:Object.fromEntries([...WATCH_STOCKS, 'شتران'].map(s =>
    [s,{c:shifted.map(r=>r[1]*10),v:shifted.map(()=>1)}])) });
  // One provider is a full day behind. Coverage for the other four coins must survive.
  for (const c of WATCH_COINS) await cacheKv.set('src:dailyFull:'+c.symbol,
    {at:Date.now(), lastOkAt:Date.now(), ok:true, data:c.symbol === 'ADA' ? shifted.slice(0,-1) : shifted, via:'fetch'});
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
    const messages = await growthMessages();
    assert.ok(messages.every(m => m.length <= 4096));
    for (const row of [report.coins[0], report.stocks[0]]) {
      assert.ok(row.status === 'starting' && row.levels);
      const levels = row.levels;
      for (const [key, label] of LEVEL_LABELS)
        assert.ok(messages.join('\n').includes(label + '  ' + formatLevel(levels[key])));
    }
    assert.ok(report.coins.filter(r => r.status !== 'starting').every(r => !('levels' in r)));
  } finally { globalThis.fetch = originalFetch; }
  console.log('Daily growth: onset, sustained trend, freshness, completed sessions, five-session replay, cache, API and digest OK');
}
main().catch(e=>{ console.error(e); process.exitCode=1; });
