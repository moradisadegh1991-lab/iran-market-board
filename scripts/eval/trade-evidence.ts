// Replay the weekly reading on a dated close archive. Decide after the close and execute at the
// next observed close. An inconclusive reading maintains the current holding. Start with cash.
import { readFileSync } from 'node:fs';
import { forwardIndex } from '../../lib/engine/forecast-model';
import { tradeEvidence, tradeReading } from '../../lib/engine/trade-evidence';
import type { DatedPairs } from '../../lib/sources/history';

const [path, costArg, from, through, horizonArg] = process.argv.slice(2);
const days = Number(horizonArg ?? 7);
const fee = Number(costArg) / 100;
if (!through || ![7, 30, 90, 365].includes(days) || !(fee >= 0 && fee < 1)) throw new Error('usage: tsx scripts/eval/trade-evidence.ts series.json costPerSidePct from through [days]');
const pairs: DatedPairs = JSON.parse(readFileSync(path, 'utf8'));
const rows = [...new Map(pairs)].filter(([d, p]) => d <= through && Number.isFinite(p) && p > 0).sort(([a], [b]) => a.localeCompare(b));
const dates = rows.map(([d]) => d);
const fwd = forwardIndex(dates, days);
const start = dates.findIndex(d => d >= from);
if (start < 50 || start + 2 >= rows.length) throw new Error('insufficient warmup or evaluation dates');
let equity = 1, high = 1, dd = 0, flips = 0, holding = false, calls = 0, ready = 0;
let next = start;
let target = false;
for (let i = start; i < rows.length; i++) {
  if (holding) equity *= rows[i][1] / rows[i - 1][1];
  if (i === rows.length - 1) target = false;
  if (holding !== target) {
    equity *= target ? 1 / (1 + fee) : 1 - fee;
    flips++;
    holding = target;
  }
  high = Math.max(high, equity);
  dd = Math.min(dd, equity / high - 1);
  if (i !== next || i + 1 >= rows.length) continue;
  const tomorrow = new Date(Date.parse(dates[i]) + 86400000).toISOString().slice(0, 10);
  const reading = tradeReading(tradeEvidence(rows.slice(0, i + 1), days, tomorrow, 4), fee * 100);
  calls++;
  if (reading) ready++;
  if (reading?.action === 'entry') target = true;
  if (reading?.action === 'exit') target = false;
  next = fwd[i];
}
const hold = rows.at(-1)![1] / rows[start + 1][1] * (1 - fee) / (1 + fee);
const pct = (x: number) => +(100 * x).toFixed(2);
console.log({ days, from: dates[start], through: dates.at(-1), calls, ready, fills: flips, netPct: pct(equity - 1), holdPct: pct(hold - 1), drawdownPct: pct(dd) });
