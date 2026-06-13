/**
 * Optimal-SL sweep for S1Next (using current variant: 14-day lookback + body cap).
 *
 * Uses the per-trade snapshot s1next_backtest.csv (which has tp_distance_pips
 * and reversal_pips for every trade). Sweeps candidate SL values and reports
 * what the P&L would have been at each.
 *
 * For each TP trade with reversal > new_SL: flips to loss (capped at new_SL pips).
 * For each existing SL trade: loss magnitude scales to new_SL_pips * $0.10.
 *
 * The TP earnings are variable per trade — each TP earns tp_distance_pips * $0.10.
 */
import { readFileSync }  from 'fs';
import { fileURLToPath } from 'url';
import { dirname, join } from 'path';

// Default = v1.0; can override with first CLI arg (e.g. s1next_v1_1_backtest.csv)
const PATH = join(dirname(fileURLToPath(import.meta.url)), process.argv[2] || 'backtests/3yr/s1next_v1_0_backtest.csv');
console.log(`Reading: ${PATH}\n`);
const PIP_VALUE_0_1_LOT = 0.10;

const text = readFileSync(PATH, 'utf8').trim().split(/\r?\n/);
const head = text.shift().split(',');
const I = n => head.indexOf(n);

const trades = text.map(l => {
  const p = l.split(',');
  return {
    trade:    p[I('trade')],
    tpPips:   p[I('tp_distance_pips')] === '' ? null : Number(p[I('tp_distance_pips')]),
    reversal: p[I('reversal_pips')] === '' ? null : Number(p[I('reversal_pips')]),
    result:   p[I('result')]
  };
}).filter(t => t.trade);

const tps = trades.filter(t => t.result === 'TP');
const sls = trades.filter(t => t.result === 'SL');

// ── Reversal distribution among winners ────────────────────────────────────
const revs = tps.map(t => t.reversal).sort((a, b) => a - b);
const pct = (a, p) => a[Math.floor(a.length * p)];

console.log('────────────────────────────────────────────────────────');
console.log('REVERSAL DISTRIBUTION (TP trades only, pips)');
console.log('────────────────────────────────────────────────────────');
console.log(`Total TPs:   ${tps.length}`);
console.log(`Min:         ${revs[0]}`);
console.log(`P25:         ${pct(revs, 0.25)}`);
console.log(`Median:      ${pct(revs, 0.5)}`);
console.log(`P75:         ${pct(revs, 0.75)}`);
console.log(`P90:         ${pct(revs, 0.9)}`);
console.log(`P95:         ${pct(revs, 0.95)}`);
console.log(`P99:         ${pct(revs, 0.99)}`);
console.log(`Max:         ${revs[revs.length - 1]}`);
console.log(`Mean:        ${Math.round(revs.reduce((a, b) => a + b, 0) / revs.length)}`);

// ── TP distance distribution ───────────────────────────────────────────────
const tpDists = tps.map(t => t.tpPips).sort((a, b) => a - b);
console.log('\nTP DISTANCE DISTRIBUTION (TP trades only, pips)');
console.log('────────────────────────────────────────────────────────');
console.log(`Median: ${pct(tpDists, 0.5)} · P75: ${pct(tpDists, 0.75)} · P90: ${pct(tpDists, 0.9)} · Mean: ${Math.round(tpDists.reduce((a, b) => a + b, 0) / tpDists.length)}`);

// ── SL sweep ───────────────────────────────────────────────────────────────
console.log('\n────────────────────────────────────────────────────────');
console.log('SL SWEEP — net P&L at each candidate SL');
console.log('────────────────────────────────────────────────────────');
console.log('SL    | preserved · flipped · new_losses · WR     · P&L');

const candidates = [400, 600, 800, 1000, 1200, 1400, 1500, 1600, 1700, 1800, 1900, 2000];
let best = { pnl: -Infinity };
for (const newSL of candidates) {
  // TP trades: preserved if reversal_pips ≤ newSL
  const preserved = tps.filter(t => t.reversal <= newSL);
  const flipped   = tps.length - preserved.length;
  const newLossCount = sls.length + flipped;

  // P&L
  const tpEarnings = preserved.reduce((sum, t) => sum + t.tpPips * PIP_VALUE_0_1_LOT, 0);
  const slLosses = newLossCount * newSL * PIP_VALUE_0_1_LOT;
  const pnl = tpEarnings - slLosses;

  const wr = (preserved.length + newLossCount > 0)
    ? (preserved.length / (preserved.length + newLossCount) * 100).toFixed(1) + '%'
    : 'n/a';
  const pnlStr = (pnl >= 0 ? '+$' : '-$') + Math.abs(pnl).toFixed(0);
  console.log(`${String(newSL).padStart(4)}  |   ${String(preserved.length).padStart(3)}    ·   ${String(flipped).padStart(3)}   ·    ${String(newLossCount).padStart(3)}    · ${wr.padStart(6)} · ${pnlStr.padStart(8)}`);

  if (pnl > best.pnl) best = { sl: newSL, pnl, preserved: preserved.length, flipped, newLossCount, wr };
}

console.log('────────────────────────────────────────────────────────');
console.log(`\n🏆 OPTIMAL SL = ${best.sl} pips`);
console.log(`   P&L: ${best.pnl >= 0 ? '+$' : '-$'}${Math.abs(best.pnl).toFixed(0)} (vs current 2000-SL: ${trades.filter(t => t.result === 'TP').reduce((s, t) => s + t.tpPips * PIP_VALUE_0_1_LOT, 0) - sls.length * 2000 * PIP_VALUE_0_1_LOT} = baseline)`);
console.log(`   Preserved wins: ${best.preserved}  ·  Total losses: ${best.newLossCount}  ·  WR: ${best.wr}`);
