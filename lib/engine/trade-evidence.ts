// The same rule for every asset. At a completed close, classify its position relative to
// its last 50 closes. Replay matching, disjoint horizons starting at the next observed close.
import { forwardIndex, quantileSorted } from './forecast-model';
import { sma } from './stats';
import type { DatedPairs } from '../sources/history';

const DAY = 86_400_000;
const LOOKBACK = 50;
const MIN_WINDOWS = 12;

type TradeAction = 'entry' | 'exit' | 'wait';
type Outcomes = { median: number; downside: number; lowerMedian: number; upperMedian: number };
type Replay = { trend: number; lowerMedian: number; upperMedian: number; move: number };

export interface TradeEvidence {
  asOf: string | null;
  status: 'ready' | 'stale' | 'short';
  windows: number;
  // Gross exit/entry ratios. Both chronological halves must support the same direction.
  distribution: Outcomes | null;
  trend: number | null;
  replay: Replay[];
}

export function tradeEvidence(series: DatedPairs, days: number, today: string, maxAgeDays: number): TradeEvidence {
  // Exclude today's row: providers can publish partial sessions. Enforce one valid close per date.
  const closes = new Map<string, number>();
  for (const [d, p] of series) {
    const ms = Date.parse(d);
    if (d < today && Number.isFinite(ms) && new Date(ms).toISOString().slice(0, 10) === d &&
        Number.isFinite(p) && p > 0) closes.set(d, p);
  }
  const dates = [...closes.keys()].sort();
  const prices = dates.map(d => closes.get(d)!);
  const last = dates.length - 1;
  const asOf = dates[last] ?? null;
  const result: TradeEvidence = { asOf, status: 'short', windows: 0, distribution: null, trend: null, replay: [] };
  if (!asOf) return result;
  if (Date.parse(today) - Date.parse(asOf) > maxAgeDays * DAY) return { ...result, status: 'stale' };
  const time = dates.map(d => Date.parse(d));
  // Skip signals and outcomes that straddle a long interruption in reporting.
  const gap = time.map((ms, i) => Number(i > 0 && ms - time[i - 1] > 7 * DAY));
  for (let i = 1; i < gap.length; i++) gap[i] += gap[i - 1];
  function regime(i: number) {
    const start = i - LOOKBACK + 1;
    if (start < 0 || gap[start] !== gap[i]) return null;
    return Math.sign(prices[i] - sma(prices.slice(start, i + 1), LOOKBACK)!);
  }
  const regimes = dates.map((_, i) => regime(i));
  const ends = forwardIndex(dates, days);
  function sample(at: number) {
    const moves: number[] = [];
    let boundary = at;
    const historyDays = Math.max(8 * 365, days * MIN_WINDOWS * 2);
    for (let t = at - 1; t >= LOOKBACK - 1 && time[at] - time[t] <= historyDays * DAY; t--) {
      const end = ends[t];
      if (end <= t + 1 || end > boundary || gap[t] !== gap[end] ||
          regimes[t] === null || regimes[t] !== regimes[at]) continue;
      moves.push(prices[end] / prices[t + 1]);
      boundary = t;
    }
    const windows = moves.length;
    if (windows < MIN_WINDOWS) return { windows, distribution: null };
    const split = Math.floor(windows / 2);
    const sorted = (xs: number[]) => xs.sort((a, b) => a - b);
    const halves = [moves.slice(0, split), moves.slice(split)];
    const medians = halves.map(xs => quantileSorted(sorted(xs), 0.5));
    sorted(moves);
    return { windows, distribution: {
      median: quantileSorted(moves, 0.5), downside: quantileSorted(moves, 0.25),
      lowerMedian: Math.min(...medians), upperMedian: Math.max(...medians),
    } };
  }
  const current = sample(last);
  if (!current.distribution) return { ...result, ...current };
  // Replay up to 26 consecutive rebalances. Each forecast only sees completed windows at
  // its own cutoff. Both portfolios enter at the following close and liquidate at the same close.
  const checkpoints: number[] = [];
  let nextFill = last;
  for (let i = last - 2; i >= LOOKBACK - 1 && checkpoints.length < 26; i--) {
    if (gap[i] !== gap[last]) break;
    if (ends[i] <= i + 1 || ends[i] >= nextFill) continue;
    checkpoints.push(i);
    nextFill = i + 1;
  }
  let end = last;
  const replay: Replay[] = [];
  for (const i of checkpoints) {
    const { distribution } = sample(i);
    if (!distribution) break;
    replay.push({ trend: regimes[i]!, lowerMedian: distribution.lowerMedian, upperMedian: distribution.upperMedian,
      move: prices[end] / prices[i + 1] });
    end = i + 1;
  }
  return { asOf, status: 'ready', ...current, trend: regimes[last], replay: replay.reverse() };
}

function indication(record: Pick<Outcomes, 'lowerMedian' | 'upperMedian'>, factor: number): TradeAction {
  if (record.lowerMedian * factor > 1) return 'entry';
  if (record.upperMedian < factor) return 'exit';
  return 'wait';
}

export function tradeReading(evidence: TradeEvidence, costPct: number | null) {
  if (evidence.status !== 'ready' || !evidence.distribution || costPct === null ||
      !Number.isFinite(costPct) || costPct < 0 || costPct >= 100) return null;
  const cost = costPct / 100;
  const factor = (1 - cost) / (1 + cost);
  const trendSignal = (trend: number | null): TradeAction => trend == null || trend === 0 ? 'wait' : trend > 0 ? 'entry' : 'exit';
  function score(method: 'conditional' | 'trend') {
    let equity = 1, invested = false, entries = 0;
    for (const row of evidence.replay) {
      const signal = method === 'conditional' ? indication(row, factor) : trendSignal(row.trend);
      if (!invested && signal === 'entry') {
        equity /= 1 + cost;
        invested = true;
        entries++;
      } else if (invested && signal === 'exit') {
        equity *= 1 - cost;
        invested = false;
      }
      if (invested) equity *= row.move;
    }
    if (invested) equity *= 1 - cost;
    return { equity, entries, method };
  }
  const hold = evidence.replay.reduce((v, row) => v * row.move, factor);
  // Compare only two fixed rules. No fitting of lookbacks or thresholds to the forecast day.
  const candidates = [score('conditional'), score('trend')].sort((a, b) => b.equity - a.equity);
  const measured = evidence.replay.length >= 12;
  const winner = measured && candidates.find(r => r.entries >= 2 && r.equity > Math.max(1, hold) + 1e-10);
  const selected = winner || candidates[0];
  const current = indication(evidence.distribution, factor);
  const action: TradeAction = winner ? (winner.method === 'trend' ? trendSignal(evidence.trend) : current) : 'wait';
  return {
    action,
    indication: current, supported: !!winner, method: selected.method,
    replayPct: measured ? 100 * (selected.equity - 1) : null,
    holdPct: measured ? 100 * (hold - 1) : null,
    netLowerQuartilePct: 100 * (evidence.distribution.downside * factor - 1),
    netMedianPct: 100 * (evidence.distribution.median * factor - 1),
  };
}
