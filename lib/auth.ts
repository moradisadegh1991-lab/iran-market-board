import { createHash, timingSafeEqual } from 'node:crypto';

/** Constant-time equality check (hashes both sides with SHA-256 to eliminate length oracle). */
export function safeEqual(a: string | null | undefined, b: string | null | undefined): boolean {
  if (typeof a !== 'string' || typeof b !== 'string' || !a || !b) return false;
  const ha = createHash('sha256').update(a, 'utf8').digest();
  const hb = createHash('sha256').update(b, 'utf8').digest();
  return timingSafeEqual(ha, hb);
}

/** Header-only admin check (query-string `?secret=` removed to prevent log/Referer secret leakage). */
export function isAdmin(req: Request): boolean {
  const secret = process.env.ADMIN_SECRET;
  if (!secret) return false;
  return safeEqual(req.headers.get('x-admin-secret'), secret);
}

export function isCron(req: Request): boolean {
  const secret = process.env.CRON_SECRET;
  if (!secret) return false;
  return safeEqual(req.headers.get('authorization'), `Bearer ${secret}`);
}

/** Extract client IP safely behind Caddy/Cloudflare/Vercel without trusting spoofable leftmost XFF. */
export function clientIp(req: Request): string {
  const real = req.headers.get('cf-connecting-ip') || req.headers.get('x-vercel-forwarded-for') || req.headers.get('x-real-ip');
  if (real) return real.split(',')[0].trim().slice(0, 64) || 'local';
  const xff = req.headers.get('x-forwarded-for');
  if (xff) {
    const parts = xff.split(',').map((s) => s.trim()).filter(Boolean);
    if (parts.length) return parts[parts.length - 1].slice(0, 64);
  }
  return 'local';
}

export function baseUrl(req?: Request): string {
  if (process.env.PUBLIC_BASE_URL) return process.env.PUBLIC_BASE_URL.replace(/\/$/, '');
  if (process.env.VERCEL_PROJECT_PRODUCTION_URL) return `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}`;
  if (req) return new URL(req.url).origin;
  return 'http://localhost:3000';
}
