/**
 * Two-part analysis of optimal SL for "fast" trades.
 *   1. Reversal distribution of fast (≤2h) winning trades — what's the
 *      tightest SL that wouldn't kill any of them?
 *   2. SL sweep WITH a 2-hour time-stop rule layered on top — i.e., if a
 *      trade hasn't hit TP/SL within 2 H1 bars, exit at market.
 */
import { fileURLToPath } from 'url';
import { dirname, join } from 'path';
import { loadOhlcvCsv, groupByTradingDay, isWeekday, utcHour } from './lib/data.mjs';

const PROJECT_ROOT = dirname(fileURLToPath(import.meta.url));
const CSV_PATH     = join(PROJECT_ROOT, 'OANDA_XAUUSD, 60.csv');
const TP_PIPS = 400, SL_PIPS = 2000, PIP = 0.01;
const TP_MOVE = TP_PIPS * PIP;
const PIP_VALUE_0_1_LOT = 0.10;          // $0.10 per pip at 0.1 lot
const TP_USD = TP_PIPS * PIP_VALUE_0_1_LOT;

const TIME_STOP_BARS = 2;                // close at the end of bar entryIdx + 2 if no TP/SL yet
const BT_START = '2023-05-01';
const BT_END   = '2026-05-22';

// ── Load + group ────────────────────────────────────────────────────────────
const bars = loadOhlcvCsv(CSV_PATH);
const dayMap = groupByTradingDay(bars);
const allDates = [...dayMap.keys()].sort();
const btDates = allDates.filter(d => d >= BT_START && d <= BT_END && isWeekday(d));

/**
 * Simulate v1.0 with the standard SL=2000, returning each trade's outcome.
 * For each trade we also record duration_bars (how long TP took) so we can
 * later split fast vs slow.
 */
function runBaseline() {
  const trades = [];
  for (const day of btDates) {
    const prevIdx = allDates.indexOf(day) - 1;
    if (prevIdx < 0) continue;
    const prevBars = dayMap.get(allDates[prevIdx]) || [];
    const todayBars = dayMap.get(day) || [];
    if (!prevBars.length || !todayBars.length) continue;

    const todayMidnight = todayBars.find(b => utcHour(b.time) === 0);
    const levelBars = todayMidnight ? [...prevBars, todayMidnight] : prevBars;
    const res = Math.max(...levelBars.map(b => Math.max(b.open, b.close)));
    const sup = Math.min(...levelBars.map(b => Math.min(b.open, b.close)));

    let boCount = 0, firstDir = null;
    for (const bar of todayBars) {
      const bHigh = Math.max(bar.open, bar.close);
      const bLow  = Math.min(bar.open, bar.close);
      if (bHigh - bLow < 0.005) continue;
      const mid = (bHigh + bLow) / 2;
      let dir = null;
      if (mid > res) dir = 'long';
      else if (mid < sup) dir = 'short';
      if (!dir) continue;
      if (boCount >= 2) break;
      if (boCount === 1 && dir === firstDir) continue;
      boCount++;
      if (boCount === 1) firstDir = dir;

      const gi = bars.findIndex(b => b.time === bar.time);
      const ei = gi + 1;
      if (ei >= bars.length) continue;
      const entryPrice = bars[ei].open;
      const tpPrice = dir === 'long' ? entryPrice + TP_MOVE : entryPrice - TP_MOVE;
      const slPrice = dir === 'long' ? entryPrice - SL_PIPS * PIP : entryPrice + SL_PIPS * PIP;

      let mae = 0, result = 'OPEN', duration = null;
      for (let j = ei; j < bars.length; j++) {
        const tb = bars[j];
        const adv = dir === 'long' ? Math.max(0, entryPrice - tb.low) : Math.max(0, tb.high - entryPrice);
        if (adv > mae) mae = adv;
        const slHit = dir === 'long' ? tb.low  <= slPrice : tb.high >= slPrice;
        const tpHit = dir === 'long' ? tb.high >= tpPrice : tb.low  <= tpPrice;
        if (slHit) { result = 'SL'; duration = j - ei; break; }
        if (tpHit) { result = 'TP'; duration = j - ei; break; }
      }

      trades.push({ result, duration, reversal_pips: Math.round(mae / PIP), dir, entryPrice, entryIdx: ei });
    }
  }
  return trades;
}

const baseline = runBaseline();
const wins = baseline.filter(t => t.result === 'TP');
const losses = baseline.filter(t => t.result === 'SL');
const fastWins = wins.filter(t => t.duration <= TIME_STOP_BARS);
const slowWins = wins.filter(t => t.duration >  TIME_STOP_BARS);

// ── Part 1: reversal distribution of fast wins ─────────────────────────────
const fastRev = fastWins.map(w => w.reversal_pips).sort((a, b) => a - b);
const pct = (a, p) => a[Math.floor(a.length * p)];
console.log('────────────────────────────────────────────────────────');
console.log('Part 1 — Reversal distribution of FAST wins (≤2h)');
console.log('────────────────────────────────────────────────────────');
console.log(`Fast wins: ${fastWins.length}`);
console.log(`Median: ${pct(fastRev, 0.5)} · P75: ${pct(fastRev, 0.75)} · P90: ${pct(fastRev, 0.9)} · P95: ${pct(fastRev, 0.95)} · P99: ${pct(fastRev, 0.99)} · Max: ${fastRev[fastRev.length-1]}`);
console.log(`Mean: ${Math.round(fastRev.reduce((a,b)=>a+b,0) / fastRev.length)}`);
console.log(`Zero-reversal count: ${fastRev.filter(v => v === 0).length} (${(fastRev.filter(v=>v===0).length/fastRev.length*100).toFixed(0)}%)`);

