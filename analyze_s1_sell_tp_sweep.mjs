/**
 * S1 sell-side TP sweep.
 * For each S1 short BO trade (fixed mechanical TP), re-simulate with several
 * candidate TP values to find the hit-rate vs distance curve.
 *
 * SL fixed at 2000 pips for all variants.
 */
import { fileURLToPath } from 'url';
import { dirname, join } from 'path';
import { loadOhlcvCsv, groupByTradingDay, isWeekday, utcHour } from './lib/data.mjs';
import { simulateTrade } from './lib/simulator.mjs';

const PROJECT_ROOT = dirname(fileURLToPath(import.meta.url));
const CSV_PATH     = join(PROJECT_ROOT, 'OANDA_XAUUSD, 60.csv');

const PIP = 0.01;
const SL_PIPS = 2000;
const SL_MOVE = SL_PIPS * PIP;
const PIP_VALUE_0_1_LOT = 0.10;

const BT_START = '2023-05-01';
const BT_END   = '2026-05-22';

const TP_CANDIDATES = [400, 500, 600, 700, 800, 1000, 1200, 1500, 2000];

const bars     = loadOhlcvCsv(CSV_PATH);
const dayMap   = groupByTradingDay(bars);
const allDates = [...dayMap.keys()].sort();
const btDates  = allDates.filter(d => d >= BT_START && d <= BT_END && isWeekday(d));

// Re-run S1 sell BO detection and collect each sell trade's entry index
const sells = [];   // each: { entryIdx, entryPrice }

for (const day of btDates) {
  const prevIdx = allDates.indexOf(day) - 1;
  if (prevIdx < 0) continue;
  const prevBars = dayMap.get(allDates[prevIdx]) || [];
  const todayBars = dayMap.get(day) || [];
  if (!prevBars.length || !todayBars.length) continue;

  const todayMidnight = todayBars.find(b => utcHour(b.time) === 0);
  const levelBars = todayMidnight ? [...prevBars, todayMidnight] : prevBars;
  const sup = Math.min(...levelBars.map(b => Math.min(b.open, b.close)));

  let firstSellTaken = false;
  for (const bar of todayBars) {
    if (firstSellTaken) break;
    const bHigh = Math.max(bar.open, bar.close);
    const bLow  = Math.min(bar.open, bar.close);
    if (bHigh - bLow < 0.005) continue;
    const mid = (bHigh + bLow) / 2;
    if (mid >= sup) continue;   // only sells (mid < sup)

    const gi = bars.findIndex(b => b.time === bar.time);
    const ei = gi + 1;
    if (ei >= bars.length) continue;
    sells.push({ entryIdx: ei, entryPrice: bars[ei].open });
    firstSellTaken = true;
  }
}

console.log(`Found ${sells.length} S1 short BOs over ${btDates.length} trading days\n`);

// Sweep each candidate TP
console.log('TP (pips) | R:R   · TP hits · SL hits · Open/none · WR     · BE-WR · P&L');
console.log('───────────────────────────────────────────────────────────────────────────');
for (const tpPips of TP_CANDIDATES) {
  const tpMove = tpPips * PIP;
  const tpUsd = tpPips * PIP_VALUE_0_1_LOT;
  const slUsd = SL_PIPS * PIP_VALUE_0_1_LOT;
  const beWR  = SL_PIPS / (tpPips + SL_PIPS);
  let tps = 0, sls = 0, opens = 0;
  for (const s of sells) {
    const sim = simulateTrade(bars, s.entryIdx, 'short', s.entryPrice, tpMove, SL_MOVE, PIP);
    if (sim.result === 'TP') tps++;
    else if (sim.result === 'SL') sls++;
    else opens++;
  }
  const settled = tps + sls;
  const wr = settled > 0 ? tps / settled : 0;
  const pnl = tps * tpUsd - sls * slUsd;
  const rrStr = `1:${(SL_PIPS / tpPips).toFixed(2)}`;
  const pnlStr = (pnl >= 0 ? '+$' : '-$') + Math.abs(pnl).toFixed(0);
  const mark = wr > beWR ? '🟢' : '🔴';
  console.log(`${String(tpPips).padStart(7)}   | ${rrStr.padEnd(6)} ·   ${String(tps).padStart(3)}    ·   ${String(sls).padStart(3)}    ·    ${String(opens).padStart(2)}      · ${(wr*100).toFixed(1).padStart(5)}% · ${(beWR*100).toFixed(1).padStart(5)}% · ${pnlStr.padStart(8)} ${mark}`);
}
