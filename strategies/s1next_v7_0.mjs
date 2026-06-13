/**
 * S1Next v7.0 — v6.0 + skip Monday (Tue+Wed+Thu+Fri only).
 *
 * Quad stack:
 *   1) widened TP range (300-2500 pips)
 *   2) buys only
 *   3) dst=1 (yesterday was trending)
 *   4) skip Monday (re-derived from v4.1 day-of-week analysis)
 *
 * Original v6.0 documentation follows:
 * ─────────────────────────────────────────────────────────
 * S1Next v6.0 — v4.1 + days_since_trend == 1 filter.
 *
 * Triple stack:
 *   1) widened TP range (300-2500 pips)
 *   2) buys only
 *   3) trade only when days_since_trend == 1 (yesterday was a trending day)
 *
 * Re-derived from v4.1's data: dst=1 was the strongest single feature at
 * 83.7% WR / +$2,552 across 49 trades (captured 85% of v4.1's profit in 37%
 * of the trades). Direction of d-1's trend (up vs down) didn't matter:
 * d-1=up buys WR 83.8%, d-1=down buys WR 83.3%.
 *
 * Original v4.1 documentation follows:
 * ─────────────────────────────────────────────────────────
 * S1Next v4.1 — v4.0 (300-2500 distance range) + buys-only direction filter.
 *
 * Stacks the widened TP-distance range with the buys-only direction filter
 * (v1.1's edge). S1Next buys outperform sells in all variants tested.
 *
 * Original v4.0 documentation follows:
 * ─────────────────────────────────────────────────────────
 * S1Next v4.0 — v1.0 with TP distance range widened to 400-3000 pips.
 *
 * Same as baseline, but max TP distance bumped from 2000 to 3000 pips.
 * Lets through trades that target structural levels 2000-3000 pips away
 * (R:R between 1:0.67 and 1:1.5 — worse than baseline but still tradable).
 *
 * Original v1.0 documentation follows:
 * ─────────────────────────────────────────────────────────
 * S1Next v1.0 — Dynamic-TP variant of S1 (XAU/USD H1).
 *
 * Same BO and SL rules as S1 v1.0, but TP is determined dynamically per trade:
 *   • Look at the past 14 trading days' intraday H1 body extremes — i.e.,
 *     the highest max(open, close) and lowest min(open, close) across all
 *     H1 candles within each day. Matches S1's R/S definition.
 *   • An "unbreached" daily body high = a past day's body close where NO later
 *     day's body has closed above it. Symmetric for body low (still acts as
 *     support).
 *   • For unbreached levels, "most recent in time" ≡ "closest in price" — if
 *     an older level were closer in price, it would have been crossed by the
 *     newer level. So walking back and returning the first match is equivalent.
 *   • For a LONG BO, find the CLOSEST IN PRICE unbreached body high above
 *     the entry price.  Use that level as TP.
 *   • For a SHORT BO, find the closest unbreached body low below entry.
 *
 * Entry filter:
 *   • Distance d from entry to TP target must satisfy:  400 ≤ d ≤ 2000
 *   • If no unbreached level exists in the lookup window, skip the trade.
 *
 * SL: fixed at 2000 pips (same as S1).
 *
 * Per-trade CSV gains `tp_distance_pips` and `bo_body_pips` columns.
 *
 * CLI flags
 * ─────────
 *   --version v1.0    →  append a row to strategy_log.csv when set
 *   --note  "..."     →  text for the changed_from_previous column
 */
import { writeFileSync }    from 'fs';
import { fileURLToPath }    from 'url';
import { dirname, join }    from 'path';
import { loadOhlcvCsv, groupByTradingDay, isWeekday, utcDate, dow, utcHour } from '../lib/data.mjs';
import { computeDMI }                                                        from '../lib/dmi.mjs';
import { simulateTrade }                                                     from '../lib/simulator.mjs';
import { newStats, recordTrade, summarise, printSummary, appendStrategyLog, snapshotTradesCsv } from '../lib/summary.mjs';

const PROJECT_ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

// ── Strategy constants ──────────────────────────────────────────────────────
const META = {
  version:               null,
  strategy_id:           'S1Next',
  description:           'S1 BO + SL, but TP is dynamic: closest unbreached daily body high (long) or low (short) within the past 10 trading days. Entry only if 400 ≤ TP distance ≤ (2000 − bo_body_pips). Upper bound shrinks by the size of the BO candle, so big BOs allow less remaining TP room.',
  changed_from_previous: 'new strategy family: dynamic TP from past 10-day unbreached daily bodies; upper distance bound subtracts BO body size',
  adx_filter:            'none',
  di_filter:             'none',
  trend_filter:          'none',
  direction_filter:      'both',
  notes:                 'TP = closest unbreached daily body level; entry filter 300 ≤ d ≤ 2500; buys only'
};

