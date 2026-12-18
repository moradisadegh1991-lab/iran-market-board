/**
 * Verifies the Iranian inflationary-economy 3-pillar engine and fast-logging habit helper
 * (lib/finance/economy.ts) plus advisorSummary().inflationStrategy (Rule 7 privacy).
 * Run: npx tsx scripts/economy-test.ts
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { addDays, advisorSummary, type PriceItem } from '../lib/finance/calc';
import { economyStrategy, loggingHabit } from '../lib/finance/economy';
import { emptyData, type FinanceData } from '../lib/finance/model';

let n = 0;
const ok = (name: string, fn: () => void) => {
  fn();
  n++;
  console.log(`✓ ${name}`);
};

const T = '2026-10-12'; // ۲۰ مهر ۱۴۰۵
const M = 10_000_000; // 1 million toman in rial

const items: PriceItem[] = [
  { key: 'usd', price: 100_000, unit: 'toman' }, // 1,000,000 rial
  { key: 'g18', price: 10_000_000, unit: 'toman' }, // 100,000,000 rial
];

function sampleBook(): FinanceData {
  const d = emptyData(T);
  d.settings.inflationPct = 40;
  d.settings.safeYieldPct = 30;
  d.settings.emergencyMonths = 4;
  d.accounts[0].openingRial = 5 * M; // a-cash
  d.accounts.push({ id: 'a-mellat', name: 'بانک ملت', kind: 'bank', openingRial: 120 * M, openedOn: '2026-09-01' });
  d.accounts.push({ id: 'a-fund', name: 'صندوق امین', kind: 'fund', openingRial: 50 * M, openedOn: '2026-09-01' });
  d.assets.push({
    id: 'as-1',
    name: 'طلای ۱۸ عیار',
    kind: 'market',
    key: 'g18',
    qty: 20, // 20g × 10m = 200m toman
    boughtOn: '2025-10-12',
    costRial: 100 * M,
    usdRialAtBuy: 650_000,
  });
  d.txns.push(
    { id: 't1', date: addDays(T, -2), kind: 'income', amountRial: 40 * M, accountId: 'a-mellat', categoryId: 'i-salary', note: 'حقوق' },
    { id: 't2', date: addDays(T, -2), kind: 'expense', amountRial: 6 * M, accountId: 'a-mellat', categoryId: 'c-food', note: 'سوپر' },
    { id: 't3', date: addDays(T, -1), kind: 'expense', amountRial: 4 * M, accountId: 'a-mellat', categoryId: 'c-food', note: 'سوپر' },
    { id: 't4', date: T, kind: 'expense', amountRial: 2 * M, accountId: 'a-cash', categoryId: 'c-transport', note: 'اسنپ' },
  );
  // 1 cheap loan (< 40% - 5% = 35%), 1 expensive loan (>= 40%)
  d.loans.push(
    { id: 'l-cheap', name: 'وام ازدواج رضا', direction: 'borrowed', principalRial: 100 * M, annualRatePct: 4, months: 60, firstDueDate: addDays(T, 20), paidCount: 0 },
    { id: 'l-exp', name: 'وام فوری', direction: 'borrowed', principalRial: 20 * M, annualRatePct: 45, months: 12, firstDueDate: addDays(T, 10), paidCount: 0 },
  );
  d.cheques.push({ id: 'ch-1', direction: 'issued', amountRial: 30 * M, dueDate: addDays(T, 5), counterparty: 'آقای حسینی', status: 'pending' });
  d.budgets.push({ categoryId: 'c-food', monthlyRial: 8 * M }); // spent 10m > 8m => overBudgetCount = 1
  return d;
}

ok('Pillar 1 (Preservation): USD & gold anchors, shield %, safe buffer protecting 30d obligations, compounding erosion, bubble warning', () => {
  const d = sampleBook();
  const s = economyStrategy(d, items, T, { coinBubblePct: 18, g18BubblePct: 2, usdtPremiumPct: 1 });
  const p = s.preservation;

  // Net worth: cash (5+120+40-6-4-2 = 153m) + fund (50m) + gold (200m) - loans (120m) = 283m toman
  assert.equal(Math.round(p.netUsd!), 2830);
  assert.equal(Math.round(p.netGoldGrams! * 10) / 10, 28.3);

  // hedgeRial = 200m, fixedIncomeRial = 50m, erodingCashRial = 153m => gross = 403m
  assert.equal(p.hedgeRial, 200 * M);
  assert.equal(p.fixedIncomeRial, 50 * M);
  assert.equal(p.erodingCashRial, 153 * M);
  assert.ok(p.shieldPct !== null && Math.abs(p.shieldPct - (200 / 403) * 100) < 0.01);

  // Safe buffer must cover at least 30-day obligations (loans + 30m cheque > 30m)
  assert.ok(p.safeBufferRial >= 30 * M);
  assert.equal(p.idleCashRial, Math.max(0, p.erodingCashRial - p.safeBufferRial));

  // Compounding erosion: idleCash * (1 - 1 / 1.4^(1/12))
  const expectedMonthly = Math.round(p.idleCashRial * (1 - 1 / Math.pow(1.4, 1 / 12)));
  assert.equal(p.monthlyErosionRial, expectedMonthly);
  assert.equal(p.annualErosionRial, Math.round(p.idleCashRial * (1 - 1 / 1.4)));
  assert.ok(p.fixedIncomeRealPct < 0, '30% nominal vs 40% inflation is negative real return');
  assert.ok(p.bubbleWarn && /حباب سکه/.test(p.bubbleWarn));
});

ok('Pillar 2 (Income & Growth): cheap vs expensive debt classification and savings rate', () => {
  const d = sampleBook();
  const s = economyStrategy(d, items, T);
  assert.equal(s.income.cheapDebtRial, 100 * M);
  assert.equal(s.income.expensiveDebtRial, 20 * M);
  assert.equal(s.income.monthIncomeRial, 40 * M);
  assert.equal(s.income.monthSavingsRial, 28 * M);
  assert.equal(Math.round(s.income.savingsRatePct!), 70);
  assert.equal(s.income.status, 'risk', 'expensive debt >= inflation triggers action');
});

ok('Pillar 3 (Expense Discipline): over-budget count, top categories, and Jalali-formatted shortfall date (never raw ISO)', () => {
  const d = sampleBook();
  const s = economyStrategy(d, items, T);
  assert.equal(s.expenses.overBudgetCount, 1);
  assert.equal(s.expenses.topCategories[0].categoryId, 'c-food');

  // Force a shortfall via a large cheque due in 5 days
  d.cheques.push({ id: 'ch-big', direction: 'issued', amountRial: 300 * M, dueDate: addDays(T, 5), counterparty: 'شرکت', status: 'pending' });
  const s2 = economyStrategy(d, items, T);
  assert.equal(s2.expenses.firstShortfallDate, addDays(T, 5));
  assert.doesNotMatch(s2.expenses.headline, /2026-/, 'shortfall date must be Jalali Persian, not raw ISO');
  assert.match(s2.expenses.headline, /مهر/);
});

ok('empty book stays graceful without NaN or crashes', () => {
  const empty = emptyData(T);
  const s = economyStrategy(empty, [], T);
  assert.equal(s.preservation.netUsd, null);
  assert.equal(s.preservation.shieldPct, null);
  assert.equal(s.preservation.idleCashRial, 0);
  assert.equal(s.income.savingsRatePct, null);
  assert.equal(s.expenses.expenseVsAvgPct, null);
});

ok('loggingHabit: streak (today & continuing from yesterday), urgent/remind/good nudges, and frequent templates', () => {
  const d = sampleBook();
  const h1 = loggingHabit(d, T);
  assert.equal(h1.todayCount, 1);
  assert.equal(h1.streakDays, 3); // T, T-1, T-2
  assert.equal(h1.nudgeLevel, 'good');
  assert.equal(h1.frequentTemplates[0].label, 'سوپر');
  assert.equal(h1.frequentTemplates[0].count, 2);
  assert.equal(h1.frequentTemplates[0].avgAmountRial, 5 * M);

  // Without today's txn: streak continues from yesterday and nudgeLevel = 'remind'
  d.txns = d.txns.filter((t) => t.date !== T);
  const h2 = loggingHabit(d, T);
  assert.equal(h2.todayCount, 0);
  assert.equal(h2.streakDays, 2);
  assert.equal(h2.nudgeLevel, 'remind');

  // Pending inbox item triggers 'urgent'
  d.inbox.push({
    id: 'in-1',
    source: 'sms',
    date: T,
    amountRial: 1_000_000,
    direction: 'out',
    why: 'برداشت',
    description: 'خرید',
    raw: 'برداشت ۱٬۰۰۰٬۰۰۰ ریال',
    importedAt: Date.now(),
  });
  const h3 = loggingHabit(d, T);
  assert.equal(h3.pendingInboxCount, 1);
  assert.equal(h3.nudgeLevel, 'urgent');
});

ok('advisorSummary().inflationStrategy is numeric and leaks zero personal/account/loan names (Rule 7)', () => {
  const d = sampleBook();
  const sum = advisorSummary(d, items, T);
  assert.ok(sum.inflationStrategy);
  assert.equal(sum.inflationStrategy.overBudgetCount, 1);
  assert.equal(sum.inflationStrategy.cheapDebtToman, 100_000_000);
  assert.equal(sum.inflationStrategy.expensiveDebtToman, 20_000_000);
  const json = JSON.stringify(sum);
  assert.ok(!json.includes('آقای حسینی'));
  assert.ok(!json.includes('بانک ملت'));
  assert.ok(!json.includes('وام ازدواج رضا'));
  assert.ok(!json.includes('صندوق امین'));
  assert.doesNotMatch(fs.readFileSync('lib/finance/economy.ts', 'utf8'), /\bfetch\(|\bapi\(|XMLHttpRequest|sendBeacon|WebSocket/);
});

console.log(`\neconomy: ${n} checks OK`);
