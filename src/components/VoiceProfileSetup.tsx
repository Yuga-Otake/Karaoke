import { useEffect, useRef, useState, MutableRefObject } from 'react'
import type { LabLive } from './TimbreLab'
import { ProfilePoint, saveProfile, VoiceProfile } from '../utils/timbre'
import { scheduleTone } from '../utils/audioUtils'
import { midiName } from '../utils/vocalExercises'

const VOWELS = ['ア', 'イ', 'ウ', 'エ', 'オ']
const HEIGHTS = ['低め', '真ん中', '高め']
const SKIP = 6, NEED = 24           // frames (50 ms): drop the attack, then measure 1.2 s
const TOP = 64                      // above this the vowel's resonances cannot be measured reliably
export type MicRef = MutableRefObject<{ ctx: AudioContext; stream: MediaStream } | null>

const med = (a: number[]) => [...a].sort((x, y) => x - y)[a.length >> 1]
const medN = (a: (number | null)[]) => { const v = a.filter((x): x is number => x !== null); return v.length > a.length / 2 ? med(v) : null }

/** Guided measurement of the everyday voice: five vowels at three pitches. */
export function VoiceProfileSetup({ live, running, onStart, mic, onDone }: {
  live: LabLive | null; running: boolean; onStart: () => void; mic: MicRef; onDone: (p: VoiceProfile | null) => void
}) {
  const [step, setStep] = useState(0)
  const [low, setLow] = useState<number | null>(null)
  const [progress, setProgress] = useState(0)
  const [failed, setFailed] = useState(false)
  const points = useRef<ProfilePoint[]>([])
  const buf = useRef<LabLive[]>([])
  const gap = useRef(0)
  const mutedUntil = useRef(0)       // ignore the microphone while the guide tone plays

  useEffect(() => { if (!running) onStart() }, [])   // eslint-disable-line react-hooks/exhaustive-deps

  const h = Math.floor(step / 5), vowel = VOWELS[step % 5]
  const high = low === null ? null : Math.max(low + 4, Math.min(low + 9, TOP))
  const target = low === null || high === null ? null : [low, Math.round((low + high) / 2), high][h]
  const off = live?.voiced && live.midi !== null && target !== null ? live.midi - target : null
  const onPitch = target === null ? !!live?.voiced && live.midi !== null && live.midi < TOP - 4 : off !== null && Math.abs(off) <= 1.7

  const playTone = (m: number) => {
    const ctx = mic.current?.ctx
    if (!ctx) return
    scheduleTone(ctx, m, ctx.currentTime + 0.05, 0.9, 0.4)
    mutedUntil.current = performance.now() + 1300
    buf.current = []; setProgress(0)
  }
  const advance = () => {
    buf.current = []; setProgress(0)
    if (step + 1 < 15) { setStep(step + 1); return }
    // enough to interpolate: "ア" and at least two more vowels, each at two pitches or more
    const n = (v: string) => points.current.filter(p => p.vowel === v).length
    if (n('ア') < 2 || VOWELS.filter(v => n(v) >= 2).length < 3) { setFailed(true); return }
    const p: VoiceProfile = { date: new Date().toISOString(), points: points.current }
    saveProfile(p); onDone(p)
  }
  useEffect(() => { if (step % 5 === 0 && step > 0 && target !== null) playTone(target) }, [step])   // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (failed || performance.now() < mutedUntil.current) return
    if (!live?.voiced || !live.timbre || !onPitch) {
      if (++gap.current > 5 && buf.current.length) { buf.current = []; setProgress(0) }
      return
    }
    gap.current = 0
    buf.current.push(live)
    const q = buf.current.slice(SKIP)
    setProgress(Math.min(1, q.length / NEED))
    if (q.length < NEED) return
    const midi = med(q.map(x => x.midi!)), t = q.map(x => x.timbre!)
    points.current.push({
      vowel, midi, ring: med(t.map(x => x.ring)), bright: med(t.map(x => x.bright)), h1h2: medN(t.map(x => x.h1h2)), hnr: medN(t.map(x => x.hnr)),
      f1: med(q.map(x => x.raw[0])), f2: med(q.map(x => x.raw[1])),
    })
    if (low === null) setLow(Math.round(midi))
    advance()
  }, [live])   // eslint-disable-line react-hooks/exhaustive-deps

  const restart = () => { points.current = []; buf.current = []; setLow(null); setStep(0); setProgress(0); setFailed(false) }

  return (
    <div className="tm-card">
      <div className="tm-head">
        <span className="tm-title">🎙 普段の声を測る</span>
        <span className="tt-meta">{Math.min(15, step + 1)} / 15</span>
        <button className="tm-close" onClick={() => onDone(null)} aria-label="やめる">✕</button>
      </div>
      {failed ? <>
        <div className="tm-hint">測れた母音が足りませんでした。静かな場所で、もう一度お願いします。</div>
        <button className="kp-start-btn" onClick={restart}>↺ 最初から</button>
      </> : <>
        <div className="tm-target">
          <span className="tm-target-lbl">{HEIGHTS[h]}の高さで</span>
          <b>「{vowel}ー」</b>
          {target !== null && <span className="tm-rise">{midiName(target)}</span>}
        </div>
        <div className="lp-bar-track tm-bar"><div className="lp-bar-fill" style={{ width: `${progress * 100}%`, background: '#4ade80' }} /></div>
        <div className={`tm-hint ${onPitch ? 'ok' : ''}`}>
          {!running ? '▶ スタートを押してください'
            : !live?.voiced ? (low === null ? '話し声くらいの楽な低さで、いつも通りに伸ばしてください' : 'いつも通りの声で伸ばしてください')
            : onPitch ? 'そのまま伸ばして…'
            : off === null ? 'もう少し低い、楽な高さで' : off < 0 ? `もう少し高く ↑（今 ${midiName(Math.round(live.midi!))}）` : `もう少し低く ↓（今 ${midiName(Math.round(live.midi!))}）`}
        </div>
        <div className="vt-routine-nav">
          {target !== null && <button className="kp-stop-btn vt-ghost" onClick={() => playTone(target)}>🔊 高さを聴く</button>}
          <button className="kp-stop-btn vt-ghost" disabled={low === null} onClick={advance}>この音をとばす</button>
        </div>
        <div className="vt-legend">うまく出そうとせず、普段の声で。スマホとの距離は練習のときと同じにしてください。</div>
      </>}
    </div>
  )
}
