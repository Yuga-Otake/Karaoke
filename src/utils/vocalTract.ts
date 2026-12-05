// Real-time vocal-tract estimate from one short audio frame: formants (LPC roots) and
// vocal-tract length (formant dispersion). The drawn tract is built from these (articulation()),
// because tube area functions from reflection coefficients proved far too noisy on real voices.
import { decimate, polyRoots } from './glottal'

const C = 35000           // speed of sound in warm, moist air (cm/s)
const TARGET_FS = 11000   // formants up to ~5 kHz

export interface TractFrame {
  formants: number[]      // F1..F4 (Hz), may be fewer
  vtl: number | null      // vocal-tract length (cm) from formant dispersion
}

/** Reflection coefficients (Levinson–Durbin), plus the predictor polynomial. */
function levinson(x: Float64Array, order: number, lagBw = 0, fs = 1): Float64Array {
  const n = x.length
  const r = new Float64Array(order + 1)
  for (let lag = 0; lag <= order; lag++) { let s = 0; for (let i = lag; i < n; i++) s += x[i] * x[i - lag]; r[lag] = s }
  // Gaussian lag window: smooths away the harmonic comb so high voices don't pull F1 onto a harmonic
  if (lagBw > 0) for (let lag = 1; lag <= order; lag++) r[lag] *= Math.exp(-0.5 * ((2 * Math.PI * lagBw * lag) / fs) ** 2)
  r[0] *= 1 + 1e-4
  const a = new Float64Array(order + 1); a[0] = 1
  let err = r[0]
  if (err <= 0) return a
  for (let i = 1; i <= order; i++) {
    let acc = r[i]
    for (let j = 1; j < i; j++) acc += a[j] * r[i - j]
    const ki = -acc / err
    const prev = a.slice()
    for (let j = 1; j < i; j++) a[j] = prev[j] + ki * prev[i - j]
    a[i] = ki
    err *= 1 - ki * ki
    if (err <= 0) break
  }
  return a
}

function prepare(buf: Float32Array, sampleRate: number): { x: Float64Array; fs: number } {
  const factor = Math.max(1, Math.round(sampleRate / TARGET_FS))
  const d = decimate(buf, factor)
  const fs = sampleRate / factor
  // pre-emphasis removes the glottal source + lip radiation tilt (Wakita), then Hamming window
  const x = new Float64Array(d.length)
  for (let i = d.length - 1; i > 0; i--) x[i] = d[i] - 0.97 * d[i - 1]
  for (let i = 0; i < x.length; i++) x[i] *= 0.54 - 0.46 * Math.cos((2 * Math.PI * i) / (x.length - 1))
  return { x, fs }
}

/** In-place radix-2 FFT (re, im of length 2^k). */
function fft(re: Float64Array, im: Float64Array, inverse = false) {
  const n = re.length
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1
    for (; j & bit; bit >>= 1) j ^= bit
    j ^= bit
    if (i < j) { [re[i], re[j]] = [re[j], re[i]]; [im[i], im[j]] = [im[j], im[i]] }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = ((inverse ? 2 : -2) * Math.PI) / len
    const wr = Math.cos(ang), wi = Math.sin(ang)
    for (let i = 0; i < n; i += len) {
      let cr = 1, ci = 0
      for (let k = 0; k < len / 2; k++) {
        const a = i + k, b = a + len / 2
        const tr = re[b] * cr - im[b] * ci, ti = re[b] * ci + im[b] * cr
        re[b] = re[a] - tr; im[b] = im[a] - ti; re[a] += tr; im[a] += ti
        const t = cr * wr - ci * wi; ci = cr * wi + ci * wr; cr = t
      }
    }
  }
  if (inverse) for (let i = 0; i < n; i++) { re[i] /= n; im[i] /= n }
}

/**
 * Autocorrelation of the "true envelope" (iterative cepstral smoothing that rides on the
 * harmonic peaks). With high voices the harmonics are so far apart that plain LPC snaps
 * formants onto single harmonics; the envelope fixes that.
 */
