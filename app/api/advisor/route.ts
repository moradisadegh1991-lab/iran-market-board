import Anthropic from '@anthropic-ai/sdk';
import { NextResponse } from 'next/server';
import { ADVISOR_MODEL, advisorSecret, validateAdvisorRequest } from '@/lib/advisor';
import { META_MARKER, runCioOrchestrator } from '@/lib/agents/cio';
import { safeEqual } from '@/lib/auth';
import { errMsg } from '@/lib/http';
import { tehranDate } from '@/lib/num';
import { getSnapshot } from '@/lib/snapshot';
import { kv } from '@/lib/store';
import type { Snapshot } from '@/lib/types';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

const DAILY_LIMIT = Number(process.env.ADVISOR_DAILY_LIMIT || 200);
const MAX_ADVISOR_BODY = 120_000;

/** GET → is the advisor configured? (no secret needed; reveals nothing but yes/no) */
export async function GET() {
  return NextResponse.json({ configured: !!process.env.ANTHROPIC_API_KEY && !!advisorSecret(), model: ADVISOR_MODEL });
}

/**
 * POST {summary, messages:[{role,content}…]} with header `x-advisor-secret`.
 * Runs the Guardrailed Multi-Agent CIO Orchestrator (Privacy Scrubber, Specialist Briefs,
 * Deterministic Quant Tool-Calling, Risk Guardian Veto, Numeric Grounding Verifier, Audit Trail)
 * and returns the grounded Persian answer + structured HITL Action Cards metadata.
 */
export async function POST(req: Request) {
  if (!process.env.ANTHROPIC_API_KEY) {
    return NextResponse.json({ error: 'کلید ANTHROPIC_API_KEY روی سرور تنظیم نشده.' }, { status: 503 });
  }
  const secret = advisorSecret();
  if (!secret) return NextResponse.json({ error: 'ADVISOR_SECRET روی سرور تنظیم نشده؛ بدون آن مشاور غیرفعال است.' }, { status: 503 });
  if (!safeEqual(req.headers.get('x-advisor-secret'), secret)) return NextResponse.json({ error: 'رمز مشاور نادرست است.' }, { status: 403 });

  const cl = Number(req.headers.get('content-length') ?? 0);
  if (Number.isFinite(cl) && cl > MAX_ADVISOR_BODY) return NextResponse.json({ error: 'حجم درخواست بیش از حد مجاز است.' }, { status: 413 });
  const rawBody = await req.text().catch(() => '');
  if (rawBody.length > MAX_ADVISOR_BODY) return NextResponse.json({ error: 'حجم درخواست بیش از حد مجاز است.' }, { status: 413 });

  let parsed;
  try {
    parsed = validateAdvisorRequest(JSON.parse(rawBody || 'null'));
  } catch (e) {
    return NextResponse.json({ error: errMsg(e) }, { status: 400 });
  }

  // Atomic rate-limit counter; fail-closed (503) if KV is unavailable so a Redis blip cannot bypass spend cap
  const dayKey = `advisor:calls:${tehranDate()}`;
  const used = await kv.incr(dayKey, 2 * 86_400).catch(() => null);
  if (used === null) return NextResponse.json({ error: 'بررسی سهمیه روزانه مشاور ممکن نشد؛ لحظاتی بعد امتحان کنید.' }, { status: 503 });
  if (!Number.isSafeInteger(DAILY_LIMIT) || used > DAILY_LIMIT) {
    return NextResponse.json({ error: `سقف ${DAILY_LIMIT.toLocaleString('fa-IR')} پرسش در روز پر شده؛ فردا دوباره امتحان کنید.` }, { status: 429 });
  }

  // the board is usually cached; never let a slow source hold up the answer
  const snap = await Promise.race<Snapshot | null>([getSnapshot().catch(() => null), new Promise((r) => setTimeout(() => r(null), 6_000))]);
  const fixedIncomeYieldPct = Number(process.env.FIXED_INCOME_YIELD || 0.3) * 100;

  try {
    const result = await runCioOrchestrator(parsed, snap, fixedIncomeYieldPct);
    const body = `${result.answerText}${META_MARKER}${JSON.stringify(result.meta)}-->`;
    return new Response(body, {
      headers: {
        'Content-Type': 'text/plain; charset=utf-8',
        'Cache-Control': 'no-store',
        'X-Advisor-Model': result.meta.model,
        'X-Advisor-Audit-Id': result.meta.auditId,
      },
    });
  } catch (e) {
    const status = e instanceof Anthropic.RateLimitError ? 429 : e instanceof Anthropic.AuthenticationError ? 503 : 502;
    return NextResponse.json({ error: describe(e) }, { status });
  }
}

function describe(e: unknown): string {
  if (e instanceof Anthropic.AuthenticationError) return 'کلید Anthropic روی سرور نامعتبر است.';
  if (e instanceof Anthropic.RateLimitError) return 'محدودیت نرخ Anthropic؛ چند دقیقه بعد دوباره بپرسید.';
  if (e instanceof Anthropic.BadRequestError) return 'درخواست نامعتبر از سمت مدل رد شد.';
  if (e instanceof Anthropic.APIError) return `خطای ${e.status ?? ''} از سرویس هوش مصنوعی`;
  return 'خطای غیرمنتظره در ارتباط با مشاور';
}
