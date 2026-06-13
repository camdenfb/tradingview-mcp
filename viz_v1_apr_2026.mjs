/**
 * Visual validation script — draws v1.0's signals for Apr 6-8, 2026 on the
 * live TradingView chart. Reads OHLCV from the CSV, applies v1.0 logic (no
 * filters), and renders:
 *   • Yesterday-body resistance + support per trading day
 *   • BO arrows + labels at the breakout candle
 *   • Entry arrows at the next-candle open
 *   • TP/SL exit labels + connecting line
 */
import { fileURLToPath } from 'url';
import { dirname, join } from 'path';
import { loadOhlcvCsv, groupByTradingDay, isWeekday, utcHour, dow, isoStr } from './lib/data.mjs';
import { simulateTrade }                                                    from './lib/simulator.mjs';
import { drawShapesBatch, clearAll }                                        from './src/core/drawing.js';

const PROJECT_ROOT = dirname(fileURLToPath(import.meta.url));
const CSV_PATH     = join(PROJECT_ROOT, 'OANDA_XAUUSD, 60.csv');

const TP_PIPS = 400, SL_PIPS = 2000, PIP = 0.01;
const TP_MOVE = TP_PIPS * PIP, SL_MOVE = SL_PIPS * PIP;

const VIZ_START = '2026-03-30';
const VIZ_END   = '2026-04-01';

// ── Load data ───────────────────────────────────────────────────────────────
const bars     = loadOhlcvCsv(CSV_PATH);
const dayMap   = groupByTradingDay(bars);
const allDates = [...dayMap.keys()].sort();
const week     = allDates.filter(d => d >= VIZ_START && d <= VIZ_END && isWeekday(d));

console.log(`Visualizing v1.0 over: ${week.join(', ')}`);

// ── Clear chart ─────────────────────────────────────────────────────────────
console.log('Clearing chart…');
await clearAll();

const shapes = [];

// ── Per day ─────────────────────────────────────────────────────────────────
for (const day of week) {
  const prevIdx = allDates.indexOf(day) - 1;
  if (prevIdx < 0) continue;
  const prevBars  = dayMap.get(allDates[prevIdx]) || [];
  const todayBars = dayMap.get(day) || [];
  if (!prevBars.length || !todayBars.length) continue;

  // Levels: prev day body + today's 00:00 candle
  const todayMidnight = todayBars.find(b => utcHour(b.time) === 0);
  const levelBars     = todayMidnight ? [...prevBars, todayMidnight] : prevBars;
  const res = Math.max(...levelBars.map(b => Math.max(b.open, b.close)));
  const sup = Math.min(...levelBars.map(b => Math.min(b.open, b.close)));

  console.log(`\n${day} (${dow(day)})  RES=${res.toFixed(2)}  SUP=${sup.toFixed(2)}`);

  // S/R lines
  shapes.push({
    shape: 'trend_line',
    point:  { time: prevBars[0].time,                   price: res },
    point2: { time: todayBars[todayBars.length-1].time, price: res },
    overrides: { linecolor: '#FF6B6B', linewidth: 2, linestyle: 0 }
  });
  shapes.push({
    shape: 'trend_line',
    point:  { time: prevBars[0].time,                   price: sup },
    point2: { time: todayBars[todayBars.length-1].time, price: sup },
    overrides: { linecolor: '#4ECDC4', linewidth: 2, linestyle: 0 }
  });

  // BO scan (v1.0: no filters, first valid BO wins per direction)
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
    const entryBar   = bars[entryGIdx];
    const entryPrice = entryBar.open;
    const sim = simulateTrade(bars, entryGIdx, dir, entryPrice, TP_MOVE, SL_MOVE, PIP);

    console.log(`  BO#${boCount} ${dir.toUpperCase()} @ ${isoStr(bar.time).slice(11,16)}UTC  entry=${entryPrice.toFixed(2)}  → ${sim.result}${sim.exitTime ? ' @ ' + isoStr(sim.exitTime).slice(11,16) : ''}  reversal=${sim.reversal_pips || '-'} pips`);

    // Colors (single source of truth)
    const COLOR_MARKER = '#000000';   // BO + BUY/SELL → black
    const COLOR_TP     = '#FF1493';   // pink
    const COLOR_SL     = '#9C27B0';   // purple
    const Z = 'top';                  // bring everything in front of candles

    // BO arrow at breakout candle wick
    shapes.push({
      shape: dir === 'long' ? 'arrow_up' : 'arrow_down',
      point: { time: bar.time, price: dir === 'long' ? bar.low : bar.high },
      overrides: { color: COLOR_MARKER, size: 2, zOrder: Z }
    });
    shapes.push({
      shape: 'text',
      point: { time: bar.time, price: dir === 'long' ? bar.low - 2 : bar.high + 2 },
      text:  'BO',
      overrides: { color: COLOR_MARKER, fontSize: 11, bold: true, zOrder: Z }
    });

    // Entry arrow at the next candle
    shapes.push({
      shape: dir === 'long' ? 'arrow_up' : 'arrow_down',
      point: { time: entryBar.time, price: dir === 'long' ? entryBar.low : entryBar.high },
      overrides: { color: COLOR_MARKER, size: 3, zOrder: Z }
    });
    shapes.push({
      shape: 'text',
      point: { time: entryBar.time, price: dir === 'long' ? entryBar.low - 3 : entryBar.high + 3 },
      text:  dir === 'long' ? 'BUY' : 'SELL',
      overrides: { color: COLOR_MARKER, fontSize: 12, bold: true, zOrder: Z }
    });

    // Exit label + trade line
    if (sim.exitTime) {
      const isTP    = sim.result === 'TP';
      const exitColor = isTP ? COLOR_TP : COLOR_SL;
      const exitBar = bars.find(b => b.time === sim.exitTime);
      const exitLabelPrice = isTP
        ? (dir === 'long' ? exitBar.high + 2 : exitBar.low  - 2)
        : (dir === 'long' ? exitBar.low  - 2 : exitBar.high + 2);
      shapes.push({
        shape: 'text',
        point: { time: sim.exitTime, price: exitLabelPrice },
        text:  isTP ? '✓ TP +$40' : '✗ SL -$200',
        overrides: { color: exitColor, fontSize: 13, bold: true, zOrder: Z }
      });
      shapes.push({
        shape: 'trend_line',
        point:  { time: entryBar.time,  price: entryPrice    },
        point2: { time: sim.exitTime,   price: sim.exitPrice },
        overrides: { linecolor: exitColor, linewidth: 2, linestyle: 2, zOrder: Z }
      });
    }
  }

  if (boCount === 0) console.log(`  (no BO — neither side broken)`);
}

// ── Flush all shapes in ONE batched CDP call ────────────────────────────────
console.log(`\nDrawing ${shapes.length} shapes in batch…`);
const t0 = Date.now();
const res = await drawShapesBatch(shapes);
console.log(`Drew ${res.drawn}/${res.total} shapes in ${Date.now() - t0} ms`);
if (res.errors && res.errors.length) console.log('First errors:', JSON.stringify(res.errors));
