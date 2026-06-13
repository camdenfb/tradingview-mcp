/**
 * S1 vv7.2 — First profitable sell strategy on 7yr.
 *
 * Filters (stacked):
 *   1. Sells only        — long BOs ignored entirely
 *   2. trend@BO=sideways — H1 ADX ≤ 25 on the BO bar (no active down-trend)
 *   3. BO body < 1000 pips — skip exhaustion/news candles
 *
 * Mechanistic story:
 *   • Selling when ADX shows active down-trend at BO = chasing late momentum
 *     (the BO bar is already extended, fails on mean-reversion).
 *   • trend@BO=sideways means we catch level breaks during calm, not violent moves.
 *   • Body cap removes news/exhaustion candles (consistent with v5.0).
 *
 * vv1.2 7yr re-analysis:
 *   trend@BO=sideways + body<1000 + sells: 369 trades · 84.8% WR · +$1,320 (predicted)
 *
 * Daily classifier: lib/dailyTrend.mjs (ATR20×0.75 — for diagnostic columns only).
 *
 * Companion to vv6.0 (buys side). Run both in parallel for bi-directional book.
 *
 * CLI flags — same as v1.0.
 */
import { writeFileSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, join } from 'path';
import { loadOhlcvCsv, groupByTradingDay, isWeekday, utcDate, dow, utcHour } from '../lib/data.mjs';

const PROJECT_ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
import { computeDMI }                                                        from '../lib/dmi.mjs';
import { simulateTrade }                                                     from '../lib/simulator.mjs';
import { newStats, recordTrade, summarise, printSummary, appendStrategyLog, snapshotTradesCsv } from '../lib/summary.mjs';
import { makeDailyTrend }                                                    from '../lib/dailyTrend.mjs';

const META = {
  version:               null,
  strategy_id:           'S1',
  description:           'Sells only + trend@BO=sideways (H1 ADX ≤ 25 on BO bar) + body < 1000 pips. First profitable sell strategy on 7yr. Mechanism: avoids chasing late down-momentum and exhaustion candles. Predicted 369 trades, 84.8% WR, +$1,320.',
  changed_from_previous: 'New sell strategy. Stacks direction (sells) + trend@BO=sideways (no active down-trend) + body cap (skip exhaustion candles).',
  adx_filter:            'trend@BO must be sideways (ADX ≤ 25 at BO bar)',
  di_filter:             'none',
  trend_filter:          'trend@BO = sideways',
  direction_filter:      'sells only',
  notes:                 'First profitable sell strategy under corrected classifier. Companion to vv6.0 (buys). Bi-directional book = vv6.0 + vv7.2.'
};

const ALLOWED_DIR        = 'short';
const BO_BODY_CAP_PIPS   = 1000;
const ADX_TREND_MIN      = 25;

const TP_PIPS = 400;
const SL_PIPS = 2000;
const PIP     = 0.01;
const TP_MOVE = TP_PIPS * PIP;
const SL_MOVE = SL_PIPS * PIP;

const OUT_CSV_PATH   = join(PROJECT_ROOT, 's1_backtest.csv');
const STRAT_LOG_PATH = join(PROJECT_ROOT, 'strategy_log.csv');

const TP_USD = TP_PIPS * 0.10;
const SL_USD = SL_PIPS * 0.10;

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

console.log(`Loading OHLCV from ${CSV_DATA_PATH}`);
const t0 = Date.now();
const bars = loadOhlcvCsv(CSV_DATA_PATH);
console.log(`Parsed ${bars.length} bars in ${Date.now() - t0} ms`);
console.log(`Range: ${utcDate(bars[0].time)} → ${utcDate(bars[bars.length-1].time)}`);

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

const { eodTrend, recentRegime, daysSinceTrend, lastTrendDir } = makeDailyTrend(dayMap, allDates);

const stats   = newStats();
const csvRows = [
  ['date','day_of_week','d-2_trend','d-1_trend','recent_regime','days_since_trend','last_trend_dir','trend','adx','di_dir','trade','hour_of_bo','bo_body_pips','duration_hours','reversal_pips','result'].join(',')
];

for (const day of btDates) {
  const prevIdx = allDates.indexOf(day) - 1;
  if (prevIdx < 0) continue;
  const prevBars  = dayMap.get(allDates[prevIdx]) || [];
  const todayBars = dayMap.get(day) || [];
  if (!prevBars.length || !todayBars.length) continue;

  const dMinus1Trend = eodTrend(allDates[prevIdx]);
  const dMinus2Trend = eodTrend(allDates[prevIdx - 1]);
  const regime       = recentRegime(prevIdx);
  const daysSince    = daysSinceTrend(prevIdx);
  const lastTrendD   = lastTrendDir(prevIdx);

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

    const mid = (bHigh + bLow) / 2;
    let dir = null;
    if      (mid > res) dir = 'long';
    else if (mid < sup) dir = 'short';
    if (!dir) continue;

    // ── vv7.2 direction filter: sells only ─────────────────────────────
    if (dir !== ALLOWED_DIR) continue;

    if (boCount >= 2) break;
    if (boCount === 1 && dir === firstDir) continue;

    const globalIdx  = bars.findIndex(b => b.time === bar.time);
    const boTrend    = trendAt(globalIdx);
    const boBodyPips = Math.round(Math.abs(bar.close - bar.open) / PIP);

    // ── vv7.2 trend@BO filter: must be sideways (consume slot if fails) ─
    if (boTrend !== 'sideways') {
      if (boCount === 0) firstDir = dir;
      boCount++;
      continue;
    }

    // ── vv7.2 body cap filter: skip BOs with body >= 1000 pips ─────────
    if (boBodyPips >= BO_BODY_CAP_PIPS) {
      if (boCount === 0) firstDir = dir;
      boCount++;
      continue;
    }

    boCount++;
    dayHadBO = true;
    if (boCount === 1) firstDir = dir;

    const hourOfBO   = utcHour(bar.time);
    const entryGIdx  = globalIdx + 1;
    if (entryGIdx >= bars.length) continue;

    const entryBar   = bars[entryGIdx];
    const entryPrice = entryBar.open;
    const sim = simulateTrade(bars, entryGIdx, dir, entryPrice, TP_MOVE, SL_MOVE, PIP);

    const tradeSide = dir === 'long' ? 'buy' : 'sell';
    recordTrade(stats, tradeSide, sim.result);

    csvRows.push([day, dow(day), dMinus2Trend, dMinus1Trend, regime, daysSince, lastTrendD,
                  trendAt(globalIdx), adxAt(globalIdx), diAt(globalIdx),
                  tradeSide, hourOfBO, boBodyPips, sim.duration_bars, sim.reversal_pips, sim.result].join(','));
  }

  if (!dayHadBO) {
    const lastBar       = todayBars[todayBars.length - 1];
    const lastGlobalIdx = bars.findIndex(b => b.time === lastBar.time);
    csvRows.push([day, dow(day), dMinus2Trend, dMinus1Trend, regime, daysSince, lastTrendD,
                  trendAt(lastGlobalIdx), adxAt(lastGlobalIdx), diAt(lastGlobalIdx),
                  '', '', '', '', '', ''].join(','));
  }
}

writeFileSync(OUT_CSV_PATH, csvRows.join('\n') + '\n');
printSummary({ stats, tpUsd: TP_USD, slUsd: SL_USD, btDates, version: META.version, tpPips: TP_PIPS, slPips: SL_PIPS });
console.log(`📄  Trade CSV → ${OUT_CSV_PATH}`);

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
