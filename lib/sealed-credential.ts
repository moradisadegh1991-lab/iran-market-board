import { createCipheriv, createDecipheriv, createHash, hkdfSync, randomBytes, scryptSync } from 'node:crypto';

export type SealedKey = { iv: string; tag: string; data: string; kdf?: 'hkdf' | 'scrypt' };

const OPEN_CACHE_MAX = 64;
const openCache = new Map<string, string>();

function deriveKey(secret: string, context: string, iv: Buffer, kdf?: 'hkdf' | 'scrypt'): Buffer {
  if (kdf === 'hkdf') {
    return Buffer.from(hkdfSync('sha256', Buffer.from(secret, 'utf8'), iv, Buffer.from(context, 'utf8'), 32));
  }
  return scryptSync(secret, Buffer.concat([Buffer.from(context), iv]), 32);
}

export function sealCredential(value: string, secret: string, context: string): SealedKey {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', deriveKey(secret, context, iv, 'hkdf'), iv);
  const data = Buffer.concat([cipher.update(value, 'utf8'), cipher.final()]);
  return { iv: iv.toString('base64'), tag: cipher.getAuthTag().toString('base64'), data: data.toString('base64'), kdf: 'hkdf' };
}

export function openCredential(value: SealedKey, secret: string, context: string): string {
  const cacheKey = createHash('sha256')
    .update(`${secret}\0${context}\0${value.kdf ?? 'scrypt'}\0${value.iv}\0${value.tag}\0${value.data}`)
    .digest('hex');
  const hit = openCache.get(cacheKey);
  if (hit !== undefined) return hit;

  const iv = Buffer.from(value.iv, 'base64');
  const decipher = createDecipheriv('aes-256-gcm', deriveKey(secret, context, iv, value.kdf), iv);
  decipher.setAuthTag(Buffer.from(value.tag, 'base64'));
  const plain = Buffer.concat([decipher.update(Buffer.from(value.data, 'base64')), decipher.final()]).toString('utf8');

  if (openCache.size >= OPEN_CACHE_MAX) {
    const first = openCache.keys().next().value;
    if (first !== undefined) openCache.delete(first);
  }
  openCache.set(cacheKey, plain);
  return plain;
}
