// Smart detection and single-recording settlement for loan installments across manual entry,
// voice assistant, and bank SMS/statement imports. Pure, zero network calls (Rule 7).

import { settleDue } from './actions';
import { loanState, type Due, type LoanState } from './calc';
import type { FinanceData, Iso, Loan, Staged, Txn } from './model';

export interface OpenLoanMatch {
  loan: Loan;
  state: LoanState;
  nextDue: Due;
  score: number;
}

const normFa = (s: string) =>
  String(s ?? '')
    .replace(/ي/g, 'ی')
    .replace(/ى/g, 'ی')
    .replace(/ك/g, 'ک')
    .replace(/[‌‍]/g, ' ')
    .replace(/\s+/g, ' ')
    .toLowerCase()
    .trim();

const GENERIC_LOAN_WORDS = new Set(['وام', 'تسهیلات', 'قسط', 'اقساط', 'بانک', 'حساب', 'من']);

/** All active borrowed loans that still have remaining installments, with their next Due descriptor. */
export function openBorrowedLoans(d: FinanceData, today: Iso): OpenLoanMatch[] {
  const out: OpenLoanMatch[] = [];
  for (const l of d.loans) {
    if (l.direction !== 'borrowed') continue;
    const st = loanState(l, today);
    if (st.done || !st.next) continue;
    const nextDue: Due = {
      key: `loan:${l.id}:${st.next.n}`,
      date: st.next.dueDate,
      rial: -st.next.paymentRial,
      label: `قسط ${st.next.n.toLocaleString('fa-IR')} ${l.name}`,
      type: 'loan',
      refId: l.id,
      n: st.next.n,
      overdue: st.next.dueDate < today,
    };
    out.push({ loan: l, state: st, nextDue, score: 0 });
  }
  return out;
}

/** True when the transaction/SMS/category looks like paying a loan installment. */
export function isInstallmentLike(inp: {
  categoryId?: string | null;
  note?: string;
  description?: string;
  raw?: string;
}): boolean {
  if (inp.categoryId === 'c-loan') return true;
  const text = normFa([inp.note, inp.description, inp.raw].filter(Boolean).join(' '));
  if (!text) return false;
  return /(^|[\s،.])(قسط|اقساط|تسهیلات|بازپرداخت وام|پرداخت وام|قسط وام)(?=[\s،.]|$)/.test(text);
}

/** Ranks open borrowed loans by name match, installment amount proximity, and urgency. */
export function matchLoansForPayment(
  d: FinanceData,
  today: Iso,
  opts: { amountRial?: number | null; text?: string } = {},
): OpenLoanMatch[] {
  const loans = openBorrowedLoans(d, today);
  const text = normFa(opts.text ?? '');
  const amt = opts.amountRial && opts.amountRial > 0 ? opts.amountRial : null;

  return loans
    .map((m) => {
      let score = 0;
      const lname = normFa(m.loan.name);
      if (text && lname) {
        if (` ${text} `.includes(` ${lname} `)) {
          score += 120;
        } else {
          const words = lname.split(' ').filter((w) => w.length >= 2 && !GENERIC_LOAN_WORDS.has(w));
          for (const w of words) {
            if (` ${text} `.includes(` ${w} `)) score += 70;
          }
        }
      }
      if (amt !== null && m.state.installmentRial > 0) {
        const diff = Math.abs(amt - m.state.installmentRial) / m.state.installmentRial;
        if (diff <= 0.02) score += 50;
        else if (diff <= 0.15) score += 25;
      }
      if (m.nextDue.overdue) score += 10;
      return { ...m, score };
    })
    .sort((a, b) => b.score - a.score || (a.nextDue.date < b.nextDue.date ? -1 : a.nextDue.date > b.nextDue.date ? 1 : 0));
}

/**
 * Settles the next installment of `loanId` AND records exactly ONE linked expense transaction.
 * When `sms` is passed, preserves SMS provenance (`smsKey`, `smsAt`, `ref`, `src`, `time`) and
 * removes that row from `d.inbox` so it is never booked twice.
 */
export function settleLoanFromTxn(
  d: FinanceData,
  opts: { loanId: string; accountId: string; date: Iso; amountRial: number; sms?: Staged | null },
): { txn: Txn; due: Due } | string {
  const match = openBorrowedLoans(d, opts.date).find((m) => m.loan.id === opts.loanId);
  if (!match) return 'وام باز انتخاب‌شده پیدا نشد یا همه اقساط آن تسویه شده است.';
  const err = settleDue(d, match.nextDue, opts.accountId, opts.date, opts.amountRial);
  if (err) return err;
  const txn = d.txns[d.txns.length - 1];
  if (opts.sms) {
    Object.assign(txn, {
      src: opts.sms.source,
      ref: opts.sms.ref ?? null,
      time: opts.sms.time ?? null,
      ...(opts.sms.smsKey ? { smsKey: opts.sms.smsKey, smsAt: opts.sms.at ?? null } : {}),
    });
    d.inbox = d.inbox.filter((x) => x.id !== opts.sms!.id);
  }
  return { txn, due: match.nextDue };
}