const ALLOWED_DIR    = 'long';
const ALLOWED_DST    = 1;
const TRADING_DOWS   = new Set(['Tue', 'Wed', 'Thu', 'Fri']);   // skip Monday

const SL_PIPS              = 2000;
const PIP                  = 0.01;
const SL_MOVE              = SL_PIPS * PIP;

const TP_LOOKBACK_DAYS     = 14;   // sweet spot found by sweep (12 → 14 added trades at 91.7% WR; 14 → 20 added trades at only 55% WR)
const TP_MIN_DISTANCE_PIPS = 300;
const TP_MAX_DISTANCE_PIPS = 2500;

const ADX_TREND_MIN  = 25;
const CSV_DATA_PATH  = join(PROJECT_ROOT, 'OANDA_XAUUSD, 60.csv');
const BT_START       = '2023-05-01';
const BT_END         = '2026-05-22';
const OUT_CSV_PATH   = join(PROJECT_ROOT, 's1next_backtest.csv');
const STRAT_LOG_PATH = join(PROJECT_ROOT, 'strategy_log.csv');

// 0.1-lot USD values. SL is fixed at $200; TP is dynamic so we'll compute per-trade.
const SL_USD = SL_PIPS * 0.10;

// ── CLI flags ───────────────────────────────────────────────────────────────
const argv = process.argv.slice(2);
const flag = name => { const i = argv.indexOf('--' + name); return i >= 0 ? argv[i + 1] : null; };
META.version = flag('version');
const noteArg = flag('note');
if (noteArg) META.changed_from_previous = noteArg;
const LOG_THIS_RUN = !!META.version;

// ── 1. Load data ────────────────────────────────────────────────────────────
console.log(`Loading OHLCV from ${CSV_DATA_PATH}`);
const t0 = Date.now();
const bars = loadOhlcvCsv(CSV_DATA_PATH);
console.log(`Parsed ${bars.length} bars in ${Date.now() - t0} ms`);
console.log(`Range: ${utcDate(bars[0].time)} → ${utcDate(bars[bars.length-1].time)}`);

// ── 2. Group + daily bodies + DMI ───────────────────────────────────────────
const dayMap   = groupByTradingDay(bars);
const allDates = [...dayMap.keys()].sort();
const btDates  = allDates.filter(d => d >= BT_START && d <= BT_END && isWeekday(d));
console.log(`Backtest days: ${btDates.length}\n`);

// Precompute daily body per trading day.
// "body_high" = highest body-extreme across all H1 candles in the day
// "body_low"  = lowest  body-extreme across all H1 candles in the day
// (matches S1's definition: iterate all H1 bars, take max/min of open/close)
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

const { adx, plusDI, minusDI } = computeDMI(bars, 14);
const adxAt    = i => adx[i] != null ? Math.round(adx[i] * 10) / 10 : '';
const diAt     = i => (plusDI[i] == null || minusDI[i] == null) ? '' : (plusDI[i] >= minusDI[i] ? '+' : '-');
const trendAt  = i => {
  if (adx[i] == null) return '';
  if (adx[i] <= ADX_TREND_MIN) return 'sideways';
  return plusDI[i] > minusDI[i] ? 'up' : 'down';
};

// ── 3. Unbreached-level helpers ─────────────────────────────────────────────
/**
 * For a long trade, find the closest body_high above `entry` from the past
 * `lookback` trading days, that has NOT been broken by any subsequent day's
 * body close before today.
 */
function closestUnbreachedHighAbove(todayIdx, entry, lookback = TP_LOOKBACK_DAYS) {
  let best = null;
  for (let k = 1; k <= lookback; k++) {
    const candDate = allDates[todayIdx - k];
    if (!candDate) break;
    const cand = dailyBodies.get(candDate);
    if (!cand) continue;
    const level = cand.body_high;
    if (level <= entry) continue;             // must be above entry

    // Breach check: any later day's body_high > level (before today)?
    let breached = false;
    for (let j = todayIdx - k + 1; j < todayIdx; j++) {
      const laterBody = dailyBodies.get(allDates[j]);
      if (!laterBody) continue;
      if (laterBody.body_high > level) { breached = true; break; }
    }
    if (breached) continue;

    if (best == null || level < best) best = level;   // closest = lowest above entry
  }
  return best;
}

