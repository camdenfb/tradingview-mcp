/**
 * Regime / trend-state analysis for S1Next.
 * Reads from a snapshot CSV (default v4.1) and groups by:
 *   - recent_regime  (5-day classifier)
 *   - days_since_trend
 *   - trend (BO-time label)
 * Plus direction split.
 */
import { readFileSync }  from 'fs';
import { fileURLToPath } from 'url';
import { dirname, join } from 'path';

const PATH = join(dirname(fileURLToPath(import.meta.url)), process.argv[2] || 'backtests/3yr/s1next_v4_1_backtest.csv');
const PIP_VALUE_0_1_LOT = 0.10;
const SL_USD = 200;

console.log(`Reading: ${PATH}\n`);

const text = readFileSync(PATH, 'utf8').trim().split(/\r?\n/);
const head = text.shift().split(',');
const I = n => head.indexOf(n);

const trades = text.map(l => {
  const p = l.split(',');
  return {
    regime: p[I('recent_regime')],
    dst:    p[I('days_since_trend')],
    trend:  p[I('trend')],
    trade:  p[I('trade')],
    tpPips: p[I('tp_distance_pips')] === '' ? null : Number(p[I('tp_distance_pips')]),
    result: p[I('result')]
  };
}).filter(t => t.trade);

function statsOf(rows) {
  const wins = rows.filter(r => r.result === 'TP');
  const losses = rows.filter(r => r.result === 'SL').length;
  const tpEarnings = wins.reduce((s, w) => s + w.tpPips * PIP_VALUE_0_1_LOT, 0);
  const pnl = tpEarnings - losses * SL_USD;
  const settled = wins.length + losses;
  const wr = settled > 0 ? wins.length / settled : 0;
  return { trades: rows.length, w: wins.length, l: losses, wr, pnl };
}

function fmt(s) {
  const wrStr = (s.wr * 100).toFixed(1) + '%';
  const pnlStr = (s.pnl >= 0 ? '+$' : '-$') + Math.abs(s.pnl).toFixed(0);
  const mark = s.pnl > 0 ? '🟢' : s.pnl < -100 ? '🔴' : '  ';
  return `${String(s.trades).padStart(4)}t · ${String(s.w).padStart(3)}W · ${String(s.l).padStart(3)}L · WR ${wrStr.padStart(6)} · P&L ${pnlStr.padStart(8)} ${mark}`;
}

console.log(`Total: ${trades.length} trades · ${trades.filter(t => t.result === 'TP').length} TPs · ${trades.filter(t => t.result === 'SL').length} SLs\n`);

// ── BY recent_regime ────────────────────────────────────────────────────────
console.log('═══════════════════════════════════════════════════════════════════');
console.log(' BY recent_regime (5-day lookback)');
console.log('═══════════════════════════════════════════════════════════════════');
const regimes = [...new Set(trades.map(t => t.regime))].filter(r => r).sort();
for (const r of regimes) {
  console.log(`${r.padEnd(15)} · ${fmt(statsOf(trades.filter(t => t.regime === r)))}`);
}

// ── BY days_since_trend bucket ─────────────────────────────────────────────
console.log('\n═══════════════════════════════════════════════════════════════════');
console.log(' BY days_since_trend');
console.log('═══════════════════════════════════════════════════════════════════');
const buckets = {
  '1':     t => t.dst === '1',
  '2':     t => t.dst === '2',
  '3':     t => t.dst === '3',
  '4-5':   t => ['4','5'].includes(t.dst),
  '6-10':  t => ['6','7','8','9','10'].includes(t.dst),
  '(empty)': t => t.dst === ''
};
for (const [name, pred] of Object.entries(buckets)) {
  const subset = trades.filter(pred);
  if (subset.length === 0) continue;
  console.log(`${name.padEnd(15)} · ${fmt(statsOf(subset))}`);
}

// ── BY trend label at BO ────────────────────────────────────────────────────
console.log('\n═══════════════════════════════════════════════════════════════════');
console.log(' BY trend at BO');
console.log('═══════════════════════════════════════════════════════════════════');
const trendLabels = [...new Set(trades.map(t => t.trend))].filter(r => r).sort();
for (const t of trendLabels) {
  console.log(`${t.padEnd(15)} · ${fmt(statsOf(trades.filter(x => x.trend === t)))}`);
}

// ── CROSS: regime × dst (≥10 trades only) ─────────────────────────────────
console.log('\n═══════════════════════════════════════════════════════════════════');
console.log(' CROSS: regime × dst (≥10 trades shown)');
console.log('═══════════════════════════════════════════════════════════════════');
const cross = {};
for (const t of trades) {
  if (!t.regime) continue;
  const dstBucket = t.dst === '1' ? '1' : t.dst === '2' ? '2' : t.dst === '3' ? '3' : t.dst === '' ? '(emp)' : '4+';
  const k = `${t.regime} | ${dstBucket}`;
  if (!cross[k]) cross[k] = [];
  cross[k].push(t);
}
const rows = Object.entries(cross)
  .map(([k, ts]) => ({ key: k, ...statsOf(ts) }))
  .filter(r => r.trades >= 10)
  .sort((a, b) => b.pnl - a.pnl);
for (const r of rows) {
  console.log(`${r.key.padEnd(30)} · ${fmt({ trades: r.trades, w: r.w, l: r.l, wr: r.wr, pnl: r.pnl })}`);
}
