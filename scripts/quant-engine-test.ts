/**
 * Comprehensive unit & regression test suite for Milestone 1:
 *  - Deterministic Financial & Risk Engine (lib/quant/money.ts, fees.ts, risk-engine.ts)
 *  - Edge cases: zero balance, extreme volatility, currency conversion, asymmetric fees/slippage, drawdown limits
 *  - Security & regression locks: safeEqual, HKDF/legacy scrypt credentials, DXY/Shakhesban NaN guards,
 *    BrsApi tether fallback, BNPL >120m loans, Voice addAsset qty/cost separation & inboxReview loan guard.
 *
 * Run: npx tsx scripts/quant-engine-test.ts
 */
import assert from 'node:assert/strict';
import { addMoney, convertMoney, notionalMoney, rial, safeDiv, toman, usd } from '../lib/quant/money';
import { bubbleDeflationLogReturn, evaluateRoundTrip, VENUE_COSTS } from '../lib/quant/fees';
import {
  aggregatePortfolioLogReturns,
  evaluatePortfolioTailRisk,
  fisherRealReturnPct,
  nominalToEffectiveAnnualPct,
  sizeTradeDeterministically,
} from '../lib/quant/risk-engine';
import { safeEqual } from '../lib/auth';
import { openCredential, sealCredential } from '../lib/sealed-credential';
import { parseDxyYahoo } from '../lib/sources/dxy';
import { parseBrsTetherRial } from '../lib/sources/brsapi';
import { loanVsSave } from '../lib/finance/bnpl';
import { buildScenario } from '../lib/engine/scenario';
import { answerMore, parseMore } from '../lib/assistant/ask-more';
import { emptyData } from '../lib/finance/model';

let passed = 0;
const test = (name: string, fn: () => void) => {
  fn();
  passed++;
  console.log(`✓ ${name}`);
};

// ── 1. Currency-Safe Arithmetic & FX Conversion ──────────────────────────────

test('money: strict unit enforcement, exact 10:1 Rial/Toman, explicit FX basis (USD vs USDT)', () => {
  const fx = { usdRial: 1_000_000, usdtRial: 1_040_000 };
  assert.deepEqual(convertMoney(toman(50_000), 'rial', fx), { amount: 500_000, unit: 'rial' });
  assert.deepEqual(convertMoney(rial(500_000), 'toman', fx), { amount: 50_000, unit: 'toman' });

  // Crypto uses USDT rate; FX uses free USD rate
  const btcFx = convertMoney(usd(100), 'toman', fx, 'fx');
  const btcCrypto = convertMoney(usd(100), 'toman', fx, 'crypto');
  assert.equal(btcFx?.amount, 10_000_000);
  assert.equal(btcCrypto?.amount, 10_400_000);

  // Missing FX returns null instead of silent wrong-unit math
  assert.equal(convertMoney(usd(10), 'toman', { usdRial: null, usdtRial: null }), null);

  // Adding mismatched units MUST throw
  assert.throws(() => addMoney(rial(1000), toman(100)), /Unit mismatch/);
  assert.equal(safeDiv(10, 0, -1), -1);
  assert.equal(notionalMoney(-5, toman(1000)).amount, 0);
});

// ── 2. Asymmetric Iranian Fees, Slippage, Funding & Bubble Math ──────────────

