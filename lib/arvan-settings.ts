import { arvanConfig, parseArvanConfig } from './arvan-chart';
import { sealCredential, openCredential, type SealedKey } from './sealed-credential';
import { kv, storeMode } from './store';

const KEY = 'src:arvan-settings:v1';
const CONTEXT = 'market:arvan-settings:v1';
type Config = NonNullable<ReturnType<typeof arvanConfig>>;

// UI-supplied URLs receive a credential. Custom gateways can be trusted explicitly on the server.
export function allowedGateway(url: URL) {
  if (url.port || url.protocol !== 'https:') return false;
  if (['arvancloudai.ir', 'api.arvancloudai.ir', 'gateway.arvancloudai.ir', 'api.arvancloud.ir'].includes(url.hostname)) return true;
  try { return url.origin === new URL(process.env.ARVAN_AI_BASE_URL ?? '').origin; } catch { return false; }
}

export async function resolveArvanConfig() {
  const secret = process.env.ADMIN_SECRET;
  if (storeMode === 'redis' && secret) {
    try {
      const record = await kv.get<SealedKey>(KEY);
      if (record) {
        const saved = JSON.parse(openCredential(record, secret, CONTEXT));
        return parseArvanConfig(saved.base, saved.token, saved.model);
      }
    } catch {
      // Secret rotation or storage hiccup: fall back gracefully to environment variables
    }
  }
  return arvanConfig();
}

export async function saveArvanConfig(config: Config, secret: string) {
  if (storeMode !== 'redis') throw new Error('storage');
  const data = JSON.stringify({ base: config.url.href, token: config.token, model: config.model });
  await kv.set(KEY, sealCredential(data, secret, CONTEXT));
}

export async function testArvanConfig(config: Config) {
  const response = await fetch(config.url, {
    method: 'POST', redirect: 'error', cache: 'no-store', signal: AbortSignal.timeout(18000),
    headers: { Authorization: 'Bearer ' + config.token, 'Content-Type': 'application/json' },
    body: JSON.stringify({ model: config.model, max_tokens: 64, messages: [{ role: 'user', content: 'Reply with OK.' }] }),
  });
  if (!response.ok) return false;
  const message = (await response.json())?.choices?.[0]?.message?.content;
  return typeof message === 'string' && !!message.trim();
}
