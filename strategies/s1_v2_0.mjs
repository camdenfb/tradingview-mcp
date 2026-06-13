/**
 * S1 v2.0 — v1.0 + day-of-week filter (XAU/USD H1).
 *
 * Only trades on the profitable days from v1.0's day-of-week analysis:
 *   Tue  86.5% WR  +$1,000   ← KEEP
 *   Fri  84.4% WR    +$360   ← KEEP
 *   Mon  81.7% WR    -$480       (skip)
 *   Wed  82.9% WR    -$120       (skip)
 *   Thu  78.5% WR  -$1,560       (skip — biggest leak)
 *
 * Everything else (levels, BO definition, TP/SL, max 2 trades/day) unchanged
 * from v1.0. No trend filter — that combo got tested and rejected previously.
 *
 * CLI flags
 * ─────────
 *   --version v2.0    →  append a row to strategy_log.csv when set
 *   --note  "..."     →  text for the changed_from_previous column
 */
import { writeFileSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, join } from 'path';
import { loadOhlcvCsv, groupByTradingDay, isWeekday, utcDate, dow, utcHour } from '../lib/data.mjs';
import { computeDMI }                                                        from '../lib/dmi.mjs';
import { simulateTrade }                                                     from '../lib/simulator.mjs';
import { newStats, recordTrade, summarise, printSummary, appendStrategyLog, snapshotTradesCsv } from '../lib/summary.mjs';

const PROJECT_ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

// ── Strategy constants ──────────────────────────────────────────────────────
const META = {
  version:               null,
  strategy_id:           'S1',
  description:           'v1.0 + day-of-week filter — only trades on Tuesdays and Fridays. Tue/Fri were the only days above break-even WR in the v1.0 3-year backtest (86.5%/84.4%); Mon/Wed/Thu all printed below break-even, with Thu being the biggest single-day leak.',
  changed_from_previous: 'added day-of-week filter on top of v1.0: only trade Tue + Fri',
  adx_filter:            'none',
  di_filter:             'none',
  trend_filter:          'none',
  direction_filter:      'both',
  notes:                 'day-of-week filter: only trade Tue + Fri (the only days >83.3% break-even WR in v1.0)'
};

const TP_PIPS = 400;
const SL_PIPS = 2000;
const PIP     = 0.01;
const TP_MOVE = TP_PIPS * PIP;
const SL_MOVE = SL_PIPS * PIP;

const ADX_TREND_MIN  = 25;  // for the trend label only — not used as filter
const TRADING_DOWS   = new Set(['Tue', 'Fri']);
const CSV_DATA_PATH  = join(PROJECT_ROOT, 'OANDA_XAUUSD, 60.csv');
const BT_START       = '2023-05-01';
const BT_END         = '2026-05-22';
const OUT_CSV_PATH   = join(PROJECT_ROOT, 's1_backtest.csv');
const STRAT_LOG_PATH = join(PROJECT_ROOT, 'strategy_log.csv');

const TP_USD = TP_PIPS * 0.10;    // $40 at 0.1 lot
const SL_USD = SL_PIPS * 0.10;    // $200 at 0.1 lot

// ── Parse CLI flags ─────────────────────────────────────────────────────────
const argv = process.argv.slice(2);
const flag = name => { const i = argv.indexOf('--' + name); return i >= 0 ? argv[i + 1] : null; };
META.version = flag('version');
const noteArg = flag('note');
if (noteArg) META.changed_from_previous = noteArg;
const LOG_THIS_RUN = !!META.version;

// ── 1. Load data ────────────────────────────────────────────────────────────
console.log(`Loading OHLCV from ${CSV_DATA_PATH}`);
const t0   = Date.now();
const bars = loadOhlcvCsv(CSV_DATA_PATH);
console.log(`Parsed ${bars.length} bars in ${Date.now() - t0} ms`);
console.log(`Range: ${utcDate(bars[0].time)} → ${utcDate(bars[bars.length-1].time)}`);

// ── 2. Group + DMI (trend label only, for CSV diagnostic columns) ───────────
const dayMap   = groupByTradingDay(bars);
const allDates = [...dayMap.keys()].sort();
const btDates  = allDates.filter(d => d >= BT_START && d <= BT_END && isWeekday(d));
console.log(`Backtest days: ${btDates.length}\n`);

const { adx, plusDI, minusDI } = computeDMI(bars, 14);
const adxAt   = i => adx[i] != null ? Math.round(adx[i] * 10) / 10 : '';
const diAt    = i => (plusDI[i] == null || minusDI[i] == null) ? '' : (plusDI[i] >= minusDI[i] ? '+' : '-');
const trendAt = i => {
  if (adx[i] == null) return '';
  if (adx[i] <= ADX_TREND_MIN) return 'sideways';
  return plusDI[i] > minusDI[i] ? 'up' : 'down';
};

