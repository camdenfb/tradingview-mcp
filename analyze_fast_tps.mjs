/**
 * Fast-TP pattern hunt (v1.0).
 * Compare TP trades that close within 0-2 hours vs all other TPs, looking
 * for distinguishing features (day of week, hour of BO, direction, trend
 * label, ADX, reversal).
 */
import { readFileSync }  from 'fs';
import { fileURLToPath } from 'url';
import { dirname, join } from 'path';

const PATH = join(dirname(fileURLToPath(import.meta.url)), 'backtests/3yr/s1_v1_0_backtest.csv');
const text = readFileSync(PATH, 'utf8').trim().split(/\r?\n/);
const head = text.shift().split(',');
const I = n => head.indexOf(n);

const trades = text.map(l => {
  const p = l.split(',');
  return {
    date: p[I('date')],
    dow:  p[I('day_of_week')],
    trend: p[I('trend')],
    adx:  p[I('adx')] === '' ? null : Number(p[I('adx')]),
    di:   p[I('di_dir')],
    trade: p[I('trade')],
    hour: p[I('hour_of_bo')] === '' ? null : Number(p[I('hour_of_bo')]),
    duration: p[I('duration_hours')] === '' ? null : Number(p[I('duration_hours')]),
    reversal: p[I('reversal_pips')] === '' ? null : Number(p[I('reversal_pips')]),
    result: p[I('result')]
  };
}).filter(t => t.trade);

const tps  = trades.filter(t => t.result === 'TP');
const fast = tps.filter(t => t.duration !== null && t.duration <= 2);
const slow = tps.filter(t => t.duration !== null && t.duration > 2);

console.log(`Total TPs: ${tps.length}`);
console.log(`Fast (≤2h): ${fast.length}  (${(fast.length / tps.length * 100).toFixed(1)}% of all TPs)`);
console.log(`Slow (>2h): ${slow.length}`);

// ── Duration distribution within TPs ────────────────────────────────────────
console.log('\nDuration distribution (TP trades):');
const dur = {};
for (const t of tps) {
  const d = t.duration;
  dur[d] = (dur[d] || 0) + 1;
}
const maxD = Math.max(...Object.keys(dur).map(Number));
for (let d = 0; d <= Math.min(maxD, 12); d++) {
  const n = dur[d] || 0;
  const bar = '█'.repeat(Math.round(n / 5));
  console.log(`  ${d}h: ${String(n).padStart(3)}  ${bar}`);
}
const tail = Object.entries(dur).filter(([d]) => Number(d) > 12).reduce((a, [_, n]) => a + n, 0);
if (tail > 0) console.log(`  >12h: ${tail}`);

// ── Helper to compare distributions ────────────────────────────────────────
function compare(label, getter, formatter = String) {
  const buckets = {};
  for (const t of fast) {
    const k = getter(t);
    if (k == null) continue;
    if (!buckets[k]) buckets[k] = { fast: 0, slow: 0 };
    buckets[k].fast++;
  }
  for (const t of slow) {
    const k = getter(t);
    if (k == null) continue;
    if (!buckets[k]) buckets[k] = { fast: 0, slow: 0 };
    buckets[k].slow++;
  }
  console.log(`\n${label}`);
  console.log(`  bucket   | fast · slow · fast%  · slow%  · lift`);
  console.log('  ─────────────────────────────────────────────────');
  const totFast = fast.length, totSlow = slow.length;
  const keys = Object.keys(buckets).sort();
  for (const k of keys) {
    const b = buckets[k];
    const fp = b.fast / totFast * 100;
    const sp = b.slow / totSlow * 100;
    const lift = fp - sp;
    const arrow = lift > 3 ? '🟢' : lift < -3 ? '🔴' : '  ';
    console.log(`  ${String(formatter(k)).padEnd(8)} | ${String(b.fast).padStart(4)} · ${String(b.slow).padStart(4)} · ${fp.toFixed(1).padStart(5)}% · ${sp.toFixed(1).padStart(5)}% · ${(lift >= 0 ? '+' : '') + lift.toFixed(1)}pp ${arrow}`);
  }
}

compare('By day-of-week:', t => t.dow);
compare('By trade direction:', t => t.trade);
compare('By trend label:', t => t.trend);
compare('By DI direction:', t => t.di);
compare('By hour of BO:', t => t.hour, h => String(h).padStart(2, '0') + ':00');

// ── ADX comparison ─────────────────────────────────────────────────────────
const fastAdx = fast.filter(t => t.adx != null).map(t => t.adx);
const slowAdx = slow.filter(t => t.adx != null).map(t => t.adx);
const avg = a => a.reduce((s, v) => s + v, 0) / a.length;
console.log(`\nADX at BO:`);
console.log(`  Fast TPs (≤2h): avg ${avg(fastAdx).toFixed(1)}`);
console.log(`  Slow TPs (>2h): avg ${avg(slowAdx).toFixed(1)}`);

// ── Reversal comparison ───────────────────────────────────────────────────
const fastRev = fast.filter(t => t.reversal != null).map(t => t.reversal);
const slowRev = slow.filter(t => t.reversal != null).map(t => t.reversal);
console.log(`\nReversal (pips):`);
console.log(`  Fast TPs: avg ${Math.round(avg(fastRev))}  ·  zero-reversal count: ${fastRev.filter(v => v === 0).length} (${(fastRev.filter(v=>v===0).length/fastRev.length*100).toFixed(0)}%)`);
console.log(`  Slow TPs: avg ${Math.round(avg(slowRev))}  ·  zero-reversal count: ${slowRev.filter(v => v === 0).length} (${(slowRev.filter(v=>v===0).length/slowRev.length*100).toFixed(0)}%)`);
