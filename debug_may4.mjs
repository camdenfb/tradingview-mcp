/**
 * Debug script — trace why S1Next found "no unbreached level" for the
 * May 4, 2026 short BO at 11:00 UTC.
 */
import { fileURLToPath } from 'url';
import { dirname, join } from 'path';
import { loadOhlcvCsv, groupByTradingDay, isWeekday, utcHour } from './lib/data.mjs';

const PROJECT_ROOT = dirname(fileURLToPath(import.meta.url));
const CSV_PATH     = join(PROJECT_ROOT, 'OANDA_XAUUSD, 60.csv');
const PIP = 0.01;
const TP_LOOKBACK_DAYS = 14;

const bars     = loadOhlcvCsv(CSV_PATH);
const dayMap   = groupByTradingDay(bars);
const allDates = [...dayMap.keys()].sort();

// Precompute daily bodies
const dailyBodies = new Map();
for (const date of allDates) {
  const dBars = dayMap.get(date);
  if (!dBars || dBars.length === 0) continue;
  const o = dBars[0].open, c = dBars[dBars.length - 1].close;
  dailyBodies.set(date, { open: o, close: c, body_high: Math.max(o, c), body_low: Math.min(o, c) });
}

// May 4, 2026 — short BO at 11:00 UTC → entry at 12:00 open
const day      = '2026-05-04';
const todayIdx = allDates.indexOf(day);
const todayBars = dayMap.get(day);

const boBar = todayBars.find(b => new Date(b.time*1000).getUTCHours() === 11);
const entryBar = todayBars.find(b => new Date(b.time*1000).getUTCHours() === 12);
const entry = entryBar.open;

console.log(`May 4 short BO @ 11:00 UTC`);
console.log(`  BO bar:  o=${boBar.open.toFixed(2)}  c=${boBar.close.toFixed(2)}  (body ${Math.round(Math.abs(boBar.close-boBar.open)/PIP)}p)`);
console.log(`  Entry:   12:00 open = ${entry.toFixed(2)}`);
console.log(`  Looking for unbreached daily body LOW BELOW ${entry.toFixed(2)} in past ${TP_LOOKBACK_DAYS} days\n`);

console.log('Past 14 trading days — daily body lows:');
console.log('Date       | open    · close   · body_low · vs entry  · breached?');
console.log('───────────────────────────────────────────────────────────────────────');

for (let k = 1; k <= TP_LOOKBACK_DAYS; k++) {
  const candDate = allDates[todayIdx - k];
  if (!candDate) break;
  const cand = dailyBodies.get(candDate);
  if (!cand) continue;
  const level = cand.body_low;
  const vsEntry = level < entry ? `BELOW entry (${(level - entry).toFixed(2)})` : `above entry (+${(level - entry).toFixed(2)})`;

  // Check if breached: any LATER day's body_low went below `level` before today
  let breached = false;
  let breachedBy = null;
  for (let j = todayIdx - k + 1; j < todayIdx; j++) {
    const laterBody = dailyBodies.get(allDates[j]);
    if (!laterBody) continue;
    if (laterBody.body_low < level) {
      breached = true;
      breachedBy = `${allDates[j]} (low=${laterBody.body_low.toFixed(2)})`;
      break;
    }
  }
  const breachStr = breached ? `BREACHED by ${breachedBy}` : 'unbreached';

  const candidate = (level < entry && !breached) ? '✅ CANDIDATE' : '';

  console.log(`${candDate} | ${cand.open.toFixed(2)} · ${cand.close.toFixed(2)} · ${level.toFixed(2)}  · ${vsEntry.padEnd(30)} · ${breachStr.padEnd(35)} ${candidate}`);
}
