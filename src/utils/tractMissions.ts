// Challenges for the live vocal-tract view: hold a target shape (or keep the larynx down while
// the pitch climbs) long enough to clear it. Pure logic so it can be tested without a microphone.

import type { LarynxNote } from './vocalTract'

/** Tells the singer why the larynx is not being judged, and what to do about it. */
export function noteText(n: LarynxNote | null | undefined): string {
  switch (n) {
    case 'vowel': return '喉仏は「アー」で判定します。「アー」で伸ばしてください'
    case 'lips': return '口の形も動いたので、喉仏は判定できません。唇とあごはそのままで、喉の奥だけ動かして'
    case 'high': return 'この高さでは喉仏を判定できません。もう少し低い音で'
    case 'noF4': return '声の響きをうまく読み取れません。もう少ししっかりした声で「アー」'
    default: return 'そのまま伸ばして…（出だしの喉仏の位置を測っています）'
  }
}

export interface TractLive {
  voiced: boolean
  midi: number | null
  f1: number; f2: number; f3: number | undefined      // normalised to a 17 cm tract
  open: number; front: number; round: number
  larynx: number | null       // % change vs the phrase start (− = larynx up); null = cannot be judged
  note?: LarynxNote | null    // why it cannot be judged
  vowel: string | null
}

export interface PhraseCtx {
  rise: number                // semitones above the start of this phrase
  failed: boolean             // the larynx climbed during this phrase
}

interface Step {
  target: string              // big label, e.g. 「ア」 or "5音上まで"
  hold: number                // seconds the condition must hold
  check: (l: TractLive, p: PhraseCtx) => boolean
  hint: (l: TractLive, p: PhraseCtx) => string
}

export interface Mission {
  id: string
  title: string
  icon: string
  why: string
  how: string
  steps: Step[]
}

// ── vowel shapes ────────────────────────────────────────────────────────────
type Shape = { open: number; front: number; round: number }
const SHAPE: Record<string, Shape & { ok: (l: TractLive) => boolean }> = {
  ア: { open: 0.85, front: 0.45, round: 0.1, ok: l => l.open >= 0.55 },
  イ: { open: 0.1, front: 0.9, round: 0, ok: l => l.front >= 0.65 },
  ウ: { open: 0.2, front: 0.45, round: 0.45, ok: l => l.round >= 0.25 },
  エ: { open: 0.4, front: 0.75, round: 0.05, ok: l => l.front >= 0.45 },
  オ: { open: 0.4, front: 0.1, round: 0.5, ok: l => l.front <= 0.35 },
}

/** Is the current shape a good enough version of vowel `v`? */
export const vowelOk = (v: string, l: TractLive) => SHAPE[v].ok(l)

/** The single most useful correction to get from the current shape to the target vowel. */
export function shapeHint(target: string, l: TractLive): string {
  if (!l.voiced) return `「${target}」と声を出して伸ばしてください`
  const t = SHAPE[target]
  const d = { open: t.open - l.open, front: t.front - l.front, round: t.round - l.round }
  const ks = (Object.keys(d) as (keyof Shape)[]).sort((a, b) => Math.abs(d[b]) - Math.abs(d[a]))
  const now = l.vowel ? `今は「${l.vowel}」に近い音です。` : ''
  const say = (k: keyof Shape) =>
    k === 'open' ? (d.open > 0 ? 'あごをストンと下げて、口を縦に開けて' : '口の開きを少し小さく')
    : k === 'front' ? (d.front > 0 ? '舌を前へ（舌先を下の歯の裏につけて、舌の真ん中を持ち上げる）' : '舌を奥へ引いて（舌の付け根を少し下げる）')
    : (d.round > 0 ? '唇を丸くすぼめて、少し前へ突き出して' : '唇の力を抜いて、丸めずに')
  // the biggest correction, plus the second one when it matters too
  return now + say(ks[0]) + (Math.abs(d[ks[1]]) > 0.2 ? '。' + say(ks[1]) : '')
}

const vowelStep = (v: string, hold = 1.2, extra?: { check: (l: TractLive) => boolean; hint: string }): Step => ({
  target: `「${v}」`, hold,
  check: l => l.voiced && l.vowel === v && SHAPE[v].ok(l) && (!extra || extra.check(l)),
  hint: l => (l.voiced && l.vowel === v && SHAPE[v].ok(l) && extra && !extra.check(l)) ? extra.hint : shapeHint(v, l),
})

const sirenStep = (semis: number, limit: number): Step => ({
  target: `${semis}音上まで`, hold: 0.25,
  check: (l, p) => l.voiced && !p.failed && l.larynx !== null && p.rise >= semis,
  hint: (l, p) => {
    if (p.failed) return '喉仏が上がってしまいました。一度声を止めて、低いところからもう一度'
    if (!l.voiced) return '楽な低めの音で「アー」と出してから、ゆっくり上げていきます'
    if (l.larynx === null) return noteText(l.note)
    const warn = l.larynx <= limit + 2 ? '⚠ 喉仏が上がりかけています。あごを引いて、喉の奥を広げたまま。' : ''
    return `${warn}今 ${Math.max(0, Math.round(p.rise))} / ${semis} 音上。喉仏を下げたまま、ゆっくり上へ`
  },
})

