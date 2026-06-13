/**
 * Validation viz for S1Next v1.0 baseline (14-day lookback, no body cap).
 * Charts the last full trading week (Mon-Fri 2026-05-18 → 2026-05-22).
 *
 * Draws:
 *   • Yesterday's body R (red) and S (cyan) — same as S1
 *   • BO candle:  black arrow at wick + "BO Npips" label showing body size
 *   • Skip reason (gray italic) if BO was filtered out:
 *       - "no level"      → no unbreached daily body found in 14d
 *       - "too close"     → unbreached level < 400 pips from entry
 *       - "too far"       → level > (2000 − bo_body) pips from entry
 *   • Entry arrow (black) + "BUY/SELL @ price" label
 *   • TP target: purple horizontal line at the unbreached level + label
 *               "TP target Npips"
 *   • Exit: pink "✓TP" or purple "✗SL" label + dashed connecting line
 */
import { fileURLToPath } from 'url';
import { dirname, join } from 'path';
import { loadOhlcvCsv, groupByTradingDay, isWeekday, utcHour, dow, isoStr } from './lib/data.mjs';
import { simulateTrade }                                                    from './lib/simulator.mjs';
import { drawShapesBatch, clearAll }                                        from './src/core/drawing.js';

const PROJECT_ROOT = dirname(fileURLToPath(import.meta.url));
const CSV_PATH     = join(PROJECT_ROOT, 'OANDA_XAUUSD, 60.csv');

const SL_PIPS = 2000, PIP = 0.01;
const SL_MOVE = SL_PIPS * PIP;
const TP_LOOKBACK_DAYS     = 14;
const TP_MIN_DISTANCE_PIPS = 400;
const TP_MAX_DISTANCE_PIPS = 2000;

const VIZ_START = '2026-05-04';
const VIZ_END   = '2026-05-07';

// ── Colors ──────────────────────────────────────────────────────────────────
const COLOR_R       = '#FF6B6B';   // resistance (red)
const COLOR_S       = '#4ECDC4';   // support (cyan)
const COLOR_MARKER  = '#000000';   // BO + buy/sell labels (black)
const COLOR_TP_LINE = '#9C27B0';   // TP target horizontal line (purple)
const COLOR_TP_EXIT = '#FF1493';   // ✓TP label (pink)
const COLOR_SL_EXIT = '#9C27B0';   // ✗SL label (purple)
const COLOR_SKIP    = '#888888';   // skip reason annotations (gray)
const Z             = 'top';

// ── Load + group ────────────────────────────────────────────────────────────
const bars     = loadOhlcvCsv(CSV_PATH);
const dayMap   = groupByTradingDay(bars);
const allDates = [...dayMap.keys()].sort();
const week     = allDates.filter(d => d >= VIZ_START && d <= VIZ_END && isWeekday(d));
console.log(`Visualizing S1Next v1.0 over: ${week.join(', ')}`);

// Precompute daily bodies using intraday H1 body extremes (matches S1's defn)
const dailyBodies = new Map();
for (const date of allDates) {
  const dBars = dayMap.get(date);
  if (!dBars || dBars.length === 0) continue;
  let hi = -Infinity, lo = Infinity;
  for (const b of dBars) {
    const bh = Math.max(b.open, b.close);
    const bl = Math.min(b.open, b.close);
    if (bh > hi) hi = bh;
    if (bl < lo) lo = bl;
  }
  dailyBodies.set(date, { body_high: hi, body_low: lo });
}

