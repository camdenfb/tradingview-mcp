/**
 * Test two theories about (d-2, d-1) trend sequences:
 *   Theory 1: After a 2-day uptrend, a winning buy is followed by an SL.
 *             Operationally: for buys with d-2=up AND d-1=up, SL rate is
 *             higher than the buy baseline.
 *   Theory 2: After 2-3 days of sideways, the next day produces a big move.
 *             Operationally: for trades with d-2=sideways AND d-1=sideways,
 *             reversal/range/win-magnitude is larger than baseline.
 *
 * Plus: a full 3×3 grid of WR + reversal across all (d-2_trend, d-1_trend)
 * combos so we can spot whatever patterns are actually there.
 */
import { readFileSync }  from 'fs';
import { fileURLToPath } from 'url';
import { dirname, join } from 'path';

const PATH = join(dirname(fileURLToPath(import.meta.url)), 'backtests/3yr/s1_v1_0_backtest.csv');
const text = readFileSync(PATH, 'utf8').trim().split(/\r?\n/);
const head = text.shift().split(',');
const I = n => head.indexOf(n);

const trades = text.map(l => {
  const p = l.split(',');
  return {
    date:     p[I('date')],
    dow:      p[I('day_of_week')],
    dMinus1:  p[I('d-1_trend')],
    dMinus2:  p[I('d-2_trend')],
    trade:    p[I('trade')],
    reversal: p[I('reversal_pips')] === '' ? null : Number(p[I('reversal_pips')]),
    duration: p[I('duration_hours')] === '' ? null : Number(p[I('duration_hours')]),
    result:   p[I('result')]
  };
}).filter(t => t.trade);

const TRENDS = ['up', 'down', 'sideways'];

function statsOf(rows) {
  const w = rows.filter(r => r.result === 'TP').length;
  const l = rows.filter(r => r.result === 'SL').length;
  const tot = w + l;
  const wr = tot > 0 ? w / tot : 0;
  const revs = rows.filter(r => r.result === 'TP' && r.reversal != null).map(r => r.reversal);
  const avgRev = revs.length > 0 ? Math.round(revs.reduce((a,b) => a + b, 0) / revs.length) : 0;
  const pnl = w * 40 - l * 200;
  return { trades: rows.length, w, l, wr, avgRev, pnl };
}

// ── THEORY 1 ────────────────────────────────────────────────────────────────
console.log('═══════════════════════════════════════════════════════════════════');
console.log(' THEORY 1: After 2-day uptrend, buy SL rate should be elevated');
console.log('═══════════════════════════════════════════════════════════════════');
const allBuys     = trades.filter(t => t.trade === 'buy');
const upUpBuys    = allBuys.filter(t => t.dMinus2 === 'up' && t.dMinus1 === 'up');
const baselineSL  = statsOf(allBuys);
const upUpSL      = statsOf(upUpBuys);
console.log(`Baseline all buys:       ${baselineSL.trades} trades · WR ${(baselineSL.wr*100).toFixed(1)}% · ${baselineSL.l} SLs`);
console.log(`Buys after (up, up):     ${upUpSL.trades} trades · WR ${(upUpSL.wr*100).toFixed(1)}% · ${upUpSL.l} SLs`);
const diff = (upUpSL.wr - baselineSL.wr) * 100;
console.log(`Difference vs baseline:  WR ${diff >= 0 ? '+' : ''}${diff.toFixed(1)}pp`);
console.log(`Theory 1 result:         ${diff < -2 ? '🟢 SUPPORTED — buys after 2-day uptrend DO underperform' : (diff > 2 ? '🔴 OPPOSITE — buys after 2-day uptrend OVERPERFORM' : '⚪ NOT SUPPORTED — no meaningful difference')}`);

// ── THEORY 2 ────────────────────────────────────────────────────────────────
console.log('\n═══════════════════════════════════════════════════════════════════');
console.log(' THEORY 2: After 2-day sideways, next-day movement is larger');
console.log('═══════════════════════════════════════════════════════════════════');
const allTrades  = trades;
const sideways2  = trades.filter(t => t.dMinus2 === 'sideways' && t.dMinus1 === 'sideways');
const sBase      = statsOf(allTrades);
const sSet       = statsOf(sideways2);

// Trades per day (proxy for breakout activity)
const daysWithTrades = new Set(allTrades.map(t => t.date)).size;
const daysWithSidewaysX2 = new Set(sideways2.map(t => t.date)).size;
const allDaysSet = new Set(trades.map(t => t.date));
const sidewaysDaysSet = new Set(sideways2.map(t => t.date));
const sidewaysDaysAll = trades.filter(t => t.dMinus2 === 'sideways' && t.dMinus1 === 'sideways');
const uniqueSidewaysDays = new Set(sidewaysDaysAll.map(t => t.date)).size;
const totalUniqueDays    = new Set(allTrades.map(t => t.date)).size;

