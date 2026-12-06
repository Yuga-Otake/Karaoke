// "のどトレ": a short scored workout built on the live vocal-tract view, meant to be done every day.
// Each drill has a time limit and gives a 0–100 score; levels go up when you score well, so the
// same session keeps getting harder. Pure logic so it can be tested without a microphone.
import type { TractLive } from './tractMissions'
import { shapeHint, vowelOk } from './tractMissions'
import { PRESETS, TimbreRel, BestVoice, compareBest } from './timbre'

export interface DrillState {
  score: number          // 0–100 so far
  done: boolean
  passing: boolean
  hint: string
  progress: number       // 0–1 toward the goal
  goal: string           // big label, e.g. 「イ」 or "7音上"
  status: string         // small counter, e.g. "2 / 5"
  timeLeft: number
}

export interface DrillRunner { update(l: TractLive | null, rel: TimbreRel | null, dt: number): DrillState }

export interface Drill {
  id: string
  icon: string
  title: string
  why: string
  how: (level: number) => string
  needsBase?: boolean
  make: (level: number, seed: number, best: BestVoice | null) => DrillRunner
}

export const MAX_LEVEL = 5
const LIMIT = 40

const SILENT: TractLive = { voiced: false, midi: null, f1: 0, f2: 0, f3: 0, open: 0, front: 0, round: 0, larynx: null, vowel: null }

/** Seeded shuffle so a day's order is fixed but changes every day. */
function shuffle<T>(a: T[], seed: number): T[] {
  const r = [...a]
  let s = seed || 1
  for (let i = r.length - 1; i > 0; i--) {
    s = (s * 1103515245 + 12345) & 0x7fffffff
    const j = s % (i + 1);[r[i], r[j]] = [r[j], r[i]]
  }
  return r
}

/** Common clock + scoring: `frac` of the goal reached, plus a bonus for finishing early. */
abstract class Base implements DrillRunner {
  protected t = 0
  protected finished = false
  constructor(protected limit = LIMIT) {}
  protected abstract step(l: TractLive, rel: TimbreRel | null, dt: number): { frac: number; passing: boolean; hint: string; goal: string; status: string; progress: number }
  private last: DrillState | null = null
  update(l: TractLive | null, rel: TimbreRel | null, dt: number): DrillState {
    if (this.finished && this.last) return this.last
    this.t += dt
    const s = this.step(l ?? SILENT, rel, dt)
    const reached = s.frac >= 1
    const timeLeft = Math.max(0, this.limit - this.t)
    const score = Math.round(Math.min(1, s.frac) * 80 + (reached ? 20 * timeLeft / this.limit : 0))
    const done = reached || timeLeft <= 0
    const st: DrillState = {
      score, done, passing: s.passing, hint: done ? '' : s.passing ? 'その調子！そのままキープ' : s.hint,
      progress: s.progress, goal: s.goal, status: s.status, timeLeft,
    }
    if (done) { this.finished = true; this.last = st }
    return st
  }
}

/** Hold each item of a sequence for `hold` seconds (held time decays when you slip). */
class SeqRunner extends Base {
  private i = 0
  private held = 0
  constructor(private items: { goal: string; ok: (l: TractLive, r: TimbreRel | null) => boolean; hint: (l: TractLive, r: TimbreRel | null) => string }[], private hold: number, limit?: number) { super(limit) }
  protected step(l: TractLive, r: TimbreRel | null, dt: number) {
    const it = this.items[Math.min(this.i, this.items.length - 1)]
    const ok = this.i < this.items.length && it.ok(l, r)
    this.held = ok ? this.held + dt : Math.max(0, this.held - dt * 2)
    if (this.held >= this.hold && this.i < this.items.length) { this.i++; this.held = 0 }
    const cur = this.items[Math.min(this.i, this.items.length - 1)]
    return {
      frac: (this.i + Math.min(1, this.held / this.hold) * 0.99) / this.items.length,
      passing: ok, hint: it.hint(l, r), goal: cur.goal,
      status: `${Math.min(this.i + 1, this.items.length)} / ${this.items.length}`,
      progress: Math.min(1, this.held / this.hold),
    }
  }
}

const VOWELS = ['ア', 'イ', 'ウ', 'エ', 'オ']
const vowelItem = (v: string) => ({
  goal: `「${v}」`,
  ok: (l: TractLive) => l.voiced && l.vowel === v && vowelOk(v, l),
  hint: (l: TractLive) => shapeHint(v, l),
})

