import { useState, useRef, useEffect, useMemo, useCallback } from 'react'
import { scheduleTone } from '../utils/audioUtils'
import { appendLog, dayKey } from '../utils/vocalExercises'
import { Song, loadSongs, parseMelody } from '../utils/song'
import { scoreColor } from './vtShared'
import { openMic } from '../utils/audioUtils'
import { PitchTracker } from '../utils/pitchTracker'
import { foldCents } from '../utils/vocalExercises'
import { loadMonitor } from '../utils/monitor'

// ─── Sound ───────────────────────────────────────────────────────────────────

function usePianoSound() {
  const ctxRef = useRef<AudioContext | null>(null)
  const ctx = () => {
    if (!ctxRef.current) ctxRef.current = new AudioContext()
    if (ctxRef.current.state === 'suspended') ctxRef.current.resume().catch(() => {})
    return ctxRef.current
  }
  useEffect(() => () => { ctxRef.current?.close().catch(() => {}) }, [])
  const play = useCallback((midi: number, dur = 0.9, when = 0) => {
    const c = ctx()
    scheduleTone(c, midi, c.currentTime + 0.005 + when, dur, 0.5)
  }, [])
  return { play, ctx }
}

// ─── Keyboard ────────────────────────────────────────────────────────────────

const LAND_Q = '(orientation: landscape) and (max-height: 540px)'

/** A phone turned sideways: the piano takes the whole screen with bigger keys. */
export function useLandscape() {
  const [land, setLand] = useState(() => typeof window !== 'undefined' && !!window.matchMedia?.(LAND_Q).matches)
  useEffect(() => {
    const mq = window.matchMedia?.(LAND_Q)
    if (!mq) return
    const on = () => setLand(mq.matches)
    on()
    mq.addEventListener?.('change', on)
    window.addEventListener('resize', on)
    return () => { mq.removeEventListener?.('change', on); window.removeEventListener('resize', on) }
  }, [])
  return land
}

export function RotateHint() {
  return <div className="pp-rotate">📱↻ 画面を<b>横向き</b>にすると、鍵盤が大きくなります<small>（回らないときは iPhone の「画面縦向きのロック」をオフに）</small></div>
}

const PC_JP = ['ド', 'ド#', 'レ', 'レ#', 'ミ', 'ファ', 'ファ#', 'ソ', 'ソ#', 'ラ', 'ラ#', 'シ']
const BLACK = new Set([1, 3, 6, 8, 10])
const isBlack = (m: number) => BLACK.has(((m % 12) + 12) % 12)

const MIN_WHITE_PX = 30

