/**
 * Stats tracker, console summary, and strategy-log appender.
 */
import { existsSync, readFileSync, writeFileSync, appendFileSync, copyFileSync, mkdirSync } from 'fs';
import { dirname, join } from 'path';

/** Create a fresh trade stats object. Mutate it via recordTrade(). */
export function newStats() {
  return {
    trades: 0,
    wins:   0,
    losses: 0,
    open:   0,
    byDir:  {
      buy:  { trades: 0, wins: 0, losses: 0 },
      sell: { trades: 0, wins: 0, losses: 0 }
    }
  };
}

/** Record one trade outcome. `side` is 'buy' or 'sell', `result` is 'TP'/'SL'/'OPEN'. */
export function recordTrade(stats, side, result) {
  stats.trades++;
  stats.byDir[side].trades++;
  if (result === 'TP')      { stats.wins++;   stats.byDir[side].wins++;   }
  else if (result === 'SL') { stats.losses++; stats.byDir[side].losses++; }
  else                      { stats.open++;  }
}

/**
 * Build human-readable + log-ready numbers from stats.
 * @param tpUsd   USD value of one TP at the chosen lot (e.g. 40 for 0.1 lot × 400 pips).
 * @param slUsd   USD value of one SL at the chosen lot.
 */
export function summarise(stats, tpUsd, slUsd) {
  const settled    = stats.wins + stats.losses;
  const wr         = settled > 0 ? stats.wins / settled : null;
  const buySettled = stats.byDir.buy.wins  + stats.byDir.buy.losses;
  const sellSettled= stats.byDir.sell.wins + stats.byDir.sell.losses;
  const buyWR      = buySettled  > 0 ? stats.byDir.buy.wins  / buySettled  : null;
  const sellWR     = sellSettled > 0 ? stats.byDir.sell.wins / sellSettled : null;
  const beWR       = slUsd > 0 ? slUsd / (tpUsd + slUsd) : null;
  const pnl        = stats.wins * tpUsd - stats.losses * slUsd;
  return { settled, wr, buyWR, sellWR, beWR, pnl };
}

const pct = x => x == null ? 'n/a' : (x * 100).toFixed(1) + '%';

/** Print a formatted summary to the console. */
export function printSummary({ stats, tpUsd, slUsd, btDates, version, tpPips, slPips }) {
  const s = summarise(stats, tpUsd, slUsd);
  console.log('\n════════════════════════════════════════');
  console.log(`📊  SUMMARY${version ? '  —  ' + version : ''}`);
  console.log('════════════════════════════════════════');
  console.log(`Date range:    ${btDates[0]} → ${btDates[btDates.length-1]}  (${btDates.length} trading days)`);
  console.log(`Trades:        ${stats.trades}   (${stats.byDir.buy.trades} buys · ${stats.byDir.sell.trades} sells)`);
  console.log(`Wins (TP):     ${stats.wins}`);
  console.log(`Losses (SL):   ${stats.losses}`);
  if (stats.open > 0) console.log(`Still open:    ${stats.open}`);
  console.log(`Win rate:      ${pct(s.wr)}   (buys ${pct(s.buyWR)} · sells ${pct(s.sellWR)})`);
  console.log(`Break-even WR: ${pct(s.beWR)}   (TP=$${tpUsd}, SL=$${slUsd}, R:R=1:${(slPips/tpPips).toFixed(2)})`);
  console.log(`Net P&L:       ${s.pnl >= 0 ? '+' : ''}$${s.pnl}   [${stats.wins}×$${tpUsd} − ${stats.losses}×$${slUsd}]`);
  console.log('════════════════════════════════════════');
}

/**
 * Append one row to strategy_log.csv. Pass the strategy metadata + computed stats.
 * Creates the file with a header row if it doesn't exist yet.
 */
export function appendStrategyLog(logPath, row) {
  const HEADER = ['version','data_range','date_tested','strategy_id','win_rate','net_pnl_per_0.1_lot','breakeven_wr','description','changed_from_previous','tp_pips','sl_pips','rr_ratio','adx_filter','di_filter','trend_filter','direction_filter','backtest_start','backtest_end','trading_days','trades','wins','losses','notes'].join(',');

  if (!existsSync(logPath)) {
    writeFileSync(logPath, HEADER + '\n');
  }

  // CSV-safe quote (only if needed)
  const esc = v => {
    if (v == null) return '';
    const s = String(v);
    return /[,"\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };

  const line = [
    row.version, row.data_range || '3yr', row.date_tested, row.strategy_id,
    row.win_rate, row.net_pnl, row.breakeven_wr,
    row.description, row.changed_from_previous,
    row.tp_pips, row.sl_pips, row.rr_ratio,
    row.adx_filter || 'none', row.di_filter || 'none',
    row.trend_filter || 'none', row.direction_filter || 'both',
    row.backtest_start, row.backtest_end, row.trading_days,
    row.trades, row.wins, row.losses,
    row.notes || ''
  ].map(esc).join(',');

  appendFileSync(logPath, line + '\n');
  console.log(`📝  Appended ${row.version} (${row.data_range || '3yr'}) to ${logPath}`);
}

/**
 * Snapshot the latest trade CSV with a versioned filename.
 * `liveCsvPath` is the always-overwritten "latest" path (e.g. s1_backtest.csv).
 * Output: <project>/backtests/<dataRange>/<strategy_id-lowercased>_<version-slug>_backtest.csv
 *   - v1.1 → v1_1
 *   - v2.0 → v2_0
 */
export function snapshotTradesCsv(liveCsvPath, strategyId, version, dataRange = '3yr') {
  const slug   = version.replace(/\./g, '_');
  const projectRoot = dirname(liveCsvPath);
  const outDir = join(projectRoot, 'backtests', dataRange);
  if (!existsSync(outDir)) mkdirSync(outDir, { recursive: true });
  const snap   = join(outDir, `${strategyId.toLowerCase()}_${slug}_backtest.csv`);
  copyFileSync(liveCsvPath, snap);
  console.log(`📄  Versioned snapshot → ${snap}`);
  return snap;
}
