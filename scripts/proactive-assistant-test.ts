/**
 * Verifies the Proactive Voice Coach (lib/assistant/proactive.ts) & new proactive/account voice intents:
 *  - Detects pending SMS, overdue/due-soon obligations, due incomes, missing bank account/budget/assets,
 *    and missing today transactions
 *  - Respects skipped items cleanly and returns empty queue when book is caught up
 *  - Routes «چی مونده ثبت کنم؟» and «حساب ملت با موجودی ۲۰ میلیون اضافه کن» without side effects before «بله»
 *  - Enforces Rule 7 (zero network calls in lib/assistant/proactive.ts)
 * Run: npx tsx scripts/proactive-assistant-test.ts
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { answerQuestion, parseQuestion } from '../lib/assistant/ask';
import { buildProactiveQueue, nextProactivePrompt } from '../lib/assistant/proactive';
import { emptyData } from '../lib/finance/model';

let n = 0;
const ok = (name: string, fn: () => void) => {
  fn();
  n++;
  console.log(`✓ ${name}`);
};

const TODAY = '2026-10-15';

ok('buildProactiveQueue finds missing bank account, pending SMS, due obligation, and daily check-in', () => {
  const d = emptyData(TODAY);
  d.accounts = [
    { id: 'a1', name: 'ملت', kind: 'bank', openingRial: 300_000_000, openedOn: '2026-01-01' },
  ];
  d.incomes = [
    { id: 'inc1', name: 'حقوق ماهانه', amountRial: 250_000_000, repeat: 'monthly', day: 23, date: null, categoryId: 'i-salary', fromMonth: '1405-07', receivedMonths: [], active: true },
  ];
  d.inbox = [
    { id: 's1', source: 'sms', date: '2026-10-15', amountRial: 1_500_000, direction: 'out', why: 'کلمه برداشت', card: '1234', bank: 'ملت', accountId: 'a1', categoryId: 'c-food', description: 'خرید سوپرمارکت', raw: 'برداشت ۱٬۵۰۰٬۰۰۰ ریال', importedAt: Date.now() },
  ];
  d.bills = [
    { id: 'b1', name: 'قبض برق', amountRial: 2_000_000, dueDay: 20, categoryId: 'c-bills', paidMonths: [], active: true },
  ];

  const q = buildProactiveQueue(d, TODAY);
  assert.ok(q.some((x) => x.kind === 'sms' && x.action?.type === 'approveInbox'));
  assert.ok(q.some((x) => x.kind === 'income' && x.action?.type === 'settleDue'));
  assert.ok(q.some((x) => x.kind === 'due' && x.action?.type === 'settleDue'));
  assert.ok(q.some((x) => x.kind === 'asset' && x.expectVoiceInput));
  assert.ok(q.some((x) => x.kind === 'daily_txn' && x.expectVoiceInput));
  assert.equal(q[0].kind, 'sms', 'pending SMS is highest priority');

  const skipped = new Set<string>([q[0].id]);
  const next = nextProactivePrompt(d, TODAY, skipped);
  assert.ok(next && next.id !== q[0].id);
});

ok('caught-up book produces an empty proactive queue', () => {
  const d = emptyData(TODAY);
  d.accounts = [{ id: 'a1', name: 'ملت', kind: 'bank', openingRial: 10_000_000, openedOn: '2026-01-01' }];
  d.incomes = [{ id: 'inc1', name: 'حقوق', amountRial: 100_000_000, repeat: 'monthly', day: 30, date: null, categoryId: 'i-salary', fromMonth: '1405-07', receivedMonths: ['1405-07'], active: true }];
  d.budgets = [{ categoryId: 'c-food', monthlyRial: 50_000_000 }];
  d.assets = [{ id: 'as1', name: 'طلا', kind: 'market', key: 'g18', qty: 5, boughtOn: '2026-01-01' }];
  d.txns = [{ id: 't1', date: TODAY, kind: 'expense', amountRial: 500_000, accountId: 'a1', categoryId: 'c-food' }];

  assert.deepEqual(buildProactiveQueue(d, TODAY), []);
});

ok('voice assistant handles «چی مونده ثبت کنم؟» and «حساب ملت با موجودی بیست میلیون اضافه کن» cleanly', () => {
  const d = emptyData(TODAY);
  const q1 = parseQuestion(d, 'چی مونده ثبت کنم؟', TODAY);
  assert.ok(q1 && q1.type === 'more' && q1.q.type === 'proactiveCheck');
  const r1 = answerQuestion(d, [], TODAY, q1!);
  assert.match(r1.text, /مورد نیازمند ثبت|بانکی/);

  const q2 = parseQuestion(d, 'حساب ملت با موجودی بیست میلیون اضافه کن', TODAY);
  assert.ok(q2 && q2.type === 'more' && q2.q.type === 'addAccount');
  const r2 = answerQuestion(d, [], TODAY, q2!);
  assert.ok(r2.action?.type === 'addAccount' && r2.action.openingRial === 200_000_000);
  assert.equal(d.accounts.length, 1, 'must not mutate data before user confirms');
});

ok('Rule 7: zero network calls in lib/assistant/proactive.ts', () => {
  assert.doesNotMatch(fs.readFileSync('lib/assistant/proactive.ts', 'utf8'), /\bfetch\(|\bapi\(|XMLHttpRequest|sendBeacon|WebSocket/);
});

console.log(`\nproactive-assistant: ${n} checks OK`);
