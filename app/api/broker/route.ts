import { NextResponse } from 'next/server';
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
    const data = await getBrokerPayload({ capitalToman, riskPct, runAuto: true });
    return NextResponse.json(data, { headers: { 'Cache-Control': 'no-store' } });
  } catch (e) {
    return NextResponse.json({ error: errMsg(e) }, { status: 500 });
  }
}

export async function POST(req: Request) {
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
