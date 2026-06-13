/**
 * Find patterns in S1 v5.0's losing trades (SL).
 *
 * Compares the SL subset against the TP subset (and against all trades) on
 * every feature in the CSV, looking for over-/under-representation in losses.
 */
import { readFileSync }  from 'fs';
import { fileURLToPath } from 'url';
import { dirname, join } from 'path';

const PATH = join(dirname(fileURLToPath(import.meta.url)), 'backtests/3yr/s1_v5_0_backtest.csv');
const text = readFileSync(PATH, 'utf8').trim().split(/\r?\n/);
const head = text.shift().split(',');
const I = n => head.indexOf(n);

const trades = text.map(l => {
  const p = l.split(',');
  return {
    date:     p[I('date')],
    dow:      p[I('day_of_week')],
    d2:       p[I('d-2_trend')],
    d1:       p[I('d-1_trend')],
    regime:   p[I('recent_regime')],
    dst:      p[I('days_since_trend')],
    trend:    p[I('trend')],
    adx:      p[I('adx')] === '' ? null : Number(p[I('adx')]),
    di:       p[I('di_dir')],
    trade:    p[I('trade')],
    hour:     p[I('hour_of_bo')] === '' ? null : Number(p[I('hour_of_bo')]),
    body:     p[I('bo_body_pips')] === '' ? null : Number(p[I('bo_body_pips')]),
    result:   p[I('result')]
  };
}).filter(t => t.trade);

const sls = trades.filter(t => t.result === 'SL');
const tps = trades.filter(t => t.result === 'TP');

console.log(`S1 v5.0: ${trades.length} trades · ${tps.length} TPs · ${sls.length} SLs · WR ${(tps.length/trades.length*100).toFixed(1)}%\n`);

function freqByGroup(rows, getter) {
  const out = {};
  for (const r of rows) {
    const k = getter(r);
    if (k == null || k === '') continue;
    out[k] = (out[k] || 0) + 1;
  }
  return out;
}

function diffTable(label, getter, sortFn) {
  const slFreq = freqByGroup(sls, getter);
  const tpFreq = freqByGroup(tps, getter);
  const slTot = sls.length, tpTot = tps.length;
  const keys = [...new Set([...Object.keys(slFreq), ...Object.keys(tpFreq)])];
  if (sortFn) keys.sort(sortFn);
  else        keys.sort();

  console.log(`\n${label}`);
  console.log('  bucket    | SL count · SL%   · TP%   · SL/TP rate ratio · over/under');
  console.log('  ────────────────────────────────────────────────────────────────────');
  const rows = [];
  for (const k of keys) {
    const sl = slFreq[k] || 0;
    const tp = tpFreq[k] || 0;
    const slPct = slTot > 0 ? (sl/slTot)*100 : 0;
    const tpPct = tpTot > 0 ? (tp/tpTot)*100 : 0;
    // SL/TP rate ratio: how over-represented is this bucket in losses vs wins
    const ratio = tpPct > 0 ? (slPct / tpPct) : (slPct > 0 ? Infinity : 0);
    rows.push({ k, sl, tp, slPct, tpPct, ratio });
  }
  for (const r of rows) {
    const ratioStr = r.ratio === Infinity ? '∞' : r.ratio.toFixed(2) + 'x';
    const mark = r.ratio > 1.5 ? '🔴 over' : r.ratio < 0.7 ? '🟢 under' : '   ';
    console.log(`  ${String(r.k).padEnd(10)}|   ${String(r.sl).padStart(3)}    · ${r.slPct.toFixed(1).padStart(5)}% · ${r.tpPct.toFixed(1).padStart(5)}% ·    ${ratioStr.padStart(6)}    · ${mark}`);
  }
}

// ── By DOW ──────────────────────────────────────────────────────────────────
diffTable('SL distribution by day-of-week:',
  t => t.dow,
  (a, b) => ['Mon','Tue','Wed','Thu','Fri'].indexOf(a) - ['Mon','Tue','Wed','Thu','Fri'].indexOf(b));

// ── By direction ────────────────────────────────────────────────────────────
diffTable('SL distribution by trade direction:', t => t.trade);

// ── By trend (BO-time) ──────────────────────────────────────────────────────
diffTable('SL distribution by trend label at BO:', t => t.trend);

// ── By d-1 trend ────────────────────────────────────────────────────────────
diffTable('SL distribution by d-1 trend:', t => t.d1);

// ── By d-2 trend ────────────────────────────────────────────────────────────
diffTable('SL distribution by d-2 trend:', t => t.d2);

// ── By recent_regime ────────────────────────────────────────────────────────
diffTable('SL distribution by recent_regime (5d):', t => t.regime);

// ── By days_since_trend ─────────────────────────────────────────────────────
diffTable('SL distribution by days_since_trend bucket:',
  t => {
    if (t.dst === '' || t.dst === null) return '(empty)';
    const n = Number(t.dst);
    if (n <= 2) return `1-2`;
    if (n <= 5) return `3-5`;
    return `6+`;
  });

// ── By hour of BO ───────────────────────────────────────────────────────────
diffTable('SL distribution by hour of BO (UTC):',
  t => String(t.hour).padStart(2, '0'),
  (a, b) => Number(a) - Number(b));

// ── By BO body size bucket ──────────────────────────────────────────────────
diffTable('SL distribution by BO body size:',
  t => {
    if (t.body == null) return '(empty)';
    if (t.body < 100)  return '0-100';
    if (t.body < 200)  return '100-200';
    if (t.body < 400)  return '200-400';
    if (t.body < 600)  return '400-600';
    if (t.body < 800)  return '600-800';
    return '800-1000';
  });
