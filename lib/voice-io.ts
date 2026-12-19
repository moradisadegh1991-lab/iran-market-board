// Hearing and speaking Persian for the voice assistant (lib/finance/voice.ts understands the words).
//
// In the APK: the native Voice plugin (android-app/native-plugin/java/VoicePlugin.java) — Android's
// recogniser (Google's when installed), and the phone's text-to-speech when it has a Persian voice.
// Android WebView has no Web Speech API. In a browser: the Web Speech API (Chrome sends the audio to
// Google; Safari and Firefox mostly have none). When neither is there the assistant still works by
// typing or tapping. No text or audio is sent to this app's server from here (CLAUDE.md rule 7).

import { JALALI_MONTHS } from './jalali';
import { numToWords } from './finance/voice';

/** 12 → «دوازدهم», 3 → «سوم», 30 → «سی‌ام» — a day before a month name. */
function ordinal(n: number): string {
  const w = numToWords(n);
  if (n === 1) return 'یکم';
  if (w.endsWith('سه')) return `${w.slice(0, -2)}سوم`;
  if (w.endsWith('سی')) return `${w}\u200cام`;
  return `${w}م`;
}

/**
 * What a voice can read: every number in words (a voice reads «۲۶۸٬۳۰۰» digit by digit, or not at all),
 * «٪» as «درصد», a day before a month name as an ordinal («۱۲ مهر» → «دوازدهم مهر»), and no emoji,
 * arrows or brackets. The assistant's own sentences already say numbers in words; this catches the rest.
 */
