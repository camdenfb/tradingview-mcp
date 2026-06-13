/**
 * daily_prep.mjs — auto-fill today's row in forward_test_diary.csv
 *
 * Run at the start of each trading day (e.g., 01:00 UTC via cron).
 * Computes the 7 auto-fill columns (date through last_trend_dir) AND
 * pre-evaluates the 3 day-level vv8.0 filters:
 *   • DST ∈ {2, 3, 4}
 *   • recent_regime == range_bound
 *   • DoM > 7
 * If any fail, the row is marked "no trade" with a notes reason. If all pass,
 * trade/hour/body/result columns stay blank for you to fill when a BO fires
 * intraday — and the notes column gets pre-seeded with "filters pass — awaiting BO".
 *
 * The 4th vv8.0 filter (body cap < 1000 pips) can only be checked when an actual
 * BO candle exists, so it isn't pre-evaluated here.
 *
 * Usage:
 *   node daily_prep.mjs                          # uses today (UTC)
 *   node daily_prep.mjs --date 2026-05-26        # explicit date
 *   node daily_prep.mjs --csv my_diary.csv       # alternate output file
 */
import { readFileSync, writeFileSync, existsSync, appendFileSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, join } from 'path';
import { loadOhlcvCsv, groupByTradingDay, dow }                    from './lib/data.mjs';
import { makeDailyTrend }                                          from './lib/dailyTrend.mjs';

const PROJECT_ROOT = dirname(fileURLToPath(import.meta.url));

const argv = process.argv.slice(2);
const flag = name => {
  const i = argv.indexOf('--' + name);
  return i >= 0 ? argv[i + 1] : null;
};

const todayIso    = new Date().toISOString().slice(0, 10);
const TARGET_DATE = flag('date') || todayIso;
const OUT_CSV     = join(PROJECT_ROOT, flag('csv') || 'forward_test_diary.csv');
const SRC_CSV     = join(PROJECT_ROOT, flag('src') || 'OANDA_XAUUSD_H1_2019_2026_TV.csv');

const HEADER = ['date','day_of_week','d-2_trend','d-1_trend','recent_regime',
                'days_since_trend','last_trend_dir','trend','adx','di_dir',
                'trade','hour_of_bo','bo_body_pips','duration_hours','reversal_pips','result','notes'];

// vv8.0 day-level filter constants
const DST_ALLOWED    = new Set([2, 3, 4]);
const ALLOWED_REGIME = 'range_bound';
const SKIP_DOM_MAX   = 7;

// ── Compute the row ────────────────────────────────────────────────────────
console.log(`Loading OHLCV from ${SRC_CSV}…`);
const bars     = loadOhlcvCsv(SRC_CSV);
const dayMap   = groupByTradingDay(bars);
const allDates = [...dayMap.keys()].sort();

let prevIdx = allDates.indexOf(TARGET_DATE) - 1;
if (prevIdx < 0) {
  prevIdx = allDates.length - 1;
  console.log(`⚠️  Target date ${TARGET_DATE} not in data; using ${allDates[prevIdx]} as d-1`);
}

const { eodTrend, recentRegime, daysSinceTrend, lastTrendDir } = makeDailyTrend(dayMap, allDates);

const regime    = recentRegime(prevIdx);
const dst       = daysSinceTrend(prevIdx);
const dstNum    = Number(dst);
const dom       = Number(TARGET_DATE.slice(8, 10));

// ── Evaluate the 3 day-level filters ───────────────────────────────────────
const failures = [];
const domOk    = dom > SKIP_DOM_MAX;
const regimeOk = regime === ALLOWED_REGIME;
const dstOk    = dst !== '' && DST_ALLOWED.has(dstNum);

if (!regimeOk) failures.push(`regime=${regime || 'n/a'} (need range_bound)`);
if (!dstOk)    failures.push(`DST=${dst || 'n/a'} (need 2-4)`);
if (!domOk)    failures.push(`DoM=${dom} (need >7)`);

const allFiltersPass = failures.length === 0;

const row = {
  date:              TARGET_DATE,
  day_of_week:       dow(TARGET_DATE),
  'd-2_trend':       eodTrend(allDates[prevIdx - 1]),
  'd-1_trend':       eodTrend(allDates[prevIdx]),
  recent_regime:     regime,
  days_since_trend:  dst,
  last_trend_dir:    lastTrendDir(prevIdx),
  // trend/adx/di_dir get filled by the user from the actual BO bar (or last bar of day)
  trend: '', adx: '', di_dir: '',
  trade:           allFiltersPass ? ''                : 'no trade',
  hour_of_bo:      '',
  bo_body_pips:    '',
  duration_hours:  '',
  reversal_pips:   '',
  result:          '',
  notes:           allFiltersPass ? 'filters pass — awaiting BO' : failures.join(' AND ')
};

// CSV-safe quote (the notes field can contain commas)
const esc = v => {
  if (v == null) return '';
  const s = String(v);
  return /[,"\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

// ── Write/append ───────────────────────────────────────────────────────────
if (!existsSync(OUT_CSV)) {
  writeFileSync(OUT_CSV, HEADER.join(',') + '\n');
  console.log(`Created ${OUT_CSV} with header`);
}

const line = HEADER.map(c => esc(row[c])).join(',');
appendFileSync(OUT_CSV, line + '\n');

// ── Pretty-print to console ────────────────────────────────────────────────
console.log('\nAppended row:');
console.log('─────────────────────────────────────────────────────');
const AUTO = ['date','day_of_week','d-2_trend','d-1_trend','recent_regime','days_since_trend','last_trend_dir'];
const FILTER_FLAGS = { trade: allFiltersPass ? '⏳' : '🚫', notes: allFiltersPass ? '⏳' : '🚫' };
for (const c of HEADER) {
  const v = row[c];
  const tag = AUTO.includes(c) ? '✓' : (FILTER_FLAGS[c] || ' ');
  const display = v === '' ? '(blank — fill manually)' : v;
  console.log(`  ${tag} ${c.padEnd(20)} = ${display}`);
}
console.log('─────────────────────────────────────────────────────');
if (allFiltersPass) {
  console.log(`\n✅  Day-level filters PASS — watch for BO signals on chart`);
} else {
  console.log(`\n🚫  Day-level filters FAIL — vv8.0 will not trade today`);
  console.log(`     ${failures.join(' AND ')}`);
}
console.log(`\n📄  ${OUT_CSV}`);
