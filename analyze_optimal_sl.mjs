/**
 * Optimal-SL analysis (S1 v1.0 baseline).
 *
 * Re-runs the v1.0 strategy logic in-memory to collect, for every winning
 * trade, its reversal_pips (max adverse excursion before TP). Then sweeps
 * candidate SL values and reports:
 *   - For SL = X: how many original wins survive (reversal ≤ X)
 *   - How many original wins flip to losses (reversal > X)
 *   - Resulting net P&L at 0.1 lot
 *
 * Assumption: changing SL doesn't change which BO signals fire (those depend
 * on price action, not on SL). It only changes the outcome of each trade.
 */
import { fileURLToPath } from 'url';
import { dirname, join } from 'path';
import { loadOhlcvCsv, groupByTradingDay, isWeekday, utcHour } from './lib/data.mjs';
import { simulateTrade }                                       from './lib/simulator.mjs';

const PROJECT_ROOT = dirname(fileURLToPath(import.meta.url));
const CSV_PATH     = join(PROJECT_ROOT, 'OANDA_XAUUSD, 60.csv');

const TP_PIPS = 400;
const SL_PIPS = 2000;           // v1.0 baseline SL — used for the initial pass
const PIP     = 0.01;
const TP_MOVE = TP_PIPS * PIP;
const SL_MOVE = SL_PIPS * PIP;
const PIP_VALUE_PER_0_1_LOT = 0.10;  // $0.10 per pip at 0.1 lot
const TP_USD  = TP_PIPS * PIP_VALUE_PER_0_1_LOT; // $40

const BT_START = '2023-05-01';
const BT_END   = '2026-05-22';

// ── Load + group ────────────────────────────────────────────────────────────
const bars     = loadOhlcvCsv(CSV_PATH);
const dayMap   = groupByTradingDay(bars);
const allDates = [...dayMap.keys()].sort();
const btDates  = allDates.filter(d => d >= BT_START && d <= BT_END && isWeekday(d));

// ── Run v1.0 strategy, collect every trade with its reversal ────────────────
const trades = []; // { result, reversal_pips }

for (const day of btDates) {
  const prevIdx = allDates.indexOf(day) - 1;
  if (prevIdx < 0) continue;
  const prevBars  = dayMap.get(allDates[prevIdx]) || [];
  const todayBars = dayMap.get(day) || [];
  if (!prevBars.length || !todayBars.length) continue;

  const todayMidnight = todayBars.find(b => utcHour(b.time) === 0);
  const levelBars     = todayMidnight ? [...prevBars, todayMidnight] : prevBars;
  const res = Math.max(...levelBars.map(b => Math.max(b.open, b.close)));
  const sup = Math.min(...levelBars.map(b => Math.min(b.open, b.close)));

  let boCount = 0, firstDir = null;
  for (const bar of todayBars) {
    const bHigh = Math.max(bar.open, bar.close);
    const bLow  = Math.min(bar.open, bar.close);
    if (bHigh - bLow < 0.005) continue;
    const mid = (bHigh + bLow) / 2;
    let dir = null;
    if      (mid > res) dir = 'long';
    else if (mid < sup) dir = 'short';
    if (!dir) continue;
    if (boCount >= 2) break;
    if (boCount === 1 && dir === firstDir) continue;
    boCount++;
    if (boCount === 1) firstDir = dir;

    const globalIdx = bars.findIndex(b => b.time === bar.time);
    const entryGIdx = globalIdx + 1;
    if (entryGIdx >= bars.length) continue;
    const entryPrice = bars[entryGIdx].open;
    const sim = simulateTrade(bars, entryGIdx, dir, entryPrice, TP_MOVE, SL_MOVE, PIP);
    trades.push({ result: sim.result, reversal_pips: sim.reversal_pips });
  }
}

const wins   = trades.filter(t => t.result === 'TP');
const losses = trades.filter(t => t.result === 'SL');
const open   = trades.filter(t => t.result === 'OPEN');

// ── Reversal distribution among winners ─────────────────────────────────────
const reversals = wins.map(w => w.reversal_pips).sort((a, b) => a - b);
const pct = p => reversals[Math.floor(reversals.length * p)];

console.log('────────────────────────────────────────────────────────');
console.log('REVERSAL DISTRIBUTION (winning trades only, in pips)');
console.log('────────────────────────────────────────────────────────');
console.log(`Total wins:  ${wins.length}`);
console.log(`Min:         ${reversals[0]}`);
console.log(`P25:         ${pct(0.25)}`);
console.log(`Median:      ${pct(0.5)}`);
console.log(`P75:         ${pct(0.75)}`);
console.log(`P90:         ${pct(0.9)}`);
console.log(`P95:         ${pct(0.95)}`);
console.log(`P99:         ${pct(0.99)}`);
console.log(`Max:         ${reversals[reversals.length - 1]}`);
console.log(`Mean:        ${Math.round(reversals.reduce((a, b) => a + b, 0) / reversals.length)}`);

// ── SL sweep ────────────────────────────────────────────────────────────────
console.log('\n────────────────────────────────────────────────────────');
console.log('SL SWEEP — P&L at each candidate SL (TP fixed at 400 pips)');
console.log('────────────────────────────────────────────────────────');
console.log('SL_pips  R:R    win_rate  wins  losses  flipped  net_P&L_0.1lot  beWR');

// Wider survey + fine grid around the 1600-1800 hunch range
const candidates = [
  200, 400, 600, 800, 1000, 1200, 1400,
  1500, 1550, 1600, 1650, 1700, 1750, 1800, 1850, 1900, 1950, 2000,
  2200, 2500, 3000
];
let best = { pnl: -Infinity };

for (const newSL of candidates) {
  const survivingWins = wins.filter(w => w.reversal_pips <= newSL).length;
  const flipped       = wins.length - survivingWins;
  const newLosses     = losses.length + flipped;
  const totalSettled  = survivingWins + newLosses;
  const slUsd         = newSL * PIP_VALUE_PER_0_1_LOT;
  const pnl           = survivingWins * TP_USD - newLosses * slUsd;
  const wr            = totalSettled > 0 ? (survivingWins / totalSettled * 100).toFixed(1) : 'n/a';
  const beWR          = (newSL / (TP_PIPS + newSL) * 100).toFixed(1);
  const rr            = `1:${(newSL / TP_PIPS).toFixed(2)}`;
  const pnlStr        = (pnl >= 0 ? '+$' : '-$') + Math.abs(pnl).toFixed(0);

  console.log(`${String(newSL).padStart(7)}  ${rr.padEnd(6)} ${wr.padStart(6)}%   ${String(survivingWins).padStart(4)}  ${String(newLosses).padStart(6)}  ${String(flipped).padStart(7)}  ${pnlStr.padStart(12)}   ${beWR}%`);

  if (pnl > best.pnl) best = { sl: newSL, pnl, wins: survivingWins, losses: newLosses, flipped, wr, beWR, rr };
}

console.log('────────────────────────────────────────────────────────');
console.log(`\n🏆  OPTIMAL SL = ${best.sl} pips`);
console.log(`    P&L:        ${best.pnl >= 0 ? '+$' : '-$'}${Math.abs(best.pnl).toFixed(0)} per 0.1 lot`);
console.log(`    Win rate:   ${best.wr}%  (vs ${best.beWR}% break-even at R:R=${best.rr})`);
console.log(`    Wins:       ${best.wins}  (lost ${best.flipped} prior wins to tighter SL)`);
console.log(`    Losses:     ${best.losses}`);
