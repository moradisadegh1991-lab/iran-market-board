import { timingSafeEqual } from 'node:crypto';
import { NextResponse } from 'next/server';
import { invalidateSnapshot } from '@/lib/snapshot';
import { saveBrsCredential } from '@/lib/sources/brs-credential';
import { fetchBrsIndex, fetchBrsSymbols, parseBrsIndex, parseBrsSymbols } from '@/lib/sources/brsapi';
import { publishSource } from '@/lib/sources/cache';
import { storeMode } from '@/lib/store';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 30;

const respond = (data: object, status = 200) =>
  NextResponse.json(data, { status, headers: { 'Cache-Control': 'no-store' } });

export async function POST(req: Request) {
  const secret = process.env.ADMIN_SECRET;
  const supplied = Buffer.from(req.headers.get('x-admin-secret') ?? '');
  const expected = Buffer.from(secret ?? '');
  if (!secret || supplied.length !== expected.length || !timingSafeEqual(supplied, expected)) {
    return respond({ ok: false, error: 'forbidden' }, 403);
  }

  const body = await req.json().catch(() => null);
  const key = typeof body?.key === 'string' ? body.key.trim() : '';
  if (key.length < 8 || key.length > 256 || !/^[\x21-\x7e]+$/.test(key)) {
    return respond({ ok: false, error: 'invalid_key' }, 400);
  }
  if (storeMode !== 'redis') return respond({ ok: false, error: 'storage_unavailable' }, 503);

  const [index, symbols] = await Promise.allSettled([fetchBrsIndex(key), fetchBrsSymbols(key)]);
  const symbolCount = symbols.status === 'fulfilled' ? parseBrsSymbols(symbols.value).length : 0;
  if (!symbolCount || symbols.status !== 'fulfilled') {
    return respond({ ok: false, error: 'symbols_unavailable' }, 422);
  }
  const hasIndex = index.status === 'fulfilled' && parseBrsIndex(index.value) !== null;
  try {
    await saveBrsCredential(key, secret);
  } catch {
    return respond({ ok: false, error: 'storage_unavailable' }, 503);
  }

  const updates = [publishSource('brsSymbols', symbols.value, 'fetch')];
  if (hasIndex && index.status === 'fulfilled') updates.push(publishSource('brsIndex', index.value, 'fetch'));
  await Promise.allSettled(updates);
  await invalidateSnapshot();
  return respond({ ok: true, symbolCount, hasIndex });
}
