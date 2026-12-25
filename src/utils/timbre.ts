// Voice colour ("声色") and resonance, measured live from the spectrum, compared with the
// singer's own everyday voice (phones colour the sound differently, so only changes are judged).
import { measureSpectrum, hnrFromAperiodicity } from './voiceQuality'
import { noteText, type TractLive } from './tractMissions'
import type { TractFrame } from './vocalTract'

export interface Timbre {
  ring: number        // dB: level 2.2–3.8 kHz vs below (singer's formant / "ring")
  bright: number      // dB: level 1–2.2 kHz vs 0.2–1 kHz (vowel colour; the 2–4 kHz ring band is kept out)
  h1h2: number | null // dB, corrected for the vowel's resonances: + breathy … − pressed
  hnr: number | null  // dB: clarity (little noise)
}

/** Gain (dB) the vowel's resonances add at frequency f (Iseli & Alwan 2004). */
function formantGain(f: number, formants: number[], fs: number): number {
  let g = 0
  for (const F of formants) {
    const bw = 60 + F * 0.03
    const r = Math.exp((-Math.PI * bw) / fs), w = (2 * Math.PI * f) / fs, th = (2 * Math.PI * F) / fs
    const den = (1 - 2 * r * Math.cos(w - th) + r * r) * (1 - 2 * r * Math.cos(w + th) + r * r)
    g += 10 * Math.log10((1 - 2 * r * Math.cos(th) + r * r) ** 2 / den)
  }
  return g
}

/**
 * One frame. `spec` is analyser.getFloatFrequencyData (dB), `frame` the tract analysis of the same
 * moment and `formants` the smoothed F1.. in Hz.
 *
 * Ring and brightness are averaged over the smooth spectral envelope, not over the raw spectrum:
 * raw band levels swing by up to 10 dB as harmonics slide past a formant when only the pitch changes.
 */
export function measureTimbre(spec: Float32Array, sampleRate: number, fftSize: number, f0: number, ap: number | null, frame: TractFrame, formants: number[]): Timbre | null {
  const { env, envHz } = frame
  if (!env || !envHz) return null
  // deep valleys are room noise, not voice: ignore anything 50 dB below the strongest part
  let top = -Infinity
  for (let i = Math.ceil(200 / envHz); i < env.length && i * envHz < 4000; i++) top = Math.max(top, env[i])
  const floor = top - 50 * Math.LN10 / 10
  const band = (lo: number, hi: number) => {
    let s = 0, n = 0
    for (let i = Math.ceil(lo / envHz); i <= Math.min(env.length - 1, Math.floor(hi / envHz)); i++) { s += Math.max(floor, env[i]); n++ }
    return (s / Math.max(1, n)) * 10 / Math.LN10
  }
  // Without the correction H1–H2 mostly measures the vowel. Right next to F1 even the corrected
  // value depends on a few Hz of F1 error, so it is left out there.
  const { h1h2 } = measureSpectrum(spec, f0, sampleRate, fftSize)
  const near = (f: number) => Math.abs(Math.log(f / formants[0])) < 0.2
  const h = h1h2 === undefined || near(f0) || near(2 * f0) ? null
    : h1h2 - (formantGain(f0, formants, sampleRate) - formantGain(2 * f0, formants, sampleRate))
  return { ring: band(2200, 3800) - band(200, 2200), bright: band(1000, 2200) - band(200, 1000), h1h2: h, hnr: ap === null ? null : hnrFromAperiodicity(ap) }
}

const med = (a: number[]) => { const s = [...a].sort((x, y) => x - y); return s[s.length >> 1] }

/** Median over the last ~0.4 s so the numbers don't flicker. */
export class TimbreSmoother {
  private q: Timbre[] = []
  push(t: Timbre | null): Timbre | null {
    if (!t) { this.q = []; return null }
    this.q.push(t); if (this.q.length > 8) this.q.shift()
    if (this.q.length < 3) return null
    const pick = (k: keyof Timbre) => { const v = this.q.map(x => x[k]).filter((x): x is number => x !== null); return v.length ? med(v) : null }
    return { ring: pick('ring')!, bright: pick('bright')!, h1h2: pick('h1h2'), hnr: pick('hnr') }
  }
}

// ── the everyday voice, vowel by vowel ──────────────────────────────────────

