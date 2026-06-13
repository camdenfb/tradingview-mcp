/**
 * Trade simulator: given an entry, walk forward through bars and detect
 * which exits first — TP or SL. Tracks maximum adverse excursion (MAE).
 *
 * Reusable across any strategy that boils down to "go long/short here, with
 * these fixed TP and SL price moves."
 */

/**
 * @param {Array}  bars         Full OHLCV array (chronological).
 * @param {number} entryIdx     Index in `bars` of the entry candle.
 * @param {'long'|'short'} dir  Trade direction.
 * @param {number} entryPrice   Entry fill price (typically bars[entryIdx].open).
 * @param {number} tpMove       Take-profit price distance (positive number).
 * @param {number} slMove       Stop-loss price distance (positive number).
 * @param {number} pip          Pip size for converting MAE to pips (e.g. 0.01 for XAU/USD).
 * @returns {{ result:'TP'|'SL'|'OPEN', exitTime:number|null, exitPrice:number|null,
 *            duration_bars:number|'', reversal_pips:number|'' }}
 */
export function simulateTrade(bars, entryIdx, dir, entryPrice, tpMove, slMove, pip) {
  const tpPrice = dir === 'long' ? entryPrice + tpMove : entryPrice - tpMove;
  const slPrice = dir === 'long' ? entryPrice - slMove : entryPrice + slMove;

  let mae = 0; // max adverse excursion (in price)

  // NOTE: loop starts at `entryIdx` — the entry bar itself is in-play for
  // TP/SL. The trade fills at the entry bar's open, but the rest of that
  // candle's range (open → high/low → close) is live market and can hit either
  // level intra-bar. Starting at entryIdx+1 would miss intra-bar exits and
  // mis-record duration.
  for (let j = entryIdx; j < bars.length; j++) {
    const tb = bars[j];

    // Track MAE before checking exits (so a TP-on-entry-bar can still show 0 reversal)
    const adverse = dir === 'long'
      ? Math.max(0, entryPrice - tb.low)
      : Math.max(0, tb.high - entryPrice);
    if (adverse > mae) mae = adverse;

    const tpHit = dir === 'long' ? tb.high >= tpPrice : tb.low  <= tpPrice;
    const slHit = dir === 'long' ? tb.low  <= slPrice : tb.high >= slPrice;

    // PESSIMISTIC EXIT: when both TP and SL are within the same bar's range,
    // assume SL was filled first. This matches conservative real-broker behaviour
    // (stop orders typically fire when touched, even if the bar later wicks
    // through TP) and avoids the bug where a winning trade can show MAE > SL.
    if (slHit) {
      return {
        result:        'SL',
        exitTime:      tb.time,
        exitPrice:     slPrice,
        duration_bars: '',
        reversal_pips: ''
      };
    }
    if (tpHit) {
      return {
        result:        'TP',
        exitTime:      tb.time,
        exitPrice:     tpPrice,
        duration_bars: j - entryIdx,   // 0 = intra-bar exit on entry bar
        reversal_pips: Math.round(mae / pip)
      };
    }
  }

  // Ran off the end of data
  return {
    result:        'OPEN',
    exitTime:      null,
    exitPrice:     null,
    duration_bars: '',
    reversal_pips: ''
  };
}
