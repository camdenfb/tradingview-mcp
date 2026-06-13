/**
 * S1 v4.0 — Full-body BO threshold (XAU/USD H1).
 *
 * Same as v1.0, but the BO definition is the strictest possible body-based
 * rule: the ENTIRE body must be past the level.
 *   • v1.0:  >50% of body beyond level (body midpoint past level)
 *   • v4.0:  100% of body beyond level (full body, no overlap)
 *
 * Concretely:
 *   Long BO at resistance R:  need  body_low  > R   (lowest body point above R)
 *   Short BO at support  S:  need  body_high < S   (highest body point below S)
 *
 * Everything else (entry, TP/SL, daily limits, no other filters) unchanged.
 *
 * CLI flags
 * ─────────
 *   --version v4.0    →  append a row to strategy_log.csv when set
 *   --note  "..."     →  text for the changed_from_previous column
 */
import { writeFileSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, join } from 'path';
import { loadOhlcvCsv, groupByTradingDay, isWeekday, utcDate, dow, utcHour } from '../lib/data.mjs';

const PROJECT_ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
import { computeDMI }                                                        from '../lib/dmi.mjs';
import { simulateTrade }                                                     from '../lib/simulator.mjs';
import { newStats, recordTrade, summarise, printSummary, appendStrategyLog, snapshotTradesCsv } from '../lib/summary.mjs';

// ── Strategy constants ──────────────────────────────────────────────────────
const META = {
  version:               null,            // set via --version flag
  strategy_id:           'S1',
  description:           'v1.0 with full-body BO definition: the entire candle body must be beyond the level (no overlap). Long BO requires body_low > resistance. Short BO requires body_high < support. Strictest possible body-based rule.',
  changed_from_previous: 'tightened BO threshold from 50% to 100% — entire body must be past level',
  adx_filter:            'none',
  di_filter:             'none',
  trend_filter:          'none',
  direction_filter:      'both',
  notes:                 'most-decisive-candle filter — body has no overlap with the level'
};

const TP_PIPS = 400;
const SL_PIPS = 2000;
const PIP     = 0.01;
const TP_MOVE = TP_PIPS * PIP;
const SL_MOVE = SL_PIPS * PIP;

const ADX_TREND_MIN  = 25;
const OUT_CSV_PATH   = join(PROJECT_ROOT, 's1_backtest.csv');
const STRAT_LOG_PATH = join(PROJECT_ROOT, 'strategy_log.csv');

// USD values at 0.1 lot for XAU/USD MT4 (1 lot = 100 oz × $0.01/pip = $1/pip per lot)
const TP_USD = TP_PIPS * 0.10;    // $40
const SL_USD = SL_PIPS * 0.10;    // $200

// ── Parse CLI flags ─────────────────────────────────────────────────────────
const argv = process.argv.slice(2);
const flag = name => {
  const i = argv.indexOf('--' + name);
  return i >= 0 ? argv[i + 1] : null;
};
META.version = flag('version');
const noteArg = flag('note');
if (noteArg) META.changed_from_previous = noteArg;
const LOG_THIS_RUN = !!META.version;

const DATA_RANGE     = flag('data-range') || '3yr';
const CSV_DATA_PATH  = join(PROJECT_ROOT, flag('csv') || 'OANDA_XAUUSD, 60.csv');
const BT_START       = flag('start') || (DATA_RANGE === '7yr' ? '2019-01-01' : '2023-05-01');
const BT_END         = flag('end')   || '2026-05-22';

// ── 1. Load data ────────────────────────────────────────────────────────────
console.log(`Loading OHLCV from ${CSV_DATA_PATH}`);
const t0 = Date.now();
const bars = loadOhlcvCsv(CSV_DATA_PATH);
console.log(`Parsed ${bars.length} bars in ${Date.now() - t0} ms`);
console.log(`Range: ${utcDate(bars[0].time)} → ${utcDate(bars[bars.length-1].time)}`);

// ── 2. Group by trading day; compute DMI on the full series ─────────────────
const dayMap   = groupByTradingDay(bars);
const allDates = [...dayMap.keys()].sort();
const btDates  = allDates.filter(d => d >= BT_START && d <= BT_END && isWeekday(d));
console.log(`Backtest days: ${btDates.length}\n`);

const { adx, plusDI, minusDI } = computeDMI(bars, 14);
const adxAt    = i => adx[i] != null ? Math.round(adx[i] * 10) / 10 : '';
const diAt     = i => (plusDI[i] == null || minusDI[i] == null) ? '' : (plusDI[i] >= minusDI[i] ? '+' : '-');
const trendAt  = i => {
  if (adx[i] == null) return '';
  if (adx[i] <= ADX_TREND_MIN) return 'sideways';
  return plusDI[i] > minusDI[i] ? 'up' : 'down';
};

// ── 3. Main backtest ────────────────────────────────────────────────────────
const stats   = newStats();
const csvRows = [
  ['date','day_of_week','d-2_trend','d-1_trend','recent_regime','days_since_trend','trend','adx','di_dir','trade','hour_of_bo','duration_hours','reversal_pips','result'].join(',')
];

// End-of-day trend for any past date — uses last H1 candle of that day
function eodTrend(date) {
  if (!date) return '';
  const dBars = dayMap.get(date);
  if (!dBars || dBars.length === 0) return '';
  const lastBar = dBars[dBars.length - 1];
  const i = bars.findIndex(b => b.time === lastBar.time);
  return trendAt(i);
}

