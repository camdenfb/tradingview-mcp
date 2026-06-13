/**
 * OHLCV data loading + calendar helpers shared by all strategies.
 */
import { readFileSync, existsSync } from 'fs';

/**
 * Load OHLCV bars from a TradingView H1 CSV export.
 * Expected header: time,open,high,low,close,...
 * Returns: [{ time (unix sec), open, high, low, close, volume }, …]
 */
export function loadOhlcvCsv(path) {
  if (!existsSync(path)) throw new Error(`CSV not found: ${path}`);
  const text  = readFileSync(path, 'utf8');
  const lines = text.split(/\r?\n/);
  const bars  = [];
  for (let i = 1; i < lines.length; i++) {
    const line = lines[i];
    if (!line) continue;
    const parts = line.split(',');
    if (parts.length < 5) continue;
    const t = Math.floor(new Date(parts[0]).getTime() / 1000);
    if (!t || isNaN(t)) continue;
    bars.push({
      time:   t,
      open:   parseFloat(parts[1]),
      high:   parseFloat(parts[2]),
      low:    parseFloat(parts[3]),
      close:  parseFloat(parts[4]),
      volume: 0
    });
  }
  bars.sort((a, b) => a.time - b.time);
  return bars;
}

/**
 * Map a unix timestamp to a "trading day" string.
 * Sunday bars (XAU/USD weekly open at ~22:00 UTC Sun) are folded into Monday.
 */
export function tradingDate(ts) {
  const d   = new Date(ts * 1000);
  const day = d.getUTCDay(); // 0=Sun
  if (day === 0) {
    const mon = new Date(d);
    mon.setUTCDate(mon.getUTCDate() + 1);
    return mon.toISOString().slice(0, 10);
  }
  return d.toISOString().slice(0, 10);
}

/**
 * Group bars by trading day. Returns a Map<dateStr, bars[]>.
 */
export function groupByTradingDay(bars) {
  const dayMap = new Map();
  for (const b of bars) {
    const d = tradingDate(b.time);
    if (!dayMap.has(d)) dayMap.set(d, []);
    dayMap.get(d).push(b);
  }
  return dayMap;
}

/** True only for Mon–Fri (Sat excluded, Sun already folded into Mon). */
export const isWeekday = d => {
  const day = new Date(d + 'T00:00:00Z').getUTCDay();
  return day >= 1 && day <= 5;
};

// Small date/time helpers
export const utcDate = ts => new Date(ts * 1000).toISOString().slice(0, 10);
export const isoStr  = ts => new Date(ts * 1000).toISOString();
export const dow     = d  => ['Sun','Mon','Tue','Wed','Thu','Fri','Sat'][new Date(d + 'T00:00:00Z').getUTCDay()];
export const utcHour = ts => new Date(ts * 1000).getUTCHours();
