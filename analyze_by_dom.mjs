/**
 * Day-of-month analysis for S1 v1.0 — testing "skip last week" theory.
 */
import { readFileSync }  from 'fs';
import { fileURLToPath } from 'url';
import { dirname, join } from 'path';

const PATH = join(dirname(fileURLToPath(import.meta.url)), process.argv[2] || 'backtests/3yr/s1_v1_0_backtest.csv');
const TP_USD = 40, SL_USD = 200;
const BE_WR = SL_USD / (TP_USD + SL_USD);

console.log(`Reading: ${PATH}\n`);

const text = readFileSync(PATH, 'utf8').trim().split(/\r?\n/);
const head = text.shift().split(',');
const I = n => head.indexOf(n);

const trades = text.map(l => {
  const p = l.split(',');
  const date = p[I('date')];
  return {
    date,
    dom: Number(date.slice(8, 10)),
    trade: p[I('trade')],
    result: p[I('result')]
  };
}).filter(t => t.trade);

console.log(`Total trades: ${trades.length}\n`);

// ── By individual day-of-month ────────────────────────────────────────────
console.log('═══════════════════════════════════════════════════════════════════');
console.log(' BY DAY-OF-MONTH (1-31)');
console.log('═══════════════════════════════════════════════════════════════════');
console.log('DoM | Trades · W · L  · WR     · P&L');
console.log('─────────────────────────────────────');

let totT = 0, totW = 0, totL = 0;
for (let dom = 1; dom <= 31; dom++) {
  const subset = trades.filter(t => t.dom === dom);
  if (subset.length === 0) continue;
  const w = subset.filter(t => t.result === 'TP').length;
  const l = subset.filter(t => t.result === 'SL').length;
  const wr = (w + l) > 0 ? w / (w + l) : 0;
  const pnl = w * TP_USD - l * SL_USD;
  const wrStr = (wr * 100).toFixed(1) + '%';
  const mark = wr > BE_WR ? '🟢' : wr < 0.78 ? '🔴' : '  ';
  console.log(`${String(dom).padStart(3)} |   ${String(subset.length).padStart(3)}   · ${String(w).padStart(2)} · ${String(l).padStart(2)} · ${wrStr.padStart(6)} · ${(pnl >= 0 ? '+$' : '-$') + Math.abs(pnl)} ${mark}`);
  totT += subset.length; totW += w; totL += l;
}

// ── By week-of-month bucket ────────────────────────────────────────────────
console.log('\n═══════════════════════════════════════════════════════════════════');
console.log(' BY WEEK-OF-MONTH BUCKET');
console.log('═══════════════════════════════════════════════════════════════════');
console.log('Week | Days  | Trades · W · L · WR     · P&L');
console.log('────────────────────────────────────────────────');

const weeks = [
  { name: 'W1', label: '1-7',   lo:  1, hi:  7 },
  { name: 'W2', label: '8-14',  lo:  8, hi: 14 },
  { name: 'W3', label: '15-21', lo: 15, hi: 21 },
  { name: 'W4', label: '22-28', lo: 22, hi: 28 },
  { name: 'W5', label: '29-31', lo: 29, hi: 31 },
  { name: 'Last10', label: '22-31', lo: 22, hi: 31 }
];

for (const w of weeks) {
  const subset = trades.filter(t => t.dom >= w.lo && t.dom <= w.hi);
  if (subset.length === 0) continue;
  const wins = subset.filter(t => t.result === 'TP').length;
  const losses = subset.filter(t => t.result === 'SL').length;
  const wr = (wins + losses) > 0 ? wins / (wins + losses) : 0;
  const pnl = wins * TP_USD - losses * SL_USD;
  const wrStr = (wr * 100).toFixed(1) + '%';
  const mark = wr > BE_WR ? '🟢' : wr < 0.80 ? '🔴' : '  ';
  console.log(`${w.name.padEnd(7)} | ${w.label.padEnd(6)}|  ${String(subset.length).padStart(4)}  · ${String(wins).padStart(3)} · ${String(losses).padStart(2)} · ${wrStr.padStart(6)} · ${(pnl >= 0 ? '+$' : '-$') + Math.abs(pnl)} ${mark}`);
}

// ── Compare W4+W5 (last week+) vs everything else ──────────────────────────
console.log('\n═══════════════════════════════════════════════════════════════════');
console.log(' HYPOTHESIS TEST: "skip last week" (DoM ≥ 22)');
console.log('═══════════════════════════════════════════════════════════════════');
const lastWeek = trades.filter(t => t.dom >= 22);
const firstThree = trades.filter(t => t.dom < 22);

function stats(rows) {
  const w = rows.filter(t => t.result === 'TP').length;
  const l = rows.filter(t => t.result === 'SL').length;
  const wr = (w + l) > 0 ? w / (w + l) : 0;
  const pnl = w * TP_USD - l * SL_USD;
  return { tot: rows.length, w, l, wr, pnl };
}
const lw = stats(lastWeek);
const f3 = stats(firstThree);
console.log(`Last week+ (DoM ≥ 22):    ${lw.tot} trades · ${lw.w}W · ${lw.l}L · WR ${(lw.wr*100).toFixed(1)}% · ${lw.pnl >= 0 ? '+$' : '-$'}${Math.abs(lw.pnl)}`);
console.log(`First three weeks (<22):  ${f3.tot} trades · ${f3.w}W · ${f3.l}L · WR ${(f3.wr*100).toFixed(1)}% · ${f3.pnl >= 0 ? '+$' : '-$'}${Math.abs(f3.pnl)}`);
console.log(`\nDifference: WR ${((lw.wr - f3.wr)*100).toFixed(1)}pp · P&L ${(lw.pnl - f3.pnl) >= 0 ? '+$' : '-$'}${Math.abs(lw.pnl - f3.pnl)}`);

const verdict = lw.wr < f3.wr - 0.02
  ? `\n🟢 HYPOTHESIS SUPPORTED — last week underperforms by ${((f3.wr - lw.wr)*100).toFixed(1)}pp WR.`
  : lw.wr > f3.wr + 0.02
  ? `\n🔴 HYPOTHESIS REJECTED — last week OUTperforms by ${((lw.wr - f3.wr)*100).toFixed(1)}pp WR.`
  : `\n⚪ HYPOTHESIS NOT SUPPORTED — last week WR is essentially same as first three weeks.`;
console.log(verdict);
