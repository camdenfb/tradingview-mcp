/**
 * Drill into hour-10 UTC trades from v1.0 — year breakdown, day-of-week mix,
 * direction, and reversal distribution. Goal: separate structural edge from
 * small-sample luck.
 */
import { readFileSync }  from 'fs';
import { fileURLToPath } from 'url';
import { dirname, join } from 'path';

const PATH = join(dirname(fileURLToPath(import.meta.url)), 'backtests/3yr/s1_v1_0_backtest.csv');
const text = readFileSync(PATH, 'utf8').trim().split(/\r?\n/);
const head = text.shift().split(',');
const I = name => head.indexOf(name);

const rows = text.map(l => {
  const p = l.split(',');
  return {
    date:    p[I('date')],
    dow:     p[I('day_of_week')],
    trend:   p[I('trend')],
    adx:     p[I('adx')],
    di:      p[I('di_dir')],
    trade:   p[I('trade')],
    hour:    p[I('hour_of_bo')] === '' ? null : Number(p[I('hour_of_bo')]),
    duration: p[I('duration_hours')],
    reversal: p[I('reversal_pips')],
    result:  p[I('result')]
  };
}).filter(r => r.trade && r.hour === 10);

console.log(`Hour 10 UTC trades (v1.0): ${rows.length}\n`);

// ── Year breakdown ──────────────────────────────────────────────────────────
console.log('Year | Trades · W · L · WR     · P&L');
console.log('────────────────────────────────────────');
const years = {};
for (const r of rows) {
  const y = r.date.slice(0, 4);
  if (!years[y]) years[y] = { t: 0, w: 0, l: 0 };
  years[y].t++;
  if (r.result === 'TP') years[y].w++;
  else if (r.result === 'SL') years[y].l++;
}
for (const y of Object.keys(years).sort()) {
  const b = years[y];
  const wr = (b.w / (b.w + b.l) * 100).toFixed(1);
  const pnl = b.w * 40 - b.l * 200;
  console.log(`${y} |   ${String(b.t).padStart(3)}   ·${String(b.w).padStart(3)} ·${String(b.l).padStart(3)} · ${wr.padStart(5)}% · ${pnl >= 0 ? '+$' : '-$'}${Math.abs(pnl)}`);
}

// ── Day-of-week mix ─────────────────────────────────────────────────────────
console.log('\nDay-of-week mix:');
const dowMap = { Mon: 0, Tue: 0, Wed: 0, Thu: 0, Fri: 0 };
for (const r of rows) dowMap[r.dow]++;
for (const [d, n] of Object.entries(dowMap)) console.log(`  ${d}: ${n}`);

// ── Direction ───────────────────────────────────────────────────────────────
const buys  = rows.filter(r => r.trade === 'buy');
const sells = rows.filter(r => r.trade === 'sell');
console.log(`\nDirection mix: ${buys.length} buys · ${sells.length} sells`);

// ── Reversal distribution ───────────────────────────────────────────────────
const revs = rows.filter(r => r.result === 'TP' && r.reversal !== '').map(r => Number(r.reversal)).sort((a, b) => a - b);
console.log('\nReversal distribution (winning trades):');
console.log(`  Min:    ${revs[0]}`);
console.log(`  Median: ${revs[Math.floor(revs.length / 2)]}`);
console.log(`  Max:    ${revs[revs.length - 1]}`);
console.log(`  Mean:   ${Math.round(revs.reduce((a, b) => a + b, 0) / revs.length)}`);
console.log(`  N=${revs.length} (count of trades with 0 reversal: ${revs.filter(v => v === 0).length})`);

// ── ADX at BO ───────────────────────────────────────────────────────────────
const adxVals = rows.filter(r => r.adx !== '').map(r => Number(r.adx));
const adxAvg = adxVals.length > 0 ? adxVals.reduce((a, b) => a + b, 0) / adxVals.length : 0;
console.log(`\nADX at BO: avg=${adxAvg.toFixed(1)}  (sideways count: ${rows.filter(r => r.trend === 'sideways').length} / ${rows.length})`);

// ── Wilson 95% CI lower bound (for tiny-sample sanity) ──────────────────────
const n = rows.length;
const p = rows.filter(r => r.result === 'TP').length / n;
const z = 1.96;
const denom = 1 + (z*z)/n;
const center = p + (z*z)/(2*n);
const margin = z * Math.sqrt((p*(1-p))/n + (z*z)/(4*n*n));
const lower = (center - margin) / denom;
console.log(`\nWilson 95% CI lower bound for WR: ${(lower * 100).toFixed(1)}%  (sample WR: ${(p * 100).toFixed(1)}%)`);
console.log(`Break-even WR at 1:5 R:R: 83.3%`);
