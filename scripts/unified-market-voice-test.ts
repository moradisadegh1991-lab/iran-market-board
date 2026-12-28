/**
 * Unit & integration verification for:
 *  - Unified 4-Pillar Market Hub engine (lib/market-sectors.ts: stocks, crypto, metals, fx)
 *  - Full Conversational Financial Advisory Voice Agent (lib/assistant/financial-coach.ts)
 *
 * Run: npx tsx scripts/unified-market-voice-test.ts
 */
import assert from 'node:assert/strict';
import {
  buildSectorAnalystBrief,
  buildSectorTimeline,
  computeSectorHoldings,
  MARKET_SECTORS,
  validSector,
} from '../lib/market-sectors';
import { answerFinancialAdvice, isFinancialGuidanceQuery, matchPriorityFinancialAdvice } from '../lib/assistant/financial-coach';
import { emptyData } from '../lib/finance/model';
import type { PriceItem } from '../lib/finance/calc';
import type { Snapshot } from '../lib/types';

let passed = 0;
const test = (name: string, fn: () => void) => {
  fn();
  passed++;
  console.log(`✓ ${name}`);
};

const T = '2026-10-12';
const M = 10_000_000;
const items: PriceItem[] = [
  { key: 'usd', price: 100_000, unit: 'toman' },
  { key: 'usdt', price: 104_000, unit: 'toman' },
  { key: 'g18', price: 10_000_000, unit: 'toman' },
  { key: 'coin', price: 110_000_000, unit: 'toman' },
  { key: 'btc', price: 90_000, unit: 'usd' },
  { key: 'eth', price: 3_200, unit: 'usd' },
];

const snap = {
  version: 2,
  generatedAt: '2026-10-12T08:00:00.000Z',
  storeMode: 'memory',
  sources: [],
  live: {
    items: [
      { key: 'usd', label: 'دلار آزاد', price: 100_000, unit: 'toman', changePct: 1.5 },
      { key: 'usdt', label: 'تتر', price: 104_000, unit: 'toman', changePct: 1.8 },
      { key: 'g18', label: 'طلای ۱۸ عیار', price: 10_000_000, unit: 'toman', changePct: 2.1 },
      { key: 'coin', label: 'سکه امامی', price: 110_000_000, unit: 'toman', changePct: 2.5 },
      { key: 'btc', label: 'بیت‌کوین', price: 90_000, unit: 'usd', changePct: 3.0 },
      { key: 'eth', label: 'اتریوم', price: 3_200, unit: 'usd', changePct: 2.2 },
      { key: 'tse', label: 'شاخص کل بورس', price: 2_850_000, unit: 'point', changePct: 1.1 },
      { key: 'dxy', label: 'شاخص دلار (DXY)', price: 104.2, unit: 'point', changePct: -0.3 },
    ],
    goldRoutes: [
      { key: 'g18', label: 'طلای ۱۸ عیار', tomanPerGram: 13_333_333, premiumPct: 1.2, vsBestPct: 0 },
      { key: 'coin', label: 'سکه امامی', tomanPerGram: 15_021_000, premiumPct: 19.5, vsBestPct: 12.6 },
    ],
    coinBubblePct: 19.5,
    g18BubblePct: 1.2,
    nimBubblePct: 24,
    robBubblePct: 35,
    silverBubblePct: 3,
    usdtPremiumPct: 4.0,
  },
  stocks: {
    rows: [
      { rank: 1, symbol: 'فولاد', name: 'فولاد مبارکه', price: 45_000, chgToday: 2.5, r20: 12, r60: 20, volSurge: 1.8, pe: 6.2, sector: 'فلزات', score: 82, riskMonth: 35, reasons: ['روند صعودی قوی'], flags: [] },
    ],
    mode: 'history',
    historyDays: 200,
    note: '',
  },
  crypto: {
    coins: [
      { rank: 1, id: 'solana', symbol: 'SOL', name: 'Solana', price: 220, mcap: 9e10, m24: 4, m7: 14, m30: 25, turnoverPct: 6, weeklyVolPct: 9, score: 84, riskWeek: 32, reasons: ['مومنتوم قوی'], onNobitex: true },
    ],
    memes: [],
    note: '',
  },
  risk: [
    {
      key: 'g18', label: 'طلای ۱۸', unit: 'toman', price: 10_000_000, points: 200, firstDate: '2025-01-01', annualVolPct: 28,
      horizons: {
        d1: null, w1: null,
        m1: { buy: 40, hold: 35, sell: 55, pDown: 0.35, pUp: 0.65, expReturnPct: 4.2, rangeLow: 9_400_000, rangeHigh: 10_800_000, confidence: 0.85, signal: 'entry-low' },
        m3: { buy: 38, hold: 32, sell: 60, pDown: 0.28, pUp: 0.72, expReturnPct: 12.5, rangeLow: 9_200_000, rangeHigh: 12_200_000, confidence: 0.85, signal: 'entry-low' },
        m6: null, y1: null,
      },
    },
  ],
  scenarios: {
    assets: [
      {
        key: 'g18', label: 'طلای ۱۸', unit: 'toman', group: 'gold', price: 10_000_000, points: 200, basis: 'test', annualVolPct: 28, drivers: [], summary: '',
        rows: {
          d1: null, w1: null,
          m1: { h: 'm1', label: '۱ ماهه', days: 30, worst: 9_200_000, base: 10_400_000, best: 11_500_000, worstPct: -8, basePct: 4, bestPct: 15, histWorstPct: -12, histBestPct: 22, confidence: 0.8 },
          m3: null, m6: null,
          y1: { h: 'y1', label: '۱ ساله', days: 365, worst: 10_500_000, base: 14_500_000, best: 19_000_000, worstPct: 5, basePct: 45, bestPct: 90, histWorstPct: -10, histBestPct: 120, confidence: 0.8 },
        },
      },
    ],
    note: '',
  },
  portfolios: {} as Snapshot['portfolios'],
  defaultProfile: 'balanced',
} as unknown as Snapshot;

