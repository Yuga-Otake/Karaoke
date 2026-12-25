// Face posture while singing, from MediaPipe Face Landmarker output (478 landmarks + blendshapes).
// Everything here is pure so it can be tested without a camera.

export interface Pt { x: number; y: number; z: number }

/** One analysed camera frame. `midi` is the voice heard at that moment (null = silent). */
export interface FaceFrame {
  t: number
  midi: number | null
  open: number      // inner-lip gap ÷ eye-corner distance
  width: number     // mouth width ÷ eye-corner distance
  ratio: number     // inner-lip gap ÷ mouth width (tall "o"/"a" > 0.4, spread smile < 0.25)
  tilt: number      // degrees, + = chin up / head tipped back
  scale: number     // eye-corner distance ÷ frame width (bigger = closer to the camera)
  brow: number      // 0–1 raised eyebrows
  squint: number    // 0–1 screwed-up eyes / frown
  asym: number      // signed: + = the person's right mouth side opens less
}

// landmark indices (MediaPipe face mesh)
const L = {
  lipTopIn: 13, lipBotIn: 14, cornerR: 61, cornerL: 291, lipTopOut: 0,
  eyeR: 33, eyeL: 263, forehead: 10, chin: 152,
}
export const LIPS_OUTER = [61, 185, 40, 39, 37, 0, 267, 269, 270, 409, 291, 375, 321, 405, 314, 17, 84, 181, 91, 146]
export const LIPS_INNER = [78, 191, 80, 81, 82, 13, 312, 311, 310, 415, 308, 324, 318, 402, 317, 14, 87, 178, 88, 95]
export const FACE_OVAL = [10, 338, 297, 332, 284, 251, 389, 356, 454, 323, 361, 288, 397, 365, 379, 378, 400, 377, 152, 148, 176, 149, 150, 136, 172, 58, 132, 93, 234, 127, 162, 21, 54, 103, 67, 109]

type V3 = [number, number, number]
const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
const len = (a: V3) => Math.hypot(a[0], a[1], a[2])

/**
 * Turn one detection into measurements. Landmarks are normalised (x by width, y by height,
 * z on roughly the x scale, smaller = closer), so convert to pixels before measuring.
 */
export function measureFace(lm: Pt[], blend: Record<string, number>, w: number, h: number, t: number, midi: number | null): FaceFrame {
  const P = (i: number): V3 => [lm[i].x * w, lm[i].y * h, lm[i].z * w]
  const ipd = len(sub(P(L.eyeR), P(L.eyeL))) || 1
  const gap = len(sub(P(L.lipTopIn), P(L.lipBotIn)))
  const width = len(sub(P(L.cornerR), P(L.cornerL))) || 1
  const up = sub(P(L.forehead), P(L.chin))               // chin → forehead
  const tilt = Math.atan2(up[2], -up[1]) * 180 / Math.PI   // forehead going away from the camera = chin up
  const dR = len(sub(P(L.cornerR), P(L.lipTopOut))), dL = len(sub(P(L.cornerL), P(L.lipTopOut)))
  const b = (k: string) => blend[k] ?? 0
  return {
    t, midi,
    open: gap / ipd,
    width: width / ipd,
    ratio: gap / width,
    tilt,
    scale: ipd / w,
    brow: Math.max(b('browInnerUp'), (b('browOuterUpLeft') + b('browOuterUpRight')) / 2),
    squint: Math.max((b('eyeSquintLeft') + b('eyeSquintRight')) / 2, (b('browDownLeft') + b('browDownRight')) / 2),
    asym: (dL - dR) / ((dL + dR) || 1),
  }
}

function median(a: number[]) {
  if (!a.length) return 0
  const s = [...a].sort((x, y) => x - y)
  const m = s.length >> 1
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2
}
function quantile(a: number[], q: number) {
  const s = [...a].sort((x, y) => x - y)
  return s[Math.min(s.length - 1, Math.max(0, Math.round(q * (s.length - 1))))]
}
const r1 = (x: number) => Math.round(x * 10) / 10

export type MouthVerdict = 'closed' | 'small' | 'spread' | 'good'

export interface FaceReport {
  frames: number
  compare: 'pitch' | 'rest'          // high vs low notes, or singing vs before singing
  mouth: { open: number; ratio: number; verdict: MouthVerdict; highLess: boolean } | null
  chin: number | null                // degrees the chin rises (high notes / while singing)
  forward: number | null             // % the face comes closer to the camera
  brow: number | null                // eyebrow raise on high notes (0–1 difference)
  browLevel: number                  // median eyebrow raise while singing
  squint: number | null
  asym: number | null                // median signed asymmetry while singing
  tips: string[]
  good: string[]
}

