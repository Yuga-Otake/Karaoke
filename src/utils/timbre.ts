// Voice colour ("声色") and resonance, measured live from the spectrum, compared with the
// singer's own everyday voice (phones colour the sound differently, so only changes are judged).
import { measureSpectrum, hnrFromAperiodicity } from './voiceQuality'
import type { TractLive } from './tractMissions'

export interface Timbre {
  ring: number        // dB: strongest peak 2–4 kHz minus strongest 0–2 kHz (singer's formant / "ring")
  bright: number      // dB: 1–2.2 kHz band vs 0.1–1 kHz band (vowel colour; the 2–4 kHz ring band is kept out)
  h1h2: number | null // dB: + breathy … − pressed
  hnr: number | null  // dB: clarity (little noise)
}

/** One frame from analyser.getFloatFrequencyData (dB). */
export function measureTimbre(spec: Float32Array, sampleRate: number, fftSize: number, f0: number, ap: number | null): Timbre {
  const { h1h2, spr } = measureSpectrum(spec, f0, sampleRate, fftSize)
  const bin = sampleRate / fftSize
  const band = (lo: number, hi: number) => {
    let p = 0
    for (let i = Math.max(1, Math.floor(lo / bin)); i <= Math.min(spec.length - 1, Math.ceil(hi / bin)); i++) p += Math.pow(10, spec[i] / 10)
    return 10 * Math.log10(p + 1e-20)
  }
  return { ring: spr, bright: band(1000, 2200) - band(100, 1000), h1h2: h1h2 ?? null, hnr: ap === null ? null : hnrFromAperiodicity(ap) }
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

export interface TimbreBase { ring: number; bright: number; h1h2: number | null }

/** Changes relative to the everyday voice (dB). */
export interface TimbreRel { ring: number; bright: number; h1h2: number | null; hnr: number | null }
export function relTimbre(t: Timbre, b: TimbreBase): TimbreRel {
  return { ring: t.ring - b.ring, bright: t.bright - b.bright, h1h2: t.h1h2, hnr: t.hnr }
}

const BASE_KEY = 'vt-timbre-base', BEST_KEY = 'vt-timbre-best'
export function loadBase(): TimbreBase | null {
  try { const b = JSON.parse(localStorage.getItem(BASE_KEY) || 'null'); return b && typeof b.bright === 'number' ? b : null } catch { return null }
}
export function saveBase(b: TimbreBase) { try { localStorage.setItem(BASE_KEY, JSON.stringify(b)) } catch { /* private mode */ } }

// ── target colours ──────────────────────────────────────────────────────────

export interface Cond {
  label: string
  test: (r: TimbreRel, l: TractLive) => boolean
  hint: string
}
export interface TimbrePreset {
  id: string; icon: string; title: string
  sound: string        // what it sounds like
  how: string          // how to make it (throat shape)
  zone: { bright: [number, number]; ring: [number, number] }   // target area on the map
  conds: Cond[]
}

const larynxOk = (max: number, hint = '喉仏が上がっています。あごを軽く引き、あくびの始まりのように喉の奥を広げたまま（図の喉仏を下げる）'): Cond => ({
  label: '喉仏が上がらない', test: (_r, l) => l.larynx === null || l.larynx > max, hint,
})
const RING_HINT = '響きが足りません。「ネイ」「ニャー」のように、声を鼻の付け根あたりに細く集めるイメージで。喉の奥（声帯のすぐ上）を少しせばめると、キーンとした響きが乗ります'

export const PRESETS: TimbrePreset[] = [
  {
    id: 'ring', icon: '🔔', title: 'よく通る響き',
    sound: '小さな声でも遠くまで届く、キーンと芯の通った響き（シンガーズ・フォルマント）',
    how: '「ネイ」「ニャー」で、声を鼻の付け根に集める。喉仏は上げずに、喉の奥だけ少しせばめる',
    zone: { bright: [-3, 8], ring: [4, 16] },
    conds: [
      { label: '響き +4dB 以上', test: r => r.ring >= 4, hint: RING_HINT },
      larynxOk(-5),
    ],
  },
  {
    id: 'dark', icon: '🌙', title: '深く暖かい声',
    sound: '落ち着いた、包み込むような丸く深い声',
    how: '唇を軽く丸め、舌の付け根を下げて、あくびの始まりの喉に。のどが長くなるほど深い色に',
    zone: { bright: [-12, -3], ring: [-8, 10] },
    conds: [
      { label: '明るさ −3dB 以下（暗め）', test: r => r.bright <= -3, hint: 'まだ明るい色です。唇を少し丸めて前へ、舌の付け根を下げて「オ」寄りの口の中に（図の舌が奥・唇が前へ）' },
      larynxOk(-1, '喉仏が上がると深い色が出ません。あくびの始まりのように喉の奥を広げて、喉仏を下げたまま'),
    ],
  },
  {
    id: 'bright', icon: '☀️', title: '明るく前に出る声',
    sound: '笑顔のような、明るく前に飛んでくる声',
    how: '口角を上げて軽くほほえみ、舌を前に。響きを前歯の裏に当てるイメージ',
    zone: { bright: [3, 12], ring: [2, 16] },
    conds: [
      { label: '明るさ +3dB 以上', test: r => r.bright >= 3, hint: 'もう少し明るく。口角を上げてほほえみ、舌を前へ（図の舌が前へ動く）。「イ」や「エ」の舌の位置を意識' },
      { label: '響き +2dB 以上', test: r => r.ring >= 2, hint: RING_HINT },
    ],
  },
  {
    id: 'chiaro', icon: '✨', title: '明暗のバランス',
    sound: 'クラシックの理想「キアロスクーロ」。キラッとした響き（明）と、深さ（暗）が同時にある声',
    how: '喉はあくびのように広く低く（暗）、響きは鼻の付け根に集めて（明）。両方を同時に',
    zone: { bright: [-2.5, 2.5], ring: [3, 16] },
    conds: [
      { label: '響き +3dB 以上', test: r => r.ring >= 3, hint: RING_HINT },
      { label: '明るさ ±2.5dB 以内', test: r => Math.abs(r.bright) <= 2.5, hint: '明るさの偏りがあります。明るすぎるなら唇を少し丸めて舌の付け根を下げ、暗すぎるなら口角を上げて舌を少し前へ' },
      larynxOk(-1),
    ],
  },
  {
    id: 'soft', icon: '🪶', title: '柔らかい息まじり',
    sound: 'ささやくように柔らかく、ふわっと息を含んだ声（バラード向き）',
    how: 'ため息のように息を先に少し流してから声に。声帯を軽く閉じる',
    zone: { bright: [-12, 2], ring: [-12, 2] },
    conds: [
      { label: '息まじり（閉じ方がゆるい）', test: r => r.h1h2 !== null && r.h1h2 >= 8, hint: 'まだ芯が強めです。「ハァ〜」とため息まじりに、息を先に流してから声にしてみて' },
      { label: 'かすれすぎない', test: r => r.hnr === null || r.hnr >= 8, hint: '息が多すぎてかすれています。息の量を少し減らして、声を細く残して' },
    ],
  },
  {
    id: 'core', icon: '💎', title: '芯のある声',
    sound: '息もれのない、まっすぐで澄んだ芯のある声',
    how: '声帯を軽くしっかり閉じる。「ン」のハミングで響きをつかんでから「ア」へ。押しつけない',
    zone: { bright: [-3, 8], ring: [0, 16] },
    conds: [
      { label: '息もれが少ない', test: r => r.h1h2 === null || r.h1h2 <= 6, hint: '息がもれています。「ン」のハミングから「ア」に開くと、声帯が閉じた感覚がつかめます' },
      { label: '押しつけない', test: r => r.h1h2 === null || r.h1h2 >= -4, hint: '声帯を押しつけすぎです。音量を2割下げて、ため息のように楽に' },
      { label: '澄んでいる', test: r => r.hnr === null || r.hnr >= 16, hint: '声にかすれ（雑音）が混ざっています。息の量を少し減らして、まっすぐ伸ばして' },
    ],
  },
]

const CLEARED_KEY = 'vt-timbre-cleared'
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
  const parts: { d: number; fix: string }[] = [
    { d: (r.ring - b.ring) / 4, fix: r.ring < b.ring ? '響きをもう少し集めて（鼻の付け根へ）' : '響きを少しゆるめて' },
    { d: (r.bright - b.bright) / 3, fix: r.bright < b.bright ? 'もう少し明るく（口角を上げ、舌を前へ）' : 'もう少し暗く（唇を丸め、舌の付け根を下げる）' },
    { d: Math.log(l.f1 / b.f1) / 0.15, fix: l.f1 < b.f1 ? '口をもう少し開けて' : '口の開きを少し小さく' },
    { d: Math.log(l.f2 / b.f2) / 0.15, fix: l.f2 < b.f2 ? '舌をもう少し前へ' : '舌をもう少し奥へ' },
  ]
  if (r.h1h2 !== null && b.h1h2 !== null) parts.push({ d: (r.h1h2 - b.h1h2) / 5, fix: r.h1h2 > b.h1h2 ? '息もれを減らして芯を' : '力を抜いて、少し息を混ぜて' })
  const dist = Math.sqrt(parts.reduce((s, p) => s + p.d * p.d, 0) / parts.length)
  const worst = parts.sort((a, c) => Math.abs(c.d) - Math.abs(a.d))[0]
  return { score: Math.round(Math.max(0, 100 - dist * 45)), fix: Math.abs(worst.d) > 0.6 ? worst.fix : null }
}