// ── the drills ──────────────────────────────────────────────────────────────

export const DRILLS: Drill[] = [
  {
    id: 'vowels', icon: '🔤', title: '母音シャッフル',
    why: '毎回ちがう順番の母音を、すばやく正確な形に。舌と口の切り替えを鍛えます。',
    how: lv => `出てきた母音を${(0.6 + 0.3 * lv).toFixed(1)}秒ずつキープ。順番は毎日かわります。`,
    make: (lv, seed) => new SeqRunner(shuffle([...VOWELS, ...(lv >= 3 ? shuffle(VOWELS, seed + 7).slice(0, lv - 2) : [])], seed).map(vowelItem), 0.6 + 0.3 * lv),
  },
  {
    id: 'shape', icon: '👄', title: '縦開き⇔丸いオ',
    why: '口を縦に大きく開ける「ア」と、唇を丸めて舌を奥に置く「オ」。響く母音の両端を行き来します。',
    how: lv => `「ア」（あごをストンと下げる）と「オ」（唇を丸く前へ）を交互に。${lv >= 3 ? '形の基準がきびしめです。' : ''}`,
    make: lv => {
      const open = 0.6 + 0.05 * lv, round = 0.35 + 0.04 * lv
      const a = { goal: '縦開き「ア」', ok: (l: TractLive) => l.voiced && l.vowel === 'ア' && l.open >= open, hint: (l: TractLive) => l.vowel === 'ア' ? 'もっと縦に！あごの力を抜いて、指が縦に2本入るくらい' : shapeHint('ア', l) }
      const o = { goal: '丸い「オ」', ok: (l: TractLive) => l.voiced && l.vowel === 'オ' && l.round >= round && l.front <= 0.3, hint: (l: TractLive) => l.vowel === 'オ' ? '唇をもっと丸く前へ、舌は奥に' : shapeHint('オ', l) }
      return new SeqRunner([a, o, a, o], 1.2)
    },
  },
  {
    id: 'yawn', icon: '🥱', title: 'あくびのど×3',
    why: '喉仏を下げる感覚を、何度でも再現できるように。高音や深い声の土台です。',
    how: lv => `「アー」か「オー」を伸ばし始めてから、伸ばしたまま喉の奥を広げて喉仏を下げる（+${2 + lv}%以上を1秒）。できたら一度声を止めて、また最初から。3回。`,
    make: lv => new YawnRunner(2 + lv),
  },
  {
    id: 'siren', icon: '🚨', title: '喉仏キープ・サイレン',
    why: '喉仏を上げずに音だけ上げる。レベルが上がるほど上の音域まで。',
    how: lv => `「ウー」か「アー」で、楽な低い音からゆっくり上へ。喉仏が上がらないまま${sirenGoal(lv)}音上まで。失敗したら一度止めてやり直しOK。`,
    make: lv => new SirenRunner(sirenGoal(lv)),
  },
  {
    id: 'ringVowels', icon: '🔔', title: '響きキープ母音',
    why: '母音が変わっても響き（キーンとした成分）を落とさない。歌詞を歌っても声が通るようになります。',
    how: lv => `響き +${ringGoal(lv)}dB 以上を保ったまま、ア→エ→イ→オ→ウ と1秒ずつ。「ネイ」の響きを全部の母音に乗せるイメージ。`,
    needsBase: true,
    make: lv => {
      const thr = ringGoal(lv)
      return new SeqRunner(['ア', 'エ', 'イ', 'オ', 'ウ'].map(v => ({
        goal: `「${v}」`,
        ok: (l: TractLive, r: TimbreRel | null) => l.voiced && l.vowel === v && !!r && r.ring >= thr,
        hint: (l: TractLive, r: TimbreRel | null) => !l.voiced || l.vowel !== v ? shapeHint(v, l)
          : `響きが落ちています（今 ${r ? Math.round(r.ring) : '—'}dB）。声を鼻の付け根に細く集めて、「ネイ」のキーンを残したまま`,
      })), 1, 45)
    },
  },
  ...PRESETS.map((p): Drill => ({
    id: 'tone-' + p.id, icon: p.icon, title: `声色：${p.title}`,
    why: p.sound,
    how: lv => `${p.how}。条件を満たしたまま${toneHold(lv)}秒キープ。`,
    needsBase: true,
    make: lv => new ToneRunner(p.id, toneHold(lv)),
  })),
  {
    id: 'best', icon: '⭐', title: 'マイベスト再現',
    why: '登録した「いちばん良い声」を、狙って出せるように。',
    how: lv => `マイベストに${bestGoal(lv)}%以上近い声を2秒キープ。`,
    needsBase: true,
    make: (lv, _s, best) => new BestRunner(best, bestGoal(lv)),
  },
]