function envelopeAutocorr(x: Float64Array, fs: number, f0: number, order: number): Float64Array {
  let n = 1
  while (n < x.length * 2) n <<= 1
  const re = new Float64Array(n), im = new Float64Array(n)
  re.set(x)
  fft(re, im)
  const logP = new Float64Array(n)
  for (let i = 0; i < n; i++) logP[i] = Math.log(re[i] * re[i] + im[i] * im[i] + 1e-12)
  const q = Math.max(4, Math.floor((0.8 * fs) / f0))          // keep quefrencies below one period
  let env = logP.slice()
  const cur = logP.slice()
  for (let it = 0; it < 10; it++) {
    const cr = cur.slice(), ci = new Float64Array(n)
    fft(cr, ci, true)
    for (let k = q + 1; k < n - q; k++) { cr[k] = 0; ci[k] = 0 }
    const ei = ci
    fft(cr, ei)
    env = cr
    for (let i = 0; i < n; i++) cur[i] = Math.max(logP[i], env[i])
  }
  const pr = new Float64Array(n), pi = new Float64Array(n)
  for (let i = 0; i < n; i++) pr[i] = Math.exp(env[i])
  fft(pr, pi, true)
  return pr.slice(0, order + 1)
}

function levinsonR(r: Float64Array, order: number): Float64Array {
  const a = new Float64Array(order + 1); a[0] = 1
  r[0] *= 1 + 1e-4
  let err = r[0]
  if (err <= 0) return a
  for (let i = 1; i <= order; i++) {
    let acc = r[i]
    for (let j = 1; j < i; j++) acc += a[j] * r[i - j]
    const ki = -acc / err
    const prev = a.slice()
    for (let j = 1; j < i; j++) a[j] = prev[j] + ki * prev[i - j]
    a[i] = ki
    err *= 1 - ki * ki
    if (err <= 0) break
  }
  return a
}

export function analyzeTract(buf: Float32Array, sampleRate: number, f0: number | null = null): TractFrame | null {
  const { x, fs } = prepare(buf, sampleRate)
  let e = 0
  for (let i = 0; i < x.length; i++) e += x[i] * x[i]
  if (e < 1e-9) return null

  // formants: order fs/1000 + 2
  const order = Math.round(fs / 1000) + 2
  const a = f0 ? levinsonR(envelopeAutocorr(x, fs, f0, order), order) : levinson(x, order, f0 ? 0.5 * f0 : 0, fs)
  const fm = polyRoots(a)
    .filter(([, im]) => im > 0)
    .map(([re, im]) => ({ f: (Math.atan2(im, re) * fs) / (2 * Math.PI), bw: (-Math.log(Math.hypot(re, im)) * fs) / Math.PI }))
    .filter(p => p.f > 180 && p.f < fs / 2 - 300 && p.bw > 0 && p.bw < (p.f < 1000 ? 700 : 400))   // F1 is often broad
    .sort((p, q) => p.f - q.f)
    .map(p => p.f)
  const formants = fm.slice(0, 4)

  // formant dispersion ΔF = c / 2L (Fitch 1997)
  let vtl: number | null = null
  if (formants.length >= 3) {
    const n = formants.length
    const df = (formants[n - 1] - formants[0]) / (n - 1)
    if (df > 600) vtl = C / (2 * df)
  }

  return { formants, vtl }
}

/** Formants rescaled to a 17 cm (adult male) tract, so one vowel chart fits every voice. */
export function normalizeFormants(f: number[], vtl: number | null): number[] {
  const s = vtl ? vtl / 17 : 1
  return f.map(v => v * s)
}

/** Nearest Japanese vowel from normalised F1/F2 (adult-male reference values). */
const VOWELS: [string, number, number][] = [['ア', 750, 1250], ['イ', 330, 2300], ['ウ', 380, 1350], ['エ', 500, 1900], ['オ', 500, 870]]
export function nearestVowel(f1: number, f2: number): { vowel: string; dist: number } {
  let best = VOWELS[0], bd = Infinity
  for (const v of VOWELS) {
    const d = Math.hypot(Math.log(f1 / v[1]) * 1.2, Math.log(f2 / v[2]))
    if (d < bd) { bd = d; best = v }
  }
  return { vowel: best[0], dist: bd }
}
export const VOWEL_REF = VOWELS