// Unbreached-level helpers (same as in s1next strategy)
function closestUnbreachedHighAbove(todayIdx, entry, lookback = TP_LOOKBACK_DAYS) {
  let best = null;
  for (let k = 1; k <= lookback; k++) {
    const candDate = allDates[todayIdx - k];
    if (!candDate) break;
    const cand = dailyBodies.get(candDate); if (!cand) continue;
    if (cand.body_high <= entry) continue;
    let breached = false;
    for (let j = todayIdx - k + 1; j < todayIdx; j++) {
      const lb = dailyBodies.get(allDates[j]); if (!lb) continue;
      if (lb.body_high > cand.body_high) { breached = true; break; }
    }
    if (breached) continue;
    if (best == null || cand.body_high < best) best = cand.body_high;
  }
  return best;
}
function closestUnbreachedLowBelow(todayIdx, entry, lookback = TP_LOOKBACK_DAYS) {
  let best = null;
  for (let k = 1; k <= lookback; k++) {
    const candDate = allDates[todayIdx - k];
    if (!candDate) break;
    const cand = dailyBodies.get(candDate); if (!cand) continue;
    if (cand.body_low >= entry) continue;
    let breached = false;
    for (let j = todayIdx - k + 1; j < todayIdx; j++) {
      const lb = dailyBodies.get(allDates[j]); if (!lb) continue;
      if (lb.body_low < cand.body_low) { breached = true; break; }
    }
    if (breached) continue;
    if (best == null || cand.body_low > best) best = cand.body_low;
  }
  return best;
}

// ── Clear chart ─────────────────────────────────────────────────────────────
console.log('Clearing chart…');
await clearAll();
const shapes = [];