export function speakable(text: string): string {
  const month = new RegExp(`^\\s*(${JALALI_MONTHS.join('|')})`);
  return text
    .replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x06f0))
    .replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660))
    .replace(/(\d)[٬,](?=\d{3}\b)/g, '$1')
    .replace(/(^|[\s(«])[-−](?=\d)/g, '$1منفی ')
    .replace(/(\d+)\s*×/g, (_, n: string) => `${numToWords(+n)} برابر`)
    .replace(/\bBTC\b/gi, 'بیت کوین')
    .replace(/\bETH\b/gi, 'اتریوم')
    .replace(/\bUSDT\b/gi, 'تتر')
    .replace(/\bUSD\b/gi, 'دلار')
    .replace(/\bTP1\b/gi, 'هدف اول')
    .replace(/\bTP2\b/gi, 'هدف دوم')
    .replace(/\bTP3\b/gi, 'هدف سوم')
    .replace(/\bSL\b/gi, 'حد ضرر')
    .replace(/\bP\/E\b/gi, 'پی به ای')
    .replace(/\bRSI\b/gi, 'آر اس آی')
    .replace(/(\d+)[٫.](\d+)/g, (_, a: string, b: string) => {
      const frac = b.replace(/0+$/, '');
      return frac ? `${numToWords(+a)} ممیز ${numToWords(+frac)}` : numToWords(+a);
    })
    .replace(/\d+/g, (d, at: number, all: string) => (month.test(all.slice(at + d.length)) && +d >= 1 && +d <= 31 ? ordinal(+d) : numToWords(+d)))
    .replace(/[٪%]/g, ' درصد')
    .replace(/[‹›«»()[\]{}"—–]/g, ' ')
    .replace(/\p{Extended_Pictographic}/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

// Written Persian → how it is said. The screen keeps the written form; only the voice gets this.
const SPOKEN: [RegExp, string][] = [
  // the assistant's shortest lines, said as a person says them: the clipped «ثبت شد» was the line every voice lost most
  // often to Whisper (rule 86), «ثبتش کردم» carries the same news with a word to spare
  // only as a clause of its own («… کارت. ثبت کنم؟»): «چه تراکنشی ثبت کنم؟» or «قسط ثبت شد» keep their object
  [/(^\s*|[.!؟?؛]\s*)ثبت شد(?=[\s.،؛!؟?]|$)/g, '$1ثبتش کردم'],
  [/(^\s*|[.!؟?؛]\s*)ثبت کنم(?=[\s.،؛!؟?]|$)/g, '$1ثبتش کنم'],
  [/تومان/g, 'تومن'],
  [/پانصد/g, 'پونصد'],
  [/(^|\s)نان(?=[\s.،؛!؟?]|$)/g, '$1نون'],
  [/(^|\s)خانه/g, '$1خونه'],
  [/(^|\s)را(?=\s|$)/g, '$1رو'],
  [/(^|\s)آن(?=\s|$)/g, '$1اون'],
  [/(^|\s)کدام/g, '$1کدوم'],
  [/(^|\s)چیست(?=\s|[؟?.،]|$)/g, '$1چیه'],
  [/می[\u200c ]?توان/g, 'می\u200cتون'],
  [/نمی[\u200c ]?توان/g, 'نمی\u200cتون'],
  [/(می|نمی)[\u200c ]?شود/g, '$1\u200cشه'],
  [/(^|\s)(ن?)آمد/g, '$1$2اومد'],
  [/بگویید/g, 'بگید'],
  [/بگویی(?=\s|$)/g, 'بگی'],
  [/یکصد/g, 'صد'],
  [/می[\u200c ]?خواهم/g, 'می\u200cخوام'],
  [/نمی[\u200c ]?خواهم/g, 'نمی\u200cخوام'],
  [/بگذارم/g, 'بذارم'],
  [/بگذارید/g, 'بذارید'],
  [/(^|\s)هستند/g, '$1هستن'],
  [/(^|\s)بودند/g, '$1بودن'],
  [/(^|\s)شدند/g, '$1شدن'],
];

/**
 * Fluent spoken approximation of large Rial amounts (in toman words) for summaries and advice,
 * avoiding robotic digit-by-digit recitation while exact transaction read-backs keep amountWords().
 */
export function fluentMoneyWords(rial: number): string {
  const toman = Math.abs(rial) / 10;
  let rounded: number;
  if (toman >= 100_000_000) rounded = Math.round(toman / 500_000) * 500_000;
  else if (toman >= 10_000_000) rounded = Math.round(toman / 100_000) * 100_000;
  else if (toman >= 1_000_000) rounded = Math.round(toman / 50_000) * 50_000;
  else if (toman >= 10_000) rounded = Math.round(toman / 1_000) * 1_000;
  else rounded = Math.round(toman);
  return `${numToWords(rounded)} تومان`;
}

/**
 * The assistant speaks like a person, not a newsreader: «تومن» not «تومان», «می‌شه», «چیه», «است» folded into the
 * word («تومنه», «بالاست»), natural «دو و نیم میلیون» phrasing, and «و» joined smoothly without Piper's «سیا پنج»
 * glitch on words ending in «ی». A bare «نه» that is the number nine becomes «نُه».
 */
export function colloquial(text: string): string {
  let t = ` ${text} `;
  for (const [rx, to] of SPOKEN) t = t.replace(rx, to);
  // «… X است.» → «… Xه.» (X ends in a vowel: «بالاست»; in a silent «ه»: just «رفته»)
  t = t.replace(/(\S+) است(?=[\s.،؛!؟?]|$)/g, (_, w: string) => (/[اوآ]$/.test(w) ? `${w}ست` : /ه$/.test(w) ? w : `${w}ه`));
  // Natural Persian half-millions / half-billions before clitic «و» pass
  t = t.replace(/(^|\s)یک میلیون و پونصد هزار(?=\s+(?:تومن|ریال|دلار)|[\s.،؛!؟?]|$)/g, '$1یک و نیم میلیون');
  t = t.replace(/(^|\s)(دو|سه|چهار|پنج|شش|هفت|هشت|نه) میلیون و پونصد هزار(?=\s+(?:تومن|ریال|دلار)|[\s.،؛!؟?]|$)/g, '$1$2 و نیم میلیون');
  t = t.replace(/(^|\s)(یک|دو|سه|چهار|پنج|شش|هفت|هشت|نه) میلیارد و پونصد میلیون(?=\s+(?:تومن|ریال|دلار)|[\s.،؛!؟?]|$)/g, '$1$2 و نیم میلیارد');
  // Light pause after میلیارد when both میلیون and هزار follow
  t = t.replace(/(^|\s)(میلیارد) و ([^.،؛!؟?\n]*? میلیون [^.،؛!؟?\n]*? هزار)(?=[\s.،؛!؟?]|$)/g, '$1$2، و $3');
  // the number nine: the phonemizer reads a bare «نه» as «na» (“no”) — «نود و نه» came out «نود وَ نَه»
  t = t.replace(/((?:^|\s)(?:بیست|سی|چهل|پنجاه|شصت|هفتاد|هشتاد|نود|صد|هزار|میلیون|میلیارد) و )نه(?=[\s.،؛!؟?]|$)/g, '$1نُه');
  t = t.replace(/(^|\s)نه(?=\s+(?:هزار|میلیون|میلیارد|درصد|دهم|تومن|ریال|روز|ماه|سال|سکه|گرم|دلار|ممیز)(?=[\s.،؛!؟?]|$))/g, '$1نُه');
  t = t.replace(/(^|\s)نه(?= و (?:یک|دو|سه|چهار|پنج|شش|هفت|هشت|نیم|ده|یازده|دوازده|بیست|سی|چهل|پنجاه|شصت|هفتاد|هشتاد|نود|صد)(?=[\s.،؛!؟?]|$))/g, '$1نُه');
  // «X و Y» → «Xُ Y»; after «ا», «و», silent «ه», «ۀ», «ی» or punctuation (so «سی و پنج» stays «سی وُ پنج»)
  t = t.replace(/(\S+) و (?=\S)/g, (_, w: string) => (/[اآوهۀی،,.؛!؟]$/.test(w) ? `${w} وُ ` : `${w}ُ `));
  return t.replace(/\s+/g, ' ').trim();
}

export type VoiceErr = 'permission' | 'no-match' | 'network' | 'language' | 'busy' | 'unavailable' | 'audio' | 'cancelled' | 'client';
export class VoiceError extends Error {
  constructor(public code: VoiceErr) {
    super(code);
  }
}

export interface VoiceIO {
  kind: 'app' | 'web' | 'none';
  canListen: boolean;
  canSpeak: boolean;
  /** whose voice speaks: the app's own Persian voice (APK, offline), a phone engine's, or the browser's */
  voice?: 'built-in' | 'phone' | 'browser' | null;
  /** the app's own voice is in this APK but did not start on this phone — why (shown, so it can be reported) */
  voiceError?: string | null;
  /** the app closed unexpectedly last time: what Android recorded (shown once) */
  lastCrash?: AppCrash | null;
  /** try the built-in voice again after it was turned off */
  retryVoice?: () => Promise<void>;
  /** resolves with the recogniser's guesses, best first; rejects with VoiceError */
  listen(onPartial: (text: string) => void, prompt?: string, onLevel?: (level: number) => void): Promise<string[]>;
  /** use what was heard so far */
  stop(): void;
  cancel(): void;
  /** resolves when said (at once when there is no Persian voice) */
  speak(text: string): Promise<void>;
  hush(): void;
  /** the phone's text-to-speech settings (APK only) — to install or pick a Persian voice */
  openVoiceSettings?: () => void;
  /** the app's own voices in this APK (rule 86): empty on the web and on an APK built before them */
  voices?: string[];
}

// ── the speaker's voice and pace (rule 86): kept on the device, sent with each answer ──
export const VOICE_PREF_KEY = 'imf.voice.pref.v1';
export interface VoicePref {
  /** one of VoiceIO.voices; null = the APK's default */
  voice: string | null;
  /** 0.85 slow, 1 normal, 1.15 brisk */
  speed: number;
}
export const VOICE_INFO: Record<string, { label: string; who: string }> = {
  amir: { label: 'امیر', who: 'مرد، طبیعی و پادکستی' },
  ganji_adabi: { label: 'گنجی ادبی', who: 'مرد، رسمی‌تر' },
  ganji: { label: 'گنجی', who: 'مرد، گرم‌تر' },
  haaniye: { label: 'هانیه', who: 'زن' },
};
export const SPEEDS: { v: number; label: string }[] = [
  { v: 0.85, label: 'آرام' },
  { v: 1, label: 'معمولی' },
  { v: 1.15, label: 'تند' },
];
export function voicePref(): VoicePref {
  try {
    const j = JSON.parse(localStorage.getItem(VOICE_PREF_KEY) ?? 'null');
    const speed = typeof j?.speed === 'number' && j.speed >= 0.7 && j.speed <= 1.4 ? j.speed : 1;
    return { voice: typeof j?.voice === 'string' ? j.voice : null, speed };
  } catch {
    return { voice: null, speed: 1 };
  }
}
export function setVoicePref(p: VoicePref): void {
  try {
    localStorage.setItem(VOICE_PREF_KEY, JSON.stringify(p));
  } catch {
    // this session only
  }
}

interface Handle {
  remove(): void | Promise<void>;
}
/** Why the app closed last time (android-app CrashLog): an uncaught Java exception and/or the system's exit record. */
export interface AppCrash {
  at?: number;
  thread?: string;
  stack?: string;
  reason?: 'crash' | 'native-crash' | 'anr' | 'low-memory';
  description?: string;
}

interface VoicePlugin {
  available(): Promise<{
    recognition?: boolean;
    dialog?: boolean;
    mic?: boolean;
    tts?: boolean;
    service?: string | null;
    ttsEngines?: string[];
    ttsEngine?: string | null;
    builtInError?: string | null;
    voices?: string[];
  }>;
  requestMic(): Promise<{ mic?: boolean }>;
  listen(o: { prompt?: string }): Promise<{ matches?: string[] }>;
  listenDialog(o: { prompt?: string }): Promise<{ matches?: string[] }>;
  stop(): Promise<void>;
  cancel(): Promise<void>;
  speak(o: { text: string; voice?: string | null; speed?: number }): Promise<void>;
  // absent on an APK built before them
  lastCrash?(): Promise<{ crash?: AppCrash | null }>;
  retryBuiltIn?(): Promise<Awaited<ReturnType<VoicePlugin['available']>>>;
  stopSpeaking(): Promise<void>;
  ttsSettings?(): Promise<void>;
  takeAssist?(): Promise<{ assist?: boolean; wake?: boolean }>;
  // «مالی من» (rule 75) — absent on an APK built before it
  wakeStatus?(): Promise<WakeState>;
  wakeSet?(o: { on: boolean; sensitivity?: WakeSensitivity }): Promise<WakeState>;
  wakePause?(): Promise<void>;
  wakeResume?(): Promise<void>;
  overlaySettings?(): Promise<void>;
  batterySettings?(): Promise<void>;
  moveToBack?(): Promise<void>;
  addListener(event: 'partial' | 'state' | 'assist' | 'level', fn: (e: { text?: string; state?: string; wake?: boolean; level?: number }) => void): Promise<Handle> | Handle;
}

const codeOf = (e: unknown): VoiceErr => {
  const c = (e as { code?: string })?.code;
  return (['permission', 'no-match', 'network', 'language', 'busy', 'unavailable', 'audio', 'cancelled'] as const).find((x) => x === c) ?? 'client';
};

function appIO(p: VoicePlugin, av: Awaited<ReturnType<VoicePlugin['available']>>, lastCrash: AppCrash | null): VoiceIO {
  // the in-app recogniser refused Persian once → Google's voice-typing screen from then on
  let useDialog = !av.recognition && !!av.dialog;
  return {
    kind: 'app',
    lastCrash,
    retryVoice: p.retryBuiltIn
      ? async () => {
          const a = await p.retryBuiltIn!().catch(() => null);
          if (a) Object.assign(av, { tts: a.tts, ttsEngine: a.ttsEngine, builtInError: a.builtInError ?? null });
        }
      : undefined,
    canListen: !!(av.recognition || av.dialog),
    get canSpeak() {
      return !!av.tts;
    },
    get voice() {
      return av.tts ? (av.ttsEngine === 'built-in' ? 'built-in' : 'phone') : null;
    },
    get voices() {
      return av.ttsEngine === 'built-in' ? (av.voices ?? []) : [];
    },
    async listen(onPartial, prompt, onLevel) {
      const mic = av.mic || (await p.requestMic().catch(() => ({ mic: false }))).mic;
      if (!mic) throw new VoiceError('permission');
      av.mic = true;
      const sub = await p.addListener('partial', (e) => {
        if (e.text) onPartial(e.text);
      });
      const subLvl = onLevel
        ? await Promise.resolve(p.addListener('level', (e) => {
            if (typeof e.level === 'number') onLevel(e.level);
          })).catch(() => null)
        : null;
      try {
        const once = async (dialog: boolean) => (dialog ? p.listenDialog({ prompt }) : p.listen({ prompt }));
        let r;
        try {
          r = await once(useDialog);
        } catch (e) {
          const code = codeOf(e);
          if (useDialog || !av.dialog || (code !== 'language' && code !== 'unavailable')) throw e;
          useDialog = true;
          r = await once(true);
        }
        const m = (r.matches ?? []).filter(Boolean);
        if (!m.length) throw new VoiceError('no-match');
        return m;
      } catch (e) {
        throw e instanceof VoiceError ? e : new VoiceError(codeOf(e));
      } finally {
        onLevel?.(0);
        void sub.remove();
        void subLvl?.remove();
      }
    },
    stop() {
      void p.stop().catch(() => undefined);
    },
    cancel() {
      void p.cancel().catch(() => undefined);
    },
    get voiceError() {
      return av.builtInError ?? null;
    },
    async speak(text) {
      if (!av.tts) return;
      const pref = voicePref();
      const chosenVoice = pref.voice ?? (av.voices?.includes('amir') ? 'amir' : null);
      await p.speak({ text: colloquial(speakable(text)), voice: chosenVoice, speed: pref.speed }).catch(async () => {
        // the built-in voice failed to start (only known once it tried): ask again what can speak, and why not
        const a = await p.available().catch(() => null);
        if (a) Object.assign(av, { tts: a.tts, ttsEngine: a.ttsEngine, builtInError: a.builtInError ?? null });
      });
    },
    hush() {
      void p.stopSpeaking().catch(() => undefined);
    },
    openVoiceSettings: p.ttsSettings
      ? () => {
          void p.ttsSettings!().catch(() => undefined);
          // the plugin looks for a Persian voice again when the app comes back (handleOnResume)
          const back = () => {
            document.removeEventListener('visibilitychange', back);
            setTimeout(() => {
              void p.available().then((a) => {
                av.tts = !!a.tts;
                av.ttsEngine = a.ttsEngine;
              });
            }, 1500);
          };
          document.addEventListener('visibilitychange', back);
        }
      : undefined,
  };
}

interface SR {
  lang: string;
  interimResults: boolean;
  maxAlternatives: number;
  continuous: boolean;
  onresult: ((e: { results: ArrayLike<ArrayLike<{ transcript: string }> & { isFinal: boolean }> }) => void) | null;
  onerror: ((e: { error: string }) => void) | null;
  onend: (() => void) | null;
  start(): void;
  stop(): void;
  abort(): void;
}

function persianVoice(): Promise<SpeechSynthesisVoice | null> {
  const ss = window.speechSynthesis;
  if (!ss) return Promise.resolve(null);
  const pick = () => {
    const fa = ss.getVoices().filter((v) => /^fa(\b|-|_)/i.test(v.lang));
    if (!fa.length) return null;
    const score = (v: SpeechSynthesisVoice) =>
      (/natural|neural|online|google|microsoft|dariush|dilara|farid/i.test(v.name) ? 3 : 0) +
      (/espeak/i.test(v.name) ? -2 : 0) +
      (v.localService ? 0.5 : 0);
    return [...fa].sort((a, b) => score(b) - score(a))[0] ?? null;
  };
  const now = pick();
  if (now || ss.getVoices().length) return Promise.resolve(now);
  // Chrome fills the list a moment later
  return new Promise((res) => {
    const finish = () => {
      clearTimeout(t);
      ss.removeEventListener?.('voiceschanged', finish);
      res(pick());
    };
    const t = setTimeout(finish, 800);
    ss.addEventListener?.('voiceschanged', finish);
  });
}

export function webVoiceIO(Rec: (new () => SR) | null, voice: SpeechSynthesisVoice | null): VoiceIO {
  let rec: SR | null = null;
  let cancelListen: (() => void) | null = null;
  let finishSpeech: (() => void) | null = null;
  const hush = () => {
    finishSpeech?.();
    window.speechSynthesis?.cancel();
  };
  return {
    kind: Rec ? 'web' : 'none', canListen: !!Rec, canSpeak: !!voice, voice: voice ? 'browser' : null,
    listen(onPartial, _prompt, onLevel) {
      cancelListen?.();
      return new Promise<string[]>((resolve, reject) => {
        if (!Rec) return reject(new VoiceError('unavailable'));
        const r = new Rec();
        rec = r;
        r.lang = 'fa-IR'; r.interimResults = true; r.maxAlternatives = 5; r.continuous = false;
        let done = false;
        let partial = '';
        let stopping = false;
        let levelStop = () => {};

        // Optional AudioContext mic-level meter for fluid VoiceOrb animation (safe fallback if unsupported/locked)
        if (onLevel && typeof navigator !== 'undefined' && navigator.mediaDevices?.getUserMedia) {
          let active = true;
          let stream: MediaStream | null = null;
          let ctx: AudioContext | null = null;
          let raf = 0;
          levelStop = () => {
            active = false;
            if (raf) cancelAnimationFrame(raf);
            stream?.getTracks().forEach((tr) => { try { tr.stop(); } catch {} });
            stream = null;
            if (ctx && ctx.state !== 'closed') void ctx.close().catch(() => {});
            ctx = null;
            onLevel(0);
          };
          void navigator.mediaDevices
            .getUserMedia({ audio: true })
            .then((s) => {
              if (!active) { s.getTracks().forEach((tr) => tr.stop()); return; }
              stream = s;
              const AC = window.AudioContext || (window as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
              if (!AC) return;
              ctx = new AC();
              const analyser = ctx.createAnalyser();
              analyser.fftSize = 256;
              ctx.createMediaStreamSource(s).connect(analyser);
              const buf = new Uint8Array(analyser.frequencyBinCount);
              const tick = () => {
                if (!active) return;
                analyser.getByteTimeDomainData(buf);
                let sum = 0;
                for (let i = 0; i < buf.length; i++) {
                  const d = (buf[i] - 128) / 128;
                  sum += d * d;
                }
                const rms = Math.sqrt(sum / buf.length);
                onLevel(Math.min(1, rms * 5.5));
                raf = requestAnimationFrame(tick);
              };
              raf = requestAnimationFrame(tick);
            })
            .catch(() => { /* fallback: orb pulses gently on partial speech updates */ });
        }

        const finish = (alts: string[] | null, code: VoiceErr = 'no-match') => {
          if (done) return;
          done = true;
          clearTimeout(timer);
          levelStop();
          r.onresult = null; r.onerror = null; r.onend = null;
          if (rec === r) { rec = null; cancelListen = null; }
          try { r.abort(); } catch { /* already ended */ }
          if (alts?.length) resolve(alts);
          else reject(new VoiceError(code));
        };
        const timer = setTimeout(() => finish(null, 'no-match'), 25_000);
        cancelListen = () => finish(null, 'cancelled');
        r.onresult = (e) => {
          if (done) return;
          const results = Array.from(e.results);
          const last = results.at(-1);
          if (!last) return;
          const prefix = results.slice(0, -1).map((x) => x[0]?.transcript ?? '').join(' ').trim();
          partial = [prefix, last[0]?.transcript ?? ''].filter(Boolean).join(' ').trim();
          if (!last.isFinal) { onPartial(partial); onLevel?.(0.55); return; }
          const alts = Array.from(last).map((x) => [prefix, x.transcript.trim()].filter(Boolean).join(' ')).filter(Boolean);
          finish([...new Set(alts)]);
        };
        r.onerror = (e) => {
          const map: Record<string, VoiceErr> = { 'no-speech': 'no-match', 'not-allowed': 'permission', 'service-not-allowed': 'permission', network: 'network', 'language-not-supported': 'language', aborted: 'cancelled', 'audio-capture': 'audio' };
          finish(null, map[e.error] ?? 'client');
        };
        r.onend = () => finish(stopping && partial ? [partial] : null);
        const originalStop = r.stop.bind(r);
        r.stop = () => { stopping = true; originalStop(); };
        try { r.start(); } catch { finish(null, 'busy'); }
      });
    },
    stop() { try { rec?.stop(); } catch { cancelListen?.(); } },
    cancel() { cancelListen?.(); },
    async speak(text) {
      hush();
      if (!voice) return;
      const clauses = colloquial(speakable(text))
        .split(/(?<=[.!؟?؛\n])\s+/)
        .map((c) => c.trim())
        .filter(Boolean);
      if (!clauses.length) return;
      let aborted = false;
      const prevHush = finishSpeech;
      void prevHush;
      for (let i = 0; i < clauses.length; i++) {
        if (aborted) break;
        await new Promise<void>((resolve) => {
          const u = new SpeechSynthesisUtterance(clauses[i]);
          const finish = (cancelled = false) => {
            clearTimeout(timer);
            u.onend = null;
            u.onerror = null;
            if (cancelled) aborted = true;
            if (finishSpeech === cancelHandler) finishSpeech = null;
            resolve();
          };
          const cancelHandler = () => finish(true);
          const timer = setTimeout(() => {
            finish(false);
            window.speechSynthesis?.cancel();
          }, 45_000);
          finishSpeech = cancelHandler;
          u.voice = voice;
          u.lang = voice.lang;
          u.rate = voicePref().speed;
          u.onend = () => finish(false);
          u.onerror = () => finish(false);
          try {
            window.speechSynthesis.speak(u);
          } catch {
            finish(false);
          }
        });
        if (!aborted && i < clauses.length - 1) {
          await new Promise<void>((r) => {
            const pauseTimer = setTimeout(() => {
              if (finishSpeech === pauseCancel) finishSpeech = null;
              r();
            }, 100);
            const pauseCancel = () => {
              clearTimeout(pauseTimer);
              aborted = true;
              r();
            };
            finishSpeech = pauseCancel;
          });
        }
      }
    },
    hush,
  };
}

export type WakeSensitivity = 'sensitive' | 'careful';
/** The «مالی من» listener (android-app Wake/WakeService): what the settings show. */
export interface WakeState {
  /** this APK has the listener and its model */
  shipped: boolean;
  /** the user turned it on */
  on: boolean;
  running: boolean;
  /** let go of the microphone for the assistant */
  paused?: boolean;
  sensitivity: WakeSensitivity;
  /** «نمایش روی برنامه‌های دیگر» granted: the app can bring itself up */
  overlay: boolean;
  mic: boolean;
  error?: string;
}
export interface WakeIO {
  status(): Promise<WakeState>;
  /** turning on asks for the microphone first */
  set(on: boolean, sensitivity?: WakeSensitivity): Promise<WakeState>;
  pause(): void;
  resume(): void;
  overlaySettings(): void;
  batterySettings?(): void;
  /** back to what on screen before the name was heard */
  moveToBack(): void;
}

const voicePlugin = () => (window as { Capacitor?: { Plugins?: { Voice?: VoicePlugin } } }).Capacitor?.Plugins?.Voice;

/** «مالی من»: the assistant called by name (rule 75). null in the browser and on an APK built without it. */
export function wakeIO(): WakeIO | null {
  const p = voicePlugin();
  if (!p?.wakeStatus || !p.wakeSet) return null;
  return {
    status: () => p.wakeStatus!(),
    async set(on, sensitivity) {
      if (on) {
        const m = await p.requestMic().catch(() => ({ mic: false }));
        if (!m.mic) throw new VoiceError('permission');
      }
      return p.wakeSet!({ on, sensitivity });
    },
    pause: () => void p.wakePause?.().catch(() => {}),
    resume: () => void p.wakeResume?.().catch(() => {}),
    overlaySettings: () => void p.overlaySettings?.().catch(() => {}),
    batterySettings: () => void p.batterySettings?.().catch(() => {}),
    moveToBack: () => void p.moveToBack?.().catch(() => {}),
  };
}

/**
 * The phone asked for the assistant — the assist gesture when «مالی من» is the default digital assistant, the
 * quick-settings tile, the icon shortcut or a headset's voice button (CLAUDE.md rule 74). Calls `fn` now if the app was
 * opened that way, and again each time it is asked while the app runs. Returns the unsubscribe. App only.
 */
export function onAssist(fn: (o: { wake: boolean }) => void): () => void {
  const p = voicePlugin();
  if (!p?.takeAssist) return () => {};
  let h: Handle | null = null;
  let off = false;
  void Promise.resolve(p.addListener('assist', (e) => fn({ wake: !!e?.wake })))
    .then((x) => {
      if (off) void x.remove();
      else h = x;
    })
    .catch(() => {});
  p.takeAssist()
    .then((r) => {
      if (!off && r?.assist) fn({ wake: !!r.wake });
    })
    .catch(() => {});
  return () => {
    off = true;
    void h?.remove();
  };
}

/** What this device can do. Call after mount (the Capacitor bridge does not exist during the static render). */
export async function voiceIO(): Promise<VoiceIO> {
  const plugin = (window as { Capacitor?: { Plugins?: { Voice?: VoicePlugin } } }).Capacitor?.Plugins?.Voice;
  if (plugin && typeof plugin.available === 'function') {
    try {
      const crash = plugin.lastCrash ? ((await plugin.lastCrash().catch(() => null))?.crash ?? null) : null;
      return appIO(plugin, await plugin.available(), crash);
    } catch {
      // an APK built before the plugin existed: fall through to the web path (none in a WebView)
    }
  }
  const w = window as { SpeechRecognition?: new () => SR; webkitSpeechRecognition?: new () => SR };
  return webVoiceIO(w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null, await persianVoice().catch(() => null));
}

export const VOICE_SPEAK_KEY = 'imf.voice.speak.v1';
