import { NextResponse } from 'next/server';
import { changeAdminPassword, validAdminPassword } from '@/lib/admin-password';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const respond = (status: number, error?: string) =>
  NextResponse.json({ ok: !error, ...(error ? { error } : {}) }, { status, headers: { 'Cache-Control': 'no-store' } });

export async function POST(req: Request) {
  const current = req.headers.get('x-admin-secret');
  if (!current) return respond(403, 'forbidden');
  const body = await req.json().catch(() => null);
  const next = body?.password;
  if (typeof next !== 'string' || next === current || !validAdminPassword(next)) return respond(400, 'invalid_password');
  try {
    const result = await changeAdminPassword(current, next);
    if (result === 'forbidden') return respond(403, 'forbidden');
    if (result === 'busy') return respond(409, 'busy');
    return respond(200);
  } catch {
    return respond(503, 'storage_unavailable');
  }
}
