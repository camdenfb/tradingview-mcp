/**
 * Direction breakdown for committed strategy versions.
 * Splits v1.0 and v2.0 trades into "buy-only" and "sell-only" subsets and
 * computes WR + P&L for each, so we can see if either direction is profitable
 * on its own.
 */
import { readFileSync }  from 'fs';
import { fileURLToPath } from 'url';
import { dirname, join } from 'path';

const PROJECT_ROOT = dirname(fileURLToPath(import.meta.url));
const TP_USD = 40;
const SL_USD = 200;
const BE_WR  = SL_USD / (TP_USD + SL_USD);

function load(path) {
  const text  = readFileSync(path, 'utf8');
  const lines = text.trim().split(/\r?\n/);
  const head  = lines.shift().split(',');
  const I_TRADE  = head.indexOf('trade');
  const I_RESULT = head.indexOf('result');
  return lines.map(l => {
    const p = l.split(',');
    return { trade: p[I_TRADE], result: p[I_RESULT] };
  }).filter(r => r.trade);
}

function stats(rows, side) {
  const filtered = side === 'both' ? rows : rows.filter(r => r.trade === side);
  const wins   = filtered.filter(r => r.result === 'TP').length;
  const losses = filtered.filter(r => r.result === 'SL').length;
  const total  = wins + losses;
  const wr     = total > 0 ? wins / total : 0;
  const pnl    = wins * TP_USD - losses * SL_USD;
  return { trades: filtered.length, wins, losses, wr, pnl };
}

function fmt(s) {
  const wrPct  = (s.wr * 100).toFixed(1) + '%';
  const pnlStr = (s.pnl >= 0 ? '+$' : '-$') + Math.abs(s.pnl);
  const verdict = s.wr > BE_WR ? '✅ profitable' : s.wr === 0 ? '—' : '❌ losing';
  return `${String(s.trades).padStart(4)} trades · ${String(s.wins).padStart(3)} W · ${String(s.losses).padStart(3)} L · WR ${wrPct.padStart(6)} · P&L ${pnlStr.padStart(8)}  ${verdict}`;
}

const versions = [
  { name: 'v1.0', path: join(PROJECT_ROOT, 'backtests/3yr/s1_v1_0_backtest.csv') },
  { name: 'v2.0', path: join(PROJECT_ROOT, 'backtests/3yr/s1_v2_0_backtest.csv') }
];

console.log(`Break-even WR for 1:5 R:R = ${(BE_WR * 100).toFixed(1)}%`);
console.log('═══════════════════════════════════════════════════════════════════════════════════════════');

for (const v of versions) {
  const rows = load(v.path);
  const both = stats(rows, 'both');
  const buy  = stats(rows, 'buy');
  const sell = stats(rows, 'sell');

  console.log(`\n${v.name}`);
  console.log(`  Both:     ${fmt(both)}`);
  console.log(`  Buys:     ${fmt(buy)}`);
  console.log(`  Sells:    ${fmt(sell)}`);
}
console.log('\n═══════════════════════════════════════════════════════════════════════════════════════════');