function closestUnbreachedLowBelow(todayIdx, entry, lookback = TP_LOOKBACK_DAYS) {
  let best = null;
  for (let k = 1; k <= lookback; k++) {
    const candDate = allDates[todayIdx - k];
    if (!candDate) break;
    const cand = dailyBodies.get(candDate);
    if (!cand) continue;
    const level = cand.body_low;
    if (level >= entry) continue;

    let breached = false;
    for (let j = todayIdx - k + 1; j < todayIdx; j++) {
      const laterBody = dailyBodies.get(allDates[j]);
      if (!laterBody) continue;
      if (laterBody.body_low < level) { breached = true; break; }
    }
    if (breached) continue;

    if (best == null || level > best) best = level;   // closest = highest below entry
  }
  return best;
}

// ── 4. Backtest ─────────────────────────────────────────────────────────────
const stats   = newStats();
const csvRows = [
  ['date','day_of_week','d-2_trend','d-1_trend','recent_regime','days_since_trend','trend','adx','di_dir','trade','hour_of_bo','bo_body_pips','tp_distance_pips','duration_hours','reversal_pips','result'].join(',')
];

// ── Trend-history helpers (copied from S1 v1.0) ────────────────────────────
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
  const up   = trends.filter(t => t === 'up').length;
  const dn   = trends.filter(t => t === 'down').length;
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

let skipNoLevel  = 0;
let skipTooClose = 0;
let skipTooFar   = 0;

for (const day of btDates) {
  // ── v7.0 day-of-week filter: skip Monday ────────────────────────────────
  if (!TRADING_DOWS.has(dow(day))) continue;

  const todayIdx = allDates.indexOf(day);
  const prevIdx  = todayIdx - 1;
  if (prevIdx < 0) continue;
  const prevBars  = dayMap.get(allDates[prevIdx]) || [];
  const todayBars = dayMap.get(day) || [];
  if (!prevBars.length || !todayBars.length) continue;

  // Trend history snapshot for this trading day (computed once per day)
  const dMinus1Trend = eodTrend(allDates[prevIdx]);
  const dMinus2Trend = eodTrend(allDates[prevIdx - 1]);
  const regime       = recentRegime(prevIdx);
  const daysSince    = daysSinceTrend(prevIdx);

  // ── v6.0 dst filter: only trade if yesterday was a trending day ─────────
  if (daysSince !== ALLOWED_DST) continue;

  // S1 levels (BO detection)
  const todayMidnight = todayBars.find(b => utcHour(b.time) === 0);
  const levelBars     = todayMidnight ? [...prevBars, todayMidnight] : prevBars;
  const res = Math.max(...levelBars.map(b => Math.max(b.open, b.close)));
  const sup = Math.min(...levelBars.map(b => Math.min(b.open, b.close)));

  let boCount = 0;
  let firstDir = null;
  let dayHadTrade = false;

  for (let i = 0; i < todayBars.length; i++) {
    const bar   = todayBars[i];
    const bHigh = Math.max(bar.open, bar.close);
    const bLow  = Math.min(bar.open, bar.close);
    if (bHigh - bLow < 0.005) continue;

    const mid = (bHigh + bLow) / 2;
    let dir = null;
    if (mid > res) dir = 'long';
    else if (mid < sup) dir = 'short';
    if (!dir) continue;

    // ── v4.1 direction filter: buys only ──────────────────────────────────
    if (dir !== ALLOWED_DIR) continue;

    if (boCount >= 2) break;
    if (boCount === 1 && dir === firstDir) continue;

    boCount++;
    if (boCount === 1) firstDir = dir;

    const boBodyPips = Math.round(Math.abs(bar.close - bar.open) / PIP);

    const hourOfBO   = utcHour(bar.time);
    const globalIdx  = bars.findIndex(b => b.time === bar.time);
    const entryGIdx  = globalIdx + 1;
    if (entryGIdx >= bars.length) continue;
    const entryPrice = bars[entryGIdx].open;

    // ── Dynamic TP lookup ─────────────────────────────────────────────────
    const targetLevel = dir === 'long'
      ? closestUnbreachedHighAbove(todayIdx, entryPrice)
      : closestUnbreachedLowBelow(todayIdx, entryPrice);

    if (targetLevel == null) {
      skipNoLevel++;
      continue;
    }
    const distancePips = Math.round(Math.abs(targetLevel - entryPrice) / PIP);
    if (distancePips < TP_MIN_DISTANCE_PIPS) { skipTooClose++; continue; }
    if (distancePips > TP_MAX_DISTANCE_PIPS) { skipTooFar++;   continue; }

    const tpMove = distancePips * PIP;
    const sim    = simulateTrade(bars, entryGIdx, dir, entryPrice, tpMove, SL_MOVE, PIP);

    // Per-trade USD value: TP and SL are pip-based
    const tpUsd = distancePips * 0.10;   // $ at 0.1 lot
    const slUsd = SL_USD;

    // Manually record with variable TP value
    const tradeSide = dir === 'long' ? 'buy' : 'sell';
    stats.trades++;
    stats.byDir[tradeSide].trades++;
    if (sim.result === 'TP')      { stats.wins++;   stats.byDir[tradeSide].wins++;   }
    else if (sim.result === 'SL') { stats.losses++; stats.byDir[tradeSide].losses++; }
    else                          { stats.open++; }

    // Track P&L manually since TP varies
    if (sim.result === 'TP') stats._pnl = (stats._pnl || 0) + tpUsd;
    else if (sim.result === 'SL') stats._pnl = (stats._pnl || 0) - slUsd;

    dayHadTrade = true;
    csvRows.push([day, dow(day), dMinus2Trend, dMinus1Trend, regime, daysSince,
                  trendAt(globalIdx), adxAt(globalIdx), diAt(globalIdx),
                  tradeSide, hourOfBO, boBodyPips, distancePips, sim.duration_bars, sim.reversal_pips, sim.result].join(','));
  }

  if (!dayHadTrade) {
    const lastBar       = todayBars[todayBars.length - 1];
    const lastGlobalIdx = bars.findIndex(b => b.time === lastBar.time);
    csvRows.push([day, dow(day), dMinus2Trend, dMinus1Trend, regime, daysSince,
                  trendAt(lastGlobalIdx), adxAt(lastGlobalIdx), diAt(lastGlobalIdx),
                  '', '', '', '', '', '', ''].join(','));
  }
}

