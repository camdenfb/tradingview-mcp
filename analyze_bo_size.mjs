/**
 * Test the theory: large BO candles leave less room to TP, so WR should drop
 * as BO body size grows.
 *
 * Buckets v1.0 trades by bo_body_pips and reports WR + P&L per bucket.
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
    body:   p[I('bo_body_pips')] === '' ? null : Number(p[I('bo_body_pips')]),
    trade:  p[I('trade')],
    result: p[I('result')]
  };
}).filter(t => t.trade && t.body != null);

const TP_USD = 40, SL_USD = 200, BE_WR = 0.833;

const buckets = [
  { name: '   0-100',   lo: 0,    hi: 100   },
  { name: ' 100-200',   lo: 100,  hi: 200   },
  { name: ' 200-400',   lo: 200,  hi: 400   },
  { name: ' 400-600',   lo: 400,  hi: 600   },
  { name: ' 600-800',   lo: 600,  hi: 800   },
  { name: ' 800-1200',  lo: 800,  hi: 1200  },
  { name: '1200-1600',  lo: 1200, hi: 1600  },
  { name: '1600-2000',  lo: 1600, hi: 2000  },
  { name: '2000-3000',  lo: 2000, hi: 3000  },
  { name: '3000+',      lo: 3000, hi: 99999 }
];

console.log(`Break-even WR at 1:5 R:R = 83.3%\n`);
console.log('BO body (pips) | trades · wins · losses · WR     · P&L      · vs BE');
console.log('───────────────────────────────────────────────────────────────────');

for (const b of buckets) {
  const subset = trades.filter(t => t.body >= b.lo && t.body < b.hi);
  if (subset.length === 0) continue;
  const w = subset.filter(t => t.result === 'TP').length;
  const l = subset.filter(t => t.result === 'SL').length;
  const tot = w + l;
  if (tot === 0) continue;
  const wr = w / tot;
  const pnl = w * TP_USD - l * SL_USD;
  const dBE = ((wr - BE_WR) * 100).toFixed(1);
  const mark = wr > BE_WR ? '🟢' : wr < 0.78 ? '🔴' : '⚪';
  console.log(
    `${b.name}      | ${String(subset.length).padStart(4)}   ·  ${String(w).padStart(3)} ·   ${String(l).padStart(3)} · ${(wr*100).toFixed(1).padStart(5)}% ${mark} · ${((pnl >= 0 ? '+$' : '-$') + Math.abs(pnl)).padStart(8)} · ${(dBE >= 0 ? '+' : '') + dBE}pp`
  );
}

// ── Summary stats ───────────────────────────────────────────────────────────
const bodies = trades.map(t => t.body).sort((a, b) => a - b);
const pct = (a, p) => a[Math.floor(a.length * p)];
console.log('\nBody size distribution (all trades):');
console.log(`  Min: ${bodies[0]}  ·  P25: ${pct(bodies, 0.25)}  ·  Median: ${pct(bodies, 0.5)}  ·  P75: ${pct(bodies, 0.75)}  ·  P90: ${pct(bodies, 0.9)}  ·  Max: ${bodies[bodies.length-1]}`);
console.log(`  Mean: ${Math.round(bodies.reduce((a, b) => a + b, 0) / bodies.length)}`);

// ── Cumulative — what if we filtered out BO above some threshold? ───────────
console.log('\nCumulative filter sweep — "skip trades with BO body ≥ threshold":');
console.log('threshold | kept trades · WR     · P&L      · vs BE');
console.log('────────────────────────────────────────────────────');
for (const thresh of [400, 600, 800, 1000, 1200, 1500, 2000, 99999]) {
  const subset = trades.filter(t => t.body < thresh);
  const w = subset.filter(t => t.result === 'TP').length;
  const l = subset.filter(t => t.result === 'SL').length;
  const tot = w + l;
  const wr = tot > 0 ? w / tot : 0;
  const pnl = w * TP_USD - l * SL_USD;
  const label = thresh === 99999 ? 'no cap' : `< ${thresh}`;
  console.log(
    `${label.padStart(9)} | ${String(subset.length).padStart(4)}        · ${(wr*100).toFixed(1).padStart(5)}% · ${((pnl >= 0 ? '+$' : '-$') + Math.abs(pnl)).padStart(8)} · ${((wr-BE_WR)*100).toFixed(1) >= 0 ? '+' : ''}${((wr-BE_WR)*100).toFixed(1)}pp`
  );
}
