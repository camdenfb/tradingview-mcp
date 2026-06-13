/**
 * Day-of-week analysis for S1Next v1.0 baseline.
 * Reads s1next_v1_0_backtest.csv (variable TP / fixed SL=2000).
 */
import { readFileSync }  from 'fs';
import { fileURLToPath } from 'url';
import { dirname, join } from 'path';

// Default = v1.0; override with first CLI arg
const PATH = join(dirname(fileURLToPath(import.meta.url)), process.argv[2] || 'backtests/3yr/s1next_v1_0_backtest.csv');
console.log(`Reading: ${PATH}\n`);
const text = readFileSync(PATH, 'utf8').trim().split(/\r?\n/);
const head = text.shift().split(',');
const I = n => head.indexOf(n);

const PIP_VALUE_0_1_LOT = 0.10;
const SL_USD = 2000 * PIP_VALUE_0_1_LOT;   // $200

const trades = text.map(l => {
  const p = l.split(',');
  return {
    dow:    p[I('day_of_week')],
    trade:  p[I('trade')],
    tpPips: p[I('tp_distance_pips')] === '' ? null : Number(p[I('tp_distance_pips')]),
    result: p[I('result')]
  };
}).filter(t => t.trade);

const DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri'];

console.log(`S1Next v1.0 baseline: ${trades.length} trades\n`);
console.log('Day | Trades · Wins · Losses · WR     · Avg TP · P&L');
console.log('────────────────────────────────────────────────────────');

let tot = { trades: 0, w: 0, l: 0, pnl: 0 };

for (const d of DAYS) {
  const dayRows = trades.filter(t => t.dow === d);
  if (dayRows.length === 0) continue;
  const wins = dayRows.filter(t => t.result === 'TP');
  const losses = dayRows.filter(t => t.result === 'SL');
  const winCount = wins.length, lossCount = losses.length;
  const settled = winCount + lossCount;
  const wr = settled > 0 ? winCount / settled : 0;
  const avgTpPips = wins.length > 0
    ? Math.round(wins.reduce((s, w) => s + w.tpPips, 0) / wins.length)
    : 0;
  const tpEarnings = wins.reduce((s, w) => s + w.tpPips * PIP_VALUE_0_1_LOT, 0);
  const slLosses = lossCount * SL_USD;
  const pnl = tpEarnings - slLosses;

  const wrStr = (wr * 100).toFixed(1) + '%';
  const pnlStr = (pnl >= 0 ? '+$' : '-$') + Math.abs(pnl).toFixed(0);
  const mark = pnl > 0 && wr >= 0.7 ? '🟢' : pnl < 0 ? '🔴' : '  ';

  console.log(`${d} |   ${String(dayRows.length).padStart(3)}    ·  ${String(winCount).padStart(3)}  ·    ${String(lossCount).padStart(3)} · ${wrStr.padStart(6)} · ${String(avgTpPips).padStart(4)}p · ${pnlStr.padStart(8)} ${mark}`);

  tot.trades += dayRows.length;
  tot.w += winCount;
  tot.l += lossCount;
  tot.pnl += pnl;
}

const totWr = tot.w / (tot.w + tot.l);
console.log('────────────────────────────────────────────────────────');
console.log(`Tot |   ${String(tot.trades).padStart(3)}    ·  ${String(tot.w).padStart(3)} ·    ${String(tot.l).padStart(3)} · ${(totWr * 100).toFixed(1) + '%'}  ·       · ${(tot.pnl >= 0 ? '+$' : '-$') + Math.abs(tot.pnl).toFixed(0)}`);

// Also split by direction within each day
console.log('\n\nBY DAY × DIRECTION');
console.log('Day | Dir  · Trades · Wins · Losses · WR     · P&L');
console.log('────────────────────────────────────────────────────');
for (const d of DAYS) {
  for (const side of ['buy', 'sell']) {
    const subset = trades.filter(t => t.dow === d && t.trade === side);
    if (subset.length === 0) continue;
    const wins = subset.filter(t => t.result === 'TP');
    const losses = subset.filter(t => t.result === 'SL');
    const wr = wins.length / (wins.length + losses.length);
    const tpEarnings = wins.reduce((s, w) => s + w.tpPips * PIP_VALUE_0_1_LOT, 0);
    const pnl = tpEarnings - losses.length * SL_USD;
    const wrStr = (wr * 100).toFixed(1) + '%';
    const pnlStr = (pnl >= 0 ? '+$' : '-$') + Math.abs(pnl).toFixed(0);
    const mark = pnl > 0 && wr >= 0.7 ? '🟢' : pnl < -100 ? '🔴' : '  ';
    console.log(`${d} | ${side.padEnd(4)} ·   ${String(subset.length).padStart(3)}    ·  ${String(wins.length).padStart(3)} ·    ${String(losses.length).padStart(3)} · ${wrStr.padStart(6)} · ${pnlStr.padStart(7)} ${mark}`);
  }
}