// 5-day regime classifier — looks at the trend labels of d-1 through d-5.
//   trending_up:   ≥3 of 5 are 'up' AND ≤1 is 'down'
//   trending_down: ≥3 of 5 are 'down' AND ≤1 is 'up'
//   range_bound:   ≥3 of 5 are 'sideways'
//   mixed:         everything else (incl. flip-flops, recent reversals)
function recentRegime(prevIdx) {
  const trends = [];
  for (let k = 1; k <= 5; k++) {
    const date = allDates[prevIdx - (k - 1)];
    if (!date) break;
    trends.push(eodTrend(date));
  }
  if (trends.length < 5) return ''; // not enough history
  const up   = trends.filter(t => t === 'up').length;
  const dn   = trends.filter(t => t === 'down').length;
  const side = trends.filter(t => t === 'sideways').length;
  if (up >= 3 && dn <= 1) return 'trending_up';
  if (dn >= 3 && up <= 1) return 'trending_down';
  if (side >= 3)          return 'range_bound';
  return 'mixed';
}

// Days since the last non-sideways trend. 1 = d-1 was trending,
// 2 = d-1 sideways but d-2 trending, etc. '' if no trending day found in last 10.
function daysSinceTrend(prevIdx) {
  for (let k = 1; k <= 10; k++) {
    const date = allDates[prevIdx - (k - 1)];
    if (!date) return '';
    const t = eodTrend(date);
    if (t === 'up' || t === 'down') return k;
  }
  return ''; // no trending day in last 10
}

for (const day of btDates) {
  const prevIdx = allDates.indexOf(day) - 1;
  if (prevIdx < 0) continue;
  const prevBars  = dayMap.get(allDates[prevIdx]) || [];
  const todayBars = dayMap.get(day) || [];
  if (!prevBars.length || !todayBars.length) continue;

  // D-1 and D-2 end-of-day trends (computed once per day)
  const dMinus1Trend = eodTrend(allDates[prevIdx]);
  const dMinus2Trend = eodTrend(allDates[prevIdx - 1]);
  const regime       = recentRegime(prevIdx);
  const daysSince    = daysSinceTrend(prevIdx);

  // Levels: prev day bars + today's 00:00 candle, body extremes only
  const todayMidnight = todayBars.find(b => utcHour(b.time) === 0);
  const levelBars     = todayMidnight ? [...prevBars, todayMidnight] : prevBars;
  const res = Math.max(...levelBars.map(b => Math.max(b.open, b.close)));
  const sup = Math.min(...levelBars.map(b => Math.min(b.open, b.close)));

  let boCount = 0;
  let firstDir = null;
  let dayHadBO = false;

  for (let i = 0; i < todayBars.length; i++) {
    const bar   = todayBars[i];
    const bHigh = Math.max(bar.open, bar.close);
    const bLow  = Math.min(bar.open, bar.close);
    if (bHigh - bLow < 0.005) continue;

    // v4.0: 100% of body beyond level — entire body must be past the level
    // Long  BO: body_low  > resistance  (lowest body point still above)
    // Short BO: body_high < support     (highest body point still below)
    let dir = null;
    if      (bLow  > res) dir = 'long';
    else if (bHigh < sup) dir = 'short';
    if (!dir) continue;

    if (boCount >= 2) break;
    if (boCount === 1 && dir === firstDir) continue;

    boCount++;
    dayHadBO = true;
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

    csvRows.push([day, dow(day), dMinus2Trend, dMinus1Trend, regime, daysSince,
                  trendAt(globalIdx), adxAt(globalIdx), diAt(globalIdx),
                  tradeSide, hourOfBO, sim.duration_bars, sim.reversal_pips, sim.result].join(','));
  }

  if (!dayHadBO) {
    const lastBar       = todayBars[todayBars.length - 1];
    const lastGlobalIdx = bars.findIndex(b => b.time === lastBar.time);
    csvRows.push([day, dow(day), dMinus2Trend, dMinus1Trend, regime, daysSince,
                  trendAt(lastGlobalIdx), adxAt(lastGlobalIdx), diAt(lastGlobalIdx),
                  '', '', '', '', ''].join(','));
  }
}

// ── 4. Write per-trade CSV + print summary ──────────────────────────────────
writeFileSync(OUT_CSV_PATH, csvRows.join('\n') + '\n');
printSummary({ stats, tpUsd: TP_USD, slUsd: SL_USD, btDates, version: META.version, tpPips: TP_PIPS, slPips: SL_PIPS });
console.log(`📄  Trade CSV → ${OUT_CSV_PATH}`);

// ── 5. Optionally append to strategy_log.csv ────────────────────────────────
if (LOG_THIS_RUN) {
  const s = summarise(stats, TP_USD, SL_USD);
  const pct = x => x == null ? 'n/a' : (x * 100).toFixed(1) + '%';
  appendStrategyLog(STRAT_LOG_PATH, {
    version:               META.version,
    data_range:            DATA_RANGE,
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
  snapshotTradesCsv(OUT_CSV_PATH, META.strategy_id, META.version, DATA_RANGE);
} else {
  console.log(`ℹ️   No --version flag — skipping strategy_log.csv append + versioned snapshot.`);
}
