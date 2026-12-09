import assert from 'node:assert/strict';

async function main() {
  process.env.REDIS_URL = 'redis://127.0.0.1:1';
  process.env.ADMIN_SECRET = 'sample-admin';
  process.env.ARVAN_AI_BASE_URL = 'https://arvancloudai.ir/gateway/default/v1';
  process.env.ARVAN_AI_MODEL = 'old-model';
  process.env.ARVAN_AI_API_KEY = 'old-token';
  const [{ GET, POST }, { resolveArvanConfig }, { kv }] = await Promise.all([
    import('../app/api/settings/arvan/route'), import('../lib/arvan-settings'), import('../lib/store'),
  ]);
  const records = new Map<string, unknown>();
  kv.get = async <T>(key: string) => (records.get(key) as T) ?? null;
  kv.set = async (key, value) => { records.set(key, value); };
  const make = (header = 'sample-admin', base = 'https://arvancloudai.ir/gateway/m/v1/chat/completions') =>
    new Request('https://market.example/api/settings/arvan', { method: 'POST', headers: { 'x-admin-secret': header },
      body: JSON.stringify({ base, model: 'new-model', token: 'new-token' }) });
  let calls = 0;
  let upstreamOK = false;
  const original = globalThis.fetch;
  globalThis.fetch = async (input, init) => {
    calls++;
    assert.equal(String(input), 'https://arvancloudai.ir/gateway/m/v1/chat/completions');
    assert.equal(init?.redirect, 'error');
    assert.equal(new Headers(init?.headers).get('authorization'), 'Bearer new-token');
    assert.equal(JSON.parse(String(init?.body)).model, 'new-model');
    return upstreamOK ? Response.json({choices:[{message:{content:'OK'}}]}) : new Response(null, {status:401});
  };
  try {
    assert.equal((await resolveArvanConfig())?.model, 'old-model');
    assert.equal((await POST(make('wrong'))).status, 403);
    assert.equal((await POST(make('sample-admin','https://arvancloudai.ir.invalid/x'))).status, 400);
    assert.equal(calls, 0);
    assert.equal((await POST(make())).status, 422);
    assert.equal(records.size, 0);
    upstreamOK = true;
    assert.equal((await POST(make())).status, 200);
    assert.equal(records.size, 1);
    assert.ok(!JSON.stringify([...records]).includes('new-token'));
    assert.equal((await resolveArvanConfig())?.model, 'new-model');
    assert.equal((await resolveArvanConfig())?.token, 'new-token');
    assert.deepEqual(await (await GET()).json(), {configured:true});
    const before = JSON.stringify([...records]);
    upstreamOK = false;
    assert.equal((await POST(make())).status, 422);
    assert.equal(JSON.stringify([...records]), before);
  } finally { globalThis.fetch = original; }
  console.log('Arvan settings: admin, gateway validation, encrypted persistence, rotation and environment fallback OK');
}
main().catch(e => { console.error(e); process.exitCode = 1; });