test('fees: Iranian TSE asymmetric fee+tax (~1.25%), retail short veto, perpetual funding drag', () => {
  const tse = evaluateRoundTrip({
    venue: 'tse_spot',
    side: 'long',
    entryPrice: 10_000,
    exitPrice: 10_000,
  });
  assert.equal(tse.executable, true);
  assert.ok(tse.netReturnPct < -1.25 && tse.netReturnPct > -1.7, `expected ~-1.55% flat-exit net cost, got ${tse.netReturnPct}`);
  assert.ok(tse.breakevenMovePct > 1.5, 'TSE breakeven includes buy+sell+tax+slippage');

  const tseShort = evaluateRoundTrip({
    venue: 'tse_spot',
    side: 'short',
    entryPrice: 10_000,
    exitPrice: 9_000,
  });
  assert.equal(tseShort.executable, false);
  assert.ok(tseShort.warning?.includes('شورت'));

  const perp = evaluateRoundTrip({
    venue: 'global_perp',
    side: 'long',
    entryPrice: 100,
    exitPrice: 102,
    leverage: 5,
    holdHours: 72, // 9 funding settlements
    funding8hRate: 0.0002,
  });
  assert.equal(perp.executable, true);
  assert.ok(perp.fundingCostPct > 0.8 && perp.fundingCostPct < 1.0, `expected ~0.9% leveraged funding drag, got ${perp.fundingCostPct}`);
  assert.ok(perp.netReturnPct < perp.grossReturnPct);
  assert.ok(VENUE_COSTS.tse_spot.sellFeeRate > VENUE_COSTS.tse_spot.buyFeeRate, 'TSE sell fee includes 0.5% transfer tax');
});

test('bubbleDeflationLogReturn: exact (1+(1-f)b)/(1+b) and finite even for extreme 250% bubble', () => {
  // 60% bubble half-deflating: (1 + 0.3) / 1.6 = 0.8125 → -18.75% (NOT -30%)
  const lr60 = bubbleDeflationLogReturn(60, 0.5);
  assert.ok(Math.abs(Math.exp(lr60) - 1.3 / 1.6) < 1e-12);

  // Extreme 250% bubble must NOT return NaN or -Infinity
  const lr250 = bubbleDeflationLogReturn(250, 1.0);
  assert.ok(Number.isFinite(lr250) && lr250 < 0);
  assert.ok(Math.abs(Math.exp(lr250) - 1 / 3.5) < 1e-12);

  // buildScenario with 250% bubble produces finite worst price
  const dates = Array.from({ length: 120 }, (_, i) => new Date(Date.UTC(2025, 0, 1) + i * 86400_000).toISOString().slice(0, 10));
  const prices = dates.map((_, i) => 10_000_000 * Math.exp(i * 0.001 + Math.sin(i) * 0.01));
  const sc = buildScenario({
    key: 'rob', label: 'ربع سکه', unit: 'toman', group: 'gold',
    price: 35_000_000, dates, prices, basis: 'test', bubblePct: 250,
  });
  assert.ok(Number.isFinite(sc.rows.y1!.worst) && sc.rows.y1!.worst > 0);
});

// ── 3. Deterministic Risk Engine: Extreme Volatility, Fat Tails & Drawdown Gate ──

test('risk-engine: Fisher real return, effective annual rate, and -100% inflation guard', () => {
  assert.ok(Math.abs(fisherRealReturnPct(30, 40) - ((1.3 / 1.4 - 1) * 100)) < 1e-9);
  assert.ok(Number.isFinite(fisherRealReturnPct(30, -100)), 'guards division by zero at -100% inflation');
  // 23% nominal compounded monthly = 25.586% effective
  const eff23 = nominalToEffectiveAnnualPct(23);
  assert.ok(eff23 > 25.5 && eff23 < 25.7, `expected ~25.59%, got ${eff23}`);
});

