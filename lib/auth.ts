import { verifyAdminPassword } from '@/lib/admin-password';

export async function isAdmin(req: Request): Promise<boolean> {
  const header = req.headers.get('x-admin-secret');
  const query = new URL(req.url).searchParams.get('secret');
  return !!(header && await verifyAdminPassword(header)) ||
    !!(query && query !== header && await verifyAdminPassword(query));
}

export function isCron(req: Request): boolean {
  const secret = process.env.CRON_SECRET;
  if (!secret) return false;
  return req.headers.get('authorization') === `Bearer ${secret}`;
}

export function baseUrl(req?: Request): string {
  if (process.env.PUBLIC_BASE_URL) return process.env.PUBLIC_BASE_URL.replace(/\/$/, '');
  if (process.env.VERCEL_PROJECT_PRODUCTION_URL) return `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}`;
  if (req) return new URL(req.url).origin;
  return 'http://localhost:3000';
}
