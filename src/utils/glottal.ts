// Glottal inverse filtering: estimate the airflow through the vocal folds from the voice.
//
// Voice ≈ glottal flow pulses × vocal-tract resonances × lip radiation.
// IAIF (Iterative Adaptive Inverse Filtering, Alku 1992) estimates the vocal-tract filter
// with linear prediction, removes it, and integrates the result to get the glottal flow.
// From the flow we read how the folds open and close:
//   • NAQ (normalized amplitude quotient) = flow amplitude / (peak closing speed × period)
//       true values ≈ 0.05–0.08 pressed, 0.09–0.15 balanced, > 0.16 breathy
//   • CQ (closed quotient): share of each cycle the folds stay closed
// The vocal-tract filter also gives formants F1/F2 (mouth opening, tongue front/back).

export interface GlottalReport {
  naq: number              // median NAQ
  cq: number               // median closed quotient (0–1)
  pulse: number[]          // one representative flow cycle, 64 points, starting at closure, 0–1
  f1: number | null
  f2: number | null
  cycles: number           // cycles analysed
  reliable: boolean        // enough consistent cycles and f0 low enough for inverse filtering
  f0: number
}

const TARGET_FS = 16000

// ─── DSP helpers ─────────────────────────────────────────────────────────────

function decimate(x: Float32Array, factor: number): Float64Array {
  if (factor <= 1) return Float64Array.from(x)
  // windowed-sinc low-pass at 0.45 × the new Nyquist band
  const taps = 63, mid = (taps - 1) / 2, fc = 0.45 / factor
  const h = new Float64Array(taps)
  let sum = 0
  for (let i = 0; i < taps; i++) {
    const n = i - mid
    const sinc = n === 0 ? 2 * fc : Math.sin(2 * Math.PI * fc * n) / (Math.PI * n)
    h[i] = sinc * (0.54 - 0.46 * Math.cos((2 * Math.PI * i) / (taps - 1)))
    sum += h[i]
  }
  for (let i = 0; i < taps; i++) h[i] /= sum
  const out = new Float64Array(Math.floor(x.length / factor))
  for (let o = 0; o < out.length; o++) {
    const c = o * factor
    let acc = 0
    for (let k = 0; k < taps; k++) {
      const idx = c + k - mid
      if (idx >= 0 && idx < x.length) acc += h[k] * x[idx]
    }
    out[o] = acc
  }
  return out
}

function highpass(x: Float64Array): Float64Array {
  // DC blocker (cut-off ≈ 10 Hz at 16 kHz; stronger cut-offs distort the pulse shape)
  const y = new Float64Array(x.length)
  let px = 0, py = 0
  for (let i = 0; i < x.length; i++) { py = x[i] - px + 0.996 * py; px = x[i]; y[i] = py }
  return y
}

/** LPC coefficients [1, a1..ap] (autocorrelation method, Hann window, Levinson–Durbin). */
export function lpc(x: Float64Array, order: number): Float64Array {
  const n = x.length
  const w = new Float64Array(n)
  for (let i = 0; i < n; i++) w[i] = x[i] * (0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (n - 1)))
  const r = new Float64Array(order + 1)
  for (let k = 0; k <= order; k++) { let s = 0; for (let i = k; i < n; i++) s += w[i] * w[i - k]; r[k] = s }
  r[0] *= 1 + 1e-9   // tiny white-noise correction keeps the recursion stable
  const a = new Float64Array(order + 1); a[0] = 1
  let err = r[0]
  if (err <= 0) return a
  for (let i = 1; i <= order; i++) {
    let acc = r[i]
    for (let j = 1; j < i; j++) acc += a[j] * r[i - j]
    const k = -acc / err
    const prev = a.slice()
    for (let j = 1; j < i; j++) a[j] = prev[j] + k * prev[i - j]
    a[i] = k
    err *= 1 - k * k
    if (err <= 0) break
  }
  return a
}

function inverseFilter(a: Float64Array, x: Float64Array): Float64Array {
  const y = new Float64Array(x.length)
  for (let n = 0; n < x.length; n++) {
    let s = 0
    for (let k = 0; k < a.length; k++) if (n - k >= 0) s += a[k] * x[n - k]
    y[n] = s
  }
  return y
}

