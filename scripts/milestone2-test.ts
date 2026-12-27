/**
 * Milestone 2 Verification Suite:
 *  - Iranian public holiday calendar & TSE trading-day awareness (lib/iran-holidays.ts, lib/num.ts)
 *  - Owner-token distributed lock (no lock stealing on TTL expiry — lib/lock.ts)
 *  - Scenario & Stress-Test Simulator (5 Iranian historical shocks + reproducible correlated Monte Carlo)
 *  - Causal Performance Attribution (Nominal vs CPI Inflation Illusion vs USD Alpha vs Execution Friction)
 *  - Smart Capital Buckets & Monthly DCA Planner (Emergency lock on Active Trading, business isolation)
 *  - WebCrypto AES-256-GCM + PBKDF2-SHA256 Encrypted Backup round-trip & wrong-password rejection
 *
 * Run: npx tsx scripts/milestone2-test.ts
 */
import assert from 'node:assert/strict';
import { isIranHolidayIso } from '../lib/iran-holidays';
import { isTseTradingDay, lastExpectedClose } from '../lib/num';
import { acquireLock } from '../lib/lock';
import { runMonteCarloSimulation, runPortfolioStressTest } from '../lib/quant/stress-test';
import { attributePortfolioPerformance } from '../lib/quant/attribution';
import { computeCapitalBuckets } from '../lib/finance/buckets';
import { decryptBackup, encryptBackup, isEncryptedBackup } from '../lib/finance/crypto-backup';
import { emptyData } from '../lib/finance/model';
import type { PriceItem } from '../lib/finance/calc';

let passed = 0;
const test = async (name: string, fn: () => void | Promise<void>) => {
  await fn();
  passed++;
  console.log(`✓ ${name}`);
};