function sampleBook() {
  const d = emptyData(T);
  d.accounts.push(
    { id: 'a1', name: 'بانک ملت', kind: 'bank', openingRial: 50 * M, openedOn: '2026-08-01' },
    { id: 'f1', name: 'صندوق درآمد ثابت', kind: 'fund', openingRial: 200 * M, openedOn: '2026-08-01' },
  );
  d.assets.push(
    { id: 'as-g', name: 'طلای ۱۸ عیار', kind: 'market', key: 'g18', qty: 3, costRial: 20 * M, boughtOn: '2025-10-12' },
    { id: 'as-usd', name: 'دلار آزاد', kind: 'market', key: 'usd', qty: 1000, costRial: 70 * M, boughtOn: '2025-10-12' },
    { id: 'as-stk', name: 'سهام فولاد مبارکه', kind: 'manual', valueRial: 150 * M, costRial: 120 * M, boughtOn: '2025-10-12', liquid: true },
    { id: 'as-btc', name: 'بیت‌کوین', kind: 'market', key: 'btc', qty: 0.01, costRial: 70 * M, boughtOn: '2025-10-12' },
  );
  d.txns.push(
    { id: 'e1', date: '2026-09-20', kind: 'expense', amountRial: 30 * M, accountId: 'a1', categoryId: 'c-food', note: 'خوراک' },
    { id: 'i1', date: '2026-09-20', kind: 'income', amountRial: 80 * M, accountId: 'a1', categoryId: 'i-salary', note: 'حقوق' },
  );
  d.loans.push({
    id: 'l1', name: 'وام مسکن', direction: 'borrowed', principalRial: 300 * M,
    annualRatePct: 23, months: 36, firstDueDate: '2026-10-20', paidCount: 6,
  });
  return d;
}

test('4-pillar market sectors: stocks, crypto, metals, fx all compute holdings, analyst briefs, and timelines', () => {
  assert.equal(MARKET_SECTORS.length, 4);
  assert.deepEqual(MARKET_SECTORS.map((s) => s.id), ['stocks', 'crypto', 'metals', 'fx']);
  assert.equal(validSector('unknown'), 'metals');

  const d = sampleBook();
  for (const s of MARKET_SECTORS) {
    const h = computeSectorHoldings(s.id, d, items, T);
    assert.ok(h.totalValueRial > 0, `expected user holding in ${s.id}`);
    assert.ok(h.rows.length >= 1);

    const brief = buildSectorAnalystBrief(s.id, snap, d, items, T, null);
    assert.ok(brief.headline.length > 10);
    assert.ok(brief.proposals.length >= 1, `expected analyst income proposals in ${s.id}`);

    const tl = buildSectorTimeline(s.id, s.defaultChartAsset, snap, new Date('2026-10-12T06:30:00Z'));
    assert.ok(tl.todayJalali.length > 0 && tl.sessionLabel.length > 0);
    assert.equal(tl.horizons.length, 6);
  }
});

