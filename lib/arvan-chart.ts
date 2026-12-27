import type { AnalystChart } from './engine/chart-analyst';

export function arvanConfig() {
  const base = process.env.ARVAN_AI_BASE_URL?.trim();
  const token = process.env.ARVAN_AI_API_KEY?.trim();
  const model = process.env.ARVAN_AI_MODEL?.trim();
  return parseArvanConfig(base, token, model);
}

export function parseArvanConfig(base: unknown, token: unknown, model: unknown) {
  if (typeof base !== 'string' || base.length > 2048 ||
      typeof token !== 'string' || !/^[\x21-\x7e]{1,2048}$/.test(token) ||
      typeof model !== 'string' || !model.trim() || model.length > 200 || /[\x00-\x1f]/.test(model)) return null;
  try {
    const url = new URL(base);
    if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash) return null;
    url.pathname = url.pathname.replace(/\/+$/, '').replace(/\/chat\/completions$/, '') + '/chat/completions';
    return { url, token, model: model.trim() };
  } catch { return null; }
}

export function chartFacts(chart: AnalystChart) {
  const t = chart.technical;
  if (!t) return null;
  return { asset: chart.asset, asOf: chart.asOf, last: chart.last, trend: t.trend,
    ema20: t.ema20, ema50: t.ema50, rsi14: t.rsi, support: t.support, resistance: t.resistance,
    conditionalPlan: t.plan, availableFocus: ['trend', 'ema20', 'ema50', 'rsi', ...t.levels.map(l => l.key)], recentCloses: chart.points.slice(-20).map(p => p[1]) };
}

export async function explainChart(config: NonNullable<ReturnType<typeof arvanConfig>>,
  facts: NonNullable<ReturnType<typeof chartFacts>>, request = fetch) {
  const response = await request(config.url, {
    method: 'POST', redirect: 'error', cache: 'no-store', signal: AbortSignal.timeout(20_000),
    headers: { Authorization: 'Bearer ' + config.token, 'Content-Type': 'application/json' },
    body: JSON.stringify({ model: config.model, max_tokens: 550, response_format: { type: 'json_object' }, messages: [
      { role: 'system', content: 'به فارسی و حداکثر در سه جمله نمودار روزانه را تفسیر کن. روند و همسویی یا تضاد میانگین‌ها با RSI را توضیح بده. اگر طرح مشروط وجود دارد شرط تأیید و ابطال آن را به زبان ساده بگو. برای شاخص کل فقط جهت شاخص را تفسیر کن. اگر طرح null است فقط وضعیت انتظار را توضیح بده. تمام داده‌ها قیمت پایانی‌اند. سطح جدید، خبر، حجم، احتمال موفقیت، دستور قطعی یا وعده سود اضافه نکن. فقط یک شیء JSON با دو فیلد بده. summary تفسیر کوتاه فارسی و focus آرایهٔ یک تا سه شناسه از availableFocus است. خطوطی را انتخاب کن که برای فهم همین نمودار و سناریو مهم‌ترند.' },
      { role: 'user', content: JSON.stringify(facts) },
    ] }),
  });
  if (!response.ok) throw new Error('provider');
  const body = await response.json();
  const message = body?.choices?.[0]?.message?.content;
  if (typeof message !== 'string' || !message.trim() || message.length > 5000) throw new Error('response');
  const raw = JSON.parse(message.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, ''));
  if (typeof raw?.summary !== 'string' || !raw.summary.trim() || !Array.isArray(raw.focus) ||
      raw.focus.length < 1 || raw.focus.length > 3 || !raw.focus.every((k: unknown) =>
        typeof k === 'string' && facts.availableFocus.includes(k))) throw new Error('schema');
  return { text: raw.summary.trim(), focus: [...new Set<string>(raw.focus)] };
}