export function Keyboard({ lo, hi, marks, onPress, labels = true, focus }: {
  lo: number; hi: number                  // MIDI range (should start and end on white keys)
  marks?: Map<number, string>             // midi → highlight colour
  onPress: (midi: number) => void
  labels?: boolean
  focus?: number                          // keep this key in view (auto-scroll)
}) {
  const whites: number[] = []
  for (let m = lo; m <= hi; m++) if (!isBlack(m)) whites.push(m)
  const wPct = 100 / whites.length
  const pressed = useRef(new Set<number>())
  const [down, setDown] = useState<Set<number>>(new Set())
  const wrapRef = useRef<HTMLDivElement>(null)
  const [overflow, setOverflow] = useState(false)

  // Keys can't be swiped (that would block multi-touch), so scroll for the player:
  // follow the focused key, and offer ◀ ▶ buttons when the keyboard is wider than the screen.
  useEffect(() => {
    const el = wrapRef.current
    if (!el) return
    const check = () => setOverflow(el.scrollWidth > el.clientWidth + 2)
    check()
    window.addEventListener('resize', check)
    return () => window.removeEventListener('resize', check)
  }, [lo, hi])
  useEffect(() => {
    const el = wrapRef.current
    if (!el || focus === undefined || el.scrollWidth <= el.clientWidth) return
    const wi = whites.filter(m => m <= focus).length - (isBlack(focus) ? 0 : 1)
    const keyW = el.scrollWidth / whites.length
    const x = (wi + (isBlack(focus) ? 0 : 0.5)) * keyW
    const left = el.scrollLeft, right = left + el.clientWidth
    if (x < left + keyW * 1.5 || x > right - keyW * 1.5) {
      el.scrollTo({ left: Math.max(0, x - el.clientWidth / 2), behavior: 'smooth' })
    }
  }, [focus])   // eslint-disable-line react-hooks/exhaustive-deps
  const scrollBy = (dir: number) => {
    const el = wrapRef.current
    if (el) el.scrollBy({ left: dir * (el.scrollWidth / whites.length) * 7, behavior: 'smooth' })
  }

  const press = (m: number, id: number) => {
    pressed.current.add(id)
    setDown(prev => new Set(prev).add(m))
    onPress(m)
    setTimeout(() => setDown(prev => { const n = new Set(prev); n.delete(m); return n }), 160)
  }

  return (
    <div className="pk-outer">
    {overflow && <button className="pk-nav left" onClick={() => scrollBy(-1)} aria-label="低い鍵盤へ">◀</button>}
    <div className="pk-wrap" ref={wrapRef}>
      <div className="pk" style={{ minWidth: `calc(${whites.length} * var(--pk-min, ${MIN_WHITE_PX}px))` }}>
        {whites.map((m, i) => {
          const c = marks?.get(m)
          return (
            <button key={m} className={`pk-w ${down.has(m) ? 'down' : ''}`}
              style={{ left: `${i * wPct}%`, width: `${wPct}%`, ...(c ? { background: c } : {}) }}
              onPointerDown={e => { e.preventDefault(); press(m, e.pointerId) }}
              onTouchEnd={e => e.preventDefault()}>
              {labels && <span className="pk-lbl">{PC_JP[m % 12]}{m % 12 === 0 ? <small>{Math.floor(m / 12) - 1}</small> : null}</span>}
            </button>
          )
        })}
        {whites.map((m, i) => {
          const b = m + 1
          if (b > hi || !isBlack(b)) return null
          const c = marks?.get(b)
          return (
            <button key={b} className={`pk-b ${down.has(b) ? 'down' : ''}`}
              style={{ left: `${(i + 1) * wPct - wPct * 0.3}%`, width: `${wPct * 0.6}%`, ...(c ? { background: c } : {}) }}
              onPointerDown={e => { e.preventDefault(); press(b, e.pointerId) }}
              onTouchEnd={e => e.preventDefault()} />
          )
        })}
      </div>
    </div>
    {overflow && <button className="pk-nav right" onClick={() => scrollBy(1)} aria-label="高い鍵盤へ">▶</button>}
    </div>
  )
}

// ─── Echo game: listen, then play it back ───────────────────────────────────

export type Phrase = { name: string; notes: number[] }

const LEVELS: { label: string; phrases: Phrase[] }[] = [
  { label: 'レベル1（3音）', phrases: [
    { name: 'ドレミ', notes: [60, 62, 64] }, { name: 'ミレド', notes: [64, 62, 60] },
    { name: 'ドミソ', notes: [60, 64, 67] }, { name: 'ソファミ', notes: [67, 65, 64] }, { name: 'レミファ', notes: [62, 64, 65] },
  ] },
  { label: 'レベル2（5音）', phrases: [
    { name: 'ドレミファソ', notes: [60, 62, 64, 65, 67] }, { name: 'ソファミレド', notes: [67, 65, 64, 62, 60] },
    { name: 'ドレミレド', notes: [60, 62, 64, 62, 60] }, { name: 'ミファソラソ', notes: [64, 65, 67, 69, 67] }, { name: 'ドミレファミ', notes: [60, 64, 62, 65, 64] },
  ] },
  { label: 'レベル3（跳躍）', phrases: [
    { name: 'ドミソド', notes: [60, 64, 67, 72] }, { name: 'ドソミド', notes: [72, 67, 64, 60] },
    { name: 'ドソファミレド', notes: [60, 67, 65, 64, 62, 60] }, { name: 'レファラソミ', notes: [62, 65, 69, 67, 64] }, { name: 'ソドシラソ', notes: [67, 72, 71, 69, 67] },
  ] },
  { label: 'レベル4（曲の一節）', phrases: [
    { name: 'きらきら星', notes: [60, 60, 67, 67, 69, 69, 67] }, { name: '歓喜の歌', notes: [64, 64, 65, 67, 67, 65, 64, 62] },
    { name: 'かえるの合唱', notes: [60, 62, 64, 65, 64, 62, 60] }, { name: 'メリーさんの羊', notes: [64, 62, 60, 62, 64, 64, 64] },
    { name: 'ロンドン橋', notes: [67, 69, 67, 65, 64, 65, 67] },
  ] },
]

