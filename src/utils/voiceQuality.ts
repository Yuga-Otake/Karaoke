// Voice-quality and expression estimates from the microphone signal.
// These are rough acoustic indicators (they also depend on the mic and the vowel),
// best used to compare yourself with yourself under the same conditions.
//
//  • H1–H2   level difference between the 1st and 2nd harmonic.
//            Low/negative → pressed, tight voice (力み). High → breathy (息もれ).
//  • HNR     harmonics-to-noise ratio from the pitch detector's periodicity.
//            Low → hoarse / noisy (かすれ).
//  • SPR     singing power ratio: strongest peak at 2–4 kHz minus strongest at 0–2 kHz.
//            Closer to 0 → more "ring" (響き, singer's formant).

import { GlottalReport, foldModeOf, FoldMode } from './glottal'

export interface QFrame {
  t: number
  midi: number | null
  db: number
  h1h2?: number
  hnr?: number
  spr?: number
}

const SILENT_DB = -100

/** Per-frame spectral measures. `spectrum` is AnalyserNode.getFloatFrequencyData output (dB). */
export function measureSpectrum(spectrum: Float32Array, f0: number, sampleRate: number, fftSize: number) {
  const bin = sampleRate / fftSize
  const peak = (hz: number, radius: number) => {
    const c = Math.round(hz / bin)
    const r = Math.max(1, Math.round(radius / bin))
    let best = SILENT_DB
    for (let i = Math.max(0, c - r); i <= Math.min(spectrum.length - 1, c + r); i++) best = Math.max(best, spectrum[i])
    return best
  }
  const maxIn = (lo: number, hi: number) => {
    let best = SILENT_DB
    for (let i = Math.max(1, Math.floor(lo / bin)); i <= Math.min(spectrum.length - 1, Math.ceil(hi / bin)); i++) best = Math.max(best, spectrum[i])
    return best
  }
  let h1h2: number | undefined
  if (f0 > bin * 3 && f0 * 2 < sampleRate / 2) {
    const h1 = peak(f0, f0 * 0.12), h2 = peak(2 * f0, f0 * 0.12)
    if (h1 > SILENT_DB + 1 && h2 > SILENT_DB + 1) h1h2 = h1 - h2
  }
  const spr = maxIn(2000, 4000) - maxIn(70, 2000)
  return { h1h2, spr }
}

export function hnrFromAperiodicity(ap: number): number {
  const a = Math.min(0.99, Math.max(0.0005, ap))
  return Math.max(0, Math.min(40, 10 * Math.log10((1 - a) / a)))
}

// ─── Report ──────────────────────────────────────────────────────────────────

export interface QualityReport {
  frames: number                 // voiced frames analysed
  h1h2: number | null            // dB (median)
  hnr: number | null             // dB (median)
  spr: number | null             // dB (median)
  byPitch: { label: string; lo: number; hi: number; h1h2: number; count: number }[]
  pressTrend: number | null      // H1–H2 change from the low third to the high third (dB)
  vibrato: { notes: number; withVibrato: number; rate: number | null; extent: number | null }
  dynamics: number | null        // dB range (p90 - p10)
  onsets: { hard: number; soft: number; breathy: number }
  sustain: boolean               // a single held tone (long tone): dynamics/onsets don't apply
  glottal?: GlottalReport | null // vocal-fold motion estimated by inverse filtering
  tips: string[]
}

const median = (a: number[]) => {
  if (!a.length) return null
  const s = [...a].sort((x, y) => x - y)
  return s[Math.floor(s.length / 2)]
}
const pct = (a: number[], p: number) => {
  const s = [...a].sort((x, y) => x - y)
  return s[Math.min(s.length - 1, Math.floor(s.length * p))]
}

const NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B']
const nm = (m: number) => NAMES[((Math.round(m) % 12) + 12) % 12] + (Math.floor(Math.round(m) / 12) - 1)

/** Vibrato on one sustained stretch of pitch (in fractional MIDI). */
function vibratoOf(pts: { t: number; midi: number }[]): { rate: number; extent: number } | null {
  if (pts.length < 16) return null
  const dur = pts[pts.length - 1].t - pts[0].t
  if (dur < 0.6) return null
  // detrend with a linear fit, in cents
  const n = pts.length
  const mt = pts.reduce((a, p) => a + p.t, 0) / n
  const mm = pts.reduce((a, p) => a + p.midi, 0) / n
  let num = 0, den = 0
  for (const p of pts) { num += (p.t - mt) * (p.midi - mm); den += (p.t - mt) ** 2 }
  const k = den ? num / den : 0
  const c = pts.map(p => (p.midi - (mm + k * (p.t - mt))) * 100)
  // light smoothing, then zero crossings
  const sm = c.map((_, i) => (c[Math.max(0, i - 1)] + c[i] + c[Math.min(n - 1, i + 1)]) / 3)
  let crossings = 0
  for (let i = 1; i < n; i++) if ((sm[i - 1] < 0) !== (sm[i] < 0)) crossings++
  const rate = crossings / 2 / dur
  // RMS × √2 equals the amplitude of a sine-like vibrato
  const extent = Math.sqrt(c.reduce((a, x) => a + x * x, 0) / n) * Math.SQRT2   // unsmoothed: smoothing shrinks the width
  return { rate, extent }
}

