/**
 * S1 vv6.0 — DST ∈ {2,3,4} + buys only.
 *
 * Single sweet-spot filter under the NEW ATR20×0.75 daily-trend classifier.
 * Take only long BOs on days where DST ∈ {2,3,4} (post-directional consolidation).
 *
 * vv1.0 7yr re-analysis (corrected classifier):
 *   DST ∈ {2,3,4} × buy: 415 trades · 85.5% WR · +$2,200 · ~56 trades/year
 *
 * Why buys-only:
 *   Under the corrected classifier, sells lose at every DST bucket:
 *     DST=1 × sell: -$4,360 · DST=2: -$1,360 · DST=3: -$1,080 · DST=4: -$80 · DST=5: -$320
 *   Sells are structurally broken in the 2019-2026 (bull-biased) regime.
 *   Removing them is the cleanest fix.
 *
 * Daily classifier: lib/dailyTrend.mjs (defaults to ATR20×0.75).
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
  description:           'DST ∈ {2,3,4} + buys only. Single-filter sweet spot under ATR20×0.75 adaptive daily-trend classifier. Trades long BOs only on days where the most recent trending day was 2-4 days ago. Sells excluded entirely (lose at every DST bucket on 7yr).',
  changed_from_previous: 'DST sweet-spot rebuild under corrected ATR20×0.75 classifier. Buys-only (sells broken at every DST under new labels).',
  adx_filter:            'none',
  di_filter:             'none',
  trend_filter:          'DST ∈ {2,3,4} (ATR20×0.75 classifier)',
  direction_filter:      'buys only',
  notes:                 'Rebuild of vv6.0 under corrected classifier. Predicted ~415 trades, 85.5% WR, +$2,200 on 7yr.'
};

const DST_ALLOWED = new Set([2, 3, 4]);
const ALLOWED_DIR = 'long';

const TP_PIPS = 400;
const SL_PIPS = 2000;
const PIP     = 0.01;
const TP_MOVE = TP_PIPS * PIP;
const SL_MOVE = SL_PIPS * PIP;

const ADX_TREND_MIN  = 25;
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

  // ── vv6.0 filter: DST ∈ {2,3,4} ────────────────────────────────────
  if (daysSince === '' || !DST_ALLOWED.has(Number(daysSince))) {
    const lastBar       = todayBars[todayBars.length - 1];
    const lastGlobalIdx = bars.findIndex(b => b.time === lastBar.time);
    csvRows.push([day, dow(day), dMinus2Trend, dMinus1Trend, regime, daysSince, lastTrendD,
                  trendAt(lastGlobalIdx), adxAt(lastGlobalIdx), diAt(lastGlobalIdx),
                  '', '', '', '', '', ''].join(','));
    continue;
  }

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

    // ── vv6.0 direction filter: buys only ──────────────────────────────
    if (dir !== ALLOWED_DIR) continue;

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

    const boBodyPips = Math.round(Math.abs(bar.close - bar.open) / PIP);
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
