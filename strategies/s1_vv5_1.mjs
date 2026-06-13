/**
 * S1 vv5.1 — vv5.0 (body cap < 1000 pips) + buys-only direction filter.
 *
 * Stacks two filters that each carry edge on 7yr:
 *   • Body cap (skip BOs with body ≥ 1000 pips)  → +0.8pp WR, +$1,440 over vv1.1
 *   • Direction = buys only                       → removes the structurally
 *                                                    broken sell side
 *
 * From the vv5.0 7yr direction breakdown, the buys-subset was 747 trades ·
 * 84.2% WR · +$1,560. This strategy isolates that effect as a committed entry.
 *
 * CLI flags — same as v1.0 / vv2.1 / vv3.1.
 */
import { writeFileSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, join } from 'path';
import { loadOhlcvCsv, groupByTradingDay, isWeekday, utcDate, dow, utcHour } from '../lib/data.mjs';

const PROJECT_ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
import { computeDMI }                                                        from '../lib/dmi.mjs';
import { simulateTrade }                                                     from '../lib/simulator.mjs';
import { newStats, recordTrade, summarise, printSummary, appendStrategyLog, snapshotTradesCsv } from '../lib/summary.mjs';

const META = {
  version:               null,
  strategy_id:           'S1',
  description:           'vv5.0 (BO body cap < 1000 pips) + buys-only direction filter. Skips exhaustion/news candles (body ≥ 1000 pips) AND ignores short BOs entirely. Targets the buys-subset of vv5.0 which was 747 trades, 84.2% WR, +$1,560 on 7yr.',
  changed_from_previous: 'vv5.0 + buys only — stacks signal-quality (body cap) with direction filter',
  adx_filter:            'none',
  di_filter:             'none',
  trend_filter:          'none',
  direction_filter:      'buys only',
  notes:                 'two orthogonal filters: signal-quality (body cap) + direction (buys). Derived from 7yr vv5.0 direction breakdown.'
};

const BO_BODY_CAP_PIPS = 1000;
const ALLOWED_DIR      = 'long';   // buys only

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

const stats   = newStats();
const csvRows = [
  ['date','day_of_week','d-2_trend','d-1_trend','recent_regime','days_since_trend','trend','adx','di_dir','trade','hour_of_bo','bo_body_pips','duration_hours','reversal_pips','result'].join(',')
];

function eodTrend(date) {
  if (!date) return '';
  const dBars = dayMap.get(date);
  if (!dBars || dBars.length === 0) return '';
  const lastBar = dBars[dBars.length - 1];
  const i = bars.findIndex(b => b.time === lastBar.time);
  return trendAt(i);
}
function recentRegime(prevIdx) {
  const trends = [];
  for (let k = 1; k <= 5; k++) {
    const date = allDates[prevIdx - (k - 1)];
    if (!date) break;
    trends.push(eodTrend(date));
  }
  if (trends.length < 5) return '';
  const up = trends.filter(t => t === 'up').length;
  const dn = trends.filter(t => t === 'down').length;
  const side = trends.filter(t => t === 'sideways').length;
  if (up >= 3 && dn <= 1) return 'trending_up';
  if (dn >= 3 && up <= 1) return 'trending_down';
  if (side >= 3)          return 'range_bound';
  return 'mixed';
}
function daysSinceTrend(prevIdx) {
  for (let k = 1; k <= 10; k++) {
    const date = allDates[prevIdx - (k - 1)];
    if (!date) return '';
    const t = eodTrend(date);
    if (t === 'up' || t === 'down') return k;
  }
  return '';
}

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

    // ── vv5.1 direction filter: buys only ──────────────────────────────
    if (dir !== ALLOWED_DIR) continue;

    if (boCount >= 2) break;
    if (boCount === 1 && dir === firstDir) continue;

    // ── vv5.1 body-cap filter (mirrors v5.0): skip BOs with body >= 1000
    //     pips but STILL consume the daily slot. Matches v5.0 semantics so
    //     vv5.1 = v5.0 buys-subset exactly.
    const boBodyPips = Math.round(Math.abs(bar.close - bar.open) / PIP);
    if (boBodyPips >= BO_BODY_CAP_PIPS) {
      if (boCount === 0) firstDir = dir;
      boCount++;
      continue;
    }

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
                  tradeSide, hourOfBO, boBodyPips, sim.duration_bars, sim.reversal_pips, sim.result].join(','));
  }

  if (!dayHadBO) {
    const lastBar       = todayBars[todayBars.length - 1];
    const lastGlobalIdx = bars.findIndex(b => b.time === lastBar.time);
    csvRows.push([day, dow(day), dMinus2Trend, dMinus1Trend, regime, daysSince,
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