export function analyzeQuality(frames: QFrame[], notes?: { midi: number; start: number; end: number }[], opts: { sustain?: boolean } = {}): QualityReport {
  const voiced = frames.filter(f => f.midi !== null && f.db > SILENT_DB + 10) as (QFrame & { midi: number })[]
  const h1h2s = voiced.map(f => f.h1h2).filter((x): x is number => x !== undefined && isFinite(x))
  const hnrs = voiced.map(f => f.hnr).filter((x): x is number => x !== undefined)
  const sprs = voiced.map(f => f.spr).filter((x): x is number => x !== undefined && isFinite(x))

  // H1–H2 by pitch: thirds of the sung range
  const byPitch: QualityReport['byPitch'] = []
  let pressTrend: number | null = null
  const withH = voiced.filter(f => f.h1h2 !== undefined && isFinite(f.h1h2))
  if (withH.length >= 30) {
    const ms = withH.map(f => f.midi).sort((a, b) => a - b)
    const lo = ms[Math.floor(ms.length * 0.05)], hi = ms[Math.floor(ms.length * 0.95)]
    if (hi - lo >= 4) {
      const cut1 = lo + (hi - lo) / 3, cut2 = lo + 2 * (hi - lo) / 3
      const groups: [string, number, number][] = [['低い音', -Infinity, cut1], ['中間', cut1, cut2], ['高い音', cut2, Infinity]]
      for (const [label, a, b] of groups) {
        const g = withH.filter(f => f.midi >= a && f.midi < b).map(f => f.h1h2 as number)
        if (g.length >= 8) byPitch.push({ label, lo: Math.max(a, lo), hi: Math.min(b, hi), h1h2: median(g) as number, count: g.length })
      }
      if (byPitch.length === 3) pressTrend = byPitch[2].h1h2 - byPitch[0].h1h2
    }
  }

  // Vibrato on long notes (or one long stretch if no notes given)
  const stretches: { t: number; midi: number }[][] = []
  if (notes && notes.length) {
    for (const n of notes) {
      if (n.end - n.start < 0.8) continue
      stretches.push(voiced.filter(f => f.t >= n.start + 0.25 && f.t <= n.end - 0.05).map(f => ({ t: f.t, midi: f.midi })))
    }
  } else {
    let cur: { t: number; midi: number }[] = []
    for (const f of frames) {
      if (f.midi === null) { if (cur.length) stretches.push(cur.slice(Math.min(10, cur.length))); cur = [] } else cur.push({ t: f.t, midi: f.midi })
    }
    if (cur.length) stretches.push(cur.slice(Math.min(10, cur.length)))
  }
  const vibs = stretches.map(vibratoOf).filter((v): v is { rate: number; extent: number } => v !== null)
  const withVib = vibs.filter(v => v.rate >= 4 && v.rate <= 8.5 && v.extent >= 18)
  const vibrato = {
    notes: vibs.length,
    withVibrato: withVib.length,
    rate: withVib.length ? Math.round(median(withVib.map(v => v.rate))! * 10) / 10 : null,
    extent: withVib.length ? Math.round(median(withVib.map(v => v.extent))!) : null,
  }

  // Dynamics
  const dbs = voiced.map(f => f.db)
  const dynamics = dbs.length >= 20 ? Math.round(pct(dbs, 0.9) - pct(dbs, 0.1)) : null

  // Onsets after silence: breathy (noise before the pitch), hard (sudden jump), soft
  const onsets = { hard: 0, soft: 0, breathy: 0 }
  const allDb = frames.map(f => f.db)
  const floor = allDb.length ? pct(allDb, 0.1) : -60
  for (let i = 3; i < frames.length; i++) {
    const f = frames[i]
    if (f.midi === null) continue
    const prev = frames.slice(Math.max(0, i - 8), i)
    if (prev.length < 3 || prev.slice(-3).some(p => p.midi !== null)) continue   // not after silence
    const noisy = prev.slice(-4).filter(p => p.midi === null && p.db > floor + 15).length
    const jump = f.db - Math.max(...prev.slice(-2).map(p => p.db))
    if (noisy >= 2) onsets.breathy++
    else if (jump >= 24) onsets.hard++
    else onsets.soft++
  }

  const report: QualityReport = {
    frames: voiced.length,
    h1h2: median(h1h2s) !== null ? Math.round(median(h1h2s)! * 10) / 10 : null,
    hnr: median(hnrs) !== null ? Math.round(median(hnrs)! * 10) / 10 : null,
    spr: median(sprs) !== null ? Math.round(median(sprs)!) : null,
    byPitch: byPitch.map(b => ({ ...b, h1h2: Math.round(b.h1h2 * 10) / 10 })),
    pressTrend: pressTrend !== null ? Math.round(pressTrend * 10) / 10 : null,
    vibrato,
    dynamics,
    onsets,
    sustain: !!opts.sustain,
    tips: [],
  }
  report.tips = qualityTips(report)
  return report
}