/** Mouth shape for drawing (0–1): jaw opening from F1, tongue frontness from F2, lip rounding from low F2+F3. */
export function articulation(f1: number, f2: number, f3: number | undefined) {
  const clamp = (v: number) => Math.max(0, Math.min(1, v))
  const open = clamp((f1 - 280) / (800 - 280))
  const front = clamp((Math.log(f2) - Math.log(800)) / (Math.log(2300) - Math.log(800)))
  const round = clamp(1 - ((f2 + (f3 ?? 2500)) - 2900) / (4500 - 2900)) * (1 - open * 0.6)
  return { open, front, round }
}

const med = (a: number[]) => { const s = [...a].sort((x, y) => x - y); return s[s.length >> 1] }

export interface TractState {
  f: number[]             // smoothed F1..F3, normalised to a 17 cm tract
  vowel: string | null
  larynx: number | null   // % tract-length change vs the start of this phrase (− = larynx up)
}

/**
 * Smooths frame estimates and tracks the larynx relative to the start of each phrase.
 * Tract length also depends on the vowel, so the reference is retaken whenever the vowel changes:
 * what is left is what matters for singing — does the larynx climb as the pitch climbs?
 */
export class TractTracker {
  private fq: number[][] = []
  private vq: number[] = []
  private all: number[] = []
  private silent = 99
  private ref: number | null = null
  private refSamples: number[] = []
  private refF2: number | null = null
  private rejects = 0

  push(frame: TractFrame | null, voiced: boolean, f0 = 0): TractState | null {
    if (!voiced) {
      if (++this.silent > 6) this.fq.length = 0
      return null
    }
    if (this.silent > 10) this.newRef()              // a new phrase after a pause
    this.silent = 0
    if (frame && frame.formants.length >= 3 && frame.formants[0] < 1100) {
      this.rejects = 0
      this.fq.push(frame.formants); if (this.fq.length > 7) this.fq.shift()
      if (frame.vtl && frame.vtl > 10 && frame.vtl < 23) {
        this.vq.push(frame.vtl); if (this.vq.length > 9) this.vq.shift()
        if (f0 < 350) { this.all.push(frame.vtl); if (this.all.length > 400) this.all.shift() }
      }
    }
    else if (++this.rejects > 5) this.fq.length = 0      // don't keep showing a stale shape
    if (this.fq.length < 3) return null
    const raw = [0, 1, 2].map(i => med(this.fq.map(x => x[i])))
    const speaker = this.all.length >= 10 ? med(this.all) : 17
    const f = normalizeFormants(raw, speaker)
    const nv = nearestVowel(f[0], f[1])
    const vowel = nv.dist < 0.35 ? nv.vowel : null
    // The tongue moved to another vowel (F2 = front/back) → tract length changes for that reason
    // alone, so take a new reference. F1 is not used: it creeps up with pitch on high notes.
    if (this.refF2 !== null && Math.abs(Math.log(raw[1] / this.refF2)) > 0.15) this.newRef()
    if (this.refF2 === null) this.refF2 = raw[1]
    if (this.ref === null) {
      if (frame?.vtl && frame.vtl > 10 && frame.vtl < 23) this.refSamples.push(frame.vtl)
      if (this.refSamples.length >= 14) this.ref = med(this.refSamples)
    }
    // above ~350 Hz the harmonics are too sparse to place the formants reliably
    let larynx = f0 < 350 && this.ref !== null && this.vq.length >= 5
      ? Math.round(((med(this.vq) - this.ref) / this.ref) * 1000) / 10 : null
    if (larynx !== null && Math.abs(larynx) > 25) larynx = null     // a formant was mis-tracked, not a real move
    return { f, vowel, larynx }
  }

  private newRef() {
    this.ref = null; this.refSamples = []; this.refF2 = null; this.vq = []
  }
}