/** Today's 4 phrases (one per level), the same all day. */
export function dailyPhrases(): Phrase[] {
  const k = dayKey(new Date())
  let h = 0
  for (const ch of k) h = (h * 31 + ch.charCodeAt(0)) >>> 0
  return LEVELS.map((l, i) => l.phrases[(h >>> (i * 3)) % l.phrases.length])
}

const BEAT = 0.55   // seconds per note in the demo

function scorePhrase(expected: number[], taps: { midi: number; t: number }[]) {
  const correct = expected.filter((m, i) => taps[i]?.midi === m).length
  const pitch = (correct / expected.length) * 100
  let rhythm = 100
  if (correct === expected.length && taps.length >= 3) {
    // even notes expected: compare the spacing of taps with their average
    const iois = taps.slice(1).map((t, i) => t.t - taps[i].t)
    const mean = iois.reduce((a, b) => a + b, 0) / iois.length
    const err = iois.reduce((a, d) => a + Math.abs(d / mean - 1), 0) / iois.length
    rhythm = Math.max(0, 100 - err * 160)
  }
  return { correct, total: Math.round(pitch * 0.8 + rhythm * 0.2 * (pitch / 100)), rhythm: Math.round(rhythm) }
}

export function EchoGame({ phrases, onDone, compact, singDefault = false }: {
  phrases: Phrase[]; onDone?: (avg: number) => void; compact?: boolean
  singDefault?: boolean               // also sing each note while playing it (pitch judged by the mic)
}) {
  const { play: playTone } = usePianoSound()
  const land = useLandscape()
  const [sing, setSing] = useState(singDefault)
  const [pianoInSing, setPianoInSing] = useState(() => loadMonitor().earphones)
  const { frames, live } = useSingAlong(sing)
  const [voice, setVoice] = useState<(number | null)[]>([])        // voice score per phrase
  const [voicePending, setVoicePending] = useState(false)
  // through a speaker the mic would hear the piano as "perfect singing", so key sounds are muted then
  const play = (m: number, dur = 0.9, when = 0) => { if (!sing || pianoInSing) playTone(m, dur, when) }
  const [idx, setIdx] = useState(0)
  const [phase, setPhase] = useState<'ready' | 'demo' | 'play' | 'result'>('ready')
  const [taps, setTaps] = useState<{ midi: number; t: number }[]>([])
  const [lit, setLit] = useState<Map<number, string>>(new Map())
  const [scores, setScores] = useState<number[]>([])
  const timers = useRef<number[]>([])
  const phrase = phrases[idx]
  const done = idx >= phrases.length

  const clearTimers = () => { timers.current.forEach(t => clearTimeout(t)); timers.current = [] }
  useEffect(() => clearTimers, [])

  const demo = () => {
    clearTimers()
    setPhase('demo'); setTaps([])
    phrase.notes.forEach((m, i) => {
      const last = i === phrase.notes.length - 1
      playTone(m, last ? BEAT * 1.8 : BEAT * 0.95, i * BEAT)
      timers.current.push(window.setTimeout(() => setLit(new Map([[m, '#22e6ff']])), i * BEAT * 1000))
    })
    timers.current.push(window.setTimeout(() => { setLit(new Map()); setPhase('play') }, phrase.notes.length * BEAT * 1000 + 250))
  }

  const press = (m: number) => {
    play(m, 0.7)
    if (phase !== 'play') return
    const next = [...taps, { midi: m, t: performance.now() / 1000 }]
    const i = taps.length
    const ok = phrase.notes[i] === m
    setLit(new Map([[m, ok ? '#4ade80' : '#f87171']]))
    timers.current.push(window.setTimeout(() => setLit(new Map()), 200))
    setTaps(next)
    if (next.length >= phrase.notes.length) {
      const s = scorePhrase(phrase.notes, next)
      setScores(prev => { const n = [...prev]; n[idx] = s.total; return n })
      setPhase('result')
      if (sing) {
        // keep listening to the last note for a moment, then judge the voice
        const at = idx
        setVoicePending(true)
        timers.current.push(window.setTimeout(() => {
          const r = scoreSinging(phrase.notes.map(midi => ({ midi })), next.map(t => t.t), frames.current)
          const v = Math.round(r.reduce((a, x) => a + x.score, 0) / (r.length || 1))
          setVoice(prev => { const n = [...prev]; n[at] = v; return n })
          setVoicePending(false)
        }, 1600))
      }
    }
  }

  const avgOf = (a: (number | null | undefined)[]) => {
    const v = a.filter((x): x is number => typeof x === 'number')
    return v.length ? Math.round(v.reduce((x, y) => x + y, 0) / v.length) : null
  }
  const nextPhrase = () => {
    const n = idx + 1
    setIdx(n); setPhase('ready'); setTaps([])
    if (n >= phrases.length) {
      const pAvg = avgOf(scores) ?? 0
      const vAvg = avgOf(voice)
      appendLog({ date: new Date().toISOString(), kind: 'piano', exercise: 'piano', score: pAvg, seconds: phrases.length * 12 })
      if (vAvg !== null) appendLog({ date: new Date().toISOString(), kind: 'song', exercise: 'song', score: vAvg, seconds: phrases.length * 12 })
      onDone?.(vAvg === null ? pAvg : Math.round((pAvg + vAvg) / 2))
    }
  }
  const resetPhrase = () => { setPhase('ready'); setTaps([]); setVoice(prev => { const n = [...prev]; n[idx] = null; return n }) }

  if (done) {
    const pAvg = avgOf(scores) ?? 0
    const vAvg = avgOf(voice)
    const avg = vAvg === null ? pAvg : Math.round((pAvg + vAvg) / 2)
    return (
      <div className="pp-done">
        <span className="vt-score-big" style={{ color: scoreColor(avg) }}>{avg}</span><span className="vt-score-unit">点</span>
        {vAvg !== null && <span className="vt-legend">🎹 ピアノ {pAvg}点 ・ 🎤 歌 {vAvg}点</span>}
        <div className="vt-legend">{phrases.map((p, i) => `${p.name} ${scores[i] ?? '-'}点${voice[i] != null ? `／歌${voice[i]}点` : ''}`).join(' ／ ')}</div>
      </div>
    )
  }

  const s = phase === 'result' ? scorePhrase(phrase.notes, taps) : null
  const v = voice[idx]
  return (
    <div className={`pp ${land ? 'pp-land' : ''}`}>
      <div className="pp-head">
        <span className="pp-q">第{idx + 1}問 / {phrases.length}</span>
        <span className="pp-name">{phase === 'result' || !compact ? phrase.name : '？？？'}</span>
        <span className="pp-dots">{phrase.notes.map((_, i) => (
          <span key={i} className={`pp-dot ${i < taps.length ? (taps[i].midi === phrase.notes[i] ? 'ok' : 'ng') : ''}`} />
        ))}</span>
      </div>
      <div className="pp-msg">
        {phase === 'ready' && '「▶ お手本」を押すと、鍵盤が光りながらフレーズが鳴ります。'}
        {phase === 'demo' && '👂 聴いて、光る鍵盤を覚えて…'}
        {phase === 'play' && `🎹 同じように弾いてください（${taps.length}/${phrase.notes.length}）`}
        {phase === 'play' && sing && ' 押した音を歌って伸ばそう'}
        {s && <>結果：<b style={{ color: scoreColor(s.total) }}>🎹 {s.total}点</b>（正しい音 {s.correct}/{phrase.notes.length}{s.correct === phrase.notes.length ? `・リズム ${s.rhythm}` : ''}）
          {sing && (voicePending ? ' 🎤 歌を集計中…' : v != null ? <> ・ <b style={{ color: scoreColor(v) }}>🎤 歌 {v}点</b></> : null)}</>}
      </div>
      {sing && (
        <div className="ps-box">
          {live.error && <div className="kp-error">⚠ {live.error}</div>}
          {!live.error && !live.on && <div className="pp-msg">🎤 マイクを準備中…（静かに）</div>}
          {live.on && <PitchMeter target={phrase.notes[Math.max(0, Math.min(taps.length, phrase.notes.length) - 1)]} sung={phase === 'demo' ? null : live.midi} />}
          {!land && (
            <div className="vt-routine-opts">
              <span>ピアノの音</span>
              <button className={`vt-chip ${pianoInSing ? 'selected' : ''}`} onClick={() => setPianoInSing(true)}>鳴らす（イヤホン）</button>
              <button className={`vt-chip ${!pianoInSing ? 'selected' : ''}`} onClick={() => setPianoInSing(false)}>消す（スピーカー）</button>
            </div>
          )}
        </div>
      )}
      <Keyboard lo={60} hi={72} marks={lit} onPress={press} />
      <div className="vt-routine-nav">
        {(phase === 'ready' || phase === 'play') && <button className="kp-start-btn" onClick={demo}>▶ お手本{phase === 'play' ? 'をもう一度' : ''}</button>}
        {phase === 'result' && <>
          <button className="kp-start-btn" onClick={nextPhrase}>{idx + 1 < phrases.length ? '次の問題 ▶' : '結果を見る ▶'}</button>
          <button className="kp-stop-btn vt-ghost" onClick={resetPhrase}>↺ やり直す</button>
        </>}
        {phase === 'play' && taps.length > 0 && <button className="kp-stop-btn vt-ghost" onClick={() => setTaps([])}>最初から弾き直す</button>}
        {phase === 'ready' && taps.length === 0 && (
          <button className={`vt-chip ${sing ? 'selected' : ''}`} onClick={() => setSing(x => !x)}>🎤 歌いながら{sing ? '（オン）' : '（オフ）'}</button>
        )}
      </div>
      {!land && sing && <div className="vt-legend">お手本を聴いたら、鍵盤を押しながらその音を「ラー」で歌います。次の鍵盤を押すまで声を伸ばすと、音程も採点されます。スピーカーのときはピアノの音を「消す」に（マイクがピアノを声と間違えるため）。</div>}
      {!land && <RotateHint />}
    </div>
  )
}