export function rangeLabel(lo: number, hi: number) {
  return `${nm(lo)}〜${nm(hi)}`
}

/**
 * Pressed / balanced / breathy, from a single source so the panel never contradicts itself:
 * the inverse-filtering estimate when it is reliable (it compensates the mic's low cut),
 * otherwise H1–H2 (which a mic's low cut pushes towards "pressed").
 */
export function pressVerdict(r: QualityReport): { mode: FoldMode | null; source: 'glottal' | 'h1h2' } {
  if (r.glottal?.reliable) return { mode: foldModeOf(r.glottal.naq), source: 'glottal' }
  if (r.h1h2 === null) return { mode: null, source: 'h1h2' }
  return { mode: r.h1h2 < -3 ? 'pressed' : r.h1h2 > 12 ? 'breathy' : 'balanced', source: 'h1h2' }
}

/** Attach the glottal estimate and rebuild the tips with it. */
export function withGlottal(q: QualityReport, g: GlottalReport | null): QualityReport {
  q.glottal = g
  q.tips = qualityTips(q)
  return q
}

function qualityTips(r: QualityReport): string[] {
  const t: string[] = []
  if (r.frames < 20) return ['声の分析に十分な長さがありませんでした。もう少し長く歌ってみてください。']
  const v = pressVerdict(r).mode
  if (v === 'pressed') t.push('声が詰まり気味です（喉に力が入っている可能性）。あくびをする時の喉の開き方で、息を流しながら歌いましょう。')
  else if (v === 'breathy') t.push('息もれが多めの声です。ハミングや「ン」で声の芯（声帯がしっかり閉じた感覚）をつかみましょう。')
  if (r.pressTrend !== null && r.pressTrend < -5) t.push(`高い音ほど声が詰まっていきます（力みの典型的なクセ）。高い音で喉を上げない・押さないように。リップロールで高音を練習するか、キーを下げてみましょう。`)
  if (r.hnr !== null && r.hnr < 10) t.push('かすれ・雑音っぽさが多めです。喉の疲れや乾燥、息もれが原因のことがあります。水分をとり、無理せず休みましょう。')
  if (r.spr !== null && r.spr < -32) t.push('響きが少なめ（こもり気味）です。口を縦に開け、声を顔の前に響かせるイメージで。')
  else if (r.spr !== null && r.spr > -18) t.push('よく通る響きのある声です。')
  if (!r.sustain && r.vibrato.notes >= 3 && r.vibrato.withVibrato === 0) t.push('長い音でビブラートはまだ出ていません。まずはまっすぐ伸ばせればOK。慣れてきたら「表現」タブで練習してみましょう。')
  if (r.vibrato.rate !== null && r.vibrato.rate > 7.5) t.push(`ビブラートが速め（約${r.vibrato.rate}回/秒）です。5〜6回/秒くらいを目安に、ゆったり揺らしてみましょう。`)
  if (!r.sustain && r.dynamics !== null && r.dynamics < 6) t.push('強弱の変化が少なめです。フレーズの山で少し大きく、終わりで少し小さくすると表情がつきます。')
  const on = r.onsets, total = on.hard + on.soft + on.breathy
  if (!r.sustain && total >= 3 && on.hard / total > 0.5) t.push('音の出だしが硬めです（喉で息を止めてから出している可能性）。息を吐きながら、柔らかく声を乗せる練習を。')
  if (!r.sustain && total >= 3 && on.breathy / total > 0.5) t.push('出だしで息が先に漏れています。声と息を同時に出すイメージで。')
  if (!t.length) t.push('大きなクセは見つかりませんでした。この状態を保ちましょう。')
  return t
}