/** One held vowel of the everyday voice. */
export interface ProfilePoint { vowel: string; midi: number; ring: number; bright: number; h1h2: number | null; hnr: number | null; f1: number; f2: number }
export interface VoiceProfile { date: string; points: ProfilePoint[] }

/** Semitones beyond the measured notes where the comparison is still allowed. */
const REACH = 3

/** The everyday voice on this vowel and pitch, or null when it was never measured there. */
export function baseAt(p: VoiceProfile, vowel: string | null, midi: number): Omit<ProfilePoint, 'vowel' | 'midi'> | null {
  const q = p.points.filter(x => x.vowel === vowel).sort((a, b) => a.midi - b.midi)
  if (!q.length || midi < q[0].midi - REACH || midi > q[q.length - 1].midi + REACH) return null
  let a = q[0], b = q[0]
  if (midi >= q[q.length - 1].midi) a = b = q[q.length - 1]
  else for (let i = 1; i < q.length; i++) if (midi >= q[i - 1].midi && midi < q[i].midi) { a = q[i - 1]; b = q[i] }
  const k = a === b ? 0 : (midi - a.midi) / (b.midi - a.midi)
  const mix = (x: number, y: number) => x + (y - x) * k
  const mixN = (x: number | null, y: number | null) => x === null || y === null ? x ?? y : mix(x, y)
  return {
    ring: mix(a.ring, b.ring), bright: mix(a.bright, b.bright), f1: mix(a.f1, b.f1), f2: mix(a.f2, b.f2),
    h1h2: mixN(a.h1h2, b.h1h2), hnr: mixN(a.hnr, b.hnr),
  }
}

/** The singer's own F1/F2 per vowel, for recognising their vowels. */
export function personalVowels(p: VoiceProfile): [string, number, number][] {
  return [...new Set(p.points.map(x => x.vowel))].map(v => {
    const q = p.points.filter(x => x.vowel === v)
    return [v, med(q.map(x => x.f1)), med(q.map(x => x.f2))]
  })
}

/** Changes from the everyday voice on the same vowel and pitch (dB). */
export interface TimbreRel { ring: number; bright: number; h1h2: number | null; hnr: number | null }
export function relTimbre(t: Timbre, p: VoiceProfile, vowel: string | null, midi: number | null): TimbreRel | null {
  const b = midi === null ? null : baseAt(p, vowel, midi)
  const diff = (x: number | null, y: number | null) => x === null || y === null ? null : x - y
  if (!b) return null
  return { ring: t.ring - b.ring, bright: t.bright - b.bright, h1h2: diff(t.h1h2, b.h1h2), hnr: diff(t.hnr, b.hnr) }
}

/** Why there is nothing to compare with right now. */
export function relNote(p: VoiceProfile, vowel: string | null, midi: number | null): string {
  if (vowel === null || midi === null) return '母音がはっきりしません。「アー」のように、ひとつの母音で伸ばしてください'
  if (!p.points.some(x => x.vowel === vowel)) return `「${vowel}」は普段の声を測っていないため判定できません`
  return 'この高さは普段の声を測っていないため判定できません。もう少し真ん中の高さで'
}

// v2 keys: values saved before the vowel-by-vowel comparison are not comparable
const PROFILE_KEY = 'vt-voice-profile', BEST_KEY = 'vt-timbre-best2'
export function loadProfile(): VoiceProfile | null {
  try { const b = JSON.parse(localStorage.getItem(PROFILE_KEY) || 'null'); return b && Array.isArray(b.points) && b.points.length ? b : null } catch { return null }
}
export function saveProfile(b: VoiceProfile) { try { localStorage.setItem(PROFILE_KEY, JSON.stringify(b)) } catch { /* private mode */ } }

// ── target colours ──────────────────────────────────────────────────────────

export interface Cond {
  label: string
  test: (r: TimbreRel, l: TractLive) => boolean | null   // null = cannot be judged now
  hint: string
}
export interface TimbrePreset {
  id: string; icon: string; title: string
  sound: string        // what it sounds like
  how: string          // how to make it (throat shape)
  zone: { bright: [number, number]; ring: [number, number] }   // target area on the map
  conds: Cond[]
}

