import { randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import { kv, storeMode } from '@/lib/store';

const PASSWORD_KEY = 'src:market-admin:v1';
const ROTATION_LOCK = 'src:market-admin:rotate';
const derive = promisify(scrypt);
type PasswordHash = { salt: string; hash: string };

export const validAdminPassword = (value: string) => /^[\x21-\x7e]{16,128}$/.test(value);

export function matchesSecret(value: string, expected: string): boolean {
  const a = Buffer.from(value);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

export async function verifyAdminPassword(value: string): Promise<boolean> {
  if (!value || value.length > 1024) return false;
  try {
    const saved = await kv.get<PasswordHash>(PASSWORD_KEY);
    if (!saved) {
      const initial = process.env.ADMIN_SECRET;
      return !!initial && matchesSecret(value, initial);
    }
    const salt = Buffer.from(saved.salt, 'base64');
    const hash = Buffer.from(saved.hash, 'base64');
    if (salt.length !== 16 || hash.length !== 32) return false;
    return timingSafeEqual(await derive(value, salt, 32) as Buffer, hash);
  } catch {
    // When storage is unavailable, the initial password must not regain access.
    return false;
  }
}

export async function adminPasswordConfigured(): Promise<boolean> {
  try {
    return !!(await kv.get<PasswordHash>(PASSWORD_KEY)) || !!process.env.ADMIN_SECRET;
  } catch {
    return false;
  }
}

async function replacePassword(next: string, current?: string): Promise<'ok' | 'forbidden' | 'busy'> {
  if (storeMode !== 'redis') throw new Error('Persistent Redis is required');
  if (!validAdminPassword(next)) throw new Error('Invalid new Market administrator password');
  if (current !== undefined && !(await verifyAdminPassword(current))) return 'forbidden';
  if (!(await kv.setNx(ROTATION_LOCK, '1', 60))) return 'busy';
  try {
    if (current !== undefined && !(await verifyAdminPassword(current))) return 'forbidden';
    const salt = randomBytes(16);
    const hash = await derive(next, salt, 32) as Buffer;
    await kv.set(PASSWORD_KEY, { salt: salt.toString('base64'), hash: hash.toString('base64') });
    return 'ok';
  } finally {
    await kv.del(ROTATION_LOCK).catch(() => undefined);
  }
}

export const changeAdminPassword = (current: string, next: string) => replacePassword(next, current);

/** Operator reset, called only by the local server command. */
export async function resetAdminPassword(): Promise<string> {
  const next = randomBytes(24).toString('base64url');
  if (await replacePassword(next) !== 'ok') throw new Error('A password change is already in progress');
  return next;
}
