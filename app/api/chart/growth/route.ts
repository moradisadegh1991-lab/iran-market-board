import { dailyGrowth } from '@/lib/daily-growth';
export const dynamic = 'force-dynamic';
export const maxDuration = 60;

export async function GET() {
  return Response.json(await dailyGrowth(), { headers: { 'Cache-Control': 'no-store' } });
}