// Thresholds sit above the measuring noise: with an unchanged voice, 90% of readings
// stay within about 2 dB on every vowel and pitch.
const larynxOk: Cond = {
  label: '喉仏が上がらない（「ア」で判定）', test: (_r, l) => l.larynx === null ? null : l.larynx > -3,
  hint: '喉仏が上がっています。あごを軽く引き、あくびの始まりのように喉の奥を広げたまま（図の喉仏を下げる）',
}
const RING_HINT = '響きが足りません。「ネイ」「ニャー」のように、声を鼻の付け根あたりに細く集めるイメージで。喉の奥（声帯のすぐ上）を少しせばめると、キーンとした響きが乗ります'
const ring = (min: number): Cond => ({ label: `響き +${min}dB 以上`, test: r => r.ring >= min, hint: RING_HINT })
/** Breath noise also fills 2–4 kHz, so ring only counts on a clear tone. */
const clear: Cond = { label: '息の音でごまかさない', test: r => r.hnr === null ? null : r.hnr >= -4 && (r.h1h2 === null || r.h1h2 <= 3), hint: '息の雑音が混ざっています。息を減らして、声そのものを響かせて' }

export const PRESETS: TimbrePreset[] = [
  {
    id: 'ring', icon: '🔔', title: 'よく通る響き',
    sound: '小さな声でも遠くまで届く、キーンと芯の通った響き（シンガーズ・フォルマント）',
    how: '「ネイ」「ニャー」で、声を鼻の付け根に集める。喉の奥だけ少しせばめる',
    zone: { bright: [-3, 6], ring: [2.5, 9] },
    conds: [ring(2.5), clear],
  },
  {
    id: 'dark', icon: '🌙', title: '深く暖かい声',
    sound: '落ち着いた、包み込むような丸く深い声',
    how: '「ア」のまま、舌の付け根を下げて、あくびの始まりの喉に。別の母音には変えない',
    zone: { bright: [-8, -2.5], ring: [-6, 6] },
    conds: [
      { label: '明るさ −2.5dB 以下（暗め）', test: r => r.bright <= -2.5, hint: 'まだ明るい色です。同じ母音のまま、舌の付け根を下げて喉の奥に空間を（図の舌が奥へ）' },
      larynxOk,
    ],
  },
  {
    id: 'bright', icon: '☀️', title: '明るく前に出る声',
    sound: '笑顔のような、明るく前に飛んでくる声',
    how: '口角を上げて軽くほほえみ、舌を少し前に。響きを前歯の裏に当てるイメージ',
    zone: { bright: [2.5, 8], ring: [1, 9] },
    conds: [
      { label: '明るさ +2.5dB 以上', test: r => r.bright >= 2.5, hint: 'もう少し明るく。口角を上げてほほえみ、同じ母音のまま舌を少し前へ（図の舌が前へ動く）' },
      ring(1), clear,
    ],
  },
  {
    id: 'chiaro', icon: '✨', title: '明暗のバランス',
    sound: 'クラシックの理想「キアロスクーロ」。キラッとした響き（明）と、深さ（暗）が同時にある声',
    how: '「ア」で、喉はあくびのように広く低く（暗）、響きは鼻の付け根に集めて（明）。両方を同時に',
    zone: { bright: [-2, 2], ring: [2, 9] },
    conds: [
      ring(2), clear,
      { label: '明るさ ±2dB 以内', test: r => Math.abs(r.bright) <= 2, hint: '明るさの偏りがあります。明るすぎるなら舌の付け根を下げ、暗すぎるなら口角を上げて舌を少し前へ' },
      larynxOk,
    ],
  },
  {
    id: 'soft', icon: '🪶', title: '柔らかい息まじり',
    sound: 'ささやくように柔らかく、ふわっと息を含んだ声（バラード向き）',
    how: 'ため息のように息を先に少し流してから声に。声帯を軽く閉じる',
    zone: { bright: [-8, 2], ring: [-6, 6] },
    conds: [
      { label: '普段より息まじり（+2.5dB 以上）', test: r => r.h1h2 === null ? null : r.h1h2 >= 2.5, hint: 'まだ芯が強めです。「ハァ〜」とため息まじりに、息を先に流してから声にしてみて' },
      { label: 'かすれすぎない', test: r => r.hnr === null ? null : r.hnr >= -10, hint: '息が多すぎてかすれています。息の量を少し減らして、声を細く残して' },
    ],
  },
  {
    id: 'core', icon: '💎', title: '芯のある声',
    sound: '息もれのない、まっすぐで澄んだ芯のある声',
    how: '声帯を軽くしっかり閉じる。「ン」のハミングで響きをつかんでから「ア」へ。押しつけない',
    zone: { bright: [-3, 6], ring: [-1, 9] },
    conds: [
      { label: '普段より芯がある（−1.5dB 以下）', test: r => r.h1h2 === null ? null : r.h1h2 <= -1.5, hint: 'もう少し芯を。「ン」のハミングから「ア」に開くと、声帯が閉じた感覚がつかめます' },
      { label: '押しつけない', test: r => r.h1h2 === null ? null : r.h1h2 >= -7, hint: '声帯を押しつけすぎです。音量を2割下げて、ため息のように楽に' },
      { label: '澄んでいる', test: r => r.hnr === null ? null : r.hnr >= -2, hint: '声にかすれ（雑音）が混ざっています。息の量を少し減らして、まっすぐ伸ばして' },
    ],
  },
]