export const MISSIONS: Mission[] = [
  {
    id: 'vowels', title: '母音マスター', icon: '🔤',
    why: '母音ごとの舌と口の形が正確だと、歌詞がはっきりして響きもそろいます。',
    how: 'ア→イ→ウ→エ→オの順に、それぞれ約1秒ずつ正しい形でキープ。',
    steps: ['ア', 'イ', 'ウ', 'エ', 'オ'].map(v => vowelStep(v)),
  },
  {
    id: 'open-a', title: '縦開きのア', icon: '👄',
    why: 'あごの力を抜いて口を縦に開けると、喉の奥まで広がって声がよく響きます。',
    how: 'あごをストンと落として「アー」。図のあごが大きく下がった状態で2秒キープ。',
    steps: [vowelStep('ア', 2, { check: l => l.open >= 0.8, hint: 'もう少し！あごの力を抜いて、指が縦に2本入るくらいまで開けて' })],
  },
  {
    id: 'round-o', title: '響く丸いオ', icon: '⭕',
    why: '唇を丸めて舌を奥に置くと、のどが長くなって深く柔らかい響きになります。',
    how: '唇を丸く前に出し、舌を奥に引いて「オー」。2秒キープ。',
    steps: [vowelStep('オ', 2, { check: l => l.round >= 0.5 && l.front <= 0.25, hint: 'もう少し！唇をもっと丸く前へ、舌は奥に' })],
  },
  {
    id: 'yawn', title: 'あくびのど', icon: '🥱',
    why: '喉仏を少し下げた「あくびのど」は、高音でも詰まらない声の土台です。',
    how: '普通に「アー」を伸ばし始めてから、口の形はそのままで、あくびの始まりのように喉の奥を広げる。喉仏メーターが下がった状態を1秒キープ。',
    steps: [{
      target: '喉仏を下げる', hold: 1,
      check: l => l.voiced && (l.vowel === 'ア' || l.vowel === 'オ') && l.larynx !== null && l.larynx >= 3,
      hint: l => !l.voiced ? '「アー」で声を伸ばしてください'
        : l.vowel !== 'ア' && l.vowel !== 'オ' ? '「アー」で伸ばしてください'
        : l.larynx === null ? noteText(l.note)
        : '口の形はそのまま、あくびの始まりのように喉の奥を広げて（舌の付け根を下げる感じ）',
    }],
  },
  {
    id: 'siren5', title: '喉仏キープ・サイレン', icon: '🚨',
    why: '高い音で喉仏が上がると声が詰まります。喉仏を下げたまま音だけ上げる練習です。',
    how: '「アー」で口の形を変えずに、楽な低い音からサイレンのようにゆっくり上げる。喉仏が上がらないまま5音上まで行けばクリア。',
    steps: [sirenStep(5, -5)],
  },
  {
    id: 'siren8', title: '高音サイレン', icon: '🚀',
    why: 'さらに上の音域でも喉仏の位置を保てれば、高音が楽に出せるようになります。',
    how: '同じようにサイレンで、喉仏が上がらないまま8音上まで。',
    steps: [sirenStep(8, -5)],
  },
]

const STORE = 'vt-tract-missions2', OLD_STORE = 'vt-tract-missions'
const KEEP = ['vowels', 'open-a', 'round-o']      // cleared before the larynx could be told from the lips: only these still stand
export function loadCleared(): Record<string, string> {
  try {
    const cur = localStorage.getItem(STORE)
    if (cur) return JSON.parse(cur)
    const old = JSON.parse(localStorage.getItem(OLD_STORE) || '{}')
    return Object.fromEntries(KEEP.filter(k => old[k]).map(k => [k, old[k]]))
  } catch { return {} }
}
export function saveCleared(id: string) {
  const c = loadCleared(); c[id] = new Date().toISOString()
  try { localStorage.setItem(STORE, JSON.stringify(c)) } catch { /* private mode */ }
}

export interface MissionState {
  step: number
  progress: number        // 0–1 of the current step's hold
  cleared: boolean
  hint: string
  passing: boolean
  rise: number
  failed: boolean
}

/** Feeds live frames into one mission and reports progress. */
export class MissionRunner {
  private step = 0
  private held = 0
  private cleared = false
  private silentFor = 99
  private startMidis: number[] = []
  private failed = false
  private rise = 0
  constructor(private m: Mission) {}

  update(l: TractLive | null, dt: number): MissionState {
    const live: TractLive = l ?? { voiced: false, midi: null, f1: 0, f2: 0, f3: 0, open: 0, front: 0, round: 0, larynx: null, vowel: null }
    // phrase tracking (sirens): a pause of 0.4 s starts a new phrase
    if (!live.voiced || live.midi === null) {
      this.silentFor += dt
      if (this.silentFor > 0.4) { this.startMidis = []; this.failed = false; this.rise = 0 }
    } else {
      this.silentFor = 0
      if (this.startMidis.length < 6) this.startMidis.push(live.midi)
      const s = [...this.startMidis].sort((a, b) => a - b)[this.startMidis.length >> 1]
      if (live.larynx !== null) this.rise = Math.max(this.rise, live.midi - s)   // only count notes where the larynx was checked
      if (live.larynx !== null && live.larynx <= -5) this.failed = true
    }
    const ctx: PhraseCtx = { rise: this.rise, failed: this.failed }
    if (this.cleared) return this.state(live, ctx, false)
    const st = this.m.steps[this.step]
    const ok = st.check(live, ctx)
    this.held = ok ? this.held + dt : Math.max(0, this.held - dt * 2)
    if (this.held >= st.hold) {
      this.held = 0
      if (++this.step >= this.m.steps.length) { this.cleared = true; this.step = this.m.steps.length - 1 }
    }
    return this.state(live, ctx, ok)
  }

  private state(l: TractLive, ctx: PhraseCtx, ok: boolean): MissionState {
    const st = this.m.steps[this.step]
    return {
      step: this.step, progress: this.cleared ? 1 : Math.min(1, this.held / st.hold), cleared: this.cleared,
      hint: this.cleared ? '' : ok ? 'その調子！そのままキープ' : st.hint(l, ctx),
      passing: ok, rise: ctx.rise, failed: ctx.failed,
    }
  }
}
