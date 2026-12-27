import { fetchJson } from '@/lib/http';
import { num, isNum } from '@/lib/num';

export async function fetchGoldApi() {
  const json = await fetchJson('https://api.gold-api.com/price/XAU', { timeoutMs: 10_000 });
  if (!parseGoldApi(json)) throw new Error('Gold API: invalid XAU quote');
  return json;
}

export function parseGoldApi(json: any): number | null {
  const p = num(json?.price);
  return isNum(p) && p > 0 ? p : null;
}

export function hasRecentMetalTimestamp(updatedAt: unknown, now = Date.now()): boolean {
  const age = typeof updatedAt === 'string' ? now - Date.parse(updatedAt) : NaN;
  return age >= -120_000 && age <= 30 * 60_000;
}

export function parseSilverOunce(json: any): { price: number; updatedAt: string } {
  const price = num(json?.price);
  const updatedAt = json?.updatedAt;
  if (json?.symbol !== 'XAG' || json.currency !== 'USD' || !isNum(price) || price <= 0 ||
      typeof updatedAt !== 'string' || !Number.isFinite(Date.parse(updatedAt))) {
    throw new Error('Gold API: invalid XAG quote');
  }
  return { price, updatedAt };
}

export const fetchSilverOunce = () =>
  fetchJson('https://api.gold-api.com/price/XAG', { timeoutMs: 6500, retries: 0 }).then(parseSilverOunce);
