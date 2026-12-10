import { createCipheriv, createDecipheriv, randomBytes, scryptSync } from 'node:crypto';

export type SealedKey = { iv: string; tag: string; data: string };

export function sealCredential(value: string, secret: string, context: string): SealedKey {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', scryptSync(secret, Buffer.concat([Buffer.from(context), iv]), 32), iv);
  const data = Buffer.concat([cipher.update(value, 'utf8'), cipher.final()]);
  return { iv: iv.toString('base64'), tag: cipher.getAuthTag().toString('base64'), data: data.toString('base64') };
}

export function openCredential(value: SealedKey, secret: string, context: string): string {
  const iv = Buffer.from(value.iv, 'base64');
  const decipher = createDecipheriv('aes-256-gcm', scryptSync(secret, Buffer.concat([Buffer.from(context), iv]), 32), iv);
  decipher.setAuthTag(Buffer.from(value.tag, 'base64'));
  return Buffer.concat([decipher.update(Buffer.from(value.data, 'base64')), decipher.final()]).toString('utf8');
}
