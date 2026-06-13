/**
 * Hour-of-BO breakdown for v1.0.
 * Bucket trades by the hour their BO candle closed (UTC), compute WR + P&L,
 * and highlight which hours fall in the user's 9am–9pm Eastern awake window.
 *
 * Entry timing: entry = OPEN of the (BO_hour + 1) candle. So to "act on" a
 * BO at hour H, you need to be awake at hour H+1 UTC.
 *
 * Eastern → UTC:
 *   EDT (Mar–Nov, UTC−4): 9am ET = 13:00 UTC, 9pm ET = 01:00 UTC next day
 *   EST (Nov–Mar, UTC−5): 9am ET = 14:00 UTC, 9pm ET = 02:00 UTC next day
 *
 * We use the EDT window (13:00–01:00 UTC) as the "definitely awake" period.
 * Hours just outside (02:00, 12:00) are partial-window depending on DST.
 */
import { readFileSync }  from 'fs';
import { fileURLToPath } from 'url';
import { dirname, join } from 'path';

const PROJECT_ROOT = dirname(fileURLToPath(import.meta.url));
const PATH         = join(PROJECT_ROOT, process.argv[2] || 'backtests/3yr/s1_v1_0_backtest.csv');
console.log(`Reading: ${PATH}\n`);
const TP_USD = 40, SL_USD = 200;
const BE_WR  = SL_USD / (TP_USD + SL_USD);   // 83.3%

// Awake window: 9am–9pm ET → entry hour must be in this UTC set
// Entry = BO_hour + 1, so the BO hour itself is BO_window = entry_window - 1
//
//   EDT:  entry 13:00 UTC → 01:00 UTC  →  BO_hours 12 ... 00
//   EST:  entry 14:00 UTC → 02:00 UTC  →  BO_hours 13 ... 01
//
// We'll mark anything in the BROADER union (BO_hours 12–01) as "awake",
// and call out which side of DST a borderline hour belongs to.

const AWAKE_BO_HOURS_EDT = new Set([12,13,14,15,16,17,18,19,20,21,22,23, 0]);
const AWAKE_BO_HOURS_EST = new Set([13,14,15,16,17,18,19,20,21,22,23, 0, 1]);
const isAwake = h => AWAKE_BO_HOURS_EDT.has(h) || AWAKE_BO_HOURS_EST.has(h);
const awakeLabel = h => {
  const inEdt = AWAKE_BO_HOURS_EDT.has(h), inEst = AWAKE_BO_HOURS_EST.has(h);
  if (inEdt && inEst) return '✓ both';
  if (inEdt)          return '✓ EDT only';
  if (inEst)          return '✓ EST only';
  return '—';
};

// ── Load v1.0 trades ────────────────────────────────────────────────────────
const text  = readFileSync(PATH, 'utf8');
const lines = text.trim().split(/\r?\n/);
const head  = lines.shift().split(',');
const I_HR  = head.indexOf('hour_of_bo');
const I_T   = head.indexOf('trade');
const I_R   = head.indexOf('result');

const rows = lines.map(l => {
  const p = l.split(',');
  return { hour: p[I_HR] === '' ? null : Number(p[I_HR]), trade: p[I_T], result: p[I_R] };
}).filter(r => r.trade && r.hour != null);

// ── Aggregate ───────────────────────────────────────────────────────────────
const buckets = {};
for (let h = 0; h < 24; h++) buckets[h] = { trades: 0, wins: 0, losses: 0 };
for (const r of rows) {
  buckets[r.hour].trades++;
  if      (r.result === 'TP') buckets[r.hour].wins++;
  else if (r.result === 'SL') buckets[r.hour].losses++;
}

// ── Print ───────────────────────────────────────────────────────────────────
console.log(`Break-even WR at 1:5 R:R = ${(BE_WR * 100).toFixed(1)}%\n`);
console.log('BO hr (UTC) | trades · wins · losses · WR      · P&L      · awake?');
console.log('─────────────────────────────────────────────────────────────────────');
let totalAwake = { t: 0, w: 0, l: 0, pnl: 0 };
let totalAsleep = { t: 0, w: 0, l: 0, pnl: 0 };

for (let h = 0; h < 24; h++) {
  const b = buckets[h];
  if (b.trades === 0) continue;
  const settled = b.wins + b.losses;
  const wr      = settled > 0 ? b.wins / settled : 0;
  const wrStr   = (wr * 100).toFixed(1) + '%';
  const pnl     = b.wins * TP_USD - b.losses * SL_USD;
  const pnlStr  = (pnl >= 0 ? '+$' : '-$') + Math.abs(pnl);
  const awake   = awakeLabel(h);
  const verdict = wr > BE_WR ? '🟢' : '⚪';
  console.log(
    `${String(h).padStart(7)}     |  ${String(b.trades).padStart(4)}  ·  ${String(b.wins).padStart(3)} ·   ${String(b.losses).padStart(3)} · ${wrStr.padStart(6)} ${verdict} · ${pnlStr.padStart(7)} · ${awake}`
  );
  if (isAwake(h)) { totalAwake.t += b.trades;  totalAwake.w += b.wins;  totalAwake.l += b.losses;  totalAwake.pnl += pnl; }
  else            { totalAsleep.t += b.trades; totalAsleep.w += b.wins; totalAsleep.l += b.losses; totalAsleep.pnl += pnl; }
}

const wrA = totalAwake.w / (totalAwake.w + totalAwake.l);
const wrS = totalAsleep.w / (totalAsleep.w + totalAsleep.l);
console.log('─────────────────────────────────────────────────────────────────────');
console.log(`Awake hours: ${totalAwake.t} trades · ${totalAwake.w}W · ${totalAwake.l}L · ${(wrA*100).toFixed(1)}% WR · ${totalAwake.pnl >= 0 ? '+$' : '-$'}${Math.abs(totalAwake.pnl)}`);
console.log(`Asleep hrs:  ${totalAsleep.t} trades · ${totalAsleep.w}W · ${totalAsleep.l}L · ${(wrS*100).toFixed(1)}% WR · ${totalAsleep.pnl >= 0 ? '+$' : '-$'}${Math.abs(totalAsleep.pnl)}`);
