import { emaSeries, linreg, mean, rsiSeries } from './stats';
import type { DatedPairs } from '../sources/history';

export type ChartPoint = [number, number];
export type ChartLevel = { key: 'support' | 'resistance' | 'invalidation' | 'target'; label: string; value: number; color: string };
export type AnalystAsset = { key: string; label: string; unit: 'تومان' | 'دلار' | 'تتر' | 'واحد'; source: string };
const DAY = 86_400_000;

export function analyzeCloses(rows: DatedPairs, asset: AnalystAsset, today: string) {
  const clean = new Map<string, number>();
  for (const [d, p] of rows) {
    const ms = Date.parse(d);
    if (Number.isFinite(ms) && new Date(ms).toISOString().slice(0, 10) === d &&
        d < today && p > 0 && Number.isFinite(p)) clean.set(d, p);
  }
  const dates = [...clean.keys()].sort().slice(-260);
  const points: ChartPoint[] = dates.map(d => [Date.parse(d), clean.get(d)!]);
  const asOf = dates.at(-1) ?? null;
  const prices = points.map(p => p[1]);
  const last = prices.at(-1) ?? null;
  const data = { asset, asOf, last, points };
  const maxAge = /^(btc$|eth$|usdt$|cg:|pair:)/.test(asset.key) ? 2 : 4;
  let reason = '';
  if (!asOf) reason = 'قیمت پایانی معتبری برای این دارایی در دسترس نیست.';
  else if (points.length < 50) reason = `از ۵۰ قیمت پایانی لازم برای طرح معامله، ${points.length.toLocaleString('fa-IR')} قیمت در دسترس است.`;
  if (asOf && Date.parse(today) - Date.parse(asOf) > maxAge * DAY)
    reason += (reason ? ' ' : '') + 'آخرین قیمت پایانی برای طرح معامله قدیمی است.';
  else if (!reason && points.slice(-49).some(([t], i) => t - points[points.length - 50 + i][0] > 7 * DAY))
    reason = 'در ۵۰ مشاهدهٔ اخیر وقفهٔ طولانی وجود دارد.';
  else if (!reason && asset.key.startsWith('stock:') && prices.slice(-49).some((p, i) => Math.abs(p / prices[prices.length - 50 + i] - 1) > 0.25))
    reason = 'سری خام نماد جهش بزرگی دارد. تعدیل قیمت یا بازگشایی نماد باید بررسی شود.';
  if (reason || last === null) return { ...data, reason, technical: null };

  const ema20 = emaSeries(prices, 20).at(-1)!;
  const ema50 = emaSeries(prices, 50).at(-1)!;
  const rsi = rsiSeries(prices, 14).at(-1)!;
  const recent = points.slice(-20);
  const logs = recent.map(([, p]) => Math.log(p));
  const { slope } = linreg(logs);
  const intercept = mean(logs) - slope * 9.5;
  const trendLine: ChartPoint[] = recent.map(([t], i) => [t, Math.exp(intercept + slope * i)]);
  const prior = prices.slice(-21, -1);
  const support = Math.min(...prior);
  const resistance = Math.max(...prior);
  const width = resistance - support;
  const trend: 'up' | 'down' | 'range' = width > 0 && last > ema20! && ema20! > ema50! && slope > 0 ? 'up'
    : width > 0 && last < ema20! && ema20! < ema50! && slope < 0 ? 'down' : 'range';
  const levels: ChartLevel[] = [
    { key: 'support', label: 'حمایت', value: support, color: '#117a45' },
    { key: 'resistance', label: 'مقاومت', value: resistance, color: '#b83a2f' },
  ];
  // Confirmation is on a close. These are hypothetical levels, before fees and execution slippage.
  const up = trend === 'up';
  const trigger = up ? resistance : support;
  const invalidation = up ? Math.min(...prior.slice(-10)) : Math.max(...prior.slice(-10));
  const target = up ? trigger + width : trigger - width;
  const crossed = up ? last > trigger : last < trigger;
  const eligible = trend !== 'range' && target > 0 && Number.isFinite(target) &&
    (up ? invalidation < trigger && last < target : invalidation > trigger && last > target);
  const plan = eligible ? { trigger, invalidation, target, crossed } : null;
  if (plan) {
    levels[up ? 1 : 0].label = asset.key === 'tse' ? 'تأیید جهت' : up ? 'شرط ورود' : 'شرط خروج';
    levels.push({ key: 'invalidation', label: 'ابطال', value: invalidation, color: '#a34408' },
      { key: 'target', label: asset.key === 'tse' ? 'هدف شاخص' : up ? 'هدف خروج' : 'هدف افت', value: target, color: '#63539a' });
  }
  return { ...data, reason: null, technical: {
    trend, trendLine, ema20: ema20!, ema50: ema50!, rsi: rsi!,
    support, resistance, plan, levels,
  } };
}

export type AnalystChart = ReturnType<typeof analyzeCloses>;
