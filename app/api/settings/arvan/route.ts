import { timingSafeEqual } from 'node:crypto';
import { parseArvanConfig } from '@/lib/arvan-chart';
import { allowedGateway, resolveArvanConfig, saveArvanConfig, testArvanConfig } from '@/lib/arvan-settings';
import { storeMode } from '@/lib/store';

export const dynamic = 'force-dynamic';
export const maxDuration = 30;
const json = (body: object, status = 200) => Response.json(body, { status, headers: { 'Cache-Control': 'no-store' } });

export async function GET() {
  try { return json({ configured: !!await resolveArvanConfig() }); }
  catch { return json({ error: 'خواندن تنظیمات اتصال ممکن نشد.' }, 503); }
}

export async function POST(req: Request) {
  const secret = process.env.ADMIN_SECRET;
  const supplied = Buffer.from(req.headers.get('x-admin-secret') ?? '');
  const expected = Buffer.from(secret ?? '');
  if (!secret || supplied.length !== expected.length || !timingSafeEqual(supplied, expected))
    return json({ error: 'رمز مدیر Market پذیرفته نشد.' }, 403);
  if (storeMode !== 'redis') return json({ error: 'برای ذخیرهٔ اتصال، Redis پایدار لازم است.' }, 503);
  const input = await req.json().catch(() => null);
  const config = parseArvanConfig(input?.base, input?.token, input?.model);
  if (!config || !allowedGateway(config.url)) return json({ error: 'نشانی HTTPS درگاه آروان، شناسهٔ مدل و کلید را بررسی کنید.' }, 400);
  if (!await testArvanConfig(config).catch(() => false))
    return json({ error: 'آزمایش درگاه موفق نبود. نشانی، کلید، دسترسی مدل و اعتبار حساب را بررسی کنید.' }, 422);
  try { await saveArvanConfig(config, secret); }
  catch { return json({ error: 'مدل پاسخ داد، اما ذخیرهٔ تنظیمات در Redis ممکن نشد.' }, 503); }
  return json({ configured: true });
}
