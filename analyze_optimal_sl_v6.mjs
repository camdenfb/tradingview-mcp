/**
 * Optimal-SL sweep for S1 v6.0 (body cap + Tue/Fri).
 * Fixed TP=400 pips; SL sweep based on reversal_pips from each TP trade.
 */
import { readFileSync }  from 'fs';
import { fileURLToPath } from 'url';
import { dirname, join } from 'path';

const PATH = join(dirname(fileURLToPath(import.meta.url)), 'backtests/3yr/s1_v6_0_backtest.csv');
const TP_USD = 40;
const PIP_VALUE_0_1_LOT = 0.10;

const text = readFileSync(PATH, 'utf8').trim().split(/\r?\n/);
const head = text.shift().split(',');
const I = n => head.indexOf(n);

const trades = text.map(l => {
  const p = l.split(',');
  return {
    trade:    p[I('trade')],
    reversal: p[I('reversal_pips')] === '' ? null : Number(p[I('reversal_pips')]),
    result:   p[I('result')]
  };
}).filter(t => t.trade);

const tps = trades.filter(t => t.result === 'TP');
const sls = trades.filter(t => t.result === 'SL');

// Reversal distribution
const revs = tps.map(t => t.reversal).sort((a, b) => a - b);
const pct  = (a, p) => a[Math.floor(a.length * p)];

console.log(`v6.0: ${trades.length} trades  (${tps.length} TPs, ${sls.length} SLs)\n`);
console.log('REVERSAL DISTRIBUTION (TPs only, pips)');
console.log(`Min: ${revs[0]} · P25: ${pct(revs,.25)} · Median: ${pct(revs,.5)} · P75: ${pct(revs,.75)} · P90: ${pct(revs,.9)} · P95: ${pct(revs,.95)} · P99: ${pct(revs,.99)} · Max: ${revs[revs.length-1]} · Mean: ${Math.round(revs.reduce((a,b)=>a+b,0)/revs.length)}`);

// SL sweep
console.log('\nSL SWEEP (TP fixed at 400 pips, $40/win)');
console.log('SL    | preserved · flipped · new_losses · WR     · BE-WR  · P&L');
console.log('───────────────────────────────────────────────────────────────────');
const candidates = [400, 600, 800, 1000, 1200, 1400, 1500, 1600, 1700, 1750, 1800, 1850, 1900, 1950, 2000];
let best = { pnl: -Infinity };
for (const newSL of candidates) {
  const preserved = tps.filter(t => t.reversal <= newSL).length;
  const flipped   = tps.length - preserved;
  const newLossCount = sls.length + flipped;
  const slUsd = newSL * PIP_VALUE_0_1_LOT;
  const pnl   = preserved * TP_USD - newLossCount * slUsd;
  const wr    = preserved / (preserved + newLossCount);
  const beWR  = newSL / (400 + newSL);
  const wrStr = (wr*100).toFixed(1) + '%';
  const beStr = (beWR*100).toFixed(1) + '%';
  const pnlStr = (pnl >= 0 ? '+$' : '-$') + Math.abs(pnl).toFixed(0);
  const mark = pnl > best.pnl ? '🏆' : '  ';
  console.log(`${String(newSL).padStart(4)}  |   ${String(preserved).padStart(3)}    ·   ${String(flipped).padStart(3)}   ·    ${String(newLossCount).padStart(3)}    · ${wrStr.padStart(6)} · ${beStr.padStart(6)} · ${pnlStr.padStart(8)}  ${mark}`);
  if (pnl > best.pnl) best = { sl: newSL, pnl, preserved, flipped, newLossCount, wr };
}
console.log('───────────────────────────────────────────────────────────────────');
console.log(`\n🏆 Optimal SL = ${best.sl} pips → P&L ${best.pnl >= 0 ? '+$' : '-$'}${Math.abs(best.pnl).toFixed(0)}  vs current SL=2000 P&L (already shown)`);