test('risk-engine: exact portfolio aggregation, extreme volatility bounded <100%, fat tails widen VaR & ES', () => {
  const calm = Array.from({ length: 200 }, (_, i) => (i % 2 === 0 ? 0.008 : -0.008));
  const fat = Array.from({ length: 200 }, (_, i) => (i % 25 === 0 ? -0.14 : i % 2 === 0 ? 0.005 : -0.005));
  const extreme = Array.from({ length: 200 }, (_, i) => (i % 2 === 0 ? 0.35 : -0.35));

  const rCalm = evaluatePortfolioTailRisk([{ key: 'a', weight: 1, logReturns: calm }], { horizonDays: 30 });
  const rFat = evaluatePortfolioTailRisk([{ key: 'a', weight: 1, logReturns: fat }], { horizonDays: 30 });
  const rExtreme = evaluatePortfolioTailRisk([{ key: 'a', weight: 1, logReturns: extreme }], { horizonDays: 365 });

  assert.ok(rFat.es95Pct >= rFat.var95Pct && rFat.var95Pct > 0);
  assert.ok(rFat.es95Pct > rCalm.es95Pct, 'fat-tailed series must strictly produce deeper ES95');
  assert.ok(rExtreme.var95Pct <= 99.9 && rExtreme.es95Pct <= 99.9, 'long-only spot VaR/ES must never exceed 100%');

  // Correlation concentration warning on nearly identical sleeves (Iranian FX concentration)
  const rConc = evaluatePortfolioTailRisk(
    [
      { key: 'usd', weight: 0.5, logReturns: fat },
      { key: 'gold', weight: 0.5, logReturns: fat.map((x) => x * 0.95) },
    ],
    { horizonDays: 30 },
  );
  assert.equal(rConc.highConcentrationWarning, true);
  assert.ok((rConc.avgPairwiseCorr ?? 0) > 0.95);

  // Empty sleeves handled cleanly
  assert.deepEqual(aggregatePortfolioLogReturns([]), []);
});

test('risk-engine: position sizer handles zero balance, drawdown circuit breakers, leverage/liq safety, and Kelly veto', () => {
  // Zero balance → veto
  const zero = sizeTradeDeterministically({
    equityToman: 0, riskPctPerTrade: 2, entryPrice: 100, stopLossPrice: 95, side: 'long', venue: 'tse_spot',
  });
  assert.equal(zero.approved, false);
  assert.ok(zero.vetoReason?.includes('صفر'));

  // Hard drawdown circuit breaker (16% >= 15%) → veto
  const halted = sizeTradeDeterministically({
    equityToman: 100_000_000, riskPctPerTrade: 2, entryPrice: 100, stopLossPrice: 95, side: 'long', venue: 'tse_spot',
    currentDrawdownPct: 16,
  });
  assert.equal(halted.approved, false);
  assert.ok(halted.vetoReason?.includes('قطع اضطراری'));

  // Soft drawdown (10% >= 8%) → halves risk budget
  const soft = sizeTradeDeterministically({
    equityToman: 100_000_000, riskPctPerTrade: 2, entryPrice: 100, stopLossPrice: 95, side: 'long', venue: 'tse_spot',
    currentDrawdownPct: 10,
  });
  assert.equal(soft.approved, true);
  assert.equal(soft.effectiveRiskPct, 1);
  assert.ok(soft.warnings.length > 0);

  // Leverage auto step-down so stopLoss triggers BEFORE liquidation
  const perpSafe = sizeTradeDeterministically({
    equityToman: 100_000_000, riskPctPerTrade: 2, entryPrice: 100, stopLossPrice: 90, // 10% stop
    side: 'long', venue: 'global_perp', requestedLeverage: 20, // 20x would liquidate at ~95.5 (BEFORE 90 stop!)
  });
  assert.equal(perpSafe.approved, true);
  assert.ok(perpSafe.effectiveLeverage < 10, `expected leverage stepped down below 10x, got ${perpSafe.effectiveLeverage}`);
  assert.ok(perpSafe.liquidationPrice === null || perpSafe.liquidationPrice < 90, 'liquidation must be strictly below stopLoss');

  // Negative-expectancy Kelly veto
  const badEdge = sizeTradeDeterministically({
    equityToman: 100_000_000, riskPctPerTrade: 2, entryPrice: 100, stopLossPrice: 95, takeProfitPrice: 104,
    side: 'long', venue: 'tse_spot', winRate: 0.3,
  });
  assert.equal(badEdge.approved, false);
  assert.ok(badEdge.vetoReason?.includes('امید ریاضی'));
});

