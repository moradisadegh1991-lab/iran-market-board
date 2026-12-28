'use client';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '@/lib/api';
import { scrubFinancialSummary } from '@/lib/agents/guardrails';
import { parseCioResponse } from '@/lib/agents/protocol';
import type { HitlActionProposal } from '@/lib/agents/tools';
import { answerQuestion, BIZ_HELP_TEXT, HELP_TEXT, parseQuestion, type Reply } from '@/lib/assistant/ask';
import { answerFinancialAdvice, matchPriorityFinancialAdvice } from '@/lib/assistant/financial-coach';
import { advisorSummary } from '@/lib/finance/calc';
import { bizAnswer, bizBegin, bizStart } from '@/lib/biz/voice';
import { lendStart } from '@/lib/finance/voice-lend';
import { flowAnswer, flowChoose, flowCommit, flowEdit, flowRows, flowSavedText, flowUndo, type Flow, type FlowSaved } from './flows';
import { deleteTxn, settleDue } from '@/lib/finance/actions';
import { commitStaged, defaultChoice } from '@/lib/finance/importers';
import { newId, type Txn } from '@/lib/finance/model';
import { answer, choose, commitBatchVoice, commitVoice, draftRows, edit, parseBatchVoice, startVoice, type Ask, type BatchItem, type VoiceState } from '@/lib/finance/voice';
import { setVoicePref, SPEEDS, VOICE_INFO, VOICE_SPEAK_KEY, VoiceError, voiceIO, voicePref, wakeIO, type AppCrash, type VoiceErr, type VoiceIO, type WakeSensitivity, type WakeState } from '@/lib/voice-io';
import { useFinance } from '../finance/FinanceProvider';
import HitlActionCard from '../finance/HitlActionCard';
import { useSnapshot } from '../SnapshotProvider';
import { addItem } from '@/lib/finance/shopping';
import { buildProactiveQueue, nextProactivePrompt, type ProactiveItem } from '@/lib/assistant/proactive';
import { useNotify } from '../NotifyProvider';
import AskChart from './AskChart';
import VoiceOrb, { type OrbState } from './VoiceOrb';
import { AudioLines, Mic, Send, Sparkles, Square } from 'lucide-react';

const PROBLEM: Record<VoiceErr, string> = {
  permission: 'اجازه میکروفون داده نشد. از تنظیمات گوشی › برنامه‌ها › مالی من › مجوزها، میکروفون را روشن کنید؛ تا آن موقع می‌توانید بنویسید.',
  'no-match': 'چیزی نشنیدم. دکمه میکروفون را دوباره بزنید و بعد از بوق صحبت کنید.',
  network: 'تشخیص گفتار به اینترنت نیاز دارد. اتصال را بررسی کنید یا بنویسید.',
  language: 'سرویس گفتار این گوشی فارسی ندارد. برنامه Google را نصب یا به‌روز کنید، یا در تنظیمات گوشی «ورودی صوتی» را روی Google بگذارید.',
  busy: 'میکروفون مشغول است؛ چند ثانیه بعد دوباره بزنید.',
  unavailable: 'این دستگاه سرویس تشخیص گفتار ندارد؛ بنویسید یا گزینه‌ها را بزنید.',
  audio: 'ضبط صدا ممکن نشد؛ دوباره امتحان کنید.',
  cancelled: '',
  client: 'تشخیص گفتار کار نکرد؛ دوباره امتحان کنید یا بنویسید.',
};
// a listen the assistant started by itself (after a question) gets one quiet retry on these
const RETRY: VoiceErr[] = ['network', 'client', 'busy', 'audio'];

interface Item {
  id: number;
  who: 'bot' | 'me';
  text: string;
  chart?: Reply['chart'];
  link?: Reply['link'];
  /** the chart's sentence, once it arrived */
  summary?: string;
  /** original user question if user wants 1-tap Cloud CIO Agent escalation */
  cloudQuestion?: string;
  /** structured HITL Action Cards returned by the Cloud CIO Agent */
  proposals?: HitlActionProposal[];
}

// opened by the phone's assist gesture, the tile or the shortcut (rule 74): short, and it listens right away
const ASSIST_HI = 'بفرمایید؛ گوش می‌دهم. هر سؤال مالی دارید بپرسید یا تراکنش بگویید.';
const GREETING = 'سلام! دستیار و مشاور صوتی مالی شما هستم. هر سؤال مالی بپرسید («طلا بخرم یا دلار؟»، «وام ۲۰۰ میلیونی ۲۳ درصد بگیرم؟»، «تست استرس سبدم»، «بخش بورس و کریپتو چطوره؟») یا تراکنش بگویید تا ثبت کنم.';
// with a business (rule 81): the shop first — a sale, a booking, the calendar
const GREETING_BIZ =
  'سلام! فروش بگویید («دو تا لاته و یه کیک فروختم، نقد»)، نوبت بگذارید («برای سارا فردا ساعت پنج نوبت اصلاح مو بذار») یا بپرسید: «نوبت‌های فردا»، «فردا ساعت پنج خالیه؟»، «فروش امروز چقدر بود؟». تراکنش، قرض («به رضا دو میلیون از صندوق مغازه قرض دادم») و قیمت هم می‌شود.';
const BOOK_HI = 'نوبت بگویید («برای سارا فردا ساعت پنج اصلاح مو»)، بگویید کدام نوبت انجام یا لغو شد، یا بپرسید: «نوبت‌های فردا»، «فردا ساعت چند خالیه؟».';

/**
 * The assistant: say (or type) a transaction and it asks for what is missing, reads it back and records it
 * on «بله» (lib/finance/voice.ts); ask a question and it answers in text and speech, with a chart when asked
 * (lib/assistant/ask.ts). With a business, a sale or a booking said the same way goes through lib/biz/voice.ts
 * (rule 81). Hearing and speaking: lib/voice-io.ts. `mode="txn"` starts by asking for a transaction, `"sale"` for a
 * sale and `"book"` for a booking.
 */
const SMART_KEY = 'imb_voice_smart';
const ACTION_BTN: Record<string, string> = {
  alert: 'بله، هشدار را بگذار',
  shopAdd: 'بله، به لیست خرید اضافه کن',
  setBudget: 'بله، بودجه را تنظیم کن',
  addAsset: 'بله، به سرمایه‌ها اضافه کن',
  addAccount: 'بله، حساب را اضافه کن',
  addGoal: 'بله، هدف را بساز',
  settleDue: 'بله، پرداخت‌شده ثبت کن',
  approveInbox: 'بله، ردیف‌ها را ثبت کن',
  undoLast: 'بله، حذف کن',
};