console.log(`Baseline (all trades):           ${sBase.trades} trades · avg reversal ${sBase.avgRev} pips · WR ${(sBase.wr*100).toFixed(1)}%`);
console.log(`After (sideways, sideways):      ${sSet.trades} trades · avg reversal ${sSet.avgRev} pips · WR ${(sSet.wr*100).toFixed(1)}%`);
console.log(`Trades/day baseline:             ${(sBase.trades / totalUniqueDays).toFixed(2)}`);
console.log(`Trades/day after sideways×2:     ${(sSet.trades / uniqueSidewaysDays).toFixed(2)}`);
const revDiff = sSet.avgRev - sBase.avgRev;
const revPct  = ((sSet.avgRev / sBase.avgRev - 1) * 100).toFixed(0);
console.log(`Reversal difference:             ${revDiff >= 0 ? '+' : ''}${revDiff} pips (${revDiff >= 0 ? '+' : ''}${revPct}% vs baseline)`);
console.log(`Theory 2 result:                 ${revDiff > 50 ? '🟢 SUPPORTED — reversals are larger' : (revDiff < -50 ? '🔴 OPPOSITE — reversals smaller' : '⚪ NOT SUPPORTED — reversals similar')}`);

// ── FULL 3×3 GRID ───────────────────────────────────────────────────────────
console.log('\n═══════════════════════════════════════════════════════════════════');
console.log(' FULL GRID — (d-2, d-1) combo · WR + avg reversal + P&L');
console.log('═══════════════════════════════════════════════════════════════════');
console.log('d-2     | d-1     | trades · wins · losses · WR     · avg-rev · P&L');
console.log('────────────────────────────────────────────────────────────────────');
const allRows = [];
for (const d2 of TRENDS) {
  for (const d1 of TRENDS) {
    const subset = trades.filter(t => t.dMinus2 === d2 && t.dMinus1 === d1);
    if (subset.length === 0) continue;
    const s = statsOf(subset);
    allRows.push({ d2, d1, ...s });
    console.log(`${d2.padEnd(7)} | ${d1.padEnd(7)} | ${String(s.trades).padStart(4)}   ·  ${String(s.w).padStart(3)} ·   ${String(s.l).padStart(3)}  · ${(s.wr*100).toFixed(1).padStart(5)}% · ${String(s.avgRev).padStart(4)}    · ${(s.pnl >= 0 ? '+$' : '-$') + Math.abs(s.pnl)}`);
  }
}

// Same but split by direction
console.log('\n────────────────────────────────────────────────────────────────────');
console.log(' SAME GRID — split BY DIRECTION');
console.log('────────────────────────────────────────────────────────────────────');
console.log('d-2     | d-1     | dir  · trades · wins · losses · WR    · P&L');
for (const d2 of TRENDS) {
  for (const d1 of TRENDS) {
    for (const dir of ['buy', 'sell']) {
      const subset = trades.filter(t => t.dMinus2 === d2 && t.dMinus1 === d1 && t.trade === dir);
      if (subset.length < 5) continue; // skip tiny samples
      const s = statsOf(subset);
      const mark = s.wr > 0.833 ? '🟢' : s.wr < 0.75 ? '🔴' : '  ';
      console.log(`${d2.padEnd(7)} | ${d1.padEnd(7)} | ${dir.padEnd(4)} · ${String(s.trades).padStart(4)}   ·  ${String(s.w).padStart(3)} ·   ${String(s.l).padStart(3)}  · ${(s.wr*100).toFixed(1).padStart(5)}% · ${(s.pnl >= 0 ? '+$' : '-$') + Math.abs(s.pnl)} ${mark}`);
    }
  }
}

// Best and worst single combo (any direction)
const valid = allRows.filter(r => r.trades >= 30); // require sample
valid.sort((a, b) => b.pnl - a.pnl);
console.log('\n────────────────────────────────────────────────────────────────────');
console.log(' Top 3 (d-2, d-1) combos by P&L (≥30 trades):');
for (const r of valid.slice(0, 3)) console.log(`  ${r.d2}/${r.d1}: ${r.trades} trades · WR ${(r.wr*100).toFixed(1)}% · P&L ${(r.pnl>=0?'+$':'-$') + Math.abs(r.pnl)}`);
console.log('\n Bottom 3:');
for (const r of valid.slice(-3).reverse()) console.log(`  ${r.d2}/${r.d1}: ${r.trades} trades · WR ${(r.wr*100).toFixed(1)}% · P&L ${(r.pnl>=0?'+$':'-$') + Math.abs(r.pnl)}`);