function integrate(x: Float64Array, leak = 0.99): Float64Array {
  const y = new Float64Array(x.length)
  let p = 0
  for (let i = 0; i < x.length; i++) { p = x[i] + leak * p; y[i] = p }
  return y
}

/** Roots of z^p + a1 z^(p-1) + … + ap (Durand–Kerner). Returns [re, im] pairs. */
function polyRoots(a: Float64Array): [number, number][] {
  const p = a.length - 1
  let re = new Float64Array(p), im = new Float64Array(p)
  for (let i = 0; i < p; i++) { const ang = (2 * Math.PI * i) / p + 0.4; re[i] = 0.9 * Math.cos(ang); im[i] = 0.9 * Math.sin(ang) }
  for (let iter = 0; iter < 200; iter++) {
    let moved = 0
    const nre = new Float64Array(p), nim = new Float64Array(p)
    for (let i = 0; i < p; i++) {
      // value of the polynomial at z_i (Horner)
      let vr = 1, vi = 0
      for (let k = 1; k <= p; k++) { const tr = vr * re[i] - vi * im[i] + a[k]; vi = vr * im[i] + vi * re[i]; vr = tr }
      // product of (z_i − z_j)
      let dr = 1, di = 0
      for (let j = 0; j < p; j++) {
        if (j === i) continue
        const xr = re[i] - re[j], xi = im[i] - im[j]
        const tr = dr * xr - di * xi; di = dr * xi + di * xr; dr = tr
      }
      const den = dr * dr + di * di || 1e-30
      const qr = (vr * dr + vi * di) / den, qi = (vi * dr - vr * di) / den
      nre[i] = re[i] - qr; nim[i] = im[i] - qi
      moved = Math.max(moved, Math.abs(qr) + Math.abs(qi))
    }
    re = nre; im = nim
    if (moved < 1e-10) break
  }
  return Array.from({ length: p }, (_, i) => [re[i], im[i]] as [number, number])
}

function formants(a: Float64Array, fs: number): { f1: number | null; f2: number | null } {
  const fsList = polyRoots(a)
    .filter(([, i]) => i > 0)
    .map(([r, i]) => ({ f: (Math.atan2(i, r) * fs) / (2 * Math.PI), bw: (-Math.log(Math.hypot(r, i)) * fs) / Math.PI }))
    .filter(x => x.f > 200 && x.f < 4500 && x.bw > 0 && x.bw < 500)
    .sort((x, y) => x.f - y.f)
  return { f1: fsList[0]?.f ?? null, f2: fsList[1]?.f ?? null }
}

// ─── IAIF on one snapshot ────────────────────────────────────────────────────

interface SnapshotResult { naq: number[]; cq: number[]; pulses: number[][]; f1: number | null; f2: number | null }

