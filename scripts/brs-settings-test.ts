import assert from 'node:assert/strict';

async function main() {
  process.env.REDIS_URL = 'redis://127.0.0.1:1';
  process.env.ADMIN_SECRET = 'local-test-admin-secret';
  process.env.BRSAPI_BASE = 'https://api.brsapi.ir';
  process.env.BRSAPI_KEY = 'test-environment-key';
  const [{ POST }, { kv, storeMode }, { resolveBrsCredential, openBrsCredential }] = await Promise.all([
    import('../app/api/sources/brs/route'), import('../lib/store'), import('../lib/sources/brs-credential'),
  ]);
  assert.equal(storeMode, 'redis');
  const storage = new Map<string, unknown>();
  kv.get = async <T>(key: string) => (storage.get(key) as T) ?? null;
  kv.set = async (key, value) => { storage.set(key, value); };
  kv.del = async (key) => { storage.delete(key); };

  let upstreamCount = 0;
  let indexAvailable = true;
  const previousFetch = globalThis.fetch;
  globalThis.fetch = async (input) => {
    upstreamCount++;
    const url = new URL(String(input));
    assert.equal(url.origin, 'https://api.brsapi.ir');
    const key = url.searchParams.get('key');
    if (key !== 'test+valid&brs/key' && key !== 'test-rotation-key') return Response.json({ error: 'invalid' }, { status: 401 });
    if (url.pathname.endsWith('/Index.php')) {
      return indexAvailable ? Response.json([{ name: 'شاخص کل', value: 100 }]) : new Response(null, { status: 503 });
    }
    assert.ok(url.pathname.endsWith('/AllSymbols.php'));
    return Response.json([{ l18: 'فولاد', l30: 'فولاد مبارکه', pc: 150 }]);
  };

  const request = (key: string, header?: string, url = 'http://localhost/api/sources/brs') => new Request(url, {
    method: 'POST',
    headers: header ? { 'x-admin-secret': header, 'Content-Type': 'application/json' } : {},
    body: JSON.stringify({ key }),
  });
  const expected = process.env.ADMIN_SECRET;

  try {
    assert.equal(await resolveBrsCredential(), 'test-environment-key');
    assert.equal((await POST(request('test+valid&brs/key', undefined, `http://localhost/api/sources/brs?secret=${expected}`))).status, 403);
    assert.equal((await POST(request('x', expected))).status, 400);
    assert.equal(upstreamCount, 0);

    const r = await POST(request('test+valid&brs/key', expected));
    assert.equal(r.status, 200);
    assert.equal(r.headers.get('Cache-Control'), 'no-store');
    assert.deepEqual(await r.json(), { ok: true, symbolCount: 1, hasIndex: true });
    assert.equal(await resolveBrsCredential(), 'test+valid&brs/key');
    const sealed = storage.get('src:brs-settings:v1') as Parameters<typeof openBrsCredential>[0];
    assert.ok(sealed && !JSON.stringify(sealed).includes('test+valid&brs/key'));
    assert.throws(() => openBrsCredential(sealed, 'different-admin-secret'));
    assert.equal((storage.get('src:brsSymbols') as { via: string }).via, 'fetch');

    assert.equal((await POST(request('test-invalid-key', expected))).status, 422);
    assert.equal(await resolveBrsCredential(), 'test+valid&brs/key');
    indexAvailable = false;
    assert.deepEqual(await (await POST(request('test-rotation-key', expected))).json(), { ok: true, symbolCount: 1, hasIndex: false });
    assert.equal(await resolveBrsCredential(), 'test-rotation-key');
  } finally {
    globalThis.fetch = previousFetch;
  }
  console.log('BrsApi settings: admin access, provider validation, encrypted persistence and key rotation OK');
}

main().catch((error) => { console.error(error); process.exitCode = 1; });