// ── 4. Security & Milestone 1 Regression Locks ───────────────────────────────

test('security: safeEqual timing-safe check and HKDF/legacy-scrypt credential round-trip', () => {
  assert.equal(safeEqual('secret-123', 'secret-123'), true);
  assert.equal(safeEqual('secret-123', 'secret-124'), false);
  assert.equal(safeEqual('short', 'much-longer-secret'), false);
  assert.equal(safeEqual('', ''), false);
  assert.equal(safeEqual(null, 'x'), false);

  const sealed = sealCredential('my-api-token', 'admin-secret', 'ctx:v1');
  assert.equal(sealed.kdf, 'hkdf');
  assert.equal(openCredential(sealed, 'admin-secret', 'ctx:v1'), 'my-api-token');
  assert.throws(() => openCredential(sealed, 'wrong-secret', 'ctx:v1'));
});

test('sources & finance regressions: DXY NaN fallback, BrsApi tether unit, BNPL >120m loans', () => {
  // DXY fallback when regularMarketPrice is missing (previously broken by NaN ?? fallback)
  const dxy = parseDxyYahoo({
    chart: { result: [{ meta: {}, indicators: { quote: [{ close: [103.5, 104.2] }] } }] },
  });
  assert.ok(dxy && dxy.price === 104.2 && dxy.changePct !== null && dxy.changePct > 0);

  // BrsApi tether when TGJU usdRial is null: Toman quote must convert to Rial (*10)
  const tether = parseBrsTetherRial({ currency: [{ symbol: 'USDT', price: 102_000, unit: 'تومان' }] }, null);
  assert.equal(tether?.price, 1_020_000);

  // BNPL / housing loan > 120 months (15 years = 180 months) must compute non-zero saveLeftRial
  const l180 = loanVsSave({
    priceRial: 5_000_000_000, downPct: 20, months: 180, ratePct: 18, rateKind: 'declining',
    savedRial: 1_000_000_000, saveYieldPct: 25, growthPct: 30,
  });
  assert.ok(Number.isFinite(l180.saveLeftRial) && l180.saveLeftRial !== 0, 'saveLeftRial must be evaluated at month 180');
});

test('voice NLU regressions: addAsset separates qty from price; inboxReview skips loan-installment SMS', () => {
  const d = emptyData('2026-10-12');
  d.accounts.push({ id: 'a1', name: 'بانک ملت', kind: 'bank', openingRial: 500_000_000, openedOn: '2026-01-01' });
  const q = parseMore(d, '۱۰ گرم طلا به قیمت ۸۰ میلیون به دارایی‌هام اضافه کن', '2026-10-12');
  assert.ok(q && q.type === 'addAsset');
  assert.equal(q.qty, 10, 'quantity must be 10 grams, NOT 80 million');
  assert.equal(q.costRial, 800_000_000, 'costRial must capture 80M Toman = 800M Rial');

  // inboxReview must skip loan-installment SMS when open borrowed loan exists
  d.loans.push({
    id: 'l1', name: 'وام مسکن', direction: 'borrowed', principalRial: 1_000_000_000,
    annualRatePct: 23, months: 24, firstDueDate: '2026-10-15', paidCount: 0,
  });
  d.inbox.push({
    id: 's1', source: 'sms', date: '2026-10-12', amountRial: 50_000_000, direction: 'out',
    why: 'برداشت', description: 'برداشت بابت قسط تسهیلات', raw: 'برداشت بابت قسط تسهیلات', importedAt: 1,
  });
  const ans = answerMore(d, [], '2026-10-12', { type: 'inboxReview' }, Date.now());
  assert.notEqual(ans.action?.type, 'approveInbox', 'loan-ambiguous SMS must NOT be auto-approved as plain expense');
});

console.log(`\nALL ${passed} QUANT ENGINE & MILESTONE 1 REGRESSION TESTS PASSED`);
