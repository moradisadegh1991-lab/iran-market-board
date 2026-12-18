/**
 * Verifies smart voice mode (auto-account, memory learning), multi-transaction batch parsing,
 * expanded Persian vocabulary, and all new full-platform conversational intents & actions.
 * Run: npx tsx scripts/voice-smart-test.ts
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { answerQuestion, parseQuestion } from '../lib/assistant/ask';
import { answerMore, parseMore } from '../lib/assistant/ask-more';
import type { PriceItem } from '../lib/finance/calc';
import { emptyData, type FinanceData } from '../lib/finance/model';
import {
  answer,
  categoryIn,
  commitBatchVoice,
  commitVoice,
  kindIn,
  parseBatchVoice,
  splitBatchClauses,
  startVoice,
} from '../lib/finance/voice';

let n = 0;
const ok = (name: string, fn: () => void) => {
  fn();
  n++;
  console.log(`✓ ${name}`);
};

const T = '2026-10-12'; // ۲۰ مهر ۱۴۰۵
const M = 10_000_000;
const items: PriceItem[] = [
  { key: 'usd', price: 100_000, unit: 'toman' },
  { key: 'g18', price: 10_000_000, unit: 'toman' },
];

function book(): FinanceData {
  const d = emptyData(T);
  d.accounts.push(
    { id: 'a-mellat', name: 'بانک ملت', kind: 'bank', openingRial: 80 * M, openedOn: '2026-09-01' },
    { id: 'a-resalat', name: 'قرض‌الحسنه رسالت', kind: 'bank', openingRial: 20 * M, openedOn: '2026-09-01' },
  );
  d.budgets.push({ categoryId: 'c-food', monthlyRial: 5 * M });
  d.txns.push(
    { id: 't1', date: '2026-10-10', kind: 'expense', amountRial: 3 * M, accountId: 'a-mellat', categoryId: 'c-food', note: 'سوپر' },
    { id: 't2', date: '2026-10-11', kind: 'expense', amountRial: 3 * M, accountId: 'a-mellat', categoryId: 'c-food', note: 'ناهار' },
  );
  d.loans.push({ id: 'l1', name: 'وام مسکن', direction: 'borrowed', principalRial: 100 * M, annualRatePct: 23, months: 12, firstDueDate: '2026-10-15', paidCount: 0 });
  return d;
}

ok('smart mode auto-fills learned/frequent account and confirms in 1 turn, while allowing override', () => {
  const d = book();
  let st = startVoice(d, T, { smart: true });
  st = answer(d, T, st, 'پنجاه هزار تومن نون خریدم');
  assert.equal(st.asking, 'confirm', 'skips account question in smart mode');
  assert.equal(st.draft.accountId, 'a-mellat');
  assert.equal(st.autoAccount, true);
  assert.equal(st.draft.categoryId, 'c-food');

  // Override account before confirming
  st = answer(d, T, st, 'نه از رسالت');
  assert.equal(st.asking, 'confirm');
  assert.equal(st.draft.accountId, 'a-resalat');
  assert.equal(st.autoAccount, false);

  st = answer(d, T, st, 'بله');
  assert.equal(st.done, 'save');
  const saved = commitVoice(d, st)!;
  assert.equal(saved.accountId, 'a-resalat');
  assert.equal(d.catMemory['voice-acc:نون'], 'a-resalat');
  assert.equal(d.catMemory['voice-acc-cat:c-food'], 'a-resalat');

  // Next time «نون» uses learned account 'a-resalat'
  const st2 = answer(d, T, startVoice(d, T, { smart: true }), 'سی هزار تومن نون خریدم');
  assert.equal(st2.draft.accountId, 'a-resalat');
});

ok('expanded Persian everyday verbs and categories', () => {
  assert.equal(kindIn('چهل هزار تومن کارت کشیدم'), 'expense');
  assert.equal(kindIn('پنج میلیون مشتری ریخت'), 'income');
  assert.equal(kindIn('یک میلیون کارت به کارت کردم'), 'transfer');
  assert.equal(categoryIn(book(), 'از سوپرمارکت خریدم', 'expense', 'سوپرمارکت'), 'c-food');
  assert.equal(categoryIn(book(), 'پمپ بنزین', 'expense', 'بنزین'), 'c-transport');
  assert.equal(categoryIn(book(), 'دیجی کالا', 'expense', 'دیجی کالا'), 'c-shop');
  assert.equal(categoryIn(book(), 'باشگاه', 'expense', 'باشگاه'), 'c-fun');
});

ok('multi-transaction batch parser splits clauses cleanly without breaking compound numbers', () => {
  const clauses = splitBatchClauses('دو میلیون و پانصد هزار تومن اجاره دادم و دویست و پنجاه هزار تومن میوه خریدم');
  assert.equal(clauses.length, 2);
  assert.match(clauses[0], /دو میلیون و پانصد هزار/);
  assert.match(clauses[1], /دویست و پنجاه هزار/);

  const d = book();
  const res = parseBatchVoice(d, T, 'دیروز سی هزار نون خریدم و پنجاه هزار اسنپ از رسالت', { smart: true });
  assert.ok(res);
  assert.equal(res.items.length, 2);
  assert.equal(res.items[0].draft.date, '2026-10-11');
  assert.equal(res.items[1].draft.date, '2026-10-11');
  assert.equal(res.items[0].draft.amountRial, 300_000);
  assert.equal(res.items[0].draft.categoryId, 'c-food');
  assert.equal(res.items[1].draft.amountRial, 500_000);
  assert.equal(res.items[1].draft.categoryId, 'c-transport');
  assert.equal(res.items[1].draft.accountId, 'a-resalat');
  assert.ok(!/[0-9۰-۹]/.test(res.speech), 'batch speech uses words only');

  const before = d.txns.length;
  const committed = commitBatchVoice(d, res.items.map((x) => x.draft));
  assert.equal(committed.length, 2);
  assert.equal(d.txns.length, before + 2);

  // Single transaction returns null from batch parser
  assert.equal(parseBatchVoice(d, T, 'دو میلیون و پانصد هزار تومن کباب خریدم', { smart: true }), null);
});

ok('new 3-pillar queries and platform actions parse cleanly with word-only speech and safe transaction separation', () => {
  const d = book();
  const ask = (s: string) => {
    const q = parseQuestion(d, s, T);
    assert.ok(q, `not understood: ${s}`);
    return answerQuestion(d, items, T, q, Date.parse(T));
  };

  for (const s of ['خلاصه مالی من چطوره؟', 'سپر تورمی و نقد راکد من', 'پول مازادم رو چیکار کنم؟', 'کجا بیشتر خرج کردم؟']) {
    const r = ask(s);
    assert.ok(r.text.length > 10, s);
    assert.ok(!/[0-9۰-۹]/.test(r.speech), `digits leaked into speech for "${s}": ${r.speech}`);
  }

  // New PAGE_ALIAS routes
  assert.equal(parseMore(d, 'دیده‌بان رشد رو باز کن', T)?.type, 'nav');
  assert.deepEqual(parseMore(d, 'برو به سبد پیشنهادی', T), { type: 'nav', href: '/portfolio', label: 'سبد پیشنهادی' });
  assert.deepEqual(parseMore(d, 'صف پیامک رو باز کن', T), { type: 'nav', href: '/import', label: 'ورود از بانک و پیامک' });

  // Actions: setBudget, addAsset (with spoken words & 18k purity!), addGoal (with میلیونی!), settleDue, undoLast, askAdvisor
  const b = ask('بودجه خوراک رو بکن ۱۵ میلیون');
  assert.equal(b.action?.type, 'setBudget');
  assert.equal(b.action.type === 'setBudget' && b.action.monthlyRial, 150_000_000);
  assert.ok(!/[0-9۰-۹]/.test(b.speech));

  const a1 = ask('پنج گرم طلای ۱۸ عیار به دارایی‌هام اضافه کن');
  assert.equal(a1.action?.type, 'addAsset');
  assert.equal(a1.action.type === 'addAsset' && a1.action.key, 'g18');
  assert.equal(a1.action.type === 'addAsset' && a1.action.qty, 5);
  assert.ok(!/[0-9۰-۹]/.test(a1.speech));

  const a2 = ask('۲۰۰ دلار به سرمایه‌هام اضافه کن');
  assert.equal(a2.action?.type, 'addAsset');
  assert.equal(a2.action.type === 'addAsset' && a2.action.key, 'usd');
  assert.equal(a2.action.type === 'addAsset' && a2.action.qty, 200);

  const g = ask('هدف خرید لپ‌تاپ ۵۰ میلیونی برای ۶ ماه دیگه بذار');
  assert.equal(g.action?.type, 'addGoal');
  assert.equal(g.action.type === 'addGoal' && g.action.targetRial, 500_000_000);
  assert.match(g.action.type === 'addGoal' ? g.action.name : '', /لپ ?تاپ/);
  assert.ok(!/[0-9۰-۹]/.test(g.speech));

  const sd = ask('قسط بعدی رو پرداخت شده بزن');
  assert.equal(sd.action?.type, 'settleDue');
  assert.ok(!/[0-9۰-۹]/.test(sd.speech));

  const ul = ask('آخرین تراکنش رو پاک کن');
  assert.equal(ul.action?.type, 'undoLast');
  assert.ok(!/[0-9۰-۹]/.test(ul.speech));

  const adv = ask('از مشاور بپرس نقد راکدم رو چیکار کنم');
  assert.equal(adv.action?.type, 'nav');
  assert.ok(adv.action.type === 'nav' && adv.action.href.startsWith('/advisor?q='));

  // Inbox review with ready row
  d.inbox.push({
    id: 'in-1',
    source: 'sms',
    date: T,
    amountRial: 500_000,
    direction: 'out',
    why: 'برداشت',
    description: 'نانوایی',
    raw: 'برداشت ۵۰۰٬۰۰۰ ریال',
    accountId: 'a-mellat',
    importedAt: Date.now(),
  });
  const ib = ask('پیامک‌های منتظر');
  assert.equal(ib.action?.type, 'approveInbox');
  assert.ok(!/[0-9۰-۹]/.test(ib.speech));

  // Ensure normal transactions still stay null in parseQuestion!
  assert.equal(parseQuestion(d, 'صد دلار خریدم', T), null);
  assert.equal(parseQuestion(d, 'پنجاه هزار تومن قسط دادم از ملت', T), null);
  assert.equal(parseQuestion(d, 'دارایی‌هام از تورم جلو زدن؟', T)?.type, 'more');
});

ok('Rule 7: zero network calls in economy, voice, and assistant pure modules', () => {
  for (const f of ['lib/finance/economy.ts', 'lib/finance/voice.ts', 'lib/voice-io.ts', 'lib/assistant/ask.ts', 'lib/assistant/ask-more.ts']) {
    assert.doesNotMatch(fs.readFileSync(f, 'utf8'), /\bfetch\(|\bapi\(|XMLHttpRequest|sendBeacon|WebSocket/, f);
  }
});

console.log(`\nvoice-smart: ${n} checks OK`);
