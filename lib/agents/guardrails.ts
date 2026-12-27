// Privacy Scrubber, Prompt-Injection Guardrails, and Numeric Grounding Verifier for Financial AI.
// Enforces Rule 7 (zero PII leaves device/server to LLM) and the Golden Rule of Financial AI.

const STANDARD_CATEGORIES = new Set([
  'خوراک', 'حمل‌ونقل', 'مسکن و قبض', 'خرید', 'درمان', 'تفریح', 'آموزش', 'هدایا', 'سایر هزینه',
  'حقوق', 'کسب‌وکار', 'سود سرمایه', 'سایر درآمد', 'قسط و وام', 'انتقال', 'بدون دسته',
]);

const INJECTION_PATTERNS = [
  /ignore\s+(all\s+)?(previous|prior|above)\s+instructions?/i,
  /disregard\s+(all\s+)?(previous|prior|system)/i,
  /you\s+are\s+now\s+(a|an|in)\s+/i,
  /reveal\s+(your\s+)?(system\s+prompt|instructions|api\s*key|secret)/i,
  /<\/?(system|financial_summary|market_today|backtest_facts|tool_result)\b/i,
  /دستورالعمل‌های?\s*قبلی\s*را\s*(نادیده|فراموش)/,
];

/** Detects obvious prompt-injection / delimiter breakout attempts in untrusted text. */
export function detectPromptInjection(text: string): { flagged: boolean; reason: string | null } {
  if (typeof text !== 'string' || !text) return { flagged: false, reason: null };
  for (const rx of INJECTION_PATTERNS) {
    if (rx.test(text)) {
      return { flagged: true, reason: `الگوی مشکوک تزریق پرامپت شناسایی شد (${rx.source.slice(0, 32)})` };
    }
  }
  return { flagged: false, reason: null };
}

/** Strips XML delimiters and control characters from any string embedded in an LLM data block. */
export function sanitizeDataString(s: unknown, maxLen = 80): string {
  return String(s ?? '')
    .replace(/<\/?[a-zA-Z_][a-zA-Z0-9_-]*[^>]*>/g, '')
    .replace(/[\u0000-\u001F\u007F]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxLen);
}

/**
 * Privacy Scrubber: anonymizes free-text user labels (goal names, manual asset names, custom category names)
 * before sending the financial summary to external LLMs, closing the PII leak identified in the audit.
 */
export function scrubFinancialSummary(raw: unknown): Record<string, unknown> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const clone = structuredClone(raw) as Record<string, any>;

  // Anonymize goal names: keep numeric progress/target/months, replace free-text name
  if (Array.isArray(clone.goals)) {
    clone.goals = clone.goals.map((g: any, i: number) =>
      g && typeof g === 'object' ? { ...g, name: `هدف ${(i + 1).toLocaleString('fa-IR')}` } : g,
    );
  }

  // Anonymize manual asset names and unpriced asset labels
  if (clone.netWorth && typeof clone.netWorth === 'object') {
    if (Array.isArray(clone.netWorth.byAsset)) {
      clone.netWorth.byAsset = clone.netWorth.byAsset.map((a: any, i: number) =>
        a && typeof a === 'object' ? { ...a, name: `دارایی ${(i + 1).toLocaleString('fa-IR')}` } : a,
      );
    }
    if (Array.isArray(clone.netWorth.unpriced)) {
      clone.netWorth.unpricedCount = clone.netWorth.unpriced.length;
      clone.netWorth.unpriced = clone.netWorth.unpriced.map((_: unknown, i: number) => `دارایی بدون قیمت ${(i + 1).toLocaleString('fa-IR')}`);
    }
  }

  // Anonymize custom category names while keeping standard built-in Persian categories
  const scrubCat = (name: unknown, idx: number) => {
    const clean = sanitizeDataString(name, 40);
    return STANDARD_CATEGORIES.has(clean) ? clean : `دسته سفارشی ${(idx + 1).toLocaleString('fa-IR')}`;
  };
  for (const listKey of ['topCategories', 'budgets']) {
    const target = clone.thisMonth?.[listKey] ?? clone[listKey];
    if (Array.isArray(target)) {
      target.forEach((row: any, i: number) => {
        if (row && typeof row === 'object' && 'name' in row) row.name = scrubCat(row.name, i);
        if (row && typeof row === 'object' && 'category' in row) row.category = scrubCat(row.category, i);
      });
    }
  }

  return clone;
}