/** Summarise a take. `mouth=false` for humming / lip trills, where a closed mouth is correct. */
export function analyzeFace(frames: FaceFrame[], opts: { mouth: boolean }): FaceReport | null {
  const voiced = frames.filter(f => f.midi !== null) as (FaceFrame & { midi: number })[]
  if (voiced.length < 12) return null
  const midis = voiced.map(f => f.midi)
  const span = quantile(midis, 0.9) - quantile(midis, 0.1)
  let low: FaceFrame[], high: FaceFrame[], compare: 'pitch' | 'rest'
  if (span >= 4) {
    const lo = quantile(midis, 0.3), hi = quantile(midis, 0.7)
    low = voiced.filter(f => f.midi <= lo); high = voiced.filter(f => f.midi >= hi); compare = 'pitch'
  } else {
    const first = voiced[0].t
    low = frames.filter(f => f.midi === null && f.t < first)
    if (low.length < 5) low = frames.filter(f => f.midi === null)
    high = voiced; compare = 'rest'
  }
  const enough = low.length >= 5 && high.length >= 5
  const d = (k: keyof FaceFrame) => enough ? median(high.map(f => f[k] as number)) - median(low.map(f => f[k] as number)) : null

  const chin = d('tilt')
  const sc = enough ? median(high.map(f => f.scale)) / (median(low.map(f => f.scale)) || 1) : null
  const forward = sc === null ? null : (sc - 1) * 100
  const brow = d('brow')
  const squint = d('squint')
  const browLevel = median(voiced.map(f => f.brow))
  const asym = median(voiced.map(f => f.asym))

  let mouth: FaceReport['mouth'] = null
  if (opts.mouth) {
    const open = median(voiced.map(f => f.open)), ratio = median(voiced.map(f => f.ratio))
    const verdict: MouthVerdict = open < 0.04 ? 'closed' : open < 0.1 ? 'small' : ratio < 0.3 && open < 0.25 ? 'spread' : 'good'
    const highLess = compare === 'pitch' && median(high.map(f => f.open)) < median(low.map(f => f.open)) * 0.9
    mouth = { open: r1(open * 100) / 100, ratio: r1(ratio * 100) / 100, verdict, highLess }
  }

  const where = compare === 'pitch' ? '高い音' : '歌っている間'
  const tips: string[] = [], good: string[] = []
  if (chin !== null && chin >= 8) tips.push(`${where}で、あごが約${Math.round(chin)}°上がっています。あごが上がると喉仏も上がって声が詰まります。あごは軽く引いたまま、目線は正面に。`)
  else if (chin !== null && chin <= -10) tips.push(`${where}で、あごを引きすぎて下を向いています（約${Math.round(-chin)}°）。首の後ろが詰まらない程度に、顔はまっすぐ正面へ。`)
  else if (chin !== null) good.push(`${where}でもあごの角度が保てています`)
  if (forward !== null && forward >= 7) tips.push(`${where}で頭が前に出ています（顔が約${Math.round(forward)}%近づきました）。首から突っ込まず、頭のてっぺんが上から吊られているイメージで。`)
  else if (forward !== null && forward > -7) good.push('頭の位置が安定しています')
  if ((brow !== null && brow >= 0.2) || browLevel >= 0.55) tips.push(`${compare === 'pitch' ? '高い音で' : ''}眉が上がって顔に力が入っています。眉や額はゆるめたまま、表情はやわらかく。力が抜けると声も楽になります。`)
  if (squint !== null && squint >= 0.25) tips.push(`${where}で目元をしかめています。顔をしかめると喉まわりも固くなりがち。軽くほほえむくらいの表情で。`)
  if (mouth) {
    if (mouth.verdict === 'closed') tips.push('口がほとんど開いていません。「ア」「オ」などの母音で歌うときは、指が縦に1〜2本入るくらい開けましょう。')
    else if (mouth.verdict === 'small') tips.push('口の開きが小さめです（「ウ」「イ」なら小さくてOK）。「ア」「オ」では、あごの力を抜いてストンと下げ、指が縦に2本入るくらい開けると声がよく響きます。')
    else if (mouth.verdict === 'spread') tips.push('口が横に引けています。横に引くと声が平たく、こもりやすくなります。口角は軽く上げつつ、縦に開けましょう。')
    else if (!mouth.highLess) good.push('口がしっかり縦に開いています')
    if (mouth.highLess) tips.push('高い音で口の開きが小さくなっています。高い音ほど、あごを下げて口を縦に開けると楽に出ます。')
  }
  if (Math.abs(asym) >= 0.12) tips.push(`口の開きが左右で違います（鏡で見て${asym > 0 ? '右' : '左'}側が狭い）。鏡を見ながら、左右均等に開ける練習を。`)
  if (!tips.length) good.push('顔まわりに目立つ力みはありません')

  return {
    frames: frames.length, compare, mouth,
    chin: chin === null ? null : r1(chin),
    forward: forward === null ? null : r1(forward),
    brow: brow === null ? null : Math.round(brow * 100) / 100,
    browLevel: Math.round(browLevel * 100) / 100,
    squint: squint === null ? null : Math.round(squint * 100) / 100,
    asym: Math.round(asym * 100) / 100,
    tips, good,
  }
}
