/**
 * TP-distance analysis for S1Next sells (v1.2 data).
 * Bucket sells by tp_distance_pips to find any profitable sub-range.
 */
import { readFileSync }  from 'fs';
import { fileURLToPath } from 'url';
import { dirname, join } from 'path';

const PATH = join(dirname(fileURLToPath(import.meta.url)), process.argv[2] || 'backtests/3yr/s1next_v1_2_backtest.csv');
const PIP_VALUE_0_1_LOT = 0.10;
const SL_USD = 200;

const text = readFileSync(PATH, 'utf8').trim().split(/\r?\n/);
const head = text.shift().split(',');
const I = n => head.indexOf(n);

const trades = text.map(l => {
  const p = l.split(',');
  return {
    trade:  p[I('trade')],
    tpPips: p[I('tp_distance_pips')] === '' ? null : Number(p[I('tp_distance_pips')]),
    result: p[I('result')]
  };
}).filter(t => t.trade);

const sells = trades.filter(t => t.trade === 'sell');
console.log(`Reading: ${PATH}`);
console.log(`Sells: ${sells.length} trades · ${sells.filter(t => t.result === 'TP').length} TPs · ${sells.filter(t => t.result === 'SL').length} SLs · WR ${(sells.filter(t => t.result === 'TP').length / sells.length * 100).toFixed(1)}%\n`);

// ── TP distance distribution ───────────────────────────────────────────────
const wins = sells.filter(s => s.result === 'TP');
const tpDists = wins.map(w => w.tpPips).sort((a, b) => a - b);
const pct = (a, p) => a[Math.floor(a.length * p)];
console.log('Winning sell TP distance distribution:');
console.log(`  Min: ${tpDists[0]} · P25: ${pct(tpDists, 0.25)} · Median: ${pct(tpDists, 0.5)} · P75: ${pct(tpDists, 0.75)} · P90: ${pct(tpDists, 0.9)} · Max: ${tpDists[tpDists.length-1]} · Mean: ${Math.round(tpDists.reduce((a,b)=>a+b,0)/tpDists.length)}`);

// ── Buckets ────────────────────────────────────────────────────────────────
console.log('\nBy TP distance bucket:');
console.log('Bucket      | Trades · W · L · WR     · Avg TP · P&L');
console.log('──────────────────────────────────────────────────────────');
const buckets = [
  { name: '300-500',   lo: 300,  hi: 500  },
  { name: '500-700',   lo: 500,  hi: 700  },
  { name: '700-1000',  lo: 700,  hi: 1000 },
  { name: '1000-1300', lo: 1000, hi: 1300 },
  { name: '1300-1600', lo: 1300, hi: 1600 },
  { name: '1600-2000', lo: 1600, hi: 2000 },
  { name: '2000+',     lo: 2000, hi: 99999 }
];
for (const b of buckets) {
  const subset = sells.filter(t => t.tpPips >= b.lo && t.tpPips < b.hi);
  if (subset.length === 0) continue;
  const w = subset.filter(t => t.result === 'TP').length;
  const l = subset.filter(t => t.result === 'SL').length;
  const tot = w + l;
  const wr = tot > 0 ? (w / tot * 100).toFixed(1) : 'n/a';
  const avgTp = w > 0 ? Math.round(subset.filter(t => t.result === 'TP').reduce((s, t) => s + t.tpPips, 0) / w) : 0;
  const tpEarnings = subset.filter(t => t.result === 'TP').reduce((s, t) => s + t.tpPips * PIP_VALUE_0_1_LOT, 0);
  const pnl = tpEarnings - l * SL_USD;
  const pnlStr = (pnl >= 0 ? '+$' : '-$') + Math.abs(pnl).toFixed(0);
  const mark = pnl > 0 ? '🟢' : '🔴';
  console.log(`${b.name.padEnd(11)} | ${String(subset.length).padStart(4)}   · ${String(w).padStart(2)} · ${String(l).padStart(2)} · ${wr.padStart(5)}% · ${String(avgTp).padStart(4)}p · ${pnlStr.padStart(7)} ${mark}`);
}

// ── Cumulative caps ────────────────────────────────────────────────────────
console.log('\nCumulative — "keep only sells with TP distance ≤ threshold":');
console.log('Threshold | Trades · WR     · P&L');
for (const thresh of [400, 500, 600, 700, 800, 1000, 1200, 1500, 2000]) {
  const subset = sells.filter(t => t.tpPips <= thresh);
  if (subset.length === 0) continue;
  const w = subset.filter(t => t.result === 'TP').length;
  const l = subset.filter(t => t.result === 'SL').length;
  const tot = w + l;
  const wr = tot > 0 ? (w / tot * 100).toFixed(1) : 'n/a';
  const tpEarnings = subset.filter(t => t.result === 'TP').reduce((s, t) => s + t.tpPips * PIP_VALUE_0_1_LOT, 0);
  const pnl = tpEarnings - l * SL_USD;
  const pnlStr = (pnl >= 0 ? '+$' : '-$') + Math.abs(pnl).toFixed(0);
  console.log(`≤${String(thresh).padStart(4)}     | ${String(subset.length).padStart(4)}   · ${wr.padStart(5)}% · ${pnlStr.padStart(7)}`);
}
