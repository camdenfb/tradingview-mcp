/**
 * Daily trend classifier + multi-day aggregations.
 *
 * Uses **adaptive body-direction**: today's body must exceed
 *   atrMult × (rolling avg body % over prior atrWindow days)
 * to be labeled directional. Else sideways.
 *
 * Default: atrMult=0.75, atrWindow=20 (ATR20×0.75).
 * Calibrated against 100 user-labeled May-Jan 2026 days (91% agreement).
 * Self-tunes to current volatility regime.
 *
 * Exports:
 *   makeDailyTrend(dayMap, allDates, opts?) → {
 *     eodTrend(date)        → 'up' | 'down' | 'sideways' | ''
 *     recentRegime(prevIdx) → 'trending_up' | 'trending_down' | 'range_bound' | 'mixed' | ''
 *     daysSinceTrend(prevIdx) → 1..10 | ''
 *     lastTrendDir(prevIdx)   → 'up' | 'down' | ''
 *   }
 *
 * Backwards compat: passing a number as the third arg is treated as a fixed
 * threshold (old behavior) for any scripts that haven't migrated.
 */

const DEFAULT_OPTS = { atrMult: 0.75, atrWindow: 20 };

export function makeDailyTrend(dayMap, allDates, opts = DEFAULT_OPTS) {
  // Backwards compat — accept old `threshold` positional argument
  if (typeof opts === 'number') {
    return makeDailyTrendFixed(dayMap, allDates, opts);
  }
  const { atrMult, atrWindow } = { ...DEFAULT_OPTS, ...opts };

  // Pre-compute body % for every date
  const bodyPct = new Map();
  for (const d of allDates) {
    const dBars = dayMap.get(d);
    if (!dBars || dBars.length === 0) continue;
    const open  = dBars[0].open;
    const close = dBars[dBars.length-1].close;
    bodyPct.set(d, (close - open) / open);
  }

  // Pre-compute label per date using rolling ATR-of-body
  const labels = new Map();
  for (let i = 0; i < allDates.length; i++) {
    const d = allDates[i];
    if (!bodyPct.has(d)) { labels.set(d, ''); continue; }
    if (i < atrWindow) {
      // Insufficient history → fall back to fixed 0.5% (early days only)
      const pct = bodyPct.get(d);
      if (pct >  0.005) labels.set(d, 'up');
      else if (pct < -0.005) labels.set(d, 'down');
      else labels.set(d, 'sideways');
      continue;
    }
    // Rolling average of absolute body %
    let sum = 0, n = 0;
    for (let k = 1; k <= atrWindow; k++) {
      const dd = allDates[i - k];
      if (bodyPct.has(dd)) { sum += Math.abs(bodyPct.get(dd)); n++; }
    }
    const atr = n > 0 ? sum / n : 0;
    const threshold = atrMult * atr;
    const pct = bodyPct.get(d);
    if (pct >  threshold) labels.set(d, 'up');
    else if (pct < -threshold) labels.set(d, 'down');
    else labels.set(d, 'sideways');
  }

  return makeFromLabels(labels, allDates);
}

// Legacy: fixed-threshold classifier
function makeDailyTrendFixed(dayMap, allDates, threshold) {
  const labels = new Map();
  for (const d of allDates) {
    const dBars = dayMap.get(d);
    if (!dBars || dBars.length === 0) { labels.set(d, ''); continue; }
    const open  = dBars[0].open;
    const close = dBars[dBars.length-1].close;
    const pct   = (close - open) / open;
    if (pct >  threshold) labels.set(d, 'up');
    else if (pct < -threshold) labels.set(d, 'down');
    else labels.set(d, 'sideways');
  }
  return makeFromLabels(labels, allDates);
}

// Shared API builder
function makeFromLabels(labels, allDates) {
  function eodTrend(date) {
    return labels.get(date) ?? '';
  }
  function recentRegime(prevIdx) {
    if (prevIdx < 4) return '';
    const trends = [];
    for (let k = 0; k < 5; k++) trends.push(labels.get(allDates[prevIdx - k]) ?? '');
    if (trends.some(t => t === '')) return '';
    const up = trends.filter(t => t === 'up').length;
    const dn = trends.filter(t => t === 'down').length;
    const sd = trends.filter(t => t === 'sideways').length;
    if (up >= 3 && dn <= 1) return 'trending_up';
    if (dn >= 3 && up <= 1) return 'trending_down';
    if (sd >= 3)            return 'range_bound';
    return 'mixed';
  }
  function daysSinceTrend(prevIdx) {
    for (let k = 0; k < 10; k++) {
      const d = allDates[prevIdx - k];
      if (!d) return '';
      const t = labels.get(d);
      if (t === 'up' || t === 'down') return k + 1;
    }
    return '';
  }
  function lastTrendDir(prevIdx) {
    for (let k = 0; k < 10; k++) {
      const d = allDates[prevIdx - k];
      if (!d) return '';
      const t = labels.get(d);
      if (t === 'up' || t === 'down') return t;
    }
    return '';
  }
  return { eodTrend, recentRegime, daysSinceTrend, lastTrendDir };
}