function analyzeSnapshot(raw: Float32Array, sampleRate: number, f0: number): SnapshotResult | null {
  const factor = Math.max(1, Math.round(sampleRate / TARGET_FS))
  const fs = sampleRate / factor
  const s = highpass(decimate(raw, factor))
  const p = Math.round(fs / 1000)     // vocal tract order (16 at 16 kHz; higher orders start modelling harmonics)

  const ag1 = lpc(s, 1)
  const avt1 = lpc(inverseFilter(ag1, s), p)
  const g1 = integrate(inverseFilter(avt1, s))
  const ag2 = lpc(g1, 4)
  const y2 = integrate(inverseFilter(ag2, s))
  const avt2 = lpc(y2, p)
  const dgAll = inverseFilter(avt2, s)          // glottal flow derivative
  const flowAll = integrate(dgAll, 0.999)       // nearly ideal integrator; drift is removed per cycle

  // drop filter start-up and the window edges
  const a0 = Math.floor(dgAll.length * 0.12), a1 = Math.floor(dgAll.length * 0.92)
  const dg = dgAll.slice(a0, a1), flow = flowAll.slice(a0, a1)
  const T = fs / f0
  if (dg.length < T * 4) return null

  // glottal closure instants: the strongest negative peak of the derivative in each period
  const gcis: number[] = []
  let first = 0
  for (let i = 1; i < Math.min(dg.length, Math.round(T)); i++) if (dg[i] < dg[first]) first = i
  gcis.push(first)
  while (true) {
    const prev = gcis[gcis.length - 1]
    const lo = Math.round(prev + 0.7 * T), hi = Math.round(prev + 1.3 * T)
    if (hi >= dg.length) break
    let best = lo
    for (let i = lo; i <= hi; i++) if (dg[i] < dg[best]) best = i
    gcis.push(best)
  }

  const out: SnapshotResult = { naq: [], cq: [], pulses: [], ...formants(avt2, fs) }
  for (let c = 0; c + 1 < gcis.length; c++) {
    const st = gcis[c], en = gcis[c + 1], len = en - st
    if (len < T * 0.7 || len > T * 1.3) continue
    // detrend between the two closures (flow should be at its base there)
    const seg = Array.from({ length: len + 1 }, (_, i) => flow[st + i] - (flow[st] + ((flow[en] - flow[st]) * i) / len))
    const mn = Math.min(...seg), mx = Math.max(...seg)
    const fac = mx - mn
    const dpeak = -dg[en]
    if (fac <= 0 || dpeak <= 0) continue
    out.naq.push(fac / (dpeak * len))
    out.cq.push(seg.filter(v => v - mn < 0.1 * fac).length / seg.length)
    out.pulses.push(Array.from({ length: 64 }, (_, k) => (seg[Math.round((k / 63) * len)] - mn) / fac))
  }
  return out.naq.length ? out : null
}

const median = (a: number[]) => { const s = [...a].sort((x, y) => x - y); return s[Math.floor(s.length / 2)] }

/** Analyse several short, steady voice snapshots (each ~4096 samples) of one take. */
export function analyzeGlottal(snaps: { buf: Float32Array; f0: number }[], sampleRate: number): GlottalReport | null {
  const naq: number[] = [], cq: number[] = [], pulses: number[][] = [], f1s: number[] = [], f2s: number[] = [], f0s: number[] = []
  for (const s of snaps) {
    if (s.f0 < 70 || s.f0 > 600) continue
    const r = analyzeSnapshot(s.buf, sampleRate, s.f0)
    if (!r) continue
    naq.push(...r.naq); cq.push(...r.cq); pulses.push(...r.pulses); f0s.push(s.f0)
    if (r.f1) f1s.push(r.f1)
    if (r.f2) f2s.push(r.f2)
  }
  if (naq.length < 4) return null
  const mNaq = median(naq)
  // representative pulse: point-wise median of the cycles closest to the median NAQ
  const order = naq.map((v, i) => ({ d: Math.abs(v - mNaq), i })).sort((a, b) => a.d - b.d).slice(0, Math.max(3, Math.floor(naq.length / 3)))
  const pulse = Array.from({ length: 64 }, (_, k) => median(order.map(o => pulses[o.i][k])))
  const spread = median(naq.map(v => Math.abs(v - mNaq))) / mNaq
  const f0 = median(f0s)
  return {
    naq: Math.round(mNaq * 1000) / 1000,
    cq: Math.round(median(cq) * 100) / 100,
    pulse,
    f1: f1s.length ? Math.round(median(f1s)) : null,
    f2: f2s.length ? Math.round(median(f2s)) : null,
    cycles: naq.length,
    reliable: naq.length >= 8 && spread < 0.35 && f0 <= 450,
    f0: Math.round(f0),
  }
}

/** Reference pulse of a relaxed, efficient voice (Rosenberg model): closed 40%, opening 40%, closing 20%. */
export function referencePulse(): number[] {
  return Array.from({ length: 64 }, (_, k) => {
    const t = k / 63
    if (t < 0.4) return 0
    if (t < 0.8) return 0.5 - 0.5 * Math.cos((Math.PI * (t - 0.4)) / 0.4)
    return Math.cos((Math.PI / 2) * ((t - 0.8) / 0.2))
  })
}

export type FoldMode = 'pressed' | 'balanced' | 'breathy'
export function foldModeOf(naq: number): FoldMode {
  // thresholds calibrated on synthetic voices (this estimator reads ~0.01–0.04 above the true NAQ)
  return naq < 0.1 ? 'pressed' : naq > 0.175 ? 'breathy' : 'balanced'
}