export const sirenGoal = (lv: number) => Math.min(12, 3 + 2 * lv)
const ringGoal = (lv: number) => 1 + lv
const toneHold = (lv: number) => 1 + lv
const bestGoal = (lv: number) => Math.min(95, 65 + 5 * lv)

class YawnRunner extends Base {
  private reps = 0
  private held = 0
  private repDone = false      // must stop the voice before the next rep
  private silent = 0
  constructor(private thr: number) { super(45) }
  protected step(l: TractLive, _r: TimbreRel | null, dt: number) {
    if (!l.voiced) { this.silent += dt; if (this.silent > 0.4) this.repDone = false } else this.silent = 0
    const vowelOkay = l.vowel === 'ア' || l.vowel === 'オ'
    const ok = !this.repDone && l.voiced && vowelOkay && l.larynx !== null && l.larynx >= this.thr
    this.held = ok ? this.held + dt : Math.max(0, this.held - dt * 2)
    if (this.held >= 1) { this.reps++; this.held = 0; this.repDone = true }
    const hint = this.repDone ? 'OK！一度声を止めて、もう一回「アー」から'
      : !l.voiced ? '「アー」か「オー」で伸ばし始めてください'
      : !vowelOkay ? '「アー」か「オー」で伸ばしてください'
      : l.larynx === null ? 'そのまま伸ばして…（出だしの位置を測っています）'
      : '伸ばしたまま、あくびの始まりのように喉の奥を広げて'
    return { frac: (this.reps + this.held * 0.99) / 3, passing: ok, hint, goal: '喉仏を下げる', status: `${this.reps} / 3回`, progress: this.held }
  }
}

class SirenRunner extends Base {
  private start: number[] = []
  private rise = 0
  private best = 0
  private failed = false
  private silent = 99
  constructor(private goal: number) { super(45) }
  protected step(l: TractLive, _r: TimbreRel | null, dt: number) {
    if (!l.voiced || l.midi === null) {
      this.silent += dt
      if (this.silent > 0.4) { this.start = []; this.rise = 0; this.failed = false }
    } else {
      this.silent = 0
      if (this.start.length < 6) this.start.push(l.midi)
      const s = [...this.start].sort((a, b) => a - b)[this.start.length >> 1]
      if (l.larynx !== null && l.larynx <= -5) this.failed = true
      if (!this.failed) { this.rise = Math.max(this.rise, l.midi - s); this.best = Math.max(this.best, this.rise) }
    }
    const warn = l.larynx !== null && l.larynx <= -3 ? '⚠ 喉仏が上がりかけ。あごを引いて喉の奥を広げたまま。' : ''
    const hint = this.failed ? '喉仏が上がってしまいました。一度止めて、低いところからもう一度'
      : !l.voiced ? '楽な低めの音で「ウー」と出してから、ゆっくり上げていきます'
      : `${warn}今 ${Math.max(0, Math.round(this.rise))} / ${this.goal} 音上。ゆっくり上へ`
    return {
      frac: this.best / this.goal, passing: l.voiced && !this.failed && this.rise > 0.5, hint,
      goal: `${this.goal}音上まで`, status: this.failed ? '✗ やり直し' : `最高 ${Math.floor(this.best)}音`,
      progress: Math.min(1, Math.max(0, this.rise) / this.goal),
    }
  }
}

