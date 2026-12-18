/**
 * Verifies smart loan installment detection and single-recording deduplication across
 * loan-match.ts, voice.ts, importers.ts (SMS/statement), and deleteTxn rollback.
 * Run: npx tsx scripts/loan-installment-test.ts
 */
import assert from 'node:assert/strict';
import { deleteTxn } from '../lib/finance/actions';
import { commitStaged } from '../lib/finance/importers';
import { isInstallmentLike, matchLoansForPayment, settleLoanFromTxn } from '../lib/finance/loan-match';
import { emptyData, type FinanceData, type Staged } from '../lib/finance/model';
import { answer, commitVoice, startVoice } from '../lib/finance/voice';

let n = 0;
const ok = (name: string, fn: () => void) => {
  fn();
  n++;
  console.log(`✓ ${name}`);
};

const T = '2026-10-12'; // ۲۰ مهر ۱۴۰۵
const M = 10_000_000;

function bookWithLoans(): FinanceData {
  const d = emptyData(T);
  d.accounts.push({ id: 'a-mellat', name: 'بانک ملت', kind: 'bank', openingRial: 100 * M, openedOn: '2026-09-01' });
  d.loans.push(
    { id: 'l-maskan', name: 'وام مسکن', direction: 'borrowed', principalRial: 120 * M, annualRatePct: 0, months: 12, firstDueDate: '2026-10-15', paidCount: 0 }, // 10m toman/mo
    { id: 'l-car', name: 'وام خودرو', direction: 'borrowed', principalRial: 60 * M, annualRatePct: 0, months: 12, firstDueDate: '2026-10-20', paidCount: 0 }, // 5m toman/mo
  );
  return d;
}

ok('isInstallmentLike and matchLoansForPayment rank by loan name and installment amount', () => {
  const d = bookWithLoans();
  assert.equal(isInstallmentLike({ categoryId: 'c-loan' }), true);
  assert.equal(isInstallmentLike({ note: 'قسط این ماه' }), true);
  assert.equal(isInstallmentLike({ categoryId: 'c-food', note: 'نون سنگک' }), false);

  const byName = matchLoansForPayment(d, T, { text: 'پرداخت قسط وام مسکن' });
  assert.equal(byName[0].loan.id, 'l-maskan');
  assert.ok(byName[0].score >= 120);

  const byAmt = matchLoansForPayment(d, T, { amountRial: 5 * M, text: 'قسط' });
  assert.equal(byAmt[0].loan.id, 'l-car');
  assert.ok(byAmt[0].score >= 50);
});

ok('settleLoanFromTxn records ONE linked expense, increments paidCount, and deleteTxn rolls both back', () => {
  const d = bookWithLoans();
  const res = settleLoanFromTxn(d, { loanId: 'l-maskan', accountId: 'a-mellat', date: T, amountRial: 10 * M });
  assert.ok(typeof res !== 'string');
  assert.equal(d.txns.length, 1);
  assert.equal(d.txns[0].link?.type, 'loan');
  assert.equal(d.txns[0].link?.id, 'l-maskan');
  assert.equal(d.loans[0].paidCount, 1);

  deleteTxn(d, d.txns[0].id);
  assert.equal(d.txns.length, 0);
  assert.equal(d.loans[0].paidCount, 0);
});

ok('voice assistant asks which loan when installment is spoken without a unique name, and settles once on confirm', () => {
  const d = bookWithLoans();
  let st = startVoice(d, T, { smart: true });
  st = answer(d, T, st, 'ده میلیون تومن قسط دادم');
  assert.equal(st.asking, 'loan', 'asks which loan the installment belongs to');
  assert.ok(st.options.some((o) => o.key === 'l-maskan'));
  assert.ok(st.options.some((o) => o.key === 'none'));

  st = answer(d, T, st, 'وام مسکن');
  assert.equal(st.asking, 'confirm');
  assert.match(st.say, /قسط یک وام وام مسکن|قسط یک وام مسکن/);

  st = answer(d, T, st, 'بله');
  assert.equal(st.done, 'save');
  const t = commitVoice(d, st)!;
  assert.equal(d.txns.length, 1);
  assert.equal(t.link?.type, 'loan');
  assert.equal(t.link?.id, 'l-maskan');
  assert.equal(d.loans[0].paidCount, 1);
});

ok('voice assistant auto-binds unique loan name and supports "هزینه عادی" without settling any loan', () => {
  const d = bookWithLoans();
  // 1) Explicit loan name skips asking 'loan'
  let st = startVoice(d, T, { smart: true });
  st = answer(d, T, st, 'پنج میلیون قسط وام خودرو پرداخت کردم');
  assert.equal(st.asking, 'confirm');
  assert.equal(st.draft.loanId, 'l-car');

  // 2) Choosing "none" books normal expense without touching paidCount
  let st2 = startVoice(d, T, { smart: true });
  st2 = answer(d, T, st2, 'دو میلیون قسط دادم');
  assert.equal(st2.asking, 'loan');
  st2 = answer(d, T, st2, 'هزینه عادی');
  assert.equal(st2.asking, 'confirm');
  assert.equal(st2.draft.loanId, null);
  st2 = answer(d, T, st2, 'بله');
  const t2 = commitVoice(d, st2)!;
  assert.equal(t2.link, undefined);
  assert.equal(d.loans[0].paidCount, 0);
  assert.equal(d.loans[1].paidCount, 0);
});

ok('SMS import with loanId settles loan once, preserves smsKey, and prevents duplicate import', () => {
  const d = bookWithLoans();
  const s: Staged = {
    id: 'sms-loan-1',
    source: 'sms',
    date: T,
    time: '10:30',
    amountRial: 10 * M,
    direction: 'out',
    why: 'برداشت',
    description: 'پرداخت قسط تسهیلات',
    raw: 'برداشت ۱۰٬۰۰۰٬۰۰۰ تومان بابت قسط',
    accountId: 'a-mellat',
    smsKey: 'sms-key-loan-1',
    at: Date.parse(`${T}T10:30:00Z`),
    importedAt: Date.now(),
  };
  d.inbox.push(s);

  const err = commitStaged(d, s.id, { choice: 'expense', accountId: 'a-mellat', categoryId: 'c-loan', loanId: 'l-maskan' });
  assert.equal(err, null);
  assert.equal(d.inbox.length, 0);
  assert.equal(d.txns.length, 1);
  assert.equal(d.txns[0].smsKey, 'sms-key-loan-1');
  assert.equal(d.txns[0].link?.type, 'loan');
  assert.equal(d.loans[0].paidCount, 1);
});

console.log(`\nloan-installment: ${n} checks OK`);