// ─── Song play: the next key lights up and waits for you ─────────────────────

// ─── Sing while playing: microphone pitch tracking ───────────────────────────

type VoiceFrame = { t: number; midi: number | null }

function useSingAlong(enabled: boolean) {
  const frames = useRef<VoiceFrame[]>([])
  const [live, setLive] = useState<{ midi: number | null; on: boolean; error: string | null }>({ midi: null, on: false, error: null })
  useEffect(() => {
    if (!enabled) { setLive({ midi: null, on: false, error: null }); return }
    let stop = false
    let close: (() => void) | null = null
    ;(async () => {
      try {
        const mic = await openMic(2048)
        if (stop) { mic.close(); return }
        close = mic.close
        const tracker = new PitchTracker(mic.ctx.sampleRate)
        const buf = new Float32Array(2048)
        const t0 = performance.now()
        while (!stop && performance.now() - t0 < 350) {   // learn the room's noise first
          mic.analyser.getFloatTimeDomainData(buf); tracker.calibrate(buf)
          await new Promise(r => setTimeout(r, 25))
        }
        setLive({ midi: null, on: true, error: null })
        let lastUi = 0
        while (!stop) {
          mic.analyser.getFloatTimeDomainData(buf)
          const fr = tracker.process(buf)
          const t = performance.now() / 1000
          frames.current.push({ t, midi: fr.midi })
          if (frames.current.length > 8000) frames.current.splice(0, 2000)
          if (t - lastUi > 0.07) { lastUi = t; setLive(l => ({ ...l, midi: fr.midi })) }
          await new Promise(r => setTimeout(r, 25))
        }
      } catch {
        setLive({ midi: null, on: false, error: 'マイクにアクセスできません。ブラウザの権限を確認してください。' })
      }
    })()
    return () => { stop = true; close?.() }
  }, [enabled])
  return { frames, live }
}