test('Voice Financial Advisory Agent answers loans, investment comparisons, stress tests, buckets, sectors, and checkups', () => {
  const d = sampleBook();

  // 1. Loan calculation question
  const loan = answerFinancialAdvice(d, items, T, 'وام ۲۰۰ میلیونی ۲۳ درصد برای ۲۴ ماه بگیرم یا نه؟', snap);
  assert.ok(loan && loan.intent === 'loan_advice');
  assert.match(loan.text, /قسط ماهانه/);
  assert.match(loan.speech, /قسط/);

  // 2. Gold vs Dollar comparison
  const cmp = answerFinancialAdvice(d, items, T, 'با ۵۰ میلیون طلا بخرم یا دلار؟', snap);
  assert.ok(cmp && cmp.intent === 'invest_compare');
  assert.match(cmp.text, /طلای ۱۸|حباب سکه/);

  // 3. Stress test question
  const stress = answerFinancialAdvice(d, items, T, 'تست استرس سبدم اگه دلار جهش کنه چطوره؟', snap);
  assert.ok(stress && stress.intent === 'stress_test');
  assert.match(stress.text, /حساس‌ترین سناریو/);

  // 4. Real return attribution
  const attr = answerFinancialAdvice(d, items, T, 'سود واقعیم بعد از تورم چقدره؟', snap);
  assert.ok(attr && attr.intent === 'real_attribution');
  assert.match(attr.text, /توهم اسمی/);

  // 5. Buckets & DCA
  const buck = answerFinancialAdvice(d, items, T, 'صندوق اضطراری و برنامه خرید پله‌ای ماهانه‌ام چطوره؟', snap);
  assert.ok(buck && buck.intent === 'buckets_dca');
  assert.match(buck.text, /صندوق اضطراری/);

  // 6. 4-pillar sector brief
  const sec = answerFinancialAdvice(d, items, T, 'وضعیت بازار فلزات و طلا چطوره؟ پیش‌بینی طلا چیه؟', snap);
  assert.ok(sec && sec.intent === 'sector_brief');
  assert.equal(sec.link?.href, '/market?sector=metals');

  // 7. Expense & comprehensive checkup
  const exp = answerFinancialAdvice(d, items, T, 'چطور هزینه‌هام رو کم کنم؟', snap);
  assert.ok(exp && exp.intent === 'expense_advice');

  const checkup = answerFinancialAdvice(d, items, T, 'یه راهنمایی مالی کلی بده وضعیت مالیم چطوره؟', snap);
  assert.ok(checkup && checkup.intent === 'wealth_checkup');

  // Non-financial noise returns null cleanly
  assert.equal(isFinancialGuidanceQuery('سلام هوا چطوره'), false);
  assert.equal(answerFinancialAdvice(d, items, T, 'سلام هوا چطوره', snap), null);
});

test('Priority advisory routing captures consultations without hijacking plain prices, commands, or transactions', () => {
  const d = sampleBook();

  // Must be captured BEFORE bare price lookup or transaction capture:
  assert.equal(matchPriorityFinancialAdvice(d, items, T, 'وام ۲۰۰ میلیونی ۲۳ درصد برای ۲۴ ماه بگیرم یا نه؟', snap)?.intent, 'loan_advice');
  assert.equal(matchPriorityFinancialAdvice(d, items, T, 'با ۵۰ میلیون طلا بخرم یا دلار؟', snap)?.intent, 'invest_compare');
  assert.equal(matchPriorityFinancialAdvice(d, items, T, 'تست استرس سبدم اگه دلار جهش کنه چطوره؟', snap)?.intent, 'stress_test');
  assert.equal(matchPriorityFinancialAdvice(d, items, T, 'وضعیت بازار فلزات و طلا چطوره؟ پیش‌بینی طلا چیه؟', snap)?.intent, 'sector_brief');
  assert.equal(matchPriorityFinancialAdvice(d, items, T, 'سود واقعیم بعد از تورم چقدره؟', snap)?.intent, 'real_attribution');
  assert.equal(matchPriorityFinancialAdvice(d, items, T, 'صندوق اضطراری و برنامه خرید پله‌ای ماهانه‌ام چطوره؟', snap)?.intent, 'buckets_dca');

  // Must NOT hijack existing commands, plain price checks, or transactions:
  assert.equal(matchPriorityFinancialAdvice(d, items, T, 'قیمت دلار الان چنده؟', snap), null);
  assert.equal(matchPriorityFinancialAdvice(d, items, T, '۵۰ هزار تومن نون خریدم', snap), null);
  assert.equal(matchPriorityFinancialAdvice(d, items, T, 'صد دلار خریدم', snap), null);
  assert.equal(matchPriorityFinancialAdvice(d, items, T, 'قسط بعدیم کیه؟', snap), null);
  assert.equal(matchPriorityFinancialAdvice(d, items, T, 'الان چی بخرم؟', snap), null);
  assert.equal(matchPriorityFinancialAdvice(d, items, T, 'دارایی‌هام از تورم جلو زدن؟', snap), null);
  assert.equal(matchPriorityFinancialAdvice(d, items, T, 'بودجه خوراک رو بکن ۱۵ میلیون', snap), null);
});

console.log(`\nALL ${passed} UNIFIED 4-PILLAR MARKET & VOICE AGENT TESTS PASSED`);
