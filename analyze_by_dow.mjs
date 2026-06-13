/**
 * Day-of-week WR breakdown for v1.0 (corrected baseline).
 * Reads s1_v1_0_backtest.csv and groups trades by day_of_week.
 */
import { readFileSync }  from 'fs';
import { fileURLToPath } from 'url';
import { dirname, join } from 'path';

const PROJECT_ROOT = dirname(fileURLToPath(import.meta.url));
const PATH         = join(PROJECT_ROOT, process.argv[2] || 'backtests/3yr/s1_v1_0_backtest.csv');
console.log(`Reading: ${PATH}\n`);
const TP_USD = 40, SL_USD = 200;
const BE_WR  = SL_USD / (TP_USD + SL_USD);   // 83.3%

// ── Load v1.0 trades ────────────────────────────────────────────────────────
const text  = readFileSync(PATH, 'utf8');
const lines = text.trim().split(/\r?\n/);
const head  = lines.shift().split(',');
const I_DOW = head.indexOf('day_of_week');
const I_T   = head.indexOf('trade');
const I_R   = head.indexOf('result');

const rows = lines.map(l => {
  const p = l.split(',');
  return { dow: p[I_DOW], trade: p[I_T], result: p[I_R] };
}).filter(r => r.trade);

// ── Aggregate by day-of-week ────────────────────────────────────────────────
const DAYS = ['Mon','Tue','Wed','Thu','Fri'];
const buckets = {};
for (const d of DAYS) buckets[d] = { trades: 0, wins: 0, losses: 0 };
for (const r of rows) {
  if (!buckets[r.dow]) continue;
  buckets[r.dow].trades++;
  if      (r.result === 'TP') buckets[r.dow].wins++;
  else if (r.result === 'SL') buckets[r.dow].losses++;
}

// ── Print ───────────────────────────────────────────────────────────────────
console.log(`Break-even WR at 1:5 R:R = ${(BE_WR * 100).toFixed(1)}%\n`);
console.log('Day | Trades · Wins · Losses · WR      · P&L         · vs BE');
console.log('────────────────────────────────────────────────────────────────');

let total = { t: 0, w: 0, l: 0, pnl: 0 };
for (const d of DAYS) {
  const b = buckets[d];
  const settled = b.wins + b.losses;
  const wr      = settled > 0 ? b.wins / settled : 0;
  const wrStr   = (wr * 100).toFixed(1) + '%';
  const pnl     = b.wins * TP_USD - b.losses * SL_USD;
  const pnlStr  = (pnl >= 0 ? '+$' : '-$') + Math.abs(pnl);
  const dBE     = ((wr - BE_WR) * 100).toFixed(1);
  const verdict = wr > BE_WR ? '🟢 above' : '🔴 below';
  console.log(
    `${d} |  ${String(b.trades).padStart(4)}  ·  ${String(b.wins).padStart(3)} ·    ${String(b.losses).padStart(3)} · ${wrStr.padStart(6)}  · ${pnlStr.padStart(8)}    · ${(dBE >= 0 ? '+' : '') + dBE}pp ${verdict}`
  );
  total.t += b.trades; total.w += b.wins; total.l += b.losses; total.pnl += pnl;
}
const wrTot = total.w / (total.w + total.l);
console.log('────────────────────────────────────────────────────────────────');
console.log(
  `Tot |  ${String(total.t).padStart(4)}  ·  ${String(total.w).padStart(3)} ·    ${String(total.l).padStart(3)} · ${(wrTot*100).toFixed(1) + '%'}  · ${(total.pnl >= 0 ? '+$' : '-$') + Math.abs(total.pnl)}`
);