/** Score each played note by the voice heard from its key press until the next one. */
function scoreSinging(notes: { midi: number }[], presses: number[], frames: VoiceFrame[]) {
  return notes.map((n, i) => {
    const a = presses[i] + 0.12
    const b = i + 1 < presses.length ? Math.min(presses[i + 1], presses[i] + 2.5) : presses[i] + 1.5
    const fs = frames.filter(f => f.t >= a && f.t <= b)
    if (!fs.length) return { score: 0, cents: null as number | null }
    let sum = 0
    const cs: number[] = []
    for (const f of fs) {
      if (f.midi === null) continue
      const c = foldCents((f.midi - n.midi) * 100)
      sum += Math.max(0, 100 - Math.max(0, Math.abs(c) - 20) * 1.3)
      if (Math.abs(c) < 250) cs.push(c)
    }
    return { score: Math.round(sum / fs.length), cents: cs.length >= 2 ? Math.round(cs.reduce((x, y) => x + y, 0) / cs.length) : null }
  })
}

function PitchMeter({ target, sung }: { target: number; sung: number | null }) {
  const c = sung === null ? null : foldCents((sung - target) * 100)
  const clamp = c === null ? 0 : Math.max(-100, Math.min(100, c))
  const color = c === null ? '#475569' : Math.abs(c) <= 25 ? '#4ade80' : Math.abs(c) <= 50 ? '#facc15' : '#f87171'
  return (
    <div className="ps-meter">
      <div className="ps-target">
        <span className="ps-label">歌う音</span><b>{PC_JP[((target % 12) + 12) % 12]}</b>
        <span className="ps-label">あなたの声</span>
        <b style={{ color }}>{sung === null ? '—' : PC_JP[((Math.round(sung) % 12) + 12) % 12]}</b>
        <span className="ps-cents" style={{ color }}>{c === null ? '' : Math.abs(c) <= 25 ? '✓ ぴったり' : `${c > 0 ? '+' : ''}${c}¢ ${c > 0 ? '高い' : '低い'}`}</span>
      </div>
      <div className="lp-gauge-wrap">
        <span className="lp-gauge-lbl low">低い</span>
        <div className="lp-gauge">
          <div className="lp-gauge-zone" />
          <div className="lp-gauge-center" />
          {c !== null && <div className="lp-gauge-dot" style={{ left: `${50 + clamp * 0.48}%`, background: color, boxShadow: `0 0 8px ${color}` }} />}
        </div>
        <span className="lp-gauge-lbl high">高い</span>
      </div>
    </div>
  )
}

