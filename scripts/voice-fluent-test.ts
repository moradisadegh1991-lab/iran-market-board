/**
 * Verifies fluent Persian TTS transformations: natural half-millions/billions, fixing Piper's
 * «سیُ پنج» glitch, negative numbers, English tickers, and fluentMoneyWords() rounding.
 * Run: npx tsx scripts/voice-fluent-test.ts
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { colloquial, fluentMoneyWords, speakable } from '../lib/voice-io';

let n = 0;
const ok = (name: string, fn: () => void) => {
  fn();
  n++;
  console.log(`✓ ${name}`);
};

ok('speakable handles negatives, trailing decimal zeros, multipliers, and English tickers', () => {
  assert.equal(speakable('-12.50'), 'منفی دوازده ممیز پنج');
  assert.equal(speakable('۳× روی BTC و ETH با USDT'), 'سه برابر روی بیت کوین و اتریوم با تتر');
  assert.equal(speakable('TP1 و TP2 و SL با RSI'), 'هدف اول و هدف دوم و حد ضرر با آر اس آی');
});

ok('colloquial produces natural «دو وُ نیم میلیون», fixes «سی وُ پنج», and pauses on large numbers', () => {
  assert.equal(colloquial('دو میلیون و پانصد هزار تومان'), 'دو وُ نیم میلیون تومن');
  assert.equal(colloquial('یک میلیون و پانصد هزار تومان'), 'یکُ نیم میلیون تومن');
  assert.equal(colloquial('سه میلیارد و پانصد میلیون تومان'), 'سه وُ نیم میلیارد تومن');
  assert.equal(colloquial('سی و پنج هزار تومان'), 'سی وُ پنج هزار تومن');
  assert.equal(colloquial('دو میلیارد و سیصد میلیون و چهارصد هزار تومان'), 'دو میلیارد، وُ سیصد میلیونُ چهارصد هزار تومن');
});

ok('fluentMoneyWords rounds large amounts naturally for spoken summaries', () => {
  assert.equal(fluentMoneyWords(25_000_000), 'دو میلیون و پانصد هزار تومان');
  assert.equal(colloquial(fluentMoneyWords(25_000_000)), 'دو وُ نیم میلیون تومن');
  assert.equal(fluentMoneyWords(123_456_789), 'دوازده میلیون و سیصد هزار تومان');
  assert.equal(fluentMoneyWords(1_234_567_890), 'صد و بیست و سه میلیون و پانصد هزار تومان');
  assert.equal(fluentMoneyWords(54_321), 'پنج هزار و چهارصد و سی و دو تومان');
});

ok('Rule 7: zero network calls in lib/voice-io.ts', () => {
  assert.doesNotMatch(fs.readFileSync('lib/voice-io.ts', 'utf8'), /\bfetch\(|\bapi\(|XMLHttpRequest|sendBeacon|WebSocket/);
});

console.log(`\nvoice-fluent: ${n} checks OK`);