/** What to tell the singer about the first condition that fails or cannot be judged. */
export function condHint(p: TimbrePreset, r: TimbreRel, l: TractLive): string {
  for (const want of [false, null]) for (const c of p.conds) {
    if (c.test(r, l) !== want) continue
    if (want === false) return c.hint
    return c === larynxOk ? noteText(l.note) : 'この母音と高さでは声の閉じ方を判定できません。「ア」で、少し高さを変えてみて'
  }
  return ''
}

const CLEARED_KEY = 'vt-timbre-cleared2'
export function loadTimbreCleared(): Record<string, string> { try { return JSON.parse(localStorage.getItem(CLEARED_KEY) || '{}') } catch { return {} } }
export function saveTimbreCleared(id: string) {
  const c = loadTimbreCleared(); c[id] = new Date().toISOString()
  try { localStorage.setItem(CLEARED_KEY, JSON.stringify(c)) } catch { /* private mode */ }
}

// ── my best voice ───────────────────────────────────────────────────────────

export interface BestVoice { ring: number; bright: number; h1h2: number | null; f1: number; f2: number; vowel: string | null; date: string }
export function loadBest(): BestVoice | null { try { return JSON.parse(localStorage.getItem(BEST_KEY) || 'null') } catch { return null } }
export function saveBest(b: BestVoice) { try { localStorage.setItem(BEST_KEY, JSON.stringify(b)) } catch { /* private mode */ } }

/** 0–100 closeness to the saved best voice, plus the biggest difference to fix. */
export function compareBest(r: TimbreRel, l: TractLive, b: BestVoice): { score: number; fix: string | null } {
  if (b.vowel && l.vowel !== b.vowel) return { score: 0, fix: `登録したときと同じ「${b.vowel}」で出してください` }
  const parts: { d: number; fix: string }[] = [
    { d: (r.ring - b.ring) / 2.5, fix: r.ring < b.ring ? '響きをもう少し集めて（鼻の付け根へ）' : '響きを少しゆるめて' },
    { d: (r.bright - b.bright) / 2.5, fix: r.bright < b.bright ? 'もう少し明るく（口角を上げ、舌を前へ）' : 'もう少し暗く（唇を丸め、舌の付け根を下げる）' },
    { d: Math.log(l.f1 / b.f1) / 0.15, fix: l.f1 < b.f1 ? '口をもう少し開けて' : '口の開きを少し小さく' },
    { d: Math.log(l.f2 / b.f2) / 0.15, fix: l.f2 < b.f2 ? '舌をもう少し前へ' : '舌をもう少し奥へ' },
  ]
  if (r.h1h2 !== null && b.h1h2 !== null) parts.push({ d: (r.h1h2 - b.h1h2) / 3, fix: r.h1h2 > b.h1h2 ? '息もれを減らして芯を' : '力を抜いて、少し息を混ぜて' })
  const dist = Math.sqrt(parts.reduce((s, p) => s + p.d * p.d, 0) / parts.length)
  const worst = parts.sort((a, c) => Math.abs(c.d) - Math.abs(a.d))[0]
  return { score: Math.round(Math.max(0, 100 - dist * 45)), fix: Math.abs(worst.d) > 0.6 ? worst.fix : null }
}