function SongPlay() {
  const songs = useMemo(() => loadSongs().filter(s => s.sample || s.text), [])
  const [songId, setSongId] = useState(songs[0]?.id ?? '')
  const song = songs.find(s => s.id === songId) ?? songs[0]
  const notes = useMemo(() => {
    const ns = song ? parseMelody(song.text).notes : []
    if (!ns.length) return []
    // move by octaves so the lowest note sits at or above C4
    const min = Math.min(...ns.map(n => n.midi))
    const shift = Math.ceil((60 - min) / 12) * 12
    return ns.map(n => ({ ...n, midi: n.midi + shift }))
  }, [song])
  const lo = 60
  const maxM = notes.length ? Math.max(...notes.map(n => n.midi)) : 72
  const hi = Math.max(72, maxM + (isBlack(maxM + 1) ? 2 : 1))
  const hiWhite = isBlack(hi) ? hi + 1 : hi
  const { play: playTone } = usePianoSound()
  const land = useLandscape()
  const [sing, setSing] = useState(false)
  const [pianoInSing, setPianoInSing] = useState(() => loadMonitor().earphones)
  const { frames, live } = useSingAlong(sing)
  const presses = useRef<number[]>([])
  // Through a speaker the piano would be heard by the mic as "perfect singing", so it is muted by default
  const play = (m: number, dur = 0.9, when = 0) => { if (!sing || pianoInSing) playTone(m, dur, when) }
  const [pos, setPos] = useState(0)
  const [miss, setMiss] = useState(0)
  const [flash, setFlash] = useState<{ m: number; c: string } | null>(null)
  const t0 = useRef(0)
  const logged = useRef(false)
  const finished = pos >= notes.length && notes.length > 0

  const restart = () => { setPos(0); setMiss(0); logged.current = false; presses.current = []; setSung(null) }
  const [sung, setSung] = useState<{ score: number; cents: number | null }[] | null>(null)
  useEffect(() => { restart() }, [songId, sing])   // eslint-disable-line react-hooks/exhaustive-deps

  const press = (m: number) => {
    play(m, 0.7)
    if (finished) return
    if (pos === 0 && miss === 0) t0.current = performance.now()
    if (m === notes[pos].midi) {
      setFlash({ m, c: '#4ade80' })
      presses.current[pos] = performance.now() / 1000
      setPos(p => p + 1)
    } else {
      setFlash({ m, c: '#f87171' })
      setMiss(x => x + 1)
    }
    setTimeout(() => setFlash(null), 180)
  }

  const accuracy = notes.length ? Math.round((notes.length / (notes.length + miss)) * 100) : 0
  useEffect(() => {
    if (finished && !logged.current) {
      logged.current = true
      appendLog({ date: new Date().toISOString(), kind: 'piano', exercise: 'piano', score: accuracy, seconds: Math.round((performance.now() - t0.current) / 1000) })
      if (sing) {
        // wait for the last note's singing to be heard, then score the voice
        const id = setTimeout(() => {
          const r = scoreSinging(notes, presses.current, frames.current)
          setSung(r)
          const avg = Math.round(r.reduce((a, x) => a + x.score, 0) / (r.length || 1))
          appendLog({ date: new Date().toISOString(), kind: 'song', exercise: 'song', score: avg, seconds: Math.round((performance.now() - t0.current) / 1000) })
        }, 1600)
        return () => clearTimeout(id)
      }
    }
  }, [finished, accuracy])   // eslint-disable-line react-hooks/exhaustive-deps

  const marks = new Map<number, string>()
  if (!finished && notes[pos]) marks.set(notes[pos].midi, 'rgba(0,229,255,.75)')
  if (flash) marks.set(flash.m, flash.c)
  const upcoming = notes.slice(pos, pos + 8)

  const listen = () => {
    const beat = 60 / (song?.bpm ?? 90)
    const first = notes[0]?.start ?? 0
    // the example is always audible (it is played before singing, not while the mic is judging)
    notes.forEach(n => playTone(n.midi, Math.max(0.15, n.len * beat * 0.9), (n.start - first) * beat))
  }

  return (
    <div className={`pp ${land ? 'pp-land' : ''}`}>
      <div className="kp-settings">
        <label className="kp-setting"><span>曲</span>
          <select value={songId} onChange={e => setSongId(e.target.value)}>
            {songs.map(s => <option key={s.id} value={s.id}>{s.title}</option>)}
          </select>
        </label>
        <button className="kp-stop-btn vt-ghost" onClick={listen}>🔊 お手本を聴く</button>
        <button className={`vt-chip ${sing ? 'selected' : ''}`} onClick={() => setSing(v => !v)}>🎤 歌いながら弾く{sing ? '（オン）' : ''}</button>
      </div>
      {sing && (
        <div className="ps-box">
          {live.error && <div className="kp-error">⚠ {live.error}</div>}
          {!live.error && !live.on && <div className="pp-msg">🎤 マイクを準備中…（静かに）</div>}
          {live.on && !finished && notes.length > 0 && <PitchMeter target={notes[Math.max(0, pos - 1)].midi} sung={live.midi} />}
          {!land && <div className="vt-routine-opts">
            <span>ピアノの音</span>
            <button className={`vt-chip ${pianoInSing ? 'selected' : ''}`} onClick={() => setPianoInSing(true)}>鳴らす（イヤホン）</button>
            <button className={`vt-chip ${!pianoInSing ? 'selected' : ''}`} onClick={() => setPianoInSing(false)}>消す（スピーカー）</button>
          </div>}
          {!land && <div className="vt-legend">鍵盤を押したら、その音を歌って伸ばしましょう。次の鍵盤を押すまでの声で音程を見ます。スピーカーでピアノを鳴らすと、マイクがピアノの音を声と間違えるので「消す」にしてください。</div>}
        </div>
      )}
      <div className="pp-msg">
        {finished
          ? <>🎉 弾けました！ 正確さ <b style={{ color: scoreColor(accuracy) }}>{accuracy}%</b>（ミス {miss}回）</>
          : <>光っている鍵盤を押すと進みます。間違えても待ってくれます。（{pos}/{notes.length}）</>}
      </div>
      {sing && finished && !sung && <div className="pp-msg">🎤 歌の音程を集計中…</div>}
      {sung && !land && <SingResult notes={notes} sung={sung} />}
      {sung && land && <div className="pp-msg">🎤 歌の音程 <b style={{ color: scoreColor(Math.round(sung.reduce((a, x) => a + x.score, 0) / (sung.length || 1))) }}>{Math.round(sung.reduce((a, x) => a + x.score, 0) / (sung.length || 1))}点</b>（縦向きに戻すと詳しい結果）</div>}
      <div className="pp-next">
        {upcoming.map((n, i) => (
          <span key={i} className={i === 0 ? 'now' : ''}>{n.lyric ?? PC_JP[n.midi % 12]}</span>
        ))}
      </div>
      <Keyboard lo={lo} hi={hiWhite} marks={marks} onPress={press} focus={finished ? undefined : notes[pos]?.midi} />
      <div className="vt-routine-nav">
        <button className="kp-stop-btn vt-ghost" onClick={restart}>↺ 最初から</button>
      </div>
      {!land && <RotateHint />}
    </div>
  )
}

