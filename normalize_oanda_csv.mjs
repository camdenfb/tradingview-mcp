/**
 * Normalize an OANDA-fetched CSV to the TradingView export format
 * that lib/data.mjs expects.
 *
 * OANDA header: Time,Open,Close,Low,High,Volume,Complete
 * TV header:    time,open,high,low,close,volume
 *
 * Also converts "2019-01-01 23:00:00+00:00" → "2019-01-01T23:00:00Z".
 */
import { readFileSync, writeFileSync } from 'fs';

const IN  = process.argv[2];
const OUT = process.argv[3];
if (!IN || !OUT) {
  console.error('Usage: node normalize_oanda_csv.mjs <input.csv> <output.csv>');
  process.exit(1);
}

const text = readFileSync(IN, 'utf8').trim().split(/\r?\n/);
const head = text.shift().split(',');
const I = n => head.indexOf(n);
const iT = I('Time'), iO = I('Open'), iH = I('High'), iL = I('Low'), iC = I('Close'), iV = I('Volume');
if ([iT,iO,iH,iL,iC,iV].some(x => x < 0)) {
  console.error('Missing expected OANDA columns. Got:', head);
  process.exit(1);
}

const out = ['time,open,high,low,close,volume'];
for (const line of text) {
  if (!line) continue;
  const p = line.split(',');
  // "2019-01-01 23:00:00+00:00" → "2019-01-01T23:00:00Z"
  const ts = p[iT].replace(' ', 'T').replace('+00:00', 'Z');
  out.push(`${ts},${p[iO]},${p[iH]},${p[iL]},${p[iC]},${p[iV]}`);
}

writeFileSync(OUT, out.join('\n') + '\n');
console.log(`Wrote ${out.length - 1} bars to ${OUT}`);