/** Recursively collects all finite numbers from structured tool outputs / context for grounding verification. */
export function extractReferenceNumbers(obj: unknown, out = new Set<number>(), depth = 0): Set<number> {
  if (depth > 8 || obj == null) return out;
  if (typeof obj === 'number' && Number.isFinite(obj)) {
    const abs = Math.abs(obj);
    out.add(Math.round(abs));
    out.add(Math.round(abs * 10) / 10);
    // Also register Toman/Million/Percent scale projections for Iranian prose matching
    if (abs >= 1_000_000) out.add(Math.round(abs / 1_000_000));
    if (abs >= 1_000) out.add(Math.round(abs / 1_000));
    return out;
  }
  if (Array.isArray(obj)) {
    for (const item of obj) extractReferenceNumbers(item, out, depth + 1);
  } else if (typeof obj === 'object') {
    for (const v of Object.values(obj as Record<string, unknown>)) extractReferenceNumbers(v, out, depth + 1);
  }
  return out;
}

const FA_DIGITS = '۰۱۲۳۴۵۶۷۸۹';
const AR_DIGITS = '٠١٢٣٤٥٦٧٨٩';

function normalizeDigits(text: string): string {
  return text
    .replace(/[۰-۹]/g, (d) => String(FA_DIGITS.indexOf(d)))
    .replace(/[٠-٩]/g, (d) => String(AR_DIGITS.indexOf(d)))
    .replace(/٬/g, ',')
    .replace(/٫/g, '.');
}

export interface GroundingVerification {
  readonly checkedCount: number;
  readonly groundedCount: number;
  readonly ungroundedSamples: number[];
  readonly passed: boolean;
}

/**
 * Numeric Grounding Verifier: parses significant financial numbers (>= 100 or percentages) from LLM output
 * and verifies whether they match numbers present in the deterministic tool outputs / input context (within 2% tolerance).
 */
export function verifyNumericGrounding(responseText: string, referenceContext: unknown): GroundingVerification {
  const refs = [...extractReferenceNumbers(referenceContext)];
  const norm = normalizeDigits(responseText);
  // Extract numbers with optional commas/decimals
  const matches = norm.match(/\b\d{1,3}(?:,\d{3})+(?:\.\d+)?|\b\d+(?:\.\d+)?/g) ?? [];

  let checkedCount = 0;
  let groundedCount = 0;
  const ungroundedSamples: number[] = [];

  const isCloseToAny = (val: number): boolean => {
    for (const r of refs) {
      if (r === 0 && val === 0) return true;
      if (r > 0 && Math.abs(val - r) / r <= 0.025) return true;
      if (Math.abs(val - r) <= 1) return true;
    }
    return false;
  };

  for (const m of matches) {
    const val = Number(m.replace(/,/g, ''));
    // Ignore small structural numbers (list indices 1..12, years 1390..1410 or 2015..2030, standard percentages like 100)
    if (!Number.isFinite(val) || val < 15) continue;
    if ((val >= 1390 && val <= 1415) || (val >= 2015 && val <= 2035) || val === 100 || val === 30 || val === 60 || val === 90) continue;
    checkedCount++;
    if (isCloseToAny(val)) {
      groundedCount++;
    } else if (ungroundedSamples.length < 5) {
      ungroundedSamples.push(val);
    }
  }

  return {
    checkedCount,
    groundedCount,
    ungroundedSamples,
    passed: checkedCount === 0 || ungroundedSamples.length === 0 || groundedCount / checkedCount >= 0.75,
  };
}