function SingResult({ notes, sung }: { notes: { midi: number; lyric?: string }[]; sung: { score: number; cents: number | null }[] }) {
  const avg = Math.round(sung.reduce((a, x) => a + x.score, 0) / (sung.length || 1))
  const withC = sung.map((x, i) => ({ ...x, i })).filter(x => x.cents !== null) as { score: number; cents: number; i: number }[]
  const worst = [...withC].filter(x => Math.abs(x.cents) > 25).sort((a, b) => Math.abs(b.cents) - Math.abs(a.cents)).slice(0, 3)
  const mean = withC.length ? Math.round(withC.reduce((a, x) => a + x.cents, 0) / withC.length) : null
  const silent = sung.filter(x => x.cents === null).length
  return (
    <div className="vt-results">
      <div className="vt-score-head">
        <span className="vt-sub-title">🎤 歌の音程</span>
        <span className="vt-score-big" style={{ color: scoreColor(avg) }}>{avg}</span><span className="vt-score-unit">点</span>
      </div>
      <div className="ps-strip">
        {notes.map((n, i) => (
          <span key={i} title={sung[i].cents === null ? '声なし' : `${sung[i].cents}¢`}
            style={{ background: sung[i].cents === null ? '#334155' : scoreColor(sung[i].score) }}>{n.lyric ?? PC_JP[n.midi % 12]}</span>
        ))}
      </div>
      <ul className="vt-tips">
        {mean !== null && mean < -15 && <li>💡 全体的に {mean}¢ 低め（フラット）です。ピアノの音をよく聴いて、少し上を狙うイメージで。</li>}
        {mean !== null && mean > 15 && <li>💡 全体的に +{mean}¢ 高め（シャープ）です。力まずに、ピアノの音に寄り添うように。</li>}
        {worst.map(w => (
          <li key={w.i}>💡 {w.i + 1}音目の「{notes[w.i].lyric ?? PC_JP[notes[w.i].midi % 12]}」が {w.cents > 0 ? '+' : ''}{w.cents}¢ {w.cents > 0 ? '高め' : '低め'}でした。</li>
        ))}
        {silent > sung.length * 0.3 && <li>💡 声が拾えていない音が多めです（{silent}音）。鍵盤を押したら、次を押すまで声を伸ばしましょう。</li>}
        {!worst.length && mean !== null && Math.abs(mean) <= 15 && <li>💡 弾きながらでも音程がしっかり取れています！</li>}
      </ul>
    </div>
  )
}

