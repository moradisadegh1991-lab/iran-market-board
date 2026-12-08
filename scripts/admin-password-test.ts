import assert from 'node:assert/strict';

async function main() {
  process.env.REDIS_URL = 'redis://127.0.0.1:1';
  process.env.ADMIN_SECRET = 'local-test-initial-credential';
  process.env.CRON_SECRET = 'local-test-cron';
  const [{ POST }, { isAdmin, isCron }, { kv }, { resetAdminPassword }, { resolveBrsCredential, saveBrsCredential }] = await Promise.all([
    import('../app/api/settings/admin-password/route'), import('../lib/auth'), import('../lib/store'),
    import('../lib/admin-password'), import('../lib/sources/brs-credential'),
  ]);

  const records = new Map<string, unknown>();
  kv.get = async <T>(key: string) => (records.get(key) as T) ?? null;
  kv.set = async (key, value) => { records.set(key, value); };
  kv.setNx = async (key, value) => {
    if (records.has(key)) return false;
    records.set(key, value);
    return true;
  };
  kv.del = async (key) => { records.delete(key); };
  const initial = process.env.ADMIN_SECRET;
  const next = 'Example-password-2026!';
  const authenticate = (secret: string) =>
    isAdmin(new Request('http://localhost/api/holdings', { headers: { 'x-admin-secret': secret } }));
  const change = (current: string, password: string) =>
    POST(new Request('http://localhost/api/settings/admin-password', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-admin-secret': current },
      body: JSON.stringify({ password }),
    }));

  await saveBrsCredential('test-provider-key');
  assert.equal(await authenticate(initial), true);
  assert.equal((await change('wrong-credential', next)).status, 403);
  assert.equal((await change(initial, 'too-short')).status, 400);
  const a = change(initial, next);
  const b = change(initial, 'Different-password-2026!');
  const changed = await Promise.all([a, b]);
  assert.equal(changed.filter((response) => response.status === 200).length, 1);
  const chosen = changed[0].status === 200 ? next : 'Different-password-2026!';
  assert.equal(await authenticate(initial), false);
  assert.equal(await authenticate(chosen), true);
  assert.equal(await isAdmin(new Request(`http://localhost/api/diag?secret=${chosen.replace('!', '%21')}`)), true);
  assert.ok(!JSON.stringify(records.get('src:market-admin:v1')).includes(chosen));
  assert.equal(await resolveBrsCredential(), 'test-provider-key');

  const reset = await resetAdminPassword();
  assert.equal(await authenticate(chosen), false);
  assert.equal(await authenticate(reset), true);
  assert.equal(await resolveBrsCredential(), 'test-provider-key');
  assert.equal(isCron(new Request('http://localhost', { headers: { authorization: 'Bearer local-test-cron' } })), true);

  kv.get = async () => { throw new Error('test Redis outage'); };
  assert.equal(await authenticate(initial), false);
  assert.equal(await authenticate(reset), false);
  console.log('Market administrator password: authorization, rotation, operator reset and BrsApi preservation OK');
}

main().catch((error) => { console.error(error); process.exitCode = 1; });