// ── Per day ─────────────────────────────────────────────────────────────────
for (const day of week) {
  const todayIdx = allDates.indexOf(day);
  const prevIdx  = todayIdx - 1;
  if (prevIdx < 0) continue;
  const prevBars  = dayMap.get(allDates[prevIdx]) || [];
  const todayBars = dayMap.get(day) || [];
  if (!prevBars.length || !todayBars.length) continue;

  // S1 levels for BO detection
  const todayMidnight = todayBars.find(b => utcHour(b.time) === 0);
  const levelBars     = todayMidnight ? [...prevBars, todayMidnight] : prevBars;
  const res = Math.max(...levelBars.map(b => Math.max(b.open, b.close)));
  const sup = Math.min(...levelBars.map(b => Math.min(b.open, b.close)));

  console.log(`\n${day} (${dow(day)})  RES=${res.toFixed(2)}  SUP=${sup.toFixed(2)}`);

  // Draw R/S
  shapes.push({
    shape:'trend_line',
    point:{ time: prevBars[0].time, price: res },
    point2:{ time: todayBars[todayBars.length-1].time, price: res },
    overrides:{ linecolor: COLOR_R, linewidth: 2, linestyle: 0, zOrder: Z }
  });
  shapes.push({
    shape:'trend_line',
    point:{ time: prevBars[0].time, price: sup },
    point2:{ time: todayBars[todayBars.length-1].time, price: sup },
    overrides:{ linecolor: COLOR_S, linewidth: 2, linestyle: 0, zOrder: Z }
  });

  // Scan for BOs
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

    const globalIdx = bars.findIndex(b => b.time === bar.time);
    const entryGIdx = globalIdx + 1;
    if (entryGIdx >= bars.length) continue;
    const entryBar   = bars[entryGIdx];
    const entryPrice = entryBar.open;
    const boBodyPips = Math.round(Math.abs(bar.close - bar.open) / PIP);

    // Annotate BO candle (arrow + size label)
    shapes.push({
      shape: dir === 'long' ? 'arrow_up' : 'arrow_down',
      point: { time: bar.time, price: dir === 'long' ? bar.low : bar.high },
      overrides: { color: COLOR_MARKER, size: 2, zOrder: Z }
    });
    shapes.push({
      shape: 'text',
      point: { time: bar.time, price: dir === 'long' ? bar.low - 2 : bar.high + 2 },
      text:  `BO ${boBodyPips}p`,
      overrides: { color: COLOR_MARKER, fontSize: 11, bold: true, zOrder: Z }
    });

    // Dynamic TP lookup
    const targetLevel = dir === 'long'
      ? closestUnbreachedHighAbove(todayIdx, entryPrice)
      : closestUnbreachedLowBelow(todayIdx, entryPrice);

    let skipReason = null;
    let distancePips = null;
    if (targetLevel == null) {
      skipReason = 'no level';
    } else {
      distancePips = Math.round(Math.abs(targetLevel - entryPrice) / PIP);
      if (distancePips < TP_MIN_DISTANCE_PIPS)      skipReason = `too close (${distancePips}p)`;
      else if (distancePips > TP_MAX_DISTANCE_PIPS) skipReason = `too far (${distancePips}p)`;
    }

    if (skipReason) {
      // Annotate the rejection
      shapes.push({
        shape: 'text',
        point: { time: bar.time, price: dir === 'long' ? bar.high + 4 : bar.low - 4 },
        text:  `REJ: ${skipReason}`,
        overrides: { color: COLOR_SKIP, fontSize: 10, italic: true, zOrder: Z }
      });
      console.log(`  ${isoStr(bar.time).slice(11,16)} ${dir} BO ${boBodyPips}p — REJECTED: ${skipReason}`);
      continue;
    }

    // Take the trade
    const tpMove = distancePips * PIP;
    const sim = simulateTrade(bars, entryGIdx, dir, entryPrice, tpMove, SL_MOVE, PIP);
    console.log(`  ${isoStr(bar.time).slice(11,16)} ${dir} BO ${boBodyPips}p · entry=${entryPrice.toFixed(2)} · TP=${targetLevel.toFixed(2)} (${distancePips}p) → ${sim.result}`);

    // TP target horizontal line spanning today
    shapes.push({
      shape: 'trend_line',
      point:  { time: bar.time, price: targetLevel },
      point2: { time: todayBars[todayBars.length-1].time, price: targetLevel },
      overrides: { linecolor: COLOR_TP_LINE, linewidth: 2, linestyle: 1, zOrder: Z }   // dashed style 1
    });
    shapes.push({
      shape: 'text',
      point: { time: bar.time, price: targetLevel + (dir === 'long' ? 1 : -1) * 1.5 },
      text:  `TP target ${distancePips}p`,
      overrides: { color: COLOR_TP_LINE, fontSize: 11, bold: true, zOrder: Z }
    });

    // Entry arrow
    shapes.push({
      shape: dir === 'long' ? 'arrow_up' : 'arrow_down',
      point: { time: entryBar.time, price: dir === 'long' ? entryBar.low : entryBar.high },
      overrides: { color: COLOR_MARKER, size: 3, zOrder: Z }
    });
    shapes.push({
      shape: 'text',
      point: { time: entryBar.time, price: dir === 'long' ? entryBar.low - 3 : entryBar.high + 3 },
      text:  dir === 'long' ? `BUY @ ${entryPrice.toFixed(2)}` : `SELL @ ${entryPrice.toFixed(2)}`,
      overrides: { color: COLOR_MARKER, fontSize: 12, bold: true, zOrder: Z }
    });

    // Exit
    if (sim.exitTime) {
      const isTP = sim.result === 'TP';
      const exitColor = isTP ? COLOR_TP_EXIT : COLOR_SL_EXIT;
      const exitBar = bars.find(b => b.time === sim.exitTime);
      const exitLabelPrice = isTP
        ? (dir === 'long' ? exitBar.high + 2 : exitBar.low  - 2)
        : (dir === 'long' ? exitBar.low  - 2 : exitBar.high + 2);
      shapes.push({
        shape: 'text',
        point: { time: sim.exitTime, price: exitLabelPrice },
        text:  isTP ? `✓ TP +$${(distancePips * 0.10).toFixed(0)}` : '✗ SL -$200',
        overrides: { color: exitColor, fontSize: 13, bold: true, zOrder: Z }
      });
      shapes.push({
        shape: 'trend_line',
        point:  { time: entryBar.time, price: entryPrice  },
        point2: { time: sim.exitTime,  price: sim.exitPrice },
        overrides: { linecolor: exitColor, linewidth: 2, linestyle: 2, zOrder: Z }
      });
    }
  }
}

// Flush
console.log(`\nDrawing ${shapes.length} shapes in batch…`);
const t0 = Date.now();
const res = await drawShapesBatch(shapes);
console.log(`Drew ${res.drawn}/${res.total} shapes in ${Date.now() - t0} ms`);
if (res.errors && res.errors.length) console.log('First errors:', JSON.stringify(res.errors));
