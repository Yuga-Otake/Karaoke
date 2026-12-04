import { useState, useRef, useCallback, useEffect } from 'react'
import { openMic } from '../utils/audioUtils'
import { appendLog } from '../utils/vocalExercises'

export type BreathPhase = 'idle' | 'calibrate' | 'inhale' | 'exhale' | 'complete'

export interface BreathResult {
  duration: number     // s of continuous exhale
  volumeSd: number     // dB stdev (lower = steadier)
  scores: { duration: number; steadiness: number }
  total: number
}

export interface BreathState {
  phase: BreathPhase
  countdown: number
  result: BreathResult | null
  error: string | null
}

export interface BreathLive {
  frames: { t: number; db: number }[]
  thresholdDb: number
  start: number | null      // ctx time when exhale began
  ctx: AudioContext | null
  targetSec: number
}

const SAMPLE_MS = 30
const SILENCE_END = 1.0
const WAIT_LIMIT = 8
const MAX_SEC = 90
const INHALE_SEC = 4

const INITIAL: BreathState = { phase: 'idle', countdown: 0, result: null, error: null }

function mean(a: number[]) { return a.reduce((s, x) => s + x, 0) / (a.length || 1) }

/**
 * Score a long exhale from its loudness frames (exported for testing).
 * `keepDb` is the lower "still exhaling" level: a thin, quiet stream that fades towards
 * the end is good technique and must not be cut off early.
 */
export function scoreBreath(frames: { t: number; db: number }[], keepDb: number, targetSec: number): BreathResult {
  const loudFrames = frames.filter(f => f.db > keepDb)
  const duration = loudFrames.length ? loudFrames[loudFrames.length - 1].t : 0
  // steadiness: ignore the first/last 10% (onset and running out of air), smooth out the
  // frame-to-frame hiss jitter (0.3 s) and remove the slow natural fade (linear trend)
  const body = loudFrames.filter(f => f.t > duration * 0.1 && f.t < duration * 0.9)
  let volumeSd = 0
  if (body.length > 8) {
    const sm = body.map(f => mean(body.filter(g => Math.abs(g.t - f.t) <= 0.15).map(g => g.db)))
    const ts = body.map(f => f.t)
    const mt = mean(ts), md = mean(sm)
    let num = 0, den = 0
    for (let i = 0; i < sm.length; i++) { num += (ts[i] - mt) * (sm[i] - md); den += (ts[i] - mt) ** 2 }
    const k = den ? num / den : 0
    const res = sm.map((v, i) => v - (md + k * (ts[i] - mt)))
    volumeSd = Math.sqrt(mean(res.map(x => x * x)))
  }
  const scores = {
    duration: Math.round(Math.min(100, (duration / targetSec) * 100)),
    // the slow fade and hiss jitter are already removed, so what is left is real wavering
    steadiness: Math.round(Math.max(0, 100 - Math.max(0, volumeSd - 1) * 12)),
  }
  const total = duration < 1 ? 0 : Math.round(scores.duration * 0.6 + scores.steadiness * 0.4)
  return { duration: Math.round(duration * 10) / 10, volumeSd: Math.round(volumeSd * 10) / 10, scores, total }
}

export function useBreath() {
  const [state, setState] = useState<BreathState>(INITIAL)
  const liveRef = useRef<BreathLive>({ frames: [], thresholdDb: -50, start: null, ctx: null, targetSec: 20 })
  const stopRef = useRef(false)
  const closeRef = useRef<(() => void) | null>(null)

  const cleanup = useCallback(() => {
    closeRef.current?.()
    closeRef.current = null
    liveRef.current.ctx = null
  }, [])

  const stop = useCallback(() => {
    stopRef.current = true
    cleanup()
    setState(INITIAL)
  }, [cleanup])

  const start = useCallback(async (targetSec: number) => {
    stopRef.current = false
    setState({ ...INITIAL, phase: 'calibrate' })

    let mic: Awaited<ReturnType<typeof openMic>>
    try {
      mic = await openMic(2048)
    } catch {
      setState({ ...INITIAL, error: 'マイクにアクセスできません。ブラウザの権限を確認してください。' })
      return
    }
    closeRef.current = mic.close
    const { ctx, analyser } = mic
    // "スー" is hiss at 2.5–8 kHz; room noise (AC, traffic, hum) sits mostly lower,
    // so measuring that band lets even a thin, quiet stream stand out from the room
    const spec = new Float32Array(analyser.frequencyBinCount)
    const binHz = ctx.sampleRate / analyser.fftSize
    const b0 = Math.round(2500 / binHz), b1 = Math.min(spec.length - 1, Math.round(8000 / binHz))
    const dbNow = () => {
      analyser.getFloatFrequencyData(spec)
      let p = 0
      for (let i = b0; i <= b1; i++) p += Math.pow(10, spec[i] / 10)
      return 10 * Math.log10(Math.max(p, 1e-12))
    }
    const sleep = (ms: number) => new Promise(r => setTimeout(r, ms))

    // ── Measure room noise ─────────────────────────────────────────
    const noise: number[] = []
    const c0 = Date.now()
    while (Date.now() - c0 < 1500 && !stopRef.current) { noise.push(dbNow()); await sleep(SAMPLE_MS) }
    if (stopRef.current) return
    noise.sort((a, b) => a - b)
    const floor = noise[Math.floor(noise.length * 0.8)] ?? -60
    const thresholdDb = floor + 6      // start: a clear breath sound
    const keepDb = floor + 3           // continue: still exhaling, even if it got quiet
    liveRef.current = { frames: [], thresholdDb: keepDb, start: null, ctx, targetSec }

    // ── Guided inhale ──────────────────────────────────────────────
    for (let c = INHALE_SEC; c >= 1; c--) {
      if (stopRef.current) return
      setState(prev => ({ ...prev, phase: 'inhale', countdown: c }))
      await sleep(1000)
    }
    if (stopRef.current) return
    setState(prev => ({ ...prev, phase: 'exhale', countdown: 0 }))

    // ── Exhale ─────────────────────────────────────────────────────
    const waitStart = ctx.currentTime
    let lastLoud = 0
    while (!stopRef.current) {
      const now = ctx.currentTime
      const db = dbNow()
      const live = liveRef.current
      const loud = db > (live.start === null ? thresholdDb : keepDb)
      if (loud) {
        if (live.start === null) live.start = now
        lastLoud = now
      }
      if (live.start !== null) {
        live.frames.push({ t: now - live.start, db })
        if (now - lastLoud > SILENCE_END || now - live.start > MAX_SEC) break
      } else if (now - waitStart > WAIT_LIMIT) {
        setState({ ...INITIAL, error: '息の音が検出されませんでした。マイクに向かって「スー」と吐いてください。' })
        cleanup()
        return
      }
      await sleep(SAMPLE_MS)
    }
    if (stopRef.current) return

    // ── Score ──────────────────────────────────────────────────────
    const result = scoreBreath(liveRef.current.frames, keepDb, targetSec)
    const duration = result.duration
    if (duration >= 1) {
      appendLog({
        date: new Date().toISOString(), kind: 'breath', exercise: 'breath',
        score: result.total, seconds: Math.round(duration + INHALE_SEC + 2),
        detail: { duration: result.duration, targetSec },
      })
    }
    setState({ phase: 'complete', countdown: 0, result, error: null })
    cleanup()
  }, [cleanup])

  useEffect(() => () => { stopRef.current = true; cleanup() }, [cleanup])

  return { state, liveRef, start, stop }
}