function FreePlay() {
  const { play } = usePianoSound()
  const land = useLandscape()
  const [last, setLast] = useState<number[]>([])
  return (
    <div className={`pp ${land ? 'pp-land' : ''}`}>
      <div className="pp-msg">自由に弾いてみましょう。弾いた音：<b>{last.map(m => PC_JP[m % 12]).join(' ') || '—'}</b></div>
      <Keyboard lo={48} hi={76} onPress={m => { play(m, 1.2); setLast(prev => [...prev, m].slice(-12)) }} />
      {!land && <div className="vt-legend">✱ 画面に入りきらないときは ◀ ▶ で鍵盤を動かせます。</div>}
      {!land && <RotateHint />}
    </div>
  )
}

// ─── Panel ───────────────────────────────────────────────────────────────────

export function PianoPractice() {
  const [mode, setMode] = useState<'echo' | 'song' | 'free'>('echo')
  const [level, setLevel] = useState(0)
  const [round, setRound] = useState(0)
  const phrases = useMemo(() => {
    const ps = [...LEVELS[level].phrases].sort(() => Math.random() - 0.5)
    return ps.slice(0, 4)
  }, [level, round])
  return (
    <div className="vt-panel">
      <div className="vt-hint">
        💬 画面のピアノで弾く練習です。お手本を聴いて同じ音を弾く「まねっこ」は、耳で聴いた音を見つける力（音感）も鍛えます。
      </div>
      <div className="vt-range-presets">
        {([['echo', 'まねして弾く'], ['song', '曲を弾く'], ['free', '自由に弾く']] as const).map(([k, l]) => (
          <button key={k} className={`vt-chip ${mode === k ? 'selected' : ''}`} onClick={() => setMode(k)}>{l}</button>
        ))}
      </div>
      {mode === 'echo' && (
        <>
          <div className="vt-range-presets">
            {LEVELS.map((l, i) => (
              <button key={i} className={`vt-chip ${level === i ? 'selected' : ''}`} onClick={() => setLevel(i)}>{l.label}</button>
            ))}
          </div>
          <EchoGame key={`${level}-${round}`} phrases={phrases} />
          <button className="clear-btn" onClick={() => setRound(r => r + 1)}>別の問題にする</button>
        </>
      )}
      {mode === 'song' && <SongPlay />}
      {mode === 'free' && <FreePlay />}
    </div>
  )
}

export type { Song }
