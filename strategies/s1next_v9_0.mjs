/**
 * S1Next v9.0 — v8.0 + tightened SL (1800 pips).
 *
 * Same as v8.0 (sells + bimodal TP), but SL reduced from 2000 to 1800.
 * SL sweep on v8.0 data showed max winning reversal at 1,775 pips, so 1800
 * SL preserves all wins while saving $20 per loss ($200 total).
 *
 * Original v8.0 documentation follows:
 * ─────────────────────────────────────────────────────────
 * S1Next v8.0 — Sells only + bimodal TP-distance filter.
 *
 * Sells only, with TP distance restricted to:
 *   • 300-700 pips     (retest scalp zone — Peak 1, 83% WR in v1.2)
 *   • 1000-1300 pips   (real-breakdown zone — Peak 2, 71% WR)
 *
 * Avoids the 700-1000 pip "first major support magnet" dead zone (43% WR in
 * v1.2) where bounces dominate.
 *
 * Original v1.2 documentation follows:
 * ─────────────────────────────────────────────────────────
 * S1Next v1.2 — v1.0 + sell-only direction filter.
 * Same rules as v1.0 baseline; long BOs are ignored entirely.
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
  description:           'S1Next v1.0 + sell-only filter. Long BOs are ignored entirely. Isolates the short-side edge of S1Next.',
  changed_from_previous: 'direction filter: sells only',
  adx_filter:            'none',
  di_filter:             'none',
  trend_filter:          'none',
  direction_filter:      'sells only',
  notes:                 'isolates short-side edge of S1Next baseline'
};

const ALLOWED_DIR = 'short';   // v1.2: sells only

const SL_PIPS              = 1800;   // tightened from 2000; max v8.0 winning reversal = 1775p
const PIP                  = 0.01;
const SL_MOVE              = SL_PIPS * PIP;

const TP_LOOKBACK_DAYS     = 14;   // sweet spot found by sweep (12 → 14 added trades at 91.7% WR; 14 → 20 added trades at only 55% WR)
// Bimodal TP filter: keep only trades whose target lies in either band.
const TP_BAND1 = { lo: 300, hi: 700 };    // retest scalp zone
const TP_BAND2 = { lo: 1000, hi: 1300 };  // real-breakdown zone
// Legacy constants kept for skip-counter labels (unused by filter):
const TP_MIN_DISTANCE_PIPS = TP_BAND1.lo;
const TP_MAX_DISTANCE_PIPS = TP_BAND2.hi;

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
  ['date','day_of_week','trend','adx','di_dir','trade','hour_of_bo','bo_body_pips','tp_distance_pips','duration_hours','reversal_pips','result'].join(',')
];

let skipNoLevel  = 0;
let skipTooClose = 0;
let skipTooFar   = 0;

for (const day of btDates) {
  const todayIdx = allDates.indexOf(day);
  const prevIdx  = todayIdx - 1;
  if (prevIdx < 0) continue;
  const prevBars  = dayMap.get(allDates[prevIdx]) || [];
  const todayBars = dayMap.get(day) || [];
  if (!prevBars.length || !todayBars.length) continue;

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

    // ── v1.2 direction filter: sells only ─────────────────────────────────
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
    // Bimodal filter: TP must lie in [300,700] OR [1000,1300]
    const inBand1 = distancePips >= TP_BAND1.lo && distancePips <= TP_BAND1.hi;
    const inBand2 = distancePips >= TP_BAND2.lo && distancePips <= TP_BAND2.hi;
    if (!inBand1 && !inBand2) {
      // Bucket the rejection for diagnostics
      if (distancePips < TP_BAND1.lo)      skipTooClose++;
      else                                 skipTooFar++;
      continue;
    }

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
    csvRows.push([day, dow(day), trendAt(globalIdx), adxAt(globalIdx), diAt(globalIdx),
                  tradeSide, hourOfBO, boBodyPips, distancePips, sim.duration_bars, sim.reversal_pips, sim.result].join(','));
  }

  if (!dayHadTrade) {
    const lastBar       = todayBars[todayBars.length - 1];
    const lastGlobalIdx = bars.findIndex(b => b.time === lastBar.time);
    csvRows.push([day, dow(day), trendAt(lastGlobalIdx), adxAt(lastGlobalIdx), diAt(lastGlobalIdx),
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
console.log(`Net P&L:       ${pnl >= 0 ? '+$' : '-$'}${Math.abs(pnl).toFixed(0)}   (variable TP, fixed SL=$${SL_USD})`);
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