class ToneRunner extends Base {
  private held = 0
  private bestHeld = 0
  constructor(private id: string, private hold: number) { super() }
  protected step(l: TractLive, r: TimbreRel | null, dt: number) {
    const p = PRESETS.find(x => x.id === this.id)!
    const res = r && l.voiced ? p.conds.map(c => c.test(r, l)) : null
    const ok = !!res && res.every(Boolean)
    this.held = ok ? this.held + dt : Math.max(0, this.held - dt * 2)
    this.bestHeld = Math.max(this.bestHeld, this.held)
    const bad = res ? p.conds.find((_c, i) => !res[i]) : null
    return {
      frac: this.bestHeld / this.hold, passing: ok,
      hint: !l.voiced ? `🎧 ${p.sound}` : bad ? bad.hint : '',
      goal: p.title, status: `${this.bestHeld.toFixed(1)} / ${this.hold}秒`,
      progress: Math.min(1, this.held / this.hold),
    }
  }
}

class BestRunner extends Base {
  private held = 0
  private bestHeld = 0
  constructor(private best: BestVoice | null, private goal: number) { super() }
  protected step(l: TractLive, r: TimbreRel | null, dt: number) {
    const c = this.best && r && l.voiced ? compareBest(r, l, this.best) : null
    const ok = !!c && c.score >= this.goal
    this.held = ok ? this.held + dt : Math.max(0, this.held - dt * 2)
    this.bestHeld = Math.max(this.bestHeld, this.held)
    return {
      frac: this.bestHeld / 2, passing: ok,
      hint: !c ? 'マイベストを登録したときの声を出してください' : c.fix ?? `あと少し（今 ${c.score}%）`,
      goal: `マイベスト ${this.goal}%`, status: c ? `今 ${c.score}%` : '—',
      progress: Math.min(1, this.held / 2),
    }
  }
}

// ── daily menu, levels and history ──────────────────────────────────────────

export function daySeed(d = new Date()): number { return d.getFullYear() * 400 + d.getMonth() * 32 + d.getDate() }

const TONE_ORDER = ['ring', 'chiaro', 'dark', 'bright', 'core', 'soft']

/** 5 drills: vowel warm-up, larynx control, then a voice-colour drill that changes every day. */
export function todaysMenu(seed: number, hasBase: boolean, hasBest: boolean): string[] {
  if (!hasBase) return [seed % 2 ? 'vowels' : 'shape', 'yawn', 'siren', seed % 2 ? 'shape' : 'vowels']
  const tone = 'tone-' + TONE_ORDER[seed % TONE_ORDER.length]
  const last = hasBest && seed % 2 === 0 ? 'best' : 'ringVowels'
  return [seed % 3 === 1 ? 'shape' : 'vowels', 'yawn', 'siren', tone, last]
}

export interface TrainingSession { date: string; total: number; scores: Record<string, number> }
export interface TrainingData { levels: Record<string, number>; sessions: TrainingSession[] }

const KEY = 'vt-tract-training'
export function loadTraining(): TrainingData {
  try {
    const d = JSON.parse(localStorage.getItem(KEY) || 'null')
    if (d && typeof d.levels === 'object' && Array.isArray(d.sessions)) return d
  } catch { /* ignore */ }
  return { levels: {}, sessions: [] }
}
export function saveTraining(d: TrainingData) { try { localStorage.setItem(KEY, JSON.stringify(d)) } catch { /* private mode */ } }

export const levelOf = (d: TrainingData, id: string) => d.levels[id] ?? 1

/** 85+ → next level, below 30 → one level easier. */
export function nextLevel(level: number, score: number): number {
  if (score >= 85) return Math.min(MAX_LEVEL, level + 1)
  if (score < 30) return Math.max(1, level - 1)
  return level
}

export function finishSession(d: TrainingData, scores: Record<string, number>): { data: TrainingData; ups: string[]; downs: string[] } {
  const levels = { ...d.levels }, ups: string[] = [], downs: string[] = []
  for (const [id, s] of Object.entries(scores)) {
    const lv = levels[id] ?? 1, nl = nextLevel(lv, s)
    if (nl > lv) ups.push(id); else if (nl < lv) downs.push(id)
    levels[id] = nl
  }
  const vals = Object.values(scores)
  const total = vals.length ? Math.round(vals.reduce((a, b) => a + b, 0) / vals.length) : 0
  const data = { levels, sessions: [...d.sessions, { date: new Date().toISOString(), total, scores }].slice(-120) }
  return { data, ups, downs }
}

/** Previous score of a drill (for ↑↓ next to today's). */
export function lastScore(d: TrainingData, id: string): number | null {
  for (let i = d.sessions.length - 1; i >= 0; i--) if (id in d.sessions[i].scores) return d.sessions[i].scores[id]
  return null
}