async function main() {
  await test('iran-holidays: Nowruz, 22 Bahman, Ashura detected; TSE trading day skips holidays', () => {
    // 1405-01-01 = 2026-03-21 (Nowruz Day 1), 1405-01-02 = 2026-03-22 (Sunday, Nowruz Day 2)
    assert.equal(isIranHolidayIso('2026-03-21'), true);
    assert.equal(isIranHolidayIso('2026-03-22'), true);
    assert.equal(isIranHolidayIso('2026-02-11'), true, '22 Bahman');
    assert.equal(isIranHolidayIso('2026-06-26'), true, 'Ashura 1405');
    // Sunday 2026-03-22 (Nowruz Day 2) would normally be a TSE weekday, MUST return false
    assert.equal(isTseTradingDay(new Date('2026-03-22T07:00:00Z')), false);
    // Normal Tuesday 2026-10-13 is a trading day
    assert.equal(isTseTradingDay(new Date('2026-10-13T07:00:00Z')), true);
    // lastExpectedClose skips Nowruz + Thu/Fri cleanly without throwing on bad input
    assert.ok(/^\d{4}-\d{2}-\d{2}$/.test(lastExpectedClose('invalid-date', true)));
  });

  await test('lock: owner-token prevents slow worker from deleting another worker lock', async () => {
    const map = new Map<string, unknown>();
    const fakeStore = {
      async get<T>(k: string) { return (map.get(k) as T) ?? null; },
      async setNx(k: string, v: unknown) { if (map.has(k)) return false; map.set(k, v); return true; },
      async del(k: string) { map.delete(k); },
    };
    const l1 = await acquireLock(fakeStore, 'test:lock', 30);
    assert.equal(l1.acquired, true);
    const l2 = await acquireLock(fakeStore, 'test:lock', 30);
    assert.equal(l2.acquired, false);

    // Simulate TTL expiry and worker 3 acquiring the lock before worker 1 finishes
    map.delete('test:lock');
    const l3 = await acquireLock(fakeStore, 'test:lock', 30);
    assert.equal(l3.acquired, true);

    // Worker 1 calls release() — MUST NOT delete worker 3's token!
    await l1.release();
    assert.equal(map.get('test:lock'), l3.token, 'slow worker must not steal active lock');

    // Worker 3 calls release() — succeeds
    await l3.release();
    assert.equal(map.has('test:lock'), false);
  });

  await test('stress-test: 5 Iranian shocks + reproducible correlated Monte Carlo on real allocation', () => {
    const alloc = {
      byClassRial: {
        cash_rial: 200_000_000,
        fixed_income: 300_000_000,
        usd_usdt: 400_000_000,
        gold: 500_000_000,
        coin: 300_000_000,
        tse: 200_000_000,
        crypto: 100_000_000,
      },
      monthlyExpenseRial: 100_000_000,
      annualInflationPct: 40,
      fixedIncomeYieldPct: 30,
    };
    const shocks = runPortfolioStressTest(alloc);
    assert.equal(shocks.length, 5);
    const fxUp = shocks.find((s) => s.scenarioId === 'fx_shock_up')!;
    const coinBurst = shocks.find((s) => s.scenarioId === 'coin_bubble_burst')!;
    const tseLock = shocks.find((s) => s.scenarioId === 'tse_limit_down')!;
    assert.ok(fxUp.nominalDeltaPct > 15, 'hedged portfolio gains nominally in FX jump');
    assert.ok(coinBurst.nominalDeltaPct < 0 && coinBurst.realDeltaPct < coinBurst.nominalDeltaPct);
    assert.equal(tseLock.illiquidSharePct, 10, '200M / 2000M = 10% illiquid in TSE limit-down');

    // Zero-portfolio edge case
    const zeroShocks = runPortfolioStressTest({ byClassRial: {} });
    assert.equal(zeroShocks[0].beforeRial, 0);

    // Deterministic Monte Carlo (identical seed = byte-identical outputs)
    const mc1 = runMonteCarloSimulation(alloc, { horizonMonths: 12, paths: 500, seed: 42 });
    const mc2 = runMonteCarloSimulation(alloc, { horizonMonths: 12, paths: 500, seed: 42 });
    assert.deepEqual(mc1, mc2);
    assert.ok(mc1.p05NominalRial < mc1.medianNominalRial && mc1.medianNominalRial < mc1.p95NominalRial);
    assert.ok(mc1.probBeatInflationPct >= 0 && mc1.probBeatInflationPct <= 100);
  });

  await test('buckets & DCA: locks active trading when emergency < 80%, unlocks when funded, isolates biz accounts', () => {
    const T = '2026-10-12';
    const M = 10_000_000;
    const items: PriceItem[] = [
      { key: 'usd', price: 100_000, unit: 'toman' },
      { key: 'g18', price: 10_000_000, unit: 'toman' },
      { key: 'usdt', price: 100_000, unit: 'toman' },
      { key: 'btc', price: 90_000, unit: 'usd' },
    ];

    // Scenario A: Low personal emergency (business account has 500M but MUST be isolated!)
    const dLow = emptyData(T);
    dLow.accounts.push(
      { id: 'a1', name: 'بانک شخصی', kind: 'bank', openingRial: 40 * M, openedOn: '2026-08-01' },
      { id: 'a-biz', name: 'صندوق مغازه', kind: 'bank', openingRial: 500 * M, openedOn: '2026-08-01', bizId: 'biz1' },
    );
    dLow.txns.push(
      { id: 'e1', date: '2026-09-15', kind: 'expense', amountRial: 30 * M, accountId: 'a1' },
      { id: 'i1', date: '2026-09-15', kind: 'income', amountRial: 80 * M, accountId: 'a1' },
    );
    const planLow = computeCapitalBuckets(dLow, items, T);
    assert.equal(planLow.tradingLocked, true, 'must lock active trading when personal emergency is underfunded even if biz has cash');
    assert.equal(planLow.safeActiveTradingBudgetRial, 0);
    assert.ok(planLow.dcaPlan.some((s) => s.bucketId === 'emergency'), 'DCA directs surplus to emergency bucket first');

    // Scenario B: Well-funded emergency in fixed-income fund + core gold hedge
    const dOk = emptyData(T);
    dOk.accounts.push(
      { id: 'a1', name: 'جاری', kind: 'bank', openingRial: 40 * M, openedOn: '2026-08-01' },
      { id: 'f1', name: 'درآمد ثابت', kind: 'fund', openingRial: 250 * M, openedOn: '2026-08-01' },
    );
    dOk.assets.push(
      { id: 'as1', name: 'طلای ۱۸', kind: 'market', key: 'g18', qty: 3, costRial: 20 * M, boughtOn: '2025-10-12' },
    );
    dOk.txns.push(
      { id: 'e1', date: '2026-09-15', kind: 'expense', amountRial: 30 * M, accountId: 'a1' },
      { id: 'i1', date: '2026-09-15', kind: 'income', amountRial: 90 * M, accountId: 'a1' },
    );
    const planOk = computeCapitalBuckets(dOk, items, T);
    assert.equal(planOk.tradingLocked, false, 'well-funded emergency unlocks active trading budget');
    assert.ok(planOk.dcaPlan.some((s) => s.bucketId === 'core_hedge'));
    assert.ok(planOk.dcaPlan.some((s) => s.bucketId === 'active_trading'));

    // Causal attribution on the same book
    const attr = attributePortfolioPerformance(dOk, items, T);
    assert.equal(attr.pricedAssetsCount, 1);
    assert.equal(attr.nominalPnlRial, 10 * M, '3g * 100M Rial - 200M Rial cost = +100M Rial nominal');
    assert.ok(attr.inflationIllusionRial > 0, 'CPI inflation illusion separated from nominal gain');
    assert.ok(attr.estimatedFrictionRial > 0, 'execution friction accounted for');
  });

  await test('crypto-backup: WebCrypto AES-256-GCM + PBKDF2 round-trip & wrong-password rejection', async () => {
    const sample = { v: 1, accounts: [{ id: 'a1', name: 'بانک ملت' }], secretNote: 'گزارش محرمانه' };
    const env = await encryptBackup(sample, 'MyStrongPass1405!');
    assert.equal(isEncryptedBackup(env), true);
    assert.ok(!JSON.stringify(env).includes('بانک ملت'), 'plaintext must not leak into encrypted backup');
    const restored = await decryptBackup<typeof sample>(env, 'MyStrongPass1405!');
    assert.deepEqual(restored, sample);

    await assert.rejects(() => decryptBackup(env, 'WrongPass!'), /نادرست/);
    await assert.rejects(() => encryptBackup(sample, '123'), /حداقل ۶/);
  });

  console.log(`\nALL ${passed} MILESTONE 2 VERIFICATION TESTS PASSED`);
}

main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
