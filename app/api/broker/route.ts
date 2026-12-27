import { NextResponse } from 'next/server';
import { isAdmin } from '@/lib/auth';
import { closeBrokerTrade, getBrokerPayload, takeBrokerTrade } from '@/lib/broker-store';
import { errMsg } from '@/lib/http';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

const numParam = (v: string | null) => {
  if (!v) return undefined;
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? n : undefined;
};

export async function GET(req: Request) {
  try {
    const u = new URL(req.url);
    const capitalToman = numParam(u.searchParams.get('capital'));
    const riskPct = numParam(u.searchParams.get('risk'));
    // Read-only: auto-opening virtual trades runs exclusively in /api/cron/refresh or admin POST
    const data = await getBrokerPayload({ capitalToman, riskPct, runAuto: false });
    return NextResponse.json(data, { headers: { 'Cache-Control': 'no-store' } });
  } catch (e) {
    return NextResponse.json({ error: errMsg(e) }, { status: 500 });
  }
}

export async function POST(req: Request) {
  if (!isAdmin(req)) {
    return NextResponse.json({ error: 'تغییر معاملات مجازی و بهینه‌سازی مدل فقط با رمز مدیر (x-admin-secret) مجاز است.' }, { status: 403 });
  }
  const ct = req.headers.get('content-type') ?? '';
  if (!ct.toLowerCase().includes('application/json')) {
    return NextResponse.json({ error: 'Content-Type باید application/json باشد.' }, { status: 415 });
  }
  try {
    const body = (await req.json().catch(() => ({}))) as {
      action?: 'tick' | 'take' | 'close';
      callId?: string;
      id?: string;
      capitalToman?: number;
      riskPct?: number;
    };
    const capitalToman = typeof body.capitalToman === 'number' && body.capitalToman > 0 ? body.capitalToman : undefined;
    const riskPct = typeof body.riskPct === 'number' && body.riskPct > 0 ? body.riskPct : undefined;

    if (body.action === 'take' && body.callId) {
      return NextResponse.json(await takeBrokerTrade(body.callId, capitalToman, riskPct));
    }
    if (body.action === 'close' && body.id) {
      return NextResponse.json(await closeBrokerTrade(body.id, capitalToman, riskPct));
    }
    return NextResponse.json(await getBrokerPayload({ capitalToman, riskPct, runAuto: true }));
  } catch (e) {
    return NextResponse.json({ error: errMsg(e) }, { status: 500 });
  }
}
