/**
 * Analyze v1.0 trades by the new derived columns:
 *   • recent_regime: trending_up / trending_down / range_bound / mixed
 *   • days_since_trend: 1, 2, 3, 4-5, 6+, (or empty)
 *
 * Compare WR + P&L across buckets, with direction split.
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
    regime: p[I('recent_regime')],
    dst:    p[I('days_since_trend')],
    trade:  p[I('trade')],
    result: p[I('result')]
  };
}).filter(t => t.trade);

const TP_USD = 40, SL_USD = 200;
const BE_WR  = SL_USD / (TP_USD + SL_USD);

function statsOf(rows) {
  const w = rows.filter(r => r.result === 'TP').length;
  const l = rows.filter(r => r.result === 'SL').length;
  const tot = w + l;
  const wr = tot > 0 ? w / tot : 0;
  const pnl = w * TP_USD - l * SL_USD;
  return { trades: rows.length, w, l, wr, pnl };
}

function fmt(s) {
  const wrStr = (s.wr * 100).toFixed(1) + '%';
  const pnlStr = (s.pnl >= 0 ? '+$' : '-$') + Math.abs(s.pnl);
  const mark = s.wr > BE_WR ? '🟢' : s.wr < 0.78 ? '🔴' : '  ';
  return `${String(s.trades).padStart(4)} · ${String(s.w).padStart(3)}W · ${String(s.l).padStart(3)}L · WR ${wrStr.padStart(6)} ${mark} · P&L ${pnlStr}`;
}

// ── BY recent_regime ────────────────────────────────────────────────────────
console.log(`Break-even WR = ${(BE_WR*100).toFixed(1)}%\n`);
console.log('═══════════════════════════════════════════════════════════════════');
console.log(' BY recent_regime (5-day lookback)');
console.log('═══════════════════════════════════════════════════════════════════');
console.log('regime          | total · buy · sell · BUY split · SELL split');
console.log('───────────────────────────────────────────────────────────────────');
const regimes = [...new Set(trades.map(t => t.regime))].sort();
for (const r of regimes) {
  if (!r) continue;
  const all  = trades.filter(t => t.regime === r);
  const buy  = all.filter(t => t.trade === 'buy');
  const sell = all.filter(t => t.trade === 'sell');
  const ab = statsOf(all), bb = statsOf(buy), sb = statsOf(sell);
  console.log(`\n${r.padEnd(15)} all : ${fmt(ab)}`);
  console.log(`${' '.padEnd(15)} buy : ${fmt(bb)}`);
  console.log(`${' '.padEnd(15)} sell: ${fmt(sb)}`);
}
// Missing-regime trades (not enough lookback history at series start)
const empty = trades.filter(t => !t.regime);
if (empty.length > 0) {
  console.log(`\n${'(no history)'.padEnd(15)} : ${fmt(statsOf(empty))}`);
}

// ── BY days_since_trend ─────────────────────────────────────────────────────
console.log('\n═══════════════════════════════════════════════════════════════════');
console.log(' BY days_since_trend');
console.log('═══════════════════════════════════════════════════════════════════');
console.log('bucket  | trades · wins · losses · WR     · P&L');
console.log('───────────────────────────────────────────────────────────────────');

const buckets = {
  '1':       t => t.dst === '1',
  '2':       t => t.dst === '2',
  '3':       t => t.dst === '3',
  '4-5':     t => ['4','5'].includes(t.dst),
  '6-10':    t => ['6','7','8','9','10'].includes(t.dst),
  '(empty)': t => t.dst === ''
};

for (const [name, pred] of Object.entries(buckets)) {
  const subset = trades.filter(pred);
  if (subset.length === 0) continue;
  console.log(`${name.padEnd(7)} | ${fmt(statsOf(subset))}`);
}

// ── CROSS: recent_regime × days_since_trend (top combos with ≥30 trades) ───
console.log('\n═══════════════════════════════════════════════════════════════════');
console.log(' CROSS: recent_regime × days_since_trend (≥30 trades shown)');
console.log('═══════════════════════════════════════════════════════════════════');
const cross = {};
for (const t of trades) {
  if (!t.regime) continue;
  const dstBucket = t.dst === '1' ? '1' : t.dst === '2' ? '2' : t.dst === '3' ? '3' : t.dst === '' ? '(emp)' : '4+';
  const key = `${t.regime} | ${dstBucket}`;
  if (!cross[key]) cross[key] = [];
  cross[key].push(t);
}
const rows = Object.entries(cross)
  .map(([k, ts]) => ({ key: k, ...statsOf(ts) }))
  .filter(r => r.trades >= 30)
  .sort((a, b) => b.pnl - a.pnl);

console.log('combo                          · trades · wins · losses · WR     · P&L');
console.log('───────────────────────────────────────────────────────────────────────');
for (const r of rows) {
  console.log(`${r.key.padEnd(30)} · ${fmt({ trades: r.trades, w: r.w, l: r.l, wr: r.wr, pnl: r.pnl })}`);
}
