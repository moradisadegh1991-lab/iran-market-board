import { analyzeCloses, type AnalystChart } from './chart-analyst';
import { growthLevels } from '../growth-levels';
import { median } from './stats';
import type { DatedPairs } from '../sources/history';

export function assessGrowth(chart: AnalystChart) {
  const { asset, asOf, last, technical, points } = chart;
  const info = { asset, asOf };
  if (!technical || !asOf || last === null) return { ...info, status: 'unavailable' as const, reason: chart.reason };
  const stock = asset.key.startsWith('stock:');
  const missingCryptoDays = (i: number) => !stock && i >= 49 && points[i][0] - points[i-49][0] !== 49 * 86400000;
  if (missingCryptoDays(points.length - 1)) return { ...info, status: 'unavailable' as const, reason: 'در ۵۰ روز اخیر، کندل روزانهٔ رمزارز جا افتاده است.' };
  const rows: DatedPairs = points.map(([t, p]) => [new Date(t).toISOString().slice(0, 10), p]);
  // Use only completed observations available at each close, including during replay.
  const trendAt = (i: number) => missingCryptoDays(i) ? undefined : analyzeCloses(rows.slice(0, i + 1), asset,
    new Date(points[i][0] + 86400000).toISOString().slice(0, 10)).technical?.trend;
  const previous = trendAt(rows.length - 2);
  if (!previous) return { ...info, status: 'unavailable' as const, reason: 'روند جلسهٔ قبل قابل سنجش نیست.' };
  if (technical.trend !== 'up' || previous === 'up') return { ...info, status: 'quiet' as const };

  const levels = growthLevels(last, technical.ema20, stock);
  const returns: number[] = [];
  const baseline: number[] = [];
  let prior = trendAt(49);
  let nextIndependent = 50;
  for (let i = 50; i + 5 < points.length; i++) {
    const trend = trendAt(i);
    const future = points.slice(i + 1, i + 6);
    const continuous = future.every(([t, p], j) => t - points[i+j][0] <= (stock ? 7 : 1) * 86400000 &&
      (!stock || Math.abs(p / points[i+j][1] - 1) <= 0.25));
    if (trend && continuous) {
      const gain = (future[4][1] / points[i][1] - 1) * 100;
      baseline.push(gain);
      if (prior && prior !== 'up' && trend === 'up' && i >= nextIndependent) {
        returns.push(gain);
        nextIndependent = i + 5;
      }
    }
    prior = trend;
  }
  return { ...info, status: 'starting' as const, last, ema20: technical.ema20, levels,
    samples: returns.length, historicalMedian: returns.length >= 5 ? median(returns) : null,
    baselineMedian: returns.length >= 5 ? median(baseline) : null };
}
export type GrowthRow = ReturnType<typeof assessGrowth>;
