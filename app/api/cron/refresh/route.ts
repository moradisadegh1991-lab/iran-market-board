import { NextResponse } from 'next/server';
import { isCron } from '@/lib/auth';
import { getBrokerPayload } from '@/lib/broker-store';
import { getSnapshot } from '@/lib/snapshot';
import { errMsg } from '@/lib/http';
import { tickActive } from '@/lib/paper';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

export async function GET(req: Request) {
  if (!isCron(req)) return NextResponse.json({ ok: false }, { status: 401 });
  try {
    const s = await getSnapshot({ force: true });
    const paper = await tickActive().catch((e) => ({ ran: false, reason: errMsg(e) }));
    const broker = await getBrokerPayload({ runAuto: true })
      .then((b) => ({ ok: true, version: b.model.version, closed: b.newlyClosedCount, opened: b.autoOpenedCount }))
      .catch((e) => ({ ok: false, reason: errMsg(e) }));
    return NextResponse.json({ ok: true, generatedAt: s.generatedAt, sources: s.sources.map((x) => ({ n: x.name, ok: x.ok, stale: x.stale })), tseHistoryDays: s.stocks.historyDays, paper, broker });
  } catch (e) {
    return NextResponse.json({ ok: false, error: errMsg(e) }, { status: 500 });
  }
}