// ── 3. Backtest ─────────────────────────────────────────────────────────────
const stats   = newStats();
const csvRows = [
  ['date','day_of_week','trend','adx','di_dir','trade','hour_of_bo','duration_hours','reversal_pips','result'].join(',')
];
let skippedDays = 0;

for (const day of btDates) {
  const prevIdx = allDates.indexOf(day) - 1;
  if (prevIdx < 0) continue;
  const prevBars  = dayMap.get(allDates[prevIdx]) || [];
  const todayBars = dayMap.get(day) || [];
  if (!prevBars.length || !todayBars.length) continue;

  // ── Day-of-week filter ────────────────────────────────────────────────────
  if (!TRADING_DOWS.has(dow(day))) {
    skippedDays++;
    const lastBar       = todayBars[todayBars.length - 1];
    const lastGlobalIdx = bars.findIndex(b => b.time === lastBar.time);
    csvRows.push([day, dow(day), trendAt(lastGlobalIdx), adxAt(lastGlobalIdx), diAt(lastGlobalIdx),
                  '', '', '', '', ''].join(','));
    continue;
  }

  // Levels: prev day body + today's 00:00 candle
  const todayMidnight = todayBars.find(b => utcHour(b.time) === 0);
  const levelBars     = todayMidnight ? [...prevBars, todayMidnight] : prevBars;
  const res = Math.max(...levelBars.map(b => Math.max(b.open, b.close)));
  const sup = Math.min(...levelBars.map(b => Math.min(b.open, b.close)));

  // BO scan (no trend filter — first BO per direction wins, max 2/day)
  let boCount = 0, firstDir = null, dayHadTrade = false;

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
    dayHadTrade = true;
    if (boCount === 1) firstDir = dir;

    const hourOfBO   = utcHour(bar.time);
    const globalIdx  = bars.findIndex(b => b.time === bar.time);
    const entryGIdx  = globalIdx + 1;
    if (entryGIdx >= bars.length) continue;

    const entryBar   = bars[entryGIdx];
    const entryPrice = entryBar.open;
    const sim = simulateTrade(bars, entryGIdx, dir, entryPrice, TP_MOVE, SL_MOVE, PIP);

    const tradeSide = dir === 'long' ? 'buy' : 'sell';
    recordTrade(stats, tradeSide, sim.result);

    csvRows.push([day, dow(day), trendAt(globalIdx), adxAt(globalIdx), diAt(globalIdx),
                  tradeSide, hourOfBO, sim.duration_bars, sim.reversal_pips, sim.result].join(','));
  }

  if (!dayHadTrade) {
    const lastBar       = todayBars[todayBars.length - 1];
    const lastGlobalIdx = bars.findIndex(b => b.time === lastBar.time);
    csvRows.push([day, dow(day), trendAt(lastGlobalIdx), adxAt(lastGlobalIdx), diAt(lastGlobalIdx),
                  '', '', '', '', ''].join(','));
  }
}

// ── 4. Output ───────────────────────────────────────────────────────────────
writeFileSync(OUT_CSV_PATH, csvRows.join('\n') + '\n');
printSummary({ stats, tpUsd: TP_USD, slUsd: SL_USD, btDates, version: META.version, tpPips: TP_PIPS, slPips: SL_PIPS });
console.log(`Days skipped by DoW filter: ${skippedDays} (Mon, Wed, Thu)`);
console.log(`📄  Trade CSV → ${OUT_CSV_PATH}`);

// ── 5. Strategy log ─────────────────────────────────────────────────────────
if (LOG_THIS_RUN) {
  const s = summarise(stats, TP_USD, SL_USD);
  const pct = x => x == null ? 'n/a' : (x * 100).toFixed(1) + '%';
  appendStrategyLog(STRAT_LOG_PATH, {
    version:               META.version,
    date_tested:           new Date().toISOString().slice(0, 10),
    strategy_id:           META.strategy_id,
    win_rate:              pct(s.wr),
    breakeven_wr:          pct(s.beWR),
    description:           META.description,
    changed_from_previous: META.changed_from_previous,
    tp_pips:               TP_PIPS,
    sl_pips:               SL_PIPS,
    rr_ratio:              `1:${(SL_PIPS / TP_PIPS).toFixed(2)}`,
    adx_filter:            META.adx_filter,
    di_filter:             META.di_filter,
    trend_filter:          META.trend_filter,
    direction_filter:      META.direction_filter,
    backtest_start:        btDates[0],
    backtest_end:          btDates[btDates.length - 1],
    trading_days:          btDates.length,
    trades:                stats.trades,
    wins:                  stats.wins,
    losses:                stats.losses,
    net_pnl:               (s.pnl >= 0 ? '+$' : '-$') + Math.abs(s.pnl),
    notes:                 META.notes
  });
  snapshotTradesCsv(OUT_CSV_PATH, META.strategy_id, META.version);
} else {
  console.log(`ℹ️   No --version flag — skipping strategy_log.csv append + versioned snapshot.`);
}
