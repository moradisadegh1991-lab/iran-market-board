import { kv, storeMode } from '@/lib/store';
import { openCredential, sealCredential, type SealedKey } from '../sealed-credential';

const KEY = 'src:brs-settings:v1';
const CONTEXT = 'market:brs-settings:v1';
export const sealBrsCredential = (value: string, secret: string) => sealCredential(value, secret, CONTEXT);
export const openBrsCredential = (value: SealedKey, secret: string) => openCredential(value, secret, CONTEXT);

export async function resolveBrsCredential(): Promise<string> {
  const admin = process.env.ADMIN_SECRET;
  const fallback = process.env.BRSAPI_KEY?.trim();
  if (storeMode === 'redis' && admin) {
    try {
      const sealed = await kv.get<SealedKey>(KEY);
      if (sealed) return openBrsCredential(sealed, admin);
    } catch {
      if (!fallback) throw new Error('BRSAPI_KEY stored credential unavailable');
    }
  }
  if (!fallback) throw new Error('BRSAPI_KEY is not set');
  return fallback;
}

export async function saveBrsCredential(value: string, secret: string) {
  if (storeMode !== 'redis') throw new Error('Persistent Redis is required');
  await kv.set(KEY, sealBrsCredential(value, secret));
}