export default function Assistant({
  onClose,
  mode = 'any',
  listen = 0,
  byName = false,
  initialText,
}: {
  onClose: () => void;
  mode?: 'any' | 'txn' | 'sale' | 'book';
  listen?: number;
  /** opened because the «مالی من» listener heard its name: nothing said after it → it was a false wake, go away */
  byName?: boolean;
  /** optional utterance to run automatically once the book is ready (e.g. from 1-tap frequent chip) */
  initialText?: string;
}) {
  const { data, today, update, items } = useFinance();
  const { snap } = useSnapshot();
  const { alerts, setAlerts } = useNotify();
  const router = useRouter();
  // an answer that offers to do something (set a price alert, open a page): done only on «بله» or its button
  const [pending, setPending] = useState<NonNullable<Reply['action']> | null>(null);
  const pendingRef = useRef<NonNullable<Reply['action']> | null>(null);
  const dataRef = useRef(data);
  dataRef.current = data;
  const itemsRef = useRef(items);
  itemsRef.current = items;
  const snapRef = useRef(snap);
  snapRef.current = snap;
  const [cloudSecret, setCloudSecret] = useState('');
  const [cloudBusy, setCloudBusy] = useState(false);
  const [io, setIo] = useState<VoiceIO | null>(null);
  const ioRef = useRef<VoiceIO | null>(null);
  const [log, setLog] = useState<Item[]>([]);
  const nextId = useRef(1);
  const [txn, setTxn] = useState<VoiceState | null>(null);
  const txnRef = useRef<VoiceState | null>(null);
  // a sale, a booking or a loan under way (flows.ts)
  const [flow, setFlow] = useState<Flow | null>(null);
  const flowRef = useRef<Flow | null>(null);
  const [flowSaved, setFlowSaved] = useState<FlowSaved | null>(null);
  const [phase, setPhase] = useState<'idle' | 'speaking' | 'listening'>('idle');
  const [flashOrb, setFlashOrb] = useState<'thinking' | 'success' | 'error' | null>(null);
  const [voiceLevel, setVoiceLevel] = useState(0);
  const [partial, setPartial] = useState('');
  const [problem, setProblem] = useState<string | null>(null);
  const [typed, setTyped] = useState('');
  const [speakOn, setSpeakOn] = useState(true);
  const speakRef = useRef(true);
  const [smartMode, setSmartMode] = useState(true);
  const smartRef = useRef(true);
  const [batch, setBatch] = useState<BatchItem[] | null>(null);
  const batchRef = useRef<BatchItem[] | null>(null);
  const [batchSaved, setBatchSaved] = useState<Txn[] | null>(null);
  const [saved, setSaved] = useState<Txn | null>(null);
  const [undone, setUndone] = useState(false);
  const initialSent = useRef(false);
  const alive = useRef(true);
  // after the first tap on the mic, it listens again by itself while a transaction still needs answers
  const handsFree = useRef(false);
  const listening = useRef(false);
  const listenEpoch = useRef(0);
  const speechEpoch = useRef(0);
  const dialogRef = useRef<HTMLDivElement | null>(null);
  const bookReady = !!data;
  // `listen` counts the phone's requests for the assistant; the first one opened this sheet
  const assisted = useRef(listen > 0);
  const lastListen = useRef(listen);
  const falseWake = useRef(byName);
  falseWake.current = falseWake.current && byName;
  const logRef = useRef<HTMLOListElement | null>(null);
  const started = useRef(false);
  const chartsSaid = useRef(new Set<number>());
  const skippedProactive = useRef(new Set<string>());
  const proactiveIdRef = useRef<string | null>(null);
  const coachActiveRef = useRef(false);
  const flashTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  function triggerFlash(s: 'thinking' | 'success' | 'error', ms = 1400) {
    if (flashTimer.current) clearTimeout(flashTimer.current);
    setFlashOrb(s);
    flashTimer.current = setTimeout(() => {
      if (alive.current) setFlashOrb(null);
    }, ms);
  }

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!bookReady || !dialog) return;
    const previous = document.activeElement as HTMLElement | null;
    dialog.querySelector<HTMLElement>('button')?.focus();
    const trap = (e: KeyboardEvent) => {
      if (e.key !== 'Tab') return;
      const controls = Array.from(dialog.querySelectorAll<HTMLElement>('button:not(:disabled), a[href], input:not(:disabled), summary, [tabindex="0"]')).filter((el) => el.getClientRects().length);
      const first = controls[0], last = controls.at(-1);
      if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last?.focus(); }
      else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first?.focus(); }
    };
    dialog.addEventListener('keydown', trap);
    return () => { dialog.removeEventListener('keydown', trap); previous?.focus(); };
  }, [bookReady]);

  const push = useCallback((...xs: Omit<Item, 'id'>[]) => {
    setLog((l) => [...l, ...xs.map((x) => ({ ...x, id: nextId.current++ }))]);
  }, []);

  useEffect(() => {
    alive.current = true;
    try {
      const on = localStorage.getItem(VOICE_SPEAK_KEY) !== '0';
      setSpeakOn(on);
      speakRef.current = on;
      const sm = localStorage.getItem(SMART_KEY) !== '0';
      setSmartMode(sm);
      smartRef.current = sm;
    } catch {
      // default on
    }
    void voiceIO().then((x) => {
      if (!alive.current) return;
      ioRef.current = x;
      setIo(x);
    });
    document.body.classList.add('sheet-open');
    // the «مالی من» listener lets go of the microphone while the assistant is open (and while the app is on screen)
    const wake = wakeIO();
    wake?.pause();
    const onVis = () => (document.visibilityState === 'hidden' ? wake?.resume() : wake?.pause());
    document.addEventListener('visibilitychange', onVis);
    return () => {
      alive.current = false;
      ioRef.current?.cancel();
      ioRef.current?.hush();
      document.body.classList.remove('sheet-open');
      document.removeEventListener('visibilitychange', onVis);
      wake?.resume();
    };
  }, []);

  // the opening line, once the book is loaded
  useEffect(() => {
    if (!data || started.current) return;
    started.current = true;
    if (mode === 'txn') {
      const s = startVoice(data, today, { smart: smartRef.current });
      txnRef.current = s.done ? null : s;
      setTxn(txnRef.current);
      push({ who: 'bot', text: s.say });
    } else if (mode === 'book' && data.biz) {
      // the booking page: a new booking, «… انجام شد/لغو» or a question — the first sentence decides
      push({ who: 'bot', text: BOOK_HI });
    } else if (mode === 'sale' && data.biz) {
      const s = bizBegin(data, mode, today, Date.now());
      flowRef.current = s.done ? null : { kind: 'biz', st: s };
      setFlow(flowRef.current);
      push({ who: 'bot', text: s.say });
    } else {
      const queue = !assisted.current && !initialText ? buildProactiveQueue(data, today) : [];
      if (queue.length > 0) {
        const first = queue[0];
        proactiveIdRef.current = first.id;
        coachActiveRef.current = true;
        pendingRef.current = first.action ?? null;
        setPending(pendingRef.current);
        push(
          { who: 'bot', text: data.biz ? GREETING_BIZ : GREETING },
          { who: 'bot', text: `برای اینکه هیچ موردی جا نماند (${queue.length.toLocaleString('fa-IR')} مورد آماده بررسی): ${first.prompt}`, link: first.link },
        );
      } else {
        push({ who: 'bot', text: assisted.current ? ASSIST_HI : data.biz ? GREETING_BIZ : GREETING });
      }
    }
  }, [data, today, mode, initialText, push]);

  useEffect(() => {
    if (!data || !initialText || initialSent.current) return;
    initialSent.current = true;
    const t = initialText.trim();
    if (t) heard([t]);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data, initialText]);

  // say the opening line when the voice is ready
  useEffect(() => {
    if (!io) return;
    if (assisted.current) void assist('بفرمایید');
    else if (log.length >= 1 && log.every((x) => x.who === 'bot')) void say(log[log.length - 1].text);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [io]);

  // asked again while open: listen (once the voice is ready, the effect above does it)
  useEffect(() => {
    if (listen === lastListen.current) return;
    lastListen.current = listen;
    if (byName) falseWake.current = true;
    if (ioRef.current) void assist();
    else assisted.current = true;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [listen]);

  useEffect(() => {
    const el = logRef.current;
    if (el) {
      el.scrollTop = el.scrollHeight;
    }
  }, [log, partial, txn, flow]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  async function say(text: string) {
    const x = ioRef.current;
    if (!x || !x.canSpeak || !speakRef.current || !text) return;
    const epoch = ++speechEpoch.current;
    setPhase('speaking');
    await x.speak(text);
    if (alive.current && epoch === speechEpoch.current) setPhase('idle');
  }

  function setTxnState(s: VoiceState | null) {
    txnRef.current = s;
    setTxn(s);
  }
  function setFlowState(f: Flow | null) {
    flowRef.current = f;
    setFlow(f);
  }
  /** a dialog (transaction, sale, booking) still waiting for an answer */
  const waiting = () => (txnRef.current && !txnRef.current.done) || (flowRef.current && !flowRef.current.st.done) || !!(batchRef.current && batchRef.current.length);

  /** After the bot spoke: keep listening while a transaction still needs an answer. */
  async function speakThenMaybeListen(text: string) {
    await say(text);
    if (alive.current && handsFree.current && waiting()) {
      await new Promise((r) => setTimeout(r, 350));
      if (alive.current) void listenOnce(true);
    }
  }

  /** The phone asked for the assistant: (a word, then) listen straight away, hands-free. */
  async function assist(hi?: string) {
    if (listening.current) return;
    handsFree.current = true;
    if (hi) await say(hi);
    if (alive.current && !listening.current) void listenOnce(true);
  }

  async function listenOnce(auto = false, retried = false) {
    const x = ioRef.current;
    if (!x?.canListen || listening.current) return;
    const epoch = ++listenEpoch.current;
    speechEpoch.current++;
    listening.current = true;
    x.hush();
    setProblem(null);
    setPartial('');
    setPhase('listening');
    try {
      const alts = await x.listen(
        (t) => alive.current && epoch === listenEpoch.current && setPartial(t),
        flowRef.current?.st.say ?? txnRef.current?.say,
        (lvl) => alive.current && epoch === listenEpoch.current && setVoiceLevel(lvl),
      );
      if (epoch !== listenEpoch.current) return;
      listening.current = false;
      if (!alive.current) return;
      setVoiceLevel(0);
      setPhase('idle');
      setPartial('');
      triggerFlash('thinking', 260);
      heard(alts);
    } catch (e) {
      if (epoch !== listenEpoch.current) return;
      listening.current = false;
      if (!alive.current) return;
      setVoiceLevel(0);
      setPhase('idle');
      setPartial('');
      const code = e instanceof VoiceError ? e.code : 'client';
      if (auto && !retried && RETRY.includes(code)) {
        await new Promise((r) => setTimeout(r, 700));
        if (alive.current && epoch === listenEpoch.current && handsFree.current) return listenOnce(true, true);
        return;
      }
      handsFree.current = false;
      if (falseWake.current && (code === 'no-match' || code === 'cancelled')) {
        // «مالی من» was heard, then nothing: most likely the listener misheard — back to what was on screen
        falseWake.current = false;
        onClose();
        wakeIO()?.moveToBack();
        return;
      }
      if (auto && code === 'no-match') return; // a pause is not an error: the user taps the mic when ready
      triggerFlash('error', 1300);
      if (code === 'permission' && x.kind === 'web') setProblem('مرورگر اجازه میکروفون نداد. از نماد قفل کنار نشانی سایت، میکروفون را مجاز کنید؛ تا آن موقع می‌توانید بنویسید.');
      else if (PROBLEM[code]) setProblem(PROBLEM[code]);
    }
  }

  function reply(r: Reply, said: string) {
    push({ who: 'me', text: said }, { who: 'bot', text: r.text, chart: r.chart, link: r.link });
    pendingRef.current = r.action ?? null;
    setPending(pendingRef.current);
    if (r.speech) void (r.action ? speakThenListen(r.speech) : say(r.speech));
  }

  /** after an offer the answer is short («بله»): listen again when hands-free */
  async function speakThenListen(text: string) {
    await say(text);
    if (alive.current && handsFree.current && pendingRef.current) {
      await new Promise((r) => setTimeout(r, 350));
      if (alive.current) void listenOnce(true);
    }
  }

  function advanceCoachSoon() {
    if (!coachActiveRef.current) return;
    setTimeout(() => {
      if (!alive.current || !coachActiveRef.current || !dataRef.current) return;
      if (pendingRef.current || txnRef.current || flowRef.current || batchRef.current?.length) return;
      const nxt: ProactiveItem | null = nextProactivePrompt(dataRef.current, today, skippedProactive.current);
      if (!nxt) {
        coachActiveRef.current = false;
        const doneMsg = 'بررسی کامل شد؛ تمام موارد ضروری ثبت شدند ✓';
        push({ who: 'bot', text: doneMsg });
        void say('بررسی کامل شد. همه موارد ضروری ثبت شدند.');
        return;
      }
      proactiveIdRef.current = nxt.id;
      pendingRef.current = nxt.action ?? null;
      setPending(pendingRef.current);
      if (nxt.expectVoiceInput) handsFree.current = true;
      push({ who: 'bot', text: `مورد بعدی (${nxt.title}): ${nxt.prompt}`, link: nxt.link });
      if (nxt.action) void speakThenListen(nxt.speech);
      else void speakThenMaybeListen(nxt.speech);
    }, 850);
  }

  function startCoach() {
    const d = dataRef.current;
    if (!d) return;
    quiet();
    skippedProactive.current.clear();
    coachActiveRef.current = true;
    const nxt = nextProactivePrompt(d, today, skippedProactive.current);
    if (!nxt) {
      coachActiveRef.current = false;
      push({ who: 'bot', text: 'همه چیز به‌روز و ثبت‌شده است؛ هیچ مورد معوق یا جاافتاده‌ای ندارید ✓' });
      void say('همه چیز مرتب و ثبت شده‌ست؛ مورد جدیدی نداری.');
      return;
    }
    proactiveIdRef.current = nxt.id;
    pendingRef.current = nxt.action ?? null;
    setPending(pendingRef.current);
    handsFree.current = !!ioRef.current?.canListen;
    push({ who: 'bot', text: `شروع بررسی هوشمند (${nxt.title}): ${nxt.prompt}`, link: nxt.link });
    if (nxt.action) void speakThenListen(nxt.speech);
    else void speakThenMaybeListen(nxt.speech);
  }

  function act(yes: boolean, said: string | null) {
    const a = pendingRef.current;
    const wasProactive = proactiveIdRef.current;
    if (wasProactive) {
      skippedProactive.current.add(wasProactive);
      proactiveIdRef.current = null;
    }
    pendingRef.current = null;
    setPending(null);
    if (!a) return;
    if (!yes) {
      const stopCoach = !!(said && /(کافیه|تمام|بس کن|ولش|دیگه نمیخوام)/.test(said));
      if (stopCoach) coachActiveRef.current = false;
      push(...(said ? [{ who: 'me' as const, text: said }] : []), { who: 'bot', text: coachActiveRef.current && wasProactive ? 'باشه، بگذریم.' : 'باشه.' });
      void say('باشه.');
      if (wasProactive && coachActiveRef.current) advanceCoachSoon();
      return;
    }
    if (a.type === 'alert') {
      setAlerts([...alerts, { asset: a.asset, dir: a.dir, value: a.value, fired: 0 }]);
      triggerFlash('success');
      const t = `هشدار گذاشته شد: ${a.label}. وقتی اپ باز است و قیمت به آن برسد خبرتان می‌کنم.`;
      push(...(said ? [{ who: 'me' as const, text: said }] : []), { who: 'bot', text: t, link: { href: '/alerts', label: 'هشدارها' } });
      void say('هشدار رو گذاشتم.');
      return;
    }
    if (a.type === 'shopAdd') {
      update((dd) => {
        for (const name of a.names) addItem(dd, { name });
      });
      triggerFlash('success');
      push(...(said ? [{ who: 'me' as const, text: said }] : []), { who: 'bot', text: `به لیست خرید اضافه شد: ${a.label}.`, link: { href: '/shopping', label: 'لیست خرید' } });
      void say('اضافه‌شون کردم.');
      return;
    }
    if (a.type === 'setBudget') {
      update((dd) => {
        const curB = dd.budgets.find((b) => b.categoryId === a.categoryId);
        if (curB) curB.monthlyRial = a.monthlyRial;
        else dd.budgets.push({ categoryId: a.categoryId, monthlyRial: a.monthlyRial });
      });
      triggerFlash('success');
      push(...(said ? [{ who: 'me' as const, text: said }] : []), { who: 'bot', text: `ثبت شد: ${a.label}.`, link: { href: '/budget', label: 'بودجه' } });
      void say('بودجه تنظیم شد.');
      if (wasProactive) advanceCoachSoon();
      return;
    }
    if (a.type === 'addAsset') {
      update((dd) => {
        dd.assets.push({ id: newId('as'), name: a.name, kind: 'market', key: a.key, qty: a.qty, costRial: a.costRial, boughtOn: today });
      });
      triggerFlash('success');
      push(...(said ? [{ who: 'me' as const, text: said }] : []), { who: 'bot', text: `به سرمایه‌ها اضافه شد: ${a.label}.`, link: { href: '/assets', label: 'سرمایه‌ها' } });
      void say('به سرمایه‌هات اضافه کردم.');
      if (wasProactive) advanceCoachSoon();
      return;
    }
    if (a.type === 'addAccount') {
      update((dd) => {
        dd.accounts.push({ id: newId('a'), name: a.name, kind: a.kind, openingRial: a.openingRial, openedOn: today });
      });
      triggerFlash('success');
      push(...(said ? [{ who: 'me' as const, text: said }] : []), { who: 'bot', text: `حساب جدید ساخته شد: ${a.label}.`, link: { href: '/accounts', label: 'حساب و دارایی' } });
      void say('حساب جدید اضافه شد.');
      if (wasProactive) advanceCoachSoon();
      return;
    }
    if (a.type === 'addGoal') {
      update((dd) => {
        dd.goals.push({ id: newId('g'), name: a.name, targetRial: a.targetRial, targetDate: a.targetDate, savedRial: 0, inflationAdjust: true });
      });
      triggerFlash('success');
      push(...(said ? [{ who: 'me' as const, text: said }] : []), { who: 'bot', text: `هدف اضافه شد: ${a.label}.`, link: { href: '/goals', label: 'اهداف' } });
      void say('هدف جدید ساخته شد.');
      return;
    }
    if (a.type === 'settleDue') {
      let err: string | null = null;
      update((dd) => {
        err = settleDue(dd, a.due, a.accountId, today);
      });
      if (!err) triggerFlash('success');
      const txt = err ? `ثبت نشد: ${err}` : `پرداخت‌شده ثبت شد: ${a.label}.`;
      push(...(said ? [{ who: 'me' as const, text: said }] : []), { who: 'bot', text: txt, link: { href: '/debts', label: 'وام، چک و قبض' } });
      void say(err ? 'انجام نشد.' : 'ثبتش کردم.');
      if (wasProactive) advanceCoachSoon();
      return;
    }
    if (a.type === 'approveInbox') {
      let booked = 0;
      update((dd) => {
        const defAcc = dd.accounts.find((x) => !x.archived && !x.bizId && x.kind === 'bank')?.id ?? dd.accounts.find((x) => !x.archived && x.kind !== 'person')?.id ?? '';
        for (const id of a.ids) {
          const row = dd.inbox.find((r) => r.id === id);
          if (!row) continue;
          const ch = defaultChoice(row);
          if (ch !== 'expense' && ch !== 'income') continue;
          const err = commitStaged(dd, id, { choice: ch, accountId: row.accountId || defAcc, categoryId: row.categoryId ?? null });
          if (!err) booked++;
        }
      });
      if (booked > 0) triggerFlash('success');
      push(...(said ? [{ who: 'me' as const, text: said }] : []), { who: 'bot', text: `${booked.toLocaleString('fa-IR')} ردیف از صف پیامک در دفتر ثبت شد.`, link: { href: '/import', label: 'ورود از بانک و پیامک' } });
      void say('ردیف‌های آماده رو ثبت کردم.');
      if (wasProactive) advanceCoachSoon();
      return;
    }
    if (a.type === 'undoLast') {
      update((dd) => deleteTxn(dd, a.txnId));
      push(...(said ? [{ who: 'me' as const, text: said }] : []), { who: 'bot', text: `حذف شد: ${a.label}.`, link: { href: '/transactions', label: 'تراکنش‌ها' } });
      void say('آخرین تراکنش حذف شد.');
      return;
    }
    coachActiveRef.current = false;
    push(...(said ? [{ who: 'me' as const, text: said }] : []));
    onClose();
    router.push(a.href);
  }

  function setBatchState(b: BatchItem[] | null) {
    batchRef.current = b;
    setBatch(b);
  }
  function commitBatch(said?: string | null) {
    const itemsNow = batchRef.current;
    if (!itemsNow?.length) return;
    let savedList: Txn[] = [];
    update((dd) => {
      savedList = commitBatchVoice(dd, itemsNow.map((x) => x.draft));
    });
    setBatchState(null);
    setBatchSaved(savedList);
    setSaved(null);
    setFlowSaved(null);
    setUndone(false);
    setTxnState(null);
    triggerFlash('success');
    const msg = `${savedList.length.toLocaleString('fa-IR')} تراکنش با هم ثبت شدند.`;
    push(...(said ? [{ who: 'me' as const, text: said }] : []), { who: 'bot', text: msg });
    void say('همه رو ثبت کردم.');
    if (coachActiveRef.current) advanceCoachSoon();
  }
  function cancelBatch(said?: string | null) {
    setBatchState(null);
    push(...(said ? [{ who: 'me' as const, text: said }] : []), { who: 'bot', text: 'باشه، ثبت دسته لغو شد.' });
    void say('باشه.');
  }

  /** One thing the user said or typed (the recogniser's guesses, best first). */
  function heard(alts: string[]) {
    falseWake.current = false;
    const d = dataRef.current;
    if (!d || !alts.length) return;
    const now = Date.now();
    // Guard against mixed/negated confirmations like «آره ولی نه» or «باشه بعداً»
    const hasNegation = /(?:^|\s)(نه|نخیر|خیر|ولی نه|اما نه|بعدا|بعداً|لغو|کنسل|نمیخوام|نمی خوام|ولش|بیخیال|بی خیال)(?:\s|$)/i;
    // an offer waiting for «بله»
    if (pendingRef.current) {
      const c0 = alts[0].trim();
      if (hasNegation.test(c0)) return act(false, c0);
      if (/^(بله|بلی|آره|اره|باشه|اوکی|ok|yes|حتما|بذار|بزار|بزن|باز کن|برو)( |$)/i.test(c0)) return act(true, c0);
      pendingRef.current = null;
      setPending(null);
    }
    // a multi-transaction batch waiting for «بله»
    if (batchRef.current?.length) {
      const c0 = alts[0].trim();
      if (hasNegation.test(c0)) return cancelBatch(c0);
      if (/^(بله|بلی|آره|اره|باشه|اوکی|ok|yes|حتما|ثبت کن|همه رو ثبت کن|بزن)( |$)/i.test(c0)) return commitBatch(c0);
      setBatchState(null);
    }
    const bcur = flowRef.current && !flowRef.current.st.done ? flowRef.current : null;
    if (bcur) {
      // the sale, booking or loan under way gets the answer; a question in the middle is answered, then back to it
      const next = flowAnswer(d, bcur, alts, today, now);
      if (next.st.misses > bcur.st.misses) {
        for (const a of alts) {
          const q = parseQuestion(d, a, today);
          if (q && q.type !== 'help') {
            const r = answerQuestion(d, itemsRef.current, today, q, now);
            push({ who: 'me', text: a }, { who: 'bot', text: r.text, chart: r.chart, link: r.link }, { who: 'bot', text: `برگردیم: ${bcur.st.say}` });
            void say(`${r.speech} برگردیم. ${bcur.st.say}`);
            return;
          }
        }
      }
      return flowStep(next, alts[0]);
    }
    const cur = txnRef.current && !txnRef.current.done ? txnRef.current : null;

    // a loan («پنج میلیون به علی قرض دادم») — before the plain transaction, which would take «دادم» for spending
    if (!cur || cur.asking === 'open') {
      for (const a of alts) {
        const s = lendStart(d, a, today);
        if (s) {
          if (cur) setTxnState(null);
          return flowStep({ kind: 'lend', st: s }, a);
        }
      }
    }

    // a sale or a booking said in one go («دو تا لاته فروختم، نقد») — before questions, since «نوبت» is in both
    if (d.biz && (!cur || cur.asking === 'open')) {
      for (const a of alts) {
        const s = bizStart(d, a, today, now);
        if (s) {
          if (cur) setTxnState(null);
          return flowStep({ kind: 'biz', st: s }, a);
        }
      }
    }

    // high-precision financial advisory consultations (loan arbitrage, asset comparisons, stress tests,
    // real inflation attribution, capital buckets/DCA, 4-pillar sector outlook) — before bare price lookup / txn capture
    if (!cur || cur.asking === 'open') {
      for (const a of alts) {
        const advice = matchPriorityFinancialAdvice(d, itemsRef.current, today, a, snapRef.current);
        if (advice) {
          if (cur) setTxnState(null);
          triggerFlash('success');
          push(
            { who: 'me', text: a },
            {
              who: 'bot',
              text: advice.text,
              link: advice.link,
              cloudQuestion: advice.canEscalateCloud ? a : undefined,
            },
          );
          void speakThenMaybeListen(advice.speech);
          return;
        }
      }
    }

    // a question — unless a transaction is waiting for an answer these words could be
    if (!cur || cur.asking === 'open') {
      for (const a of alts) {
        const q = parseQuestion(d, a, today);
        if (q) {
          if (cur) setTxnState(null);
          return reply(answerQuestion(d, itemsRef.current, today, q, now), a);
        }
      }
    }

    // opened from «فروش با صدا» / «نوبت با صدا»: whatever else is said is taken as (the start of) a sale or booking
    if ((mode === 'sale' || mode === 'book') && d.biz && !cur) {
      const s1 = bizAnswer(d, bizBegin(d, mode, today, now), alts, today, now);
      if (!s1.misses) return flowStep({ kind: 'biz', st: s1 }, alts[0]);
    }

    // multi-transaction batch («سی هزار نون خریدم و پنجاه هزار اسنپ»)
    if (!cur || cur.asking === 'open') {
      for (const a of alts) {
        const b = parseBatchVoice(d, today, a, { smart: smartRef.current });
        if (b) {
          if (cur) setTxnState(null);
          setBatchState(b.items);
          push({ who: 'me', text: a }, { who: 'bot', text: b.text });
          void speakThenMaybeListen(b.speech);
          return;
        }
      }
    }

    const base = cur ?? startVoice(d, today, { smart: smartRef.current });
    const next = answer(d, today, base, alts);
    const said = next.turns[next.turns.length - 2]?.who === 'me' ? next.turns[next.turns.length - 2].text : alts[0];
    if (next.misses > base.misses) {
      // not an answer to the transaction's question: maybe a question asked in the middle of it
      for (const a of alts) {
        const q = cur ? parseQuestion(d, a, today) : null;
        if (q && q.type !== 'help') {
          const r = answerQuestion(d, itemsRef.current, today, q);
          push({ who: 'me', text: a }, { who: 'bot', text: r.text, chart: r.chart, link: r.link }, { who: 'bot', text: `برگردیم به تراکنش: ${cur!.say}` });
          void say(`${r.speech} برگردیم به تراکنش. ${cur!.say}`);
          return;
        }
      }
      if (!cur) {
        // Full offline-first Financial Advisory Agent: answers loan, investment comparison, stress test,
        // buckets/DCA, real attribution, 4-pillar market briefs, and general personal finance guidance!
        for (const a of alts) {
          const advice = answerFinancialAdvice(d, itemsRef.current, today, a, snapRef.current);
          if (advice) {
            triggerFlash('success');
            push(
              { who: 'me', text: a },
              {
                who: 'bot',
                text: advice.text,
                link: advice.link,
                cloudQuestion: advice.canEscalateCloud ? a : undefined,
              },
            );
            void speakThenMaybeListen(advice.speech);
            return;
          }
        }
        push({ who: 'me', text: said }, { who: 'bot', text: `متوجه نشدم. ${HELP_TEXT}${d.biz ? BIZ_HELP_TEXT : ''}`, cloudQuestion: said });
        void say(d.biz ? 'متوجه نشدم. می‌توانید فروش، تراکنش یا هر سؤال مالی بپرسید.' : 'متوجه نشدم. می‌توانید تراکنش بگویید یا هر سؤال مالی و سرمایه‌گذاری بپرسید.');
        return;
      }
    }
    if (next.done === 'save' && cur?.done !== 'save') {
      let t: Txn | null = null;
      update((dd) => {
        t = commitVoice(dd, next);
      });
      setSaved(t);
      setBatchSaved(null);
      setFlowSaved(null);
      setUndone(false);
      triggerFlash('success');
      if (coachActiveRef.current) advanceCoachSoon();
    }
    setTxnState(next.done ? null : next);
    push({ who: 'me', text: said }, { who: 'bot', text: next.say });
    void speakThenMaybeListen(next.say);
  }

  function mic() {
    const x = ioRef.current;
    if (!x) return;
    if (phase === 'listening') return x.stop();
    handsFree.current = true;
    void listenOnce();
  }

  /** Typing or tapping: the user left the mic, so stop listening by itself until it is tapped again. */
  function quiet() {
    listenEpoch.current++;
    speechEpoch.current++;
    listening.current = false;
    handsFree.current = false;
    falseWake.current = false;
    ioRef.current?.cancel();
    ioRef.current?.hush();
    setPhase('idle');
    setPartial('');
    setProblem(null);
  }

  function send(e?: React.FormEvent) {
    e?.preventDefault();
    const text = typed.trim();
    if (!text) return;
    setTyped('');
    quiet();
    heard([text]);
  }

  function step(next: VoiceState, said: string | null) {
    const d = dataRef.current;
    if (!d) return;
    if (next.done === 'save' && txnRef.current?.done !== 'save') {
      let t: Txn | null = null;
      update((dd) => {
        t = commitVoice(dd, next);
      });
      setSaved(t);
      setFlowSaved(null);
      setUndone(false);
    }
    setTxnState(next.done ? null : next);
    push(...(said ? [{ who: 'me' as const, text: said }] : []), { who: 'bot', text: next.say });
    void say(next.say);
  }

  /** The sale/booking/loan dialog moved on; on «بله» it is recorded (or the book says why not). */
  function flowStep(next: Flow, said: string | null) {
    const prev = flowRef.current;
    let text = next.st.say;
    if (next.st.done === 'save' && prev?.st.done !== 'save') {
      let r: FlowSaved | string = '';
      update((dd) => {
        r = flowCommit(dd, next, today, Date.now());
      });
      const res = r as FlowSaved | string;
      if (typeof res === 'string') text = `ثبت نشد: ${res}`;
      else {
        setFlowSaved(res);
        setSaved(null);
        setUndone(false);
        text = flowSavedText(res);
      }
    }
    setFlowState(next.st.done ? null : next);
    push(...(said ? [{ who: 'me' as const, text: said }] : []), { who: 'bot', text });
    void speakThenMaybeListen(text);
  }

  function tap(key: string) {
    const d = dataRef.current;
    const bcur = flowRef.current;
    if (d && bcur) {
      quiet();
      return flowStep(flowChoose(d, bcur, key, today, Date.now()), bcur.st.options.find((o) => o.key === key)?.label ?? null);
    }
    const cur = txnRef.current;
    if (!d || !cur) return;
    quiet();
    step(choose(d, today, cur, key), cur.options.find((o) => o.key === key)?.label ?? null);
  }

  function fix(what: Ask | string) {
    const d = dataRef.current;
    const bcur = flowRef.current;
    if (d && bcur && !bcur.st.done) {
      quiet();
      return flowStep(flowEdit(d, bcur, what, today, Date.now()), null);
    }
    const cur = txnRef.current;
    if (!d || !cur || cur.done) return;
    quiet();
    step(edit(d, today, cur, what as Ask), null);
  }

  function undo() {
    if (batchSaved?.length) {
      const ids = batchSaved.map((t) => t.id);
      update((d) => {
        for (const id of ids) deleteTxn(d, id);
      });
      setUndone(true);
      push({ who: 'bot', text: `برگردانده شد؛ هر ${ids.length.toLocaleString('fa-IR')} تراکنش از دفتر حذف شدند.` });
      return;
    }
    if (flowSaved) {
      const u = flowSaved;
      let msg = '';
      update((d) => {
        msg = flowUndo(d, u, Date.now());
      });
      setUndone(true);
      push({ who: 'bot', text: msg });
      return;
    }
    if (!saved) return;
    update((d) => deleteTxn(d, saved.id));
    setUndone(true);
    push({ who: 'bot', text: 'برگردانده شد؛ آن تراکنش از دفتر حذف شد.' });
  }

  async function askCloudCio(question: string) {
    const d = dataRef.current;
    if (!d || cloudBusy) return;
    let sec = cloudSecret.trim();
    if (!sec) {
      sec = (window.prompt('برای مشورت عمیق با ایجنت کلود (CIO)، رمز ADVISOR_SECRET را وارد کنید (در حافظه موقت همین نشست می‌ماند):') ?? '').trim();
      if (!sec) return;
      setCloudSecret(sec);
    }
    quiet();
    setCloudBusy(true);
    triggerFlash('thinking');
    try {
      const summary = scrubFinancialSummary(advisorSummary(d, itemsRef.current, today));
      const res = await fetch(api('/api/advisor'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-advisor-secret': sec },
        body: JSON.stringify({ summary, messages: [{ role: 'user', content: question }] }),
      });
      if (!res.ok) {
        const j = await res.json().catch(() => ({}));
        throw new Error(j.error || `خطای ${res.status}`);
      }
      const raw = await res.text();
      const { text, meta } = parseCioResponse(raw);
      triggerFlash('success');
      push({
        who: 'bot',
        text: text || 'پاسخ دریافت شد.',
        proposals: meta?.proposals ?? [],
      });
      // Read the first 2 sentences aloud smoothly
      const spokenSnippet = text.replace(/[#*`•]/g, '').split(/(?<=[.!؟\n])\s+/).slice(0, 2).join(' ').slice(0, 280);
      if (spokenSnippet) void say(spokenSnippet);
    } catch (e) {
      triggerFlash('error');
      push({ who: 'bot', text: `خطا در ارتباط با مشاور کلود: ${e instanceof Error ? e.message : String(e)}` });
    } finally {
      setCloudBusy(false);
    }
  }

  function nextQuickTxn() {
    if (!data) return;
    quiet();
    setSaved(null);
    setBatchSaved(null);
    setFlowSaved(null);
    setUndone(false);
    setBatchState(null);
    const s = startVoice(data, today, { smart: smartRef.current });
    setTxnState(s.done ? null : s);
    push({ who: 'bot', text: s.say });
    handsFree.current = true;
    void speakThenMaybeListen(s.say);
  }

  function toggleSmart() {
    const on = !smartMode;
    setSmartMode(on);
    smartRef.current = on;
    try {
      localStorage.setItem(SMART_KEY, on ? '1' : '0');
    } catch {
      // session only
    }
  }

  function toggleSpeak() {
    const on = !speakOn;
    setSpeakOn(on);
    speakRef.current = on;
    if (!on) ioRef.current?.hush();
    try {
      localStorage.setItem(VOICE_SPEAK_KEY, on ? '1' : '0');
    } catch {
      // this session only
    }
  }

  if (!data) return null;
  const rows: { key: string; label: string; value: string | null }[] = flow ? flowRows(data, flow, today) : txn ? draftRows(data, today, txn.draft) : [];
  const dlg: { options: { key: string; label: string }[]; asking: string } | null = flow ? flow.st : txn;
  const canListen = !!io?.canListen;
  const orbState: OrbState = flashOrb ?? phase;
  const proactiveCount = buildProactiveQueue(data, today).length;
  const handleOrbTap = () => {
    if (phase === 'speaking' || phase === 'listening') {
      if (phase === 'listening') ioRef.current?.stop();
      else quiet();
      return;
    }
    if (canListen) {
      mic();
      return;
    }
    startCoach();
  };

  return (
    <div className="voice-wrap" role="presentation" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <div ref={dialogRef} className="voice-sheet" role="dialog" aria-modal="true" aria-label="دستیار صوتی" data-testid="voice">
        <div className="sheet-head">
          <div className="assistant-brand"><span className="assistant-mark"><AudioLines size={24} aria-hidden="true" /></span><div><b>دستیار مالی من</b><small>حفظ ارزش، رشد، مدیریت هزینه و ثبت ۱۰ ثانیه‌ای</small></div></div>
          <div className="voice-head-tools">
            <label className="voice-smart-bar" title="حساب پیش‌فرض را هوشمندانه پر می‌کند و چند تراکنش را با هم می‌فهمد">
              <input type="checkbox" checked={smartMode} onChange={toggleSmart} />
              <span>ثبت هوشمند</span>
            </label>
            <button className="sheet-close" aria-label="بستن" onClick={onClose}>
              ✕
            </button>
          </div>
        </div>

        <VoiceOrb
          state={orbState}
          level={voiceLevel}
          onTap={handleOrbTap}
          compact
          label={
            phase === 'listening'
              ? 'گوش می‌دهم… صحبت کنید یا دوباره لمس کنید'
              : phase === 'speaking'
                ? 'در حال پاسخگویی… (برای توقف لمس کنید)'
                : flashOrb === 'thinking'
                  ? 'در حال تحلیل و بررسی…'
                  : flashOrb === 'success'
                    ? 'با موفقیت ثبت شد ✓'
                    : canListen
                      ? 'گوی هوشمند — لمس کنید و صحبت کنید'
                      : proactiveCount > 0
                        ? `${proactiveCount.toLocaleString('fa-IR')} مورد نیازمند ثبت — لمس کنید تا بپرسم`
                        : 'گوی هوشمند مالی من'
          }
        />

        {proactiveCount > 0 && !dlg && !pending && !batch?.length ? (
          <div className="proactive-banner">
            <span>{proactiveCount.toLocaleString('fa-IR')} مورد لازم برای تکمیل دفتر آماده است</span>
            <button type="button" className="fin-mini" onClick={startCoach}>
              بپرس چه چیزهایی مونده
            </button>
          </div>
        ) : null}

        {!dlg && !pending && !batch?.length && log.length <= 2 ? <div className="assistant-suggestions" aria-label="پیشنهادهای گفتگو">
          {[
            'وضعیت مالیم چطوره؟',
            'طلا بخرم یا دلار؟',
            'وام ۲۰۰ میلیونی ۲۳ درصد بگیرم؟',
            'تست استرس سبدم چطوره؟',
            'وضعیت بورس و کریپتو چطوره؟',
            'باکت‌ها و خرید پله‌ای من',
            ...(data.inbox.length ? ['پیامک‌های منتظر'] : []),
          ].map((q) => <button key={q} type="button" onClick={() => { quiet(); heard([q]); }}><Sparkles size={14} aria-hidden="true" />{q}</button>)}
        </div> : null}
        <ol className="voice-log" ref={logRef} role="log" aria-label="گفتگو با دستیار" aria-live="polite">
          {log.map((t) => (
            <li key={t.id} className={`${t.who}${t.chart ? ' has-chart' : ''}`}>
              <span style={{ whiteSpace: 'pre-line' }}>{t.text}</span>
              {t.chart ? <AskChart spec={t.chart} onSummary={(s) => onChart(t.id, s)} /> : null}
              {t.summary ? <p className="ask-summary">{t.summary}</p> : null}
              {t.proposals?.length ? (
                <div style={{ marginTop: 6 }}>
                  {t.proposals.map((prop) => (
                    <HitlActionCard key={prop.id} proposal={prop} d={data} />
                  ))}
                </div>
              ) : null}
              <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap', marginTop: t.link || t.cloudQuestion ? 6 : 0 }}>
                {t.link ? (
                  <Link className="ask-link" href={t.link.href} onClick={onClose}>
                    {t.link.label} ‹
                  </Link>
                ) : null}
                {t.cloudQuestion ? (
                  <button
                    type="button"
                    className="fin-mini"
                    disabled={cloudBusy}
                    onClick={() => void askCloudCio(t.cloudQuestion!)}
                  >
                    {cloudBusy ? 'در حال تحلیل CIO…' : 'تحلیل عمیق‌تر با ایجنت کلود (CIO)'}
                  </button>
                ) : null}
              </div>
            </li>
          ))}
          {partial ? <li className="me partial">{partial}…</li> : null}
        </ol>

        {dlg && rows.some((r) => r.value) ? (
          <dl className="voice-draft" data-testid="voice-draft">
            {rows.map((r) => (
              <button key={r.label} type="button" onClick={() => fix(r.key)} disabled={r.key === 'open'} aria-label={`${r.label}: ${r.value ?? 'هنوز معلوم نیست'} — تغییر`}>
                <dt>
                  {r.label}
                  {r.key === 'account' && txn?.autoAccount ? <span className="voice-auto-tag"> (هوشمند)</span> : null}
                </dt>
                <dd className={r.value ? '' : 'muted'}>{r.value ?? '؟'}</dd>
              </button>
            ))}
          </dl>
        ) : null}

        {batch?.length ? (
          <div className="voice-batch" data-testid="voice-batch">
            <ul className="voice-batch-list">
              {batch.map((it, i) => (
                <li key={i}>
                  <span>{it.label}</span>
                  <button
                    type="button"
                    className="fin-mini ghost"
                    onClick={() => {
                      const nextB = batch.filter((_, idx) => idx !== i);
                      setBatchState(nextB.length ? nextB : null);
                    }}
                    aria-label="حذف از دسته"
                  >
                    ✕
                  </button>
                </li>
              ))}
            </ul>
            <div className="voice-opts" role="group" aria-label="تأیید دسته تراکنش‌ها">
              <button type="button" className="btn" onClick={() => (quiet(), commitBatch(null))}>
                بله، ثبت همه ({batch.length.toLocaleString('fa-IR')})
              </button>
              <button type="button" className="voice-opt" onClick={() => (quiet(), cancelBatch(null))}>
                لغو
              </button>
            </div>
          </div>
        ) : null}

        {problem ? (
          <p className="fin-err voice-problem" role="alert">
            {problem}
          </p>
        ) : null}

        {(saved || flowSaved || batchSaved?.length) && !undone && !dlg && !batch?.length ? (
          <div className="voice-done" data-testid="voice-saved">
            <p role="status">ثبت شد ✓</p>
            <div className="voice-done-actions">
              <button type="button" className="btn ghost" onClick={undo}>
                برگرداندن
              </button>
              <button type="button" className="btn" onClick={nextQuickTxn}>
                <Mic size={16} aria-hidden="true" />
                <span>تراکنش بعدی</span>
              </button>
            </div>
          </div>
        ) : null}

        {pending && !dlg && !batch?.length ? (
          <div className="voice-opts" role="group" aria-label="گزینه‌ها">
            <button type="button" className="btn" onClick={() => (quiet(), act(true, null))}>
              {ACTION_BTN[pending.type] ?? `بله، «${pending.label}» را باز کن`}
            </button>
            <button type="button" className="voice-opt" onClick={() => (quiet(), act(false, null))}>
              نه
            </button>
          </div>
        ) : null}
        {dlg?.options.length ? (
          <div className="voice-opts" role="group" aria-label="گزینه‌ها">
            {dlg.options.map((o) => (
              <button key={o.key} type="button" className={dlg.asking === 'confirm' && o.key === 'yes' ? 'btn' : 'voice-opt'} onClick={() => tap(o.key)}>
                {o.label}
              </button>
            ))}
          </div>
        ) : null}

        <div className="voice-input">
          {canListen ? (
            <button type="button" className={`voice-mic ${phase}`} onClick={mic} aria-pressed={phase === 'listening'} aria-label={phase === 'listening' ? 'تمام شد، بفهم' : 'صحبت کنید'}>
              {phase === 'listening' ? <Square size={22} aria-hidden="true" /> : <Mic size={24} aria-hidden="true" />}
            </button>
          ) : null}
          <form className="voice-type" onSubmit={send}>
            <input className="fin-input" value={typed} onChange={(e) => setTyped(e.target.value)} placeholder={canListen ? 'یا بنویسید…' : 'بنویسید…'} aria-label="پیام را بنویسید" />
            <button className="btn" type="submit" disabled={!typed.trim()} aria-label="ارسال پیام">
              <Send size={18} aria-hidden="true" />
            </button>
          </form>
        </div>
        <p className="muted small voice-state" aria-live="polite">
          {phase === 'listening'
            ? 'گوش می‌دهم… حرفتان که تمام شد، صبر کنید یا دوباره دکمه را بزنید.'
            : phase === 'speaking'
              ? 'در حال خواندن…'
              : canListen
                ? 'دکمه میکروفون را بزنید و بگویید.'
                : io
                  ? 'این دستگاه تشخیص گفتار ندارد؛ بنویسید یا گزینه‌ها را بزنید.'
                  : ' '}
        </p>

        {phase !== 'idle' ? <button className="fin-mini ghost" type="button" onClick={quiet}>توقف {phase === 'listening' ? 'شنیدن' : 'خواندن'}</button> : null}

        <div className="voice-foot muted small">
          {io?.canSpeak ? (
            <label className="voice-speak">
              <input type="checkbox" checked={speakOn} onChange={toggleSpeak} /> جواب‌ها را با صدا بخوان
              {io.voice === 'built-in' ? <span data-testid="built-in-voice"> (صدای فارسی خود اپ، بدون اینترنت)</span> : null}
            </label>
          ) : null}
          {io?.canSpeak && speakOn ? <VoicePicker io={io} onSample={(t) => void say(t)} /> : null}
          {io?.canSpeak ? null : io ? (
            <span data-testid="no-voice">
              این گوشی صدای فارسی برای خواندن ندارد؛ جواب‌ها همین‌جا نوشته می‌شوند. برای جواب صوتی، یک موتور «متن به گفتار» فارسی نصب کنید (مثلاً eSpeak NG یا یک صدای فارسی sherpa-onnx)؛ اپ خودش
              پیدایش می‌کند، لازم نیست پیش‌فرض باشد.{' '}
              {io.openVoiceSettings ? (
                <button type="button" className="fin-mini" onClick={() => io.openVoiceSettings!()}>
                  تنظیمات متن به گفتار گوشی
                </button>
              ) : null}
            </span>
          ) : null}
          {io?.kind === 'app' ? <WakeSettings /> : null}
          {io?.lastCrash ? <CrashNote crash={io.lastCrash} /> : null}
          {io?.voiceError ? (
            <span className="fin-err" data-testid="voice-error">
              صدای فارسی خود اپ خاموش است: {io.voiceError}. دستیار بدون صدا کار می‌کند.{' '}
              {io.retryVoice ? (
                <button type="button" className="fin-mini" onClick={() => void io.retryVoice!().then(() => setIo({ ...io } as VoiceIO))}>
                  امتحان دوباره صدای داخلی
                </button>
              ) : null}
            </span>
          ) : null}
          <span>
            {io?.kind === 'app'
              ? 'صدا را سرویس گفتار گوشی (معمولاً گوگل) به متن تبدیل می‌کند؛ فهمیدن، جواب و ثبت روی همین گوشی است و برای نمودار فقط نام دارایی و بازه به سرور می‌رود.'
              : io?.kind === 'web'
                ? 'در مرورگر، صدا را خود مرورگر (کروم: گوگل) به متن تبدیل می‌کند؛ فهمیدن، جواب و ثبت روی همین دستگاه است.'
                : 'فهمیدن، جواب و ثبت روی همین دستگاه است.'}{' '}
            هیچ تراکنش، فروش یا نوبتی بدون «بله» ثبت نمی‌شود.
          </span>
        </div>
      </div>
    </div>
  );

  function onChart(id: number, s: { text: string; speech: string }) {
    if (chartsSaid.current.has(id)) return;
    chartsSaid.current.add(id);
    setLog((l) => l.map((x) => (x.id === id ? { ...x, summary: s.text } : x)));
    void say(s.speech);
  }
}

/** whose voice and how fast (rule 86): the app's own voices in an APK that carries them; the pace everywhere */
export function VoicePicker({ io, onSample }: { io: VoiceIO; onSample: (text: string) => void }) {
  const [pref, setPref] = useState(() => voicePref());
  const rawVoices = io.voices ?? [];
  const voices = rawVoices.includes('amir') ? ['amir', ...rawVoices.filter((v) => v !== 'amir')] : rawVoices;
  const current = pref.voice && voices.includes(pref.voice) ? pref.voice : voices[0] ?? null;
  const pick = (p: typeof pref, sample: string) => {
    setPref(p);
    setVoicePref(p);
    onSample(sample);
  };
  return (
    <div className="voice-pick" data-testid="voice-pick">
      {voices.length > 1 ? (
        <div className="chips" role="radiogroup" aria-label="صدای دستیار">
          {voices.map((v) => (
            <button key={v} type="button" role="radio" aria-checked={current === v} onClick={() => pick({ ...pref, voice: v }, `سلام، من ${VOICE_INFO[v]?.label ?? v} هستم. این‌طوری حرف می‌زنم.`)}>
              {VOICE_INFO[v]?.label ?? v}
              <small> ({VOICE_INFO[v]?.who ?? ''})</small>
            </button>
          ))}
        </div>
      ) : null}
      <div className="chips" role="radiogroup" aria-label="سرعت گفتن">
        {SPEEDS.map((x) => (
          <button key={x.v} type="button" role="radio" aria-checked={pref.speed === x.v} onClick={() => pick({ ...pref, speed: x.v }, `با این سرعت حرف می‌زنم.`)}>
            {x.label}
          </button>
        ))}
        <button
          type="button"
          className="fin-mini"
          onClick={() => onSample('موجودی حسابت دو میلیون و پانصد هزار تومان و قیمت دلار صد و دو هزار و چهارصد و پنجاه تومان است.')}
        >
          تست خواندن مبلغ
        </button>
      </div>
    </div>
  );
}

const WAKE_LABEL: Record<WakeSensitivity, string> = {
  sensitive: 'حساس‌تر: بیشتر می‌شنود، گاهی اشتباهی باز می‌شود',
  careful: 'کم‌اشتباه‌تر: گاهی باید دو بار بگویید',
};

/** «صدا زدن با «مالی من»» (rule 75): on/off, sensitivity, and what Android needs for it — app only. */
export function WakeSettings() {
  const [w] = useState(() => wakeIO());
  const [st, setSt] = useState<WakeState | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    if (!w) return;
    const look = () => void w.status().then(setSt, () => setSt(null));
    look();
    // back from Android's settings (the overlay permission): look again
    const onVis = () => document.visibilityState === 'visible' && look();
    document.addEventListener('visibilitychange', onVis);
    return () => document.removeEventListener('visibilitychange', onVis);
  }, [w]);
  if (!w || !st || !st.shipped) return null;

  async function change(on: boolean, sensitivity: WakeSensitivity = st!.sensitivity) {
    setBusy(true);
    setErr(null);
    try {
      setSt(await w!.set(on, sensitivity));
    } catch (e) {
      setErr(e instanceof VoiceError && e.code === 'permission' ? 'بدون اجازه میکروفون نمی‌شود؛ از تنظیمات گوشی › برنامه‌ها › مالی من › مجوزها روشنش کنید.' : `روشن نشد: ${(e as Error)?.message ?? e}`);
    } finally {
      setBusy(false);
    }
  }

  return (
    <details className="wake-set" data-testid="wake-settings" open={st.on && !st.overlay ? true : undefined}>
      <summary>
        صدا زدن با «مالی من» —{' '}
        <b data-testid="wake-state">{!st.on ? 'خاموش' : st.running ? (st.paused ? 'روشن (مکث تا بسته شدن دستیار)' : 'روشن، گوش می‌دهد') : 'روشن، ولی متوقف'}</b>
      </summary>
      <label className="wake-row">
        <input type="checkbox" checked={st.on} disabled={busy} onChange={(e) => void change(e.target.checked)} /> وقتی بگویید «مالی من»، دستیار باز شود — حتی وقتی اپ بسته است
      </label>
      <fieldset className="wake-row" disabled={busy}>
        <legend className="sr-only">حساسیت</legend>
        {(['sensitive', 'careful'] as const).map((k) => (
          <label key={k} className="wake-opt">
            <input type="radio" name="wake-sens" checked={st.sensitivity === k} onChange={() => void change(st.on, k)} /> {WAKE_LABEL[k]}
          </label>
        ))}
      </fieldset>
      {st.on && !st.overlay ? (
        <p className="fin-err" data-testid="wake-overlay">
          برای این‌که اپ خودش باز شود، اندروید اجازه «نمایش روی برنامه‌های دیگر» را می‌خواهد؛ بدون آن فقط اعلان «مالی من را شنیدم» می‌آید که باید لمسش کنید.{' '}
          <button type="button" className="fin-mini" onClick={() => w.overlaySettings()}>
            دادن اجازه
          </button>
        </p>
      ) : null}
      {st.on && w.batterySettings ? (
        <p className="wake-row muted small">
          برای اینکه با بستن اپ، اندروید یا شیائومی/سامسونگ شنیدن «مالی من» را متوقف نکند:{' '}
          <button type="button" className="fin-mini" onClick={() => w.batterySettings!()}>
            حذف محدودیت باتری
          </button>
        </p>
      ) : null}
      {st.on && !st.running && st.error ? <p className="fin-err">{st.error}</p> : null}
      {err ? (
        <p className="fin-err" role="alert">
          {err}
        </p>
      ) : null}
      <p>
        تشخیص روی خود گوشی است و صدا هیچ‌جا ذخیره یا فرستاده نمی‌شود. تا روشن است: یک اعلان همیشگی و نقطه سبز میکروفون؛ وقتی صدایی هست حدود ۵٪ یک هسته پردازنده و
        در سکوت تقریباً هیچ (مصرف باتری روی گوشی واقعی سنجیده نشده). اگر اشتباهی باز شد و چیزی نگفتید، خودش بسته می‌شود. بعد از روشن کردن دوباره گوشی، یک بار اپ را باز
        کنید.
      </p>
    </details>
  );
}

/** The app closed unexpectedly last time: what Android recorded, to copy and send (shown once). */
function CrashNote({ crash }: { crash: AppCrash }) {
  const [copied, setCopied] = useState(false);
  const text = [
    crash.reason ? `reason: ${crash.reason}` : '',
    crash.description ? `description: ${crash.description}` : '',
    crash.at ? `at: ${new Date(crash.at).toISOString()}` : '',
    crash.thread ? `thread: ${crash.thread}` : '',
    crash.stack ?? '',
  ]
    .filter(Boolean)
    .join('\n');
  return (
    <details className="crash-note" data-testid="crash-note">
      <summary>اپ دفعه قبل ناگهان بسته شد — جزئیات برای گزارش</summary>
      <pre dir="ltr">{text}</pre>
      <button
        type="button"
        className="fin-mini"
        onClick={() => {
          void navigator.clipboard?.writeText(text).then(
            () => setCopied(true),
            () => setCopied(false),
          );
        }}
      >
        {copied ? 'کپی شد' : 'کپی متن'}
      </button>
    </details>
  );
}
