import { useState, useRef, useEffect, useMemo, useCallback } from 'react'
import { scheduleTone } from '../utils/audioUtils'
import { appendLog, dayKey } from '../utils/vocalExercises'
import { Song, loadSongs, parseMelody } from '../utils/song'
import { scoreColor } from './vtShared'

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
      <div className="pk" style={{ minWidth: whites.length * MIN_WHITE_PX }}>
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

export function EchoGame({ phrases, onDone, compact }: {
  phrases: Phrase[]; onDone?: (avg: number) => void; compact?: boolean
}) {
  const { play } = usePianoSound()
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
      play(m, last ? BEAT * 1.8 : BEAT * 0.95, i * BEAT)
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
    }
  }

  const nextPhrase = () => {
    const n = idx + 1
    setIdx(n); setPhase('ready'); setTaps([])
    if (n >= phrases.length) {
      const avg = Math.round(scores.reduce((a, b) => a + b, 0) / (scores.length || 1))
      appendLog({ date: new Date().toISOString(), kind: 'piano', exercise: 'piano', score: avg, seconds: phrases.length * 12 })
      onDone?.(avg)
    }
  }

  if (done) {
    const avg = Math.round(scores.reduce((a, b) => a + b, 0) / (scores.length || 1))
    return (
      <div className="pp-done">
        <span className="vt-score-big" style={{ color: scoreColor(avg) }}>{avg}</span><span className="vt-score-unit">点</span>
        <div className="vt-legend">{phrases.map((p, i) => `${p.name} ${scores[i] ?? '-'}点`).join(' ／ ')}</div>
      </div>
    )
  }

  const s = phase === 'result' ? scorePhrase(phrase.notes, taps) : null
  return (
    <div className="pp">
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
        {s && <>結果：<b style={{ color: scoreColor(s.total) }}>{s.total}点</b>（正しい音 {s.correct}/{phrase.notes.length}{s.correct === phrase.notes.length ? `・リズム ${s.rhythm}` : ''}）</>}
      </div>
      <Keyboard lo={60} hi={72} marks={lit} onPress={press} />
      <div className="vt-routine-nav">
        {(phase === 'ready' || phase === 'play') && <button className="kp-start-btn" onClick={demo}>▶ お手本{phase === 'play' ? 'をもう一度' : ''}</button>}
        {phase === 'result' && <>
          <button className="kp-start-btn" onClick={nextPhrase}>{idx + 1 < phrases.length ? '次の問題 ▶' : '結果を見る ▶'}</button>
          <button className="kp-stop-btn vt-ghost" onClick={() => { setPhase('ready'); setTaps([]) }}>↺ やり直す</button>
        </>}
        {phase === 'play' && taps.length > 0 && <button className="kp-stop-btn vt-ghost" onClick={() => setTaps([])}>最初から弾き直す</button>}
      </div>
    </div>
  )
}

// ─── Song play: the next key lights up and waits for you ─────────────────────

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
  const { play } = usePianoSound()
  const [pos, setPos] = useState(0)
  const [miss, setMiss] = useState(0)
  const [flash, setFlash] = useState<{ m: number; c: string } | null>(null)
  const t0 = useRef(0)
  const logged = useRef(false)
  const finished = pos >= notes.length && notes.length > 0

  useEffect(() => { setPos(0); setMiss(0); logged.current = false }, [songId])

  const press = (m: number) => {
    play(m, 0.7)
    if (finished) return
    if (pos === 0 && miss === 0) t0.current = performance.now()
    if (m === notes[pos].midi) {
      setFlash({ m, c: '#4ade80' })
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
    }
  }, [finished, accuracy])

  const marks = new Map<number, string>()
  if (!finished && notes[pos]) marks.set(notes[pos].midi, 'rgba(0,229,255,.75)')
  if (flash) marks.set(flash.m, flash.c)
  const upcoming = notes.slice(pos, pos + 8)

  const listen = () => {
    const beat = 60 / (song?.bpm ?? 90)
    const first = notes[0]?.start ?? 0
    notes.forEach(n => play(n.midi, Math.max(0.15, n.len * beat * 0.9), (n.start - first) * beat))
  }

  return (
    <div className="pp">
      <div className="kp-settings">
        <label className="kp-setting"><span>曲</span>
          <select value={songId} onChange={e => setSongId(e.target.value)}>
            {songs.map(s => <option key={s.id} value={s.id}>{s.title}</option>)}
          </select>
        </label>
        <button className="kp-stop-btn vt-ghost" onClick={listen}>🔊 お手本を聴く</button>
      </div>
      <div className="pp-msg">
        {finished
          ? <>🎉 弾けました！ 正確さ <b style={{ color: scoreColor(accuracy) }}>{accuracy}%</b>（ミス {miss}回）</>
          : <>光っている鍵盤を押すと進みます。間違えても待ってくれます。（{pos}/{notes.length}）</>}
      </div>
      <div className="pp-next">
        {upcoming.map((n, i) => (
          <span key={i} className={i === 0 ? 'now' : ''}>{n.lyric ?? PC_JP[n.midi % 12]}</span>
        ))}
      </div>
      <Keyboard lo={lo} hi={hiWhite} marks={marks} onPress={press} focus={finished ? undefined : notes[pos]?.midi} />
      <div className="vt-routine-nav">
        <button className="kp-stop-btn vt-ghost" onClick={() => { setPos(0); setMiss(0); logged.current = false }}>↺ 最初から</button>
      </div>
    </div>
  )
}

function FreePlay() {
  const { play } = usePianoSound()
  const [last, setLast] = useState<number[]>([])
  return (
    <div className="pp">
      <div className="pp-msg">自由に弾いてみましょう。弾いた音：<b>{last.map(m => PC_JP[m % 12]).join(' ') || '—'}</b></div>
      <Keyboard lo={48} hi={76} onPress={m => { play(m, 1.2); setLast(prev => [...prev, m].slice(-12)) }} />
      <div className="vt-legend">✱ 画面に入りきらないときは ◀ ▶ で鍵盤を動かせます。</div>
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
