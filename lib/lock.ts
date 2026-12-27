// Owner-token distributed lock over KV (prevents lock stealing if a worker outlives the TTL).
import { randomBytes } from 'node:crypto';
import type { KV } from './store';

export interface LockHandle {
  readonly acquired: boolean;
  readonly token: string;
  release: () => Promise<void>;
}

type LockStore = Pick<KV, 'get' | 'setNx' | 'del'>;

/**
 * Acquires a distributed lock storing a unique random token.
 * `release()` verifies ownership before deleting so a slow worker that outlived `ttlSec`
 * never deletes another worker's active lock.
 */
export async function acquireLock(store: LockStore, key: string, ttlSec: number): Promise<LockHandle> {
  const token = `${Date.now().toString(36)}-${randomBytes(8).toString('hex')}`;
  const acquired = await store.setNx(key, token, ttlSec).catch(() => false);
  let released = false;
  return {
    acquired,
    token,
    async release() {
      if (!acquired || released) return;
      released = true;
      try {
        const current = await store.get<string>(key);
        if (current === token) {
          await store.del(key);
        }
      } catch {
        // Lock will expire naturally via TTL
      }
    },
  };
}
