import { createCipheriv, createDecipheriv, randomBytes, scryptSync } from 'node:crypto';
import { kv, storeMode } from '@/lib/store';

const KEY = 'src:brs-settings:v1';
const CONTEXT = Buffer.from('market:brs-settings:v1');
type SealedKey = { iv: string; tag: string; data: string };

export function sealBrsCredential(value: string, secret: string): SealedKey {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', scryptSync(secret, Buffer.concat([CONTEXT, iv]), 32), iv);
  const data = Buffer.concat([cipher.update(value, 'utf8'), cipher.final()]);
  return { iv: iv.toString('base64'), tag: cipher.getAuthTag().toString('base64'), data: data.toString('base64') };
}

export function openBrsCredential(value: SealedKey, secret: string): string {
  const iv = Buffer.from(value.iv, 'base64');
  const decipher = createDecipheriv('aes-256-gcm', scryptSync(secret, Buffer.concat([CONTEXT, iv]), 32), iv);
  decipher.setAuthTag(Buffer.from(value.tag, 'base64'));
  return Buffer.concat([decipher.update(Buffer.from(value.data, 'base64')), decipher.final()]).toString('utf8');
}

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

export async function saveBrsCredential(value: string) {
  // Keep the original deployment secret as the encryption root across password changes.
  const secret = process.env.ADMIN_SECRET;
  if (!secret) throw new Error('Market encryption secret is not configured');
  if (storeMode !== 'redis') throw new Error('Persistent Redis is required');
  await kv.set(KEY, sealBrsCredential(value, secret));
}
