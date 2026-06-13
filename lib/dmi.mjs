/**
 * Wilder DMI: ADX(N), +DI(N), −DI(N).
 * Computed once on the full bar series; returns arrays aligned to bars[] by index.
 */
export function computeDMI(bars, period = 14) {
  const n = bars.length;
  const tr      = new Array(n).fill(0);
  const plusDM  = new Array(n).fill(0);
  const minusDM = new Array(n).fill(0);

  for (let i = 1; i < n; i++) {
    const cur = bars[i], prev = bars[i - 1];
    tr[i] = Math.max(
      cur.high - cur.low,
      Math.abs(cur.high - prev.close),
      Math.abs(cur.low  - prev.close)
    );
    const up = cur.high - prev.high;
    const dn = prev.low  - cur.low;
    plusDM[i]  = (up > dn && up > 0) ? up : 0;
    minusDM[i] = (dn > up && dn > 0) ? dn : 0;
  }

  // Wilder's smoothing: first value = sum of first `period` inputs starting at startIdx
  const wilder = (v, p, startIdx) => {
    const out = new Array(v.length).fill(null);
    let sum = 0;
    for (let i = startIdx; i < startIdx + p; i++) sum += v[i];
    out[startIdx + p - 1] = sum;
    for (let i = startIdx + p; i < v.length; i++) {
      out[i] = out[i-1] - out[i-1]/p + v[i];
    }
    return out;
  };

  const smTR  = wilder(tr,      period, 1);
  const smPDM = wilder(plusDM,  period, 1);
  const smMDM = wilder(minusDM, period, 1);

  const plusDI  = new Array(n).fill(null);
  const minusDI = new Array(n).fill(null);
  const dx      = new Array(n).fill(null);
  for (let i = 0; i < n; i++) {
    if (smTR[i] != null && smTR[i] > 0) {
      plusDI[i]  = 100 * smPDM[i] / smTR[i];
      minusDI[i] = 100 * smMDM[i] / smTR[i];
      const sum  = plusDI[i] + minusDI[i];
      dx[i] = sum > 0 ? 100 * Math.abs(plusDI[i] - minusDI[i]) / sum : 0;
    }
  }

  const adx = new Array(n).fill(null);
  const firstDxIdx  = period;             // = 14
  const firstAdxIdx = firstDxIdx + period - 1; // = 27
  if (firstAdxIdx < n) {
    let sum = 0;
    for (let i = firstDxIdx; i <= firstAdxIdx; i++) sum += dx[i];
    adx[firstAdxIdx] = sum / period;
    for (let i = firstAdxIdx + 1; i < n; i++) {
      adx[i] = (adx[i-1] * (period - 1) + dx[i]) / period;
    }
  }
  return { adx, plusDI, minusDI };
}