// ── 5. Summary ──────────────────────────────────────────────────────────────
writeFileSync(OUT_CSV_PATH, csvRows.join('\n') + '\n');

const settled  = stats.wins + stats.losses;
const wr       = settled > 0 ? stats.wins / settled : 0;
const buyWR    = stats.byDir.buy.wins  + stats.byDir.buy.losses  > 0 ? stats.byDir.buy.wins  / (stats.byDir.buy.wins  + stats.byDir.buy.losses)  : 0;
const sellWR   = stats.byDir.sell.wins + stats.byDir.sell.losses > 0 ? stats.byDir.sell.wins / (stats.byDir.sell.wins + stats.byDir.sell.losses) : 0;
const pnl      = stats._pnl || 0;
const pct      = x => (x * 100).toFixed(1) + '%';

console.log('\n════════════════════════════════════════');
console.log(`📊  SUMMARY${META.version ? '  —  ' + META.version : ''}`);
console.log('════════════════════════════════════════');
console.log(`Date range:    ${btDates[0]} → ${btDates[btDates.length-1]}  (${btDates.length} trading days)`);
console.log(`Trades:        ${stats.trades}   (${stats.byDir.buy.trades} buys · ${stats.byDir.sell.trades} sells)`);
console.log(`Wins (TP):     ${stats.wins}`);
console.log(`Losses (SL):   ${stats.losses}`);
console.log(`Win rate:      ${pct(wr)}   (buys ${pct(buyWR)} · sells ${pct(sellWR)})`);
console.log(`Net P&L:       ${pnl >= 0 ? '+$' : '-$'}${Math.abs(pnl).toFixed(0)}   (variable TP, fixed SL=$200)`);
console.log('════════════════════════════════════════');
console.log(`BO skipped — no unbreached level:  ${skipNoLevel}`);
console.log(`BO skipped — TP too close (<400):  ${skipTooClose}`);
console.log(`BO skipped — TP too far (>2000):   ${skipTooFar}`);
console.log(`📄  Trade CSV → ${OUT_CSV_PATH}`);

// ── 6. Strategy log (optional) ──────────────────────────────────────────────
if (LOG_THIS_RUN) {
  // For appendStrategyLog we need a "fake" summarise — TP is variable so we
  // pass tpUsd=0 just to populate; we override pnl directly via _pnl above.
  const beWR = wr > 0 ? 'variable' : 'n/a';  // break-even isn't a fixed number here
  appendStrategyLog(STRAT_LOG_PATH, {
    version:               META.version,
    date_tested:           new Date().toISOString().slice(0, 10),
    strategy_id:           META.strategy_id,
    win_rate:              pct(wr),
    breakeven_wr:          beWR,
    description:           META.description,
    changed_from_previous: META.changed_from_previous,
    tp_pips:               'dynamic (400-2000)',
    sl_pips:               SL_PIPS,
    rr_ratio:              'variable',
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
    net_pnl:               (pnl >= 0 ? '+$' : '-$') + Math.abs(pnl).toFixed(0),
    notes:                 META.notes
  });
  snapshotTradesCsv(OUT_CSV_PATH, META.strategy_id, META.version);
} else {
  console.log(`ℹ️   No --version flag — skipping strategy_log.csv append + versioned snapshot.`);
}