// What SL would catch all fast wins?
const tightestPreservingAll = fastRev[fastRev.length - 1];
console.log(`\nTightest SL that preserves ALL fast wins: ${tightestPreservingAll} pips`);
console.log(`SL preserving P95 of fast wins:           ${pct(fastRev, 0.95)} pips`);
console.log(`SL preserving P99 of fast wins:           ${pct(fastRev, 0.99)} pips`);

// ── Part 2: SL sweep WITH a 2-hour time-stop ───────────────────────────────
// With a time-stop, if a trade doesn't hit TP or SL within 2 H1 bars, it's
// closed at market (i.e., close of bar entryIdx + TIME_STOP_BARS). Result is
// either TP, SL, or TIME-flat (with P&L = close - entry × direction × pip-value).
//
// We sweep candidate SL values and recompute outcomes. For each TP trade in
// baseline we know its reversal_pips and duration; for losses we just know it
// hit the 2000 SL within its actual duration. To re-simulate with a NEW SL
// AND a time-stop, we need to walk the bars again per trade.

function simulateWithStop(t, slPips) {
  const slMove = slPips * PIP;
  const tpPrice = t.dir === 'long' ? t.entryPrice + TP_MOVE : t.entryPrice - TP_MOVE;
  const slPrice = t.dir === 'long' ? t.entryPrice - slMove  : t.entryPrice + slMove;
  for (let j = t.entryIdx; j < Math.min(t.entryIdx + TIME_STOP_BARS + 1, bars.length); j++) {
    const tb = bars[j];
    const slHit = t.dir === 'long' ? tb.low  <= slPrice : tb.high >= slPrice;
    const tpHit = t.dir === 'long' ? tb.high >= tpPrice : tb.low  <= tpPrice;
    if (slHit) return { result: 'SL', exitPrice: slPrice };
    if (tpHit) return { result: 'TP', exitPrice: tpPrice };
  }
  // Time-stop: close at end of the (entryIdx + TIME_STOP_BARS) bar
  const closeIdx = Math.min(t.entryIdx + TIME_STOP_BARS, bars.length - 1);
  const exitPrice = bars[closeIdx].close;
  return { result: 'TIME', exitPrice };
}

function pnlOfTrade(t, sim) {
  const move = t.dir === 'long' ? (sim.exitPrice - t.entryPrice) : (t.entryPrice - sim.exitPrice);
  return move * 100 * PIP_VALUE_0_1_LOT;  // 100 oz/lot × $0.10/pip ... wait
  // Actually: 1 lot = 100 oz; pip_value = $1/pip per lot; at 0.1 lot = $0.10/pip.
  // move in price = X dollars. Pips = X / PIP = X / 0.01 = X * 100. P&L = pips * $0.10
}

// Recompute pnl using pips
function pnlPips(t, sim) {
  const movePrice = t.dir === 'long' ? (sim.exitPrice - t.entryPrice) : (t.entryPrice - sim.exitPrice);
  const pips = movePrice / PIP;
  return pips * PIP_VALUE_0_1_LOT;  // $ at 0.1 lot
}

const candidates = [200, 400, 600, 800, 1000, 1200, 1400, 1600, 1800, 2000, 2500, 3000];

console.log('\n────────────────────────────────────────────────────────');
console.log('Part 2 — SL sweep with 2-hour TIME-STOP applied to all trades');
console.log('────────────────────────────────────────────────────────');
console.log('SL    R:R     TP   · SL   · TIME · TP_WR  · net_P&L_0.1lot');
for (const sl of candidates) {
  const results = baseline.map(t => simulateWithStop(t, sl));
  const tpN   = results.filter(r => r.result === 'TP').length;
  const slN   = results.filter(r => r.result === 'SL').length;
  const timeN = results.filter(r => r.result === 'TIME').length;
  let pnl = 0;
  for (let i = 0; i < baseline.length; i++) pnl += pnlPips(baseline[i], results[i]);
  const settled = tpN + slN;
  const wr = settled > 0 ? (tpN / settled * 100).toFixed(1) : 'n/a';
  const rr = `1:${(sl / TP_PIPS).toFixed(2)}`;
  console.log(`${String(sl).padStart(5)} ${rr.padEnd(6)} ${String(tpN).padStart(4)} · ${String(slN).padStart(4)} · ${String(timeN).padStart(4)} · ${wr.padStart(5)}% · ${(pnl >= 0 ? '+$' : '-$') + Math.abs(pnl).toFixed(0)}`);
}
console.log('────────────────────────────────────────────────────────');
console.log(`\nBaseline v1.0 (no time-stop, SL=2000): wins=${wins.length}, losses=${losses.length}, P&L=-$800`);
